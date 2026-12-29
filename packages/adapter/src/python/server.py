"""The server a host runs in its container for a deployment's Python Functions.

It serves every Python Function of the deployment from one process, with the Python standard
library alone: the project's own dependencies are installed next to it, and none of them is
needed to answer a request.

Each file in `api/` that defines a top-level `app`, `application` or `handler` is a function,
listed by the build in `entries.json` beside this file: the pathname it answers, and the file.
A request names its function in a reserved header, and its public URL in another, so that the
function sees the URL the client asked for, whatever rewrite led to it. The function's module
is imported on its first request and kept, so a cold start imports what it serves and no more.
It is imported as any module is, under the name Vercel gives it (`api/x.py` is `api.x`), so a
function that imports another's module shares it with that function. Where a directory's or the
file's own name has a dot (`api/v1.0/x.py`), it is loaded from its file alone, in the package
Vercel's name puts it in, so that its relative imports resolve as on Vercel.

What the module defines is served as Vercel's Python runtime serves it:

- `handler`, a subclass of `http.server.BaseHTTPRequestHandler`: an instance of it answers the
  request on the connection itself, run as a standard-library server runs one (`__init__`,
  `setup`, `do_<METHOD>`, `finish`), and a method it lacks is answered 501;
- `app` or `application`, a WSGI application (`app(environ, start_response)`), or an ASGI one
  (`async app(scope, receive, send)`, or an object whose `asgi` attribute is one), whose
  lifespan starts before its first request, holding up no other function's, and ends when the
  server drains.

`app` is taken before `application`, and either before `handler`. A module that fails to import,
or defines none of them, answers 500 and writes why to standard error. So does a function that
fails before it has begun to answer, by an exit (`sys.exit`) or an interrupt as by any error: its
request fails, and the server goes on with every other.

The host speaks to it over HTTP on port 8080, as it speaks to a native Node.js Function. It
starts the server with a control token of at least 32 characters in `UPWIND_CONTROL_TOKEN`,
which the server takes out of its environment before it imports anything, and every request
carries the token in `x-upwind-control-token` (403 without it). A request without
`x-upwind-request-url` is the host's own:

- `GET /__upwind/ready` answers `{"v": 1, "ready": true}` once the server listens;
- `GET /__upwind/tasks` answers `{"v": 1, "activeRequests": n, "backgroundTasks": 0,
  "draining": false}`;
- `POST /__upwind/drain` waits up to 30 seconds for the requests in flight to end, and goes on
  taking new ones: 200 once none is left, 503 if some are, with the tasks. The host asks it after
  each request, to learn when the container has nothing left to do.

A request with it is a function's: the URL is the public one (http or https, no credentials,
no fragment; 400 otherwise), and `x-upwind-python-entry` names the function by its pathname,
percent-encoded as JavaScript's `encodeURI` encodes it (404 for one the build did not list). On an
upload whose length is not known, `x-upwind-python-body: chunked` says that the app Function put it
in chunks itself, inside the ones it is sent in, and the server takes it out of them. Every
`x-upwind-*` header is taken off before the function sees the request, and `host` is the public
URL's.

SIGTERM and SIGINT drain the server: it stops taking requests (503), waits up to 30 seconds for
those in flight, and stops. Once none is left, it first ends every ASGI lifespan, giving them 10
seconds together; with requests still in flight after 30 seconds, it ends none.

One request per connection: the response ends when the connection closes, and one cut short (the
function failed, or a write timed out) ends with the connection reset, so that the host does not
take what came for all of it. The host keeps its
side of the connection open until it has read the response: once the request's body is read, an
end of what the host sends is taken for the client gone, and an ASGI application hears
`http.disconnect`, as it does once its response has ended. An application's own blocking reads
and writes are done on its request's threads, so a slow client holds its own request alone, and
a read waiting for the body holds up no write of the response. A
response header with a line break or a character Latin-1 lacks, or a status line whose code is
not three digits or whose reason has a line break or a control character, from any function,
answers 500 instead of being written.

A request's body that stops short of its length, or of its last chunk, is not the body's end: a read
of it raises `ConnectionResetError`, an ASGI application hears `http.disconnect`, and the request
answers 400 where the function has not answered it. What a function leaves unread of a body, the
server reads for a while after the response (`Request.linger`), so that a client still sending it
gets the answer.
"""

from __future__ import annotations

import asyncio
import concurrent.futures
import contextlib
import errno
import hmac
import http.server
import importlib.abc
import importlib.machinery
import importlib.util
import inspect
import io
import json
import os
import queue
import re
import signal
import socket
import socketserver
import struct
import sys
import tempfile
import threading
import time
import traceback
import urllib.parse
from collections.abc import Callable, Iterable, Sequence
from types import ModuleType
from typing import Any

CONTROL_TOKEN_HEADER = "x-upwind-control-token"
REQUEST_URL_HEADER = "x-upwind-request-url"
ENTRY_HEADER = "x-upwind-python-entry"
BODY_HEADER = "x-upwind-python-body"
RESERVED_HEADER_PREFIX = "x-upwind-"
CONTROL_TOKEN_ENV = "UPWIND_CONTROL_TOKEN"
MIN_CONTROL_TOKEN_LENGTH = 32

ENTRY_NAMES = ("app", "application", "handler")
DEFAULT_PORT = 8080
DRAIN_SECONDS = 30.0
LIFESPAN_SHUTDOWN_SECONDS = 10.0
# How long a connection waits on its client before it is closed, each wait on its own: for the
# request, for more of its body, or for room to write more of the response. A client that
# declares a body and withholds it, or stops reading the response, holds its threads no longer
# than this: the time Node.js's own server gives a request to arrive.
IDLE_SECONDS = 300.0
# The connections the kernel keeps until the server takes them. `socketserver` asks for 5: one past
# them is dropped in a burst, and its client tries again a second later. The kernel caps it at its
# own limit without an error (`net.core.somaxconn`: 4096, and 128 before Linux 5.4).
BACKLOG = 2048
# What a function leaves unread of its request's body is read on before the connection closes
# (`Request.linger`): while it comes, for as long as Apache's server does, and for no more than the
# 100 MB a request carries at most on Cloudflare's Free and Pro plans.
LINGER_IDLE_SECONDS = 2.0
LINGER_SECONDS = 30.0
LINGER_BYTES = 100 * 1024 * 1024
CHUNK = 65536
# Only a chunked request for a handler class needs replay storage. Keep small requests in
# memory and allow up to the larger request size supported by Vercel's Python runtime.
HANDLER_MEMORY_LIMIT = 1024 * 1024
HANDLER_BODY_LIMIT = 20 * 1024 * 1024
# The size bound alone cannot limit the work held by slow or empty uploads. Bound only
# the server's pre-handler reads, independently of application and fixed-length requests.
HANDLER_UPLOADS = 16
HANDLER_UPLOAD_SECONDS = 60.0
# A request target's characters (RFC 9112): visible ASCII; anything else is percent-encoded.
TARGET_SAFE = "".join(chr(code) for code in range(0x21, 0x7F))

HERE = os.path.dirname(os.path.abspath(__file__))

# A status line's reason (RFC 9110): tabs, spaces and visible characters, never a line break.
REASON = re.compile(r"[\t\x20-\x7e\x80-\xff]*")
# A WSGI status (PEP 3333): a three-digit code, then a space and its reason.
WSGI_STATUS = re.compile(r"([1-9][0-9]{2})(?: (.*))?", re.DOTALL)


def address(url: urllib.parse.SplitResult) -> tuple[str, int]:
    """The host and port a public URL names, its scheme's port where it names none."""
    scheme = url.scheme or "http"
    try:
        port = url.port
    except ValueError:
        port = None
    return url.hostname or "localhost", port or (443 if scheme == "https" else 80)


def public_url(raw: str) -> urllib.parse.SplitResult | None:
    """A function's public URL, as the host sends it: http or https, without credentials or a fragment."""
    try:
        url = urllib.parse.urlsplit(raw)
        url.port  # noqa: B018 - raises for a port that is no number
    except ValueError:
        return None
    if url.scheme not in ("http", "https") or not url.hostname:
        return None
    if url.username is not None or url.password is not None or "#" in raw:
        return None
    return url


def checked_headers(headers: Iterable[tuple[str, str]]) -> list[tuple[str, str]]:
    """An application's response headers, refused whole if one would break the response's framing."""
    checked = list(headers)
    for name, value in checked:
        if not name or any(character in name for character in "\r\n\0: \t") or any(
            character in value for character in "\r\n\0"
        ):
            raise ValueError(f"a response header has a line break or an invalid name: {name!r}")
        try:
            name.encode("latin-1")
            value.encode("latin-1")
        except UnicodeEncodeError:
            # PEP 3333 and the standard library write headers as Latin-1, and fail midway otherwise.
            raise ValueError(f"a response header has a character Latin-1 lacks: {name!r}") from None
    return checked


def checked_status(code: Any, reason: Any) -> None:
    """A response's status, refused if it would not be one status line of a three-digit code."""
    if isinstance(code, bool) or not isinstance(code, int) or not 100 <= code <= 999:
        raise ValueError(f"a response status is not a three-digit code: {code!r}")
    if reason is not None and REASON.fullmatch(str(reason)) is None:
        raise ValueError(f"a response reason has a line break or a control character: {reason!r}")


def wsgi_status(status: Any) -> tuple[int, str]:
    """A WSGI application's status, as its code and its reason."""
    matched = WSGI_STATUS.fullmatch(status) if isinstance(status, str) else None
    if matched is None:
        raise ValueError(f"a WSGI status is not a code and a reason: {status!r}")
    return int(matched[1]), matched[2] or ""


def log(message: str) -> None:
    sys.stderr.write(f"upwind python: {message}\n")
    sys.stderr.flush()


def module_name(file: str) -> str:
    """The name a function's module is imported as, as Vercel names it: `api/x.py` is `api.x`.

    Where a directory's or the file's own name has a dot (`api/charts.daily.py`), Vercel's name
    (`api.charts.daily`) could be another module's (`api/charts/daily.py`). The module keeps the
    package that name puts it in (`api.charts`), so that its relative imports resolve as they do on
    Vercel, under a name of its own: its path, with `%` and `.` percent-encoded
    (`api.charts.api/charts%2Edaily`). A name with a slash is no other module's, and is loaded from
    its file alone (`importable`)."""
    path = file.replace("\\", "/")
    stem = path[: -len(".py")] if path.endswith(".py") else path
    dotted = stem[: -len("/__init__")] if stem.endswith("/__init__") else stem
    if "." not in dotted:
        return dotted.replace("/", ".")
    parent = dotted.replace("/", ".").rpartition(".")[0]
    own = stem.replace("%", "%25").replace(".", "%2E")
    return f"{parent}.{own}" if parent else own


def importable(name: str) -> bool:
    """Whether a function's module name can be imported, as `module_name` gives it."""
    return "/" not in name


class EntryFinder(importlib.abc.MetaPathFinder):
    """Finds each function's module, by the name it is imported as, at its file: one module for a
    file, whichever function or import loads it first, under the import system's locks."""

    def __init__(self, files: dict[str, str]) -> None:
        self.files = files

    def find_spec(
        self, fullname: str, path: Sequence[str] | None = None, target: ModuleType | None = None
    ) -> importlib.machinery.ModuleSpec | None:
        file = self.files.get(fullname)
        return None if file is None else importlib.util.spec_from_file_location(fullname, file)


def same_file(module: ModuleType, path: str) -> bool:
    file = getattr(module, "__file__", None)
    return isinstance(file, str) and os.path.realpath(file) == os.path.realpath(path)


def package_importable(name: str) -> bool:
    """Whether the package a function's module is in can be imported by its name: not when an
    installed package or another function's module takes it (`api/x.py` beside `api/x/y.py`)."""
    parent = name.rpartition(".")[0]
    if not parent:
        return True
    try:
        spec = importlib.util.find_spec(parent)
    except (ImportError, ValueError):
        return False
    return spec is not None and spec.submodule_search_locations is not None


def import_entry(name: str, path: str) -> ModuleType:
    """A function's module: imported as any module is (`EntryFinder`), so that a function that
    imports another's module first shares it, or else from its file alone, as Vercel loads it."""
    if importable(name) and package_importable(name):
        return importlib.import_module(name)
    existing = sys.modules.get(name)
    if existing is not None and same_file(existing, path):
        return existing
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ImportError(f"no loader for {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    try:
        spec.loader.exec_module(module)
    except BaseException:
        sys.modules.pop(name, None)
        raise
    return module


class EntryError(Exception):
    """A function that cannot answer: its module failed to import, or defines no entry."""


class Entry:
    """A function: its file, and what its module defines, imported on its first request."""

    def __init__(self, root: str, file: str) -> None:
        self.root = root
        self.file = file
        self.lock = threading.Lock()
        self.loaded: tuple[str, Any] | None = None

    def load(self) -> tuple[str, Any]:
        # A failure is not kept: as on Vercel, where a function that fails to start starts afresh
        # on its next request, the next request imports the module again.
        with self.lock:
            if self.loaded is None:
                try:
                    self.loaded = self._import()
                except EntryError:
                    raise
                except BaseException:
                    raise EntryError(
                        f'could not import "{self.file}":\n{traceback.format_exc()}'
                    ) from None
            return self.loaded

    def _import(self) -> tuple[str, Any]:
        module = import_entry(module_name(self.file), os.path.join(self.root, self.file))
        for variable in ENTRY_NAMES:
            if hasattr(module, variable):
                value = getattr(module, variable)
                return interface(self.file, variable, value)
        raise EntryError(
            f'"{self.file}" defines no top-level "app", "application" or "handler"'
        )


def positional_parameters(value: Any) -> int | None:
    try:
        signature = inspect.signature(value)
    except (TypeError, ValueError):
        return None
    return sum(
        1
        for parameter in signature.parameters.values()
        if parameter.default is inspect.Parameter.empty
        and parameter.kind
        in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)
    )


def interface(file: str, variable: str, value: Any) -> tuple[str, Any]:
    """What a module's entry is served as: `handler` (a request handler class), WSGI or ASGI."""
    if (
        variable == "handler"
        and isinstance(value, type)
        and issubclass(value, http.server.BaseHTTPRequestHandler)
    ):
        return "handler", served_handler(value)
    asgi = getattr(value, "asgi", None)
    if asgi is not None and callable(asgi):
        return "asgi", asgi
    coroutine = inspect.iscoroutinefunction(value) or (
        callable(value) and inspect.iscoroutinefunction(getattr(value, "__call__", None))
    )
    count = positional_parameters(value)
    if coroutine and count == 3:
        return "asgi", value
    if count == 2:
        return "wsgi", value
    raise EntryError(
        f'"{file}" defines "{variable}", which is neither a request handler class, '
        "a WSGI application (environ, start_response) nor an ASGI one (scope, receive, send)"
    )


def served_handler(cls: type[http.server.BaseHTTPRequestHandler]) -> type[http.server.BaseHTTPRequestHandler]:
    """A request handler class as the server runs it, a subclass as Vercel's runtime runs it: its
    own `__init__`, `setup`, `handle` and `finish`, for one request on its connection. A status
    line or a header the server refuses is refused before it is buffered, and an
    `Expect: 100-continue` the server has answered is not answered again. A timeout in its
    `do_<METHOD>`, which the standard library's server takes for the request's end, is kept: it is a
    failure as any other (`Request.run_handler`)."""

    class Served(cls):  # type: ignore[valid-type,misc]
        def send_response_only(self, code: int, message: str | None = None) -> None:
            # `send_response` and `send_error` write their status line through it.
            checked_status(code, message)
            super().send_response_only(code, message)

        def send_header(self, keyword: str, value: str) -> None:
            checked_headers([(str(keyword), str(value))])
            super().send_header(keyword, value)

        def handle_expect_100(self) -> bool:
            return True

        def parse_request(self) -> bool:
            if not super().parse_request():
                return False
            name = f"do_{self.command}"
            method = getattr(self, name, None)
            if method is not None:

                def timed(*args: Any, **kwargs: Any) -> Any:
                    try:
                        return method(*args, **kwargs)
                    except TimeoutError as error:
                        self._upwind_timed_out = error
                        raise

                # Among the instance's own attributes, where the standard library's server finds it
                # first, rather than through the class's `__setattr__` or a property: one with no
                # setter still answers as it would. A method a property gives stays as it is.
                vars(self)[name] = timed
            return True

        def handle_one_request(self) -> None:
            super().handle_one_request()
            # One request per connection: what follows its body is no other request.
            self.close_connection = True

    Served.__name__ = cls.__name__
    Served.__qualname__ = cls.__qualname__
    Served.__module__ = cls.__module__
    return Served


def cut_short() -> ConnectionResetError:
    """What a read of a body raises when the connection ends before the body does: what it raises
    when the client resets the connection, which an application that handles one handles too."""
    return ConnectionResetError(
        errno.ECONNRESET, "the client closed the connection before it had sent the whole body"
    )


class Body(io.RawIOBase):
    """A request's body, read off the connection as its framing says: a length, or chunks. One that
    ends sooner is not whole (RFC 9112, section 8), and a read there fails: an application that saw
    an end would take the part that came for all of it."""

    def __init__(self, stream: Any, length: int | None, chunked: bool) -> None:
        super().__init__()
        self.stream = stream
        self.remaining = length
        self.chunked = chunked
        self.chunk_left = 0
        self.done = not chunked and (length is None or length == 0)
        # The error a read of it failed with (`_off_connection`).
        self.failed: Exception | None = None

    def readable(self) -> bool:
        return True

    def _off_connection(self, read: Callable[..., Any], *args: Any) -> Any:
        """Reads off the connection, and keeps the error that ends the body before its end: it is the
        client's failure, and no other error is (`Request.serve`)."""
        try:
            return read(*args)
        except Exception as error:
            self.failed = error
            raise

    def _line(self, limit: int = CHUNK) -> bytes:
        """A line of the chunks' framing, the connection's end told from a line that is too long."""
        line = self.stream.readline(limit)
        if len(line) < limit and not line.endswith(b"\n"):
            raise cut_short()
        return line

    def _next_chunk(self) -> None:
        line = self._line()
        size = line.split(b";", 1)[0].strip()
        if not line.endswith(b"\r\n") or not re.fullmatch(rb"[0-9a-fA-F]+", size):
            raise ValueError("invalid chunk size")
        self.chunk_left = int(size, 16)
        if self.chunk_left == 0:
            # The trailer, if any, up to the blank line that ends it.
            while True:
                trailer = self._line()
                if not trailer.endswith(b"\r\n"):
                    raise ValueError("incomplete chunk trailer")
                if trailer == b"\r\n":
                    break
            self.done = True

    def copy_chunks(self, replay: tempfile.SpooledTemporaryFile[bytes], limit: int) -> bool:
        """Copy a chunked body, refusing a chunk that would exceed the limit before reading it."""
        while not self.done:
            self._off_connection(self._next_chunk)
            if self.chunk_left > limit - replay.tell():
                return False
            while self.chunk_left:
                replay.write(self.read(min(CHUNK, self.chunk_left)))
        return True

    def readinto(self, buffer: Any) -> int:
        if self.done or len(buffer) == 0:
            return 0
        return self._off_connection(self._read, buffer)

    def _read(self, buffer: Any) -> int:
        if self.chunked:
            if self.chunk_left == 0:
                self._next_chunk()
                if self.done:
                    return 0
            want = min(len(buffer), self.chunk_left)
        else:
            assert self.remaining is not None
            want = min(len(buffer), self.remaining)
        # What has come, up to `want`: a reader that wants more (a WSGI application's `read(n)`, a
        # request handler class's) reads again, and an ASGI application gets what the client has
        # sent so far rather than wait for a whole chunk of a slow upload.
        data = self.stream.read1(want)
        if not data:
            raise cut_short()
        size = len(data)
        buffer[:size] = data
        if self.chunked:
            self.chunk_left -= size
            if self.chunk_left == 0 and self._line(2) != b"\r\n":
                raise ValueError("missing chunk terminator")
        else:
            assert self.remaining is not None
            self.remaining -= size
            if self.remaining == 0:
                self.done = True
        return size


class ChunkedUpload(Body):
    """An upload the app Function put in chunks itself (`x-upwind-python-body`), inside the ones it
    is sent in: a Worker ends a request with HTTP's last chunk even where the client broke the upload
    off, so the Function's own last chunk is the one that says the upload is whole."""

    def __init__(self, sent: Body) -> None:
        super().__init__(io.BufferedReader(sent), None, True)

    def _next_chunk(self) -> None:
        super()._next_chunk()
        if self.done:
            # The request itself is read to its end too, as a connection closed before that is reset.
            # One that does not come to its end takes nothing from the upload, which has.
            with contextlib.suppress(OSError, ValueError):
                self.stream.read(1)


HandlerBody = Body | tempfile.SpooledTemporaryFile[bytes]


class Replayed(io.RawIOBase):
    """A request as a request handler class reads it: its request line and headers, then its body."""

    def __init__(self, head: bytes, body: HandlerBody) -> None:
        self.head = memoryview(head)
        self.body = body

    def readable(self) -> bool:
        return True

    def readinto(self, buffer: Any) -> int:
        if len(self.head) == 0:
            return self.body.readinto(buffer)
        count = min(len(buffer), len(self.head))
        buffer[:count] = self.head[:count]
        self.head = self.head[count:]
        return count


class Sent(io.RawIOBase):
    """What a request handler class writes, as its connection's file (`wbufsize`)."""

    def __init__(self, send: Callable[[bytes], None]) -> None:
        self.send = send

    def writable(self) -> bool:
        return True

    def write(self, data: Any) -> int:
        with memoryview(data) as view:
            self.send(view.tobytes())
            return view.nbytes


class Writer(io.BufferedIOBase):
    """A connection's file for writes, unbuffered (`wbufsize`): `write` returns once all of it is
    sent, a `send` at a time, so that the socket's timeout bounds each wait for room to write, as it
    bounds each read, and not the whole write (`sendall` counts it so). A write that failed is
    kept, as the end of the connection depends on it (`Request.finish`)."""

    def __init__(self, connection: socket.socket) -> None:
        self.connection = connection
        self.failed = False

    def writable(self) -> bool:
        return True

    def write(self, data: Any) -> int:
        view = memoryview(data).cast("B")
        length = view.nbytes
        try:
            while view:
                view = view[self.connection.send(view) :]
        except BaseException:
            self.failed = True
            raise
        return length

    def fileno(self) -> int:
        return self.connection.fileno()


class HandlerConnection:
    """The connection as a request handler class sees it: the request, for its `setup` and `handle`
    to read again, and what it writes, sent on the connection. Anything else is the socket's."""

    def __init__(self, connection: socket.socket, head: bytes, body: HandlerBody, send: Callable[[bytes], None]) -> None:
        self.connection = connection
        self.reader = io.BufferedReader(Replayed(head, body))
        self.send = send

    def makefile(self, mode: str = "r", buffering: int | None = None, **_: Any) -> Any:
        if "r" in mode:
            return self.reader
        raw = Sent(self.send)
        if buffering == 0:
            return raw
        return io.BufferedWriter(raw, buffering if buffering and buffering > 0 else io.DEFAULT_BUFFER_SIZE)

    def sendall(self, data: Any) -> None:
        self.send(bytes(data))

    def __getattr__(self, name: str) -> Any:
        return getattr(self.connection, name)


async def call(app: Callable[..., Any], scope: dict[str, Any], receive: Any, send: Any) -> BaseException | None:
    """Calls an ASGI application, and answers the error it failed with rather than raise it: asyncio
    lets an exit (`sys.exit`, as `argparse` calls it, or an interrupt) out of the event loop, which
    ends the loop for every ASGI function."""
    try:
        await app(scope, receive, send)
    except BaseException as error:  # noqa: BLE001 - the caller's to raise, or to log
        return error
    return None


def failure(error: BaseException) -> str:
    """An error as Python prints it, from where it was raised."""
    return "".join(traceback.format_exception(error))


def log_ended(task: asyncio.Task[BaseException | None]) -> None:
    """Logs why a lifespan that had started failed, whenever it does: at once, or as it ends."""
    error = None if task.cancelled() else task.result()
    if error is not None and not isinstance(error, asyncio.CancelledError):
        log(f"an ASGI lifespan failed:\n{failure(error)}")


class Lifespans:
    """The event loop ASGI applications run on, and the lifespan each has been started with."""

    def __init__(self) -> None:
        self.loop = asyncio.new_event_loop()
        self.closing = False
        self.thread = threading.Thread(target=self._serve, name="asgi", daemon=True)
        self.thread.start()
        self.lock = threading.Lock()
        self.started: dict[int, Any] = {}
        self.starting: dict[int, concurrent.futures.Future[Any]] = {}

    def _serve(self) -> None:
        """Runs the loop until `close`. An exit raised in a task or a callback an application left on
        it ends the loop as asyncio runs it, and so does an application that stops it: every other
        ASGI function runs on it too, so it goes on from there."""
        while not self.closing:
            try:
                self.loop.run_forever()
            except (SystemExit, KeyboardInterrupt) as error:
                log(f"an exit on the event loop of the ASGI functions, which goes on:\n{failure(error)}")

    def close(self) -> None:
        self.closing = True
        self.loop.call_soon_threadsafe(self.loop.stop)

    def run(self, coroutine: Any, timeout: float | None = None) -> Any:
        return asyncio.run_coroutine_threadsafe(coroutine, self.loop).result(timeout)

    def start(self, app: Any) -> None:
        """Starts an application's lifespan once, however many of its requests wait for it."""
        key = id(app)
        with self.lock:
            if key in self.started:
                return
            future = self.starting.get(key)
            if future is None:
                future = asyncio.run_coroutine_threadsafe(self._startup(app), self.loop)
                self.starting[key] = future
        # Waited for outside the lock: one application's startup holds up no other's requests.
        try:
            started = future.result()
        except BaseException:
            with self.lock:
                if self.starting.get(key) is future:
                    del self.starting[key]
            raise
        with self.lock:
            if self.starting.get(key) is future:
                del self.starting[key]
                self.started[key] = started

    async def _startup(self, app: Any) -> Any:
        received: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        sent: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        await received.put({"type": "lifespan.startup"})

        async def receive() -> dict[str, Any]:
            return await received.get()

        async def send(message: dict[str, Any]) -> None:
            await sent.put(message)

        scope = {"type": "lifespan", "asgi": {"version": "3.0", "spec_version": "2.0"}, "state": {}}
        task = self.loop.create_task(call(app, scope, receive, send))
        waiting = self.loop.create_task(sent.get())
        done, _ = await asyncio.wait({task, waiting}, return_when=asyncio.FIRST_COMPLETED)
        if waiting not in done:
            waiting.cancel()
            error = task.result()
            if error is not None and not isinstance(error, Exception):
                # An exit is no answer to the lifespan: the application says that it cannot run.
                raise EntryError(f"the ASGI lifespan exited while it started:\n{failure(error)}")
            # The application returned or raised without answering: it has no lifespan.
            if error is not None:
                log(f"an ASGI application does not support the lifespan: {error!r}")
            return None
        message = waiting.result()
        if message["type"] == "lifespan.startup.failed":
            # It is not kept, so nothing would end it: the next request starts the lifespan anew.
            task.cancel()
            raise EntryError(f"the ASGI lifespan failed to start: {message.get('message', '')}")
        task.add_done_callback(log_ended)
        return (task, received, sent, scope["state"])

    def shutdown(self, timeout: float = LIFESPAN_SHUTDOWN_SECONDS) -> None:
        """Ends every lifespan at once, so that one slow to end holds up no other's end, nor the
        server's stop past `timeout`: one still ending then is cancelled."""
        with self.lock:
            started = [value for value in self.started.values() if value is not None]
            self.started.clear()
        if started:
            try:
                # The loop keeps the time itself, unless an application's own call holds it up.
                self.run(self._shutdown_all(started, timeout), timeout + 1)
            except TimeoutError:
                log(f"the event loop of the ASGI functions was held up for {timeout + 1:g} seconds")

    async def _shutdown_all(self, started: list[Any], timeout: float) -> None:
        ending = {
            self.loop.create_task(self._shutdown(task, received, sent)): task
            for task, received, sent, _ in started
        }
        done, pending = await asyncio.wait(ending, timeout=timeout)
        for each in done:
            if not each.cancelled() and each.exception() is not None:
                log(f"an ASGI lifespan failed to end: {each.exception()!r}")
        for each in pending:
            log(f"an ASGI lifespan did not end within {timeout:g} seconds")
            each.cancel()
            ending[each].cancel()

    async def _shutdown(self, task: Any, received: Any, sent: Any) -> None:
        await received.put({"type": "lifespan.shutdown"})
        waiting = self.loop.create_task(sent.get())
        await asyncio.wait({task, waiting}, return_when=asyncio.FIRST_COMPLETED)
        if waiting.cancel():
            return
        message = waiting.result()
        # One that raises its failure too, as Starlette does, has it logged from there (`log_ended`).
        raised = task.done() and task.result() is not None
        if message["type"] == "lifespan.shutdown.failed" and not raised:
            log(f"an ASGI lifespan failed to end: {message.get('message', '')}")

    def state(self, app: Any) -> dict[str, Any]:
        started = self.started.get(id(app))
        return dict(started[3]) if started else {}


Job = tuple[asyncio.Future[Any], Callable[..., Any], tuple[Any, ...]]
# The name of a thread that reads an ASGI request's body.
BODY_THREAD = "asgi-body"


class RequestIO:
    """An ASGI request's blocking I/O, kept to the request, as a thread per connection keeps
    WSGI's: its connection's thread writes the response while the application waits, and a thread
    of the request's own, started once the request has a body to read, reads it. A client that
    sends or reads slowly holds its own request and no other's, and a read that waits for the
    client holds up no write: an application can answer before the body has come."""

    def __init__(self, loop: asyncio.AbstractEventLoop, body: Body) -> None:
        self.loop = loop
        self.body = body
        self.writes: queue.SimpleQueue[Job | None] = queue.SimpleQueue()
        self.reads: queue.SimpleQueue[Job | None] | None = None
        self.reader: threading.Thread | None = None

    def read(self, size: int) -> asyncio.Future[bytes]:
        """A read of the body, done on the request's reading thread, which the first read of a body
        not yet done starts. A read nobody will take may be cancelled (`drop`)."""
        if self.reads is None:
            if self.body.done:
                future: asyncio.Future[bytes] = self.loop.create_future()
                future.set_result(b"")
                return future
            self.reads = queue.SimpleQueue()
            self.reader = threading.Thread(target=self.run, args=(self.reads,), name=BODY_THREAD, daemon=True)
            self.reader.start()
        return self.submit(self.reads, self.body.read, size)

    def write(self, function: Callable[..., Any], *args: Any) -> asyncio.Future[Any]:
        return self.submit(self.writes, function, *args)

    def submit(
        self, jobs: queue.SimpleQueue[Job | None], function: Callable[..., Any], *args: Any
    ) -> asyncio.Future[Any]:
        future = self.loop.create_future()
        jobs.put((future, function, args))
        return future

    def serve(self, done: concurrent.futures.Future[Any]) -> None:
        """Writes the response until the application has returned."""
        done.add_done_callback(lambda _: self.writes.put(None))
        self.run(self.writes)

    def end_reads(self, connection: socket.socket, patience: float) -> None:
        """Ends the reads once the application has returned. One it gave up on, still waiting for the
        client, has `patience` seconds to get what comes next, and then ends as if the client had
        closed the connection."""
        if self.reads is None or self.reader is None:
            return
        self.reads.put(None)
        if self.body.done:
            return
        self.reader.join(patience)
        if self.reader.is_alive():
            with contextlib.suppress(OSError):
                connection.shutdown(socket.SHUT_RD)

    def run(self, jobs: queue.SimpleQueue[Job | None]) -> None:
        while (job := jobs.get()) is not None:
            future, function, args = job
            try:
                result = function(*args)
            except BaseException as error:  # noqa: BLE001 - the application's to handle
                self.loop.call_soon_threadsafe(settle, future, None, error)
            else:
                self.loop.call_soon_threadsafe(settle, future, result, None)


def drop(future: asyncio.Future[Any]) -> None:
    """Gives up a future nobody takes: one not done is cancelled, so that its end is not
    delivered, and one that has failed has its error taken, so that it is not logged as lost."""
    if not future.cancel() and not future.cancelled():
        future.exception()


def settle(future: asyncio.Future[Any], result: Any, error: BaseException | None) -> None:
    if future.cancelled():
        return
    if error is None:
        future.set_result(result)
    else:
        future.set_exception(error)


class Request(http.server.BaseHTTPRequestHandler):
    """One connection: the host's control requests, or a request for a function."""

    protocol_version = "HTTP/1.1"
    # The socket's timeout (`StreamRequestHandler.setup`): a read, or a send (`Writer`), that waits
    # longer fails, and a function waiting on it sees the error. Only waiting on the client counts,
    # not the time a function takes.
    timeout = IDLE_SECONDS
    server: Server
    wfile: Writer
    # Whether the function's response has been written to its end (`finish`).
    ended = False
    # The body as the function was given it (`body`), and an ASGI request's own threads.
    received: Body | None = None
    worker: RequestIO | None = None

    def setup(self) -> None:
        super().setup()
        self.wfile = Writer(self.connection)

    def finish(self) -> None:
        cut_short = getattr(self, "_headers_sent", False) and (not self.ended or self.wfile.failed)
        if cut_short or self.wfile.failed or self.read_whole():
            if self.worker is not None:
                self.worker.end_reads(self.connection, 0)
        else:
            self.linger()
        super().finish()
        if cut_short:
            # A response cut short ends with the connection reset, not closed: a close ends a
            # response without a length, and the client would take what came for all of it.
            with contextlib.suppress(OSError):
                self.connection.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
                self.connection.close()

    def read_whole(self) -> bool:
        """Whether nothing of the request's body is left to read: most often it has none, or its
        function has read it. One the client cut short has nothing more to come either."""
        body = self.received
        if body is None:
            # Answered without its function: refused, or a control request.
            if getattr(self, "headers", None) is None:
                return True
            try:
                body = self.body()
            except ValueError:
                return True
        return body.done or body.failed is not None

    def linger(self) -> None:
        """Ends the response, then reads what the client still sends of a body the function left
        unread, before the connection closes (RFC 9112, section 9.6). A connection closed with data
        unread is reset, and a client still sending its body can lose the answer to the reset. The
        client that has the answer closes the connection, or its body ends; the limits are for one
        that does neither."""
        assert self.received is not None
        until = time.monotonic() + LINGER_SECONDS
        left = LINGER_BYTES
        buffer = bytearray(CHUNK)
        with contextlib.suppress(OSError, ValueError):
            self.connection.shutdown(socket.SHUT_WR)
            if self.worker is not None:
                self.worker.end_reads(self.connection, LINGER_IDLE_SECONDS)
            self.connection.settimeout(LINGER_IDLE_SECONDS)
            while left > 0 and time.monotonic() < until and (count := self.received.readinto(buffer)):
                left -= count

    def handle(self) -> None:
        # One request per connection, whatever the request asks.
        self.close_connection = True
        self.handle_one_request()

    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002 - the base's name
        pass

    def send_response_only(self, code: int, message: str | None = None) -> None:
        # Checked before it is buffered, so that a refusal can still answer 500.
        checked_status(code, message)
        super().send_response_only(code, message)

    def __getattr__(self, name: str) -> Any:
        if name.startswith("do_"):
            return self.dispatch
        raise AttributeError(name)

    def dispatch(self) -> None:
        token = self.headers.get(CONTROL_TOKEN_HEADER, "").encode()
        if not hmac.compare_digest(token, self.server.token.encode()):
            self.answer(403, b"Forbidden\n")
            return
        raw = self.headers.get(REQUEST_URL_HEADER)
        if raw is None:
            self.control()
            return
        url = public_url(raw)
        if url is None:
            self.answer(400, b"Bad Request\n")
            return
        if not self.server.begin():
            self.answer(503, b"Service Unavailable\n")
            return
        try:
            self.serve(url)
        finally:
            self.server.end()

    def answer(self, status: int, body: bytes, kind: str = "text/plain; charset=utf-8") -> None:
        self.send_response(status)
        self.send_header("content-type", kind)
        self.send_header("content-length", str(len(body)))
        self.send_header("connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def json(self, status: int, value: dict[str, Any]) -> None:
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("cache-control", "no-store")
        self.send_header("content-length", str(len(body)))
        self.send_header("connection", "close")
        self.end_headers()
        self.wfile.write(body)

    def control(self) -> None:
        if self.command == "GET" and self.path == "/__upwind/ready":
            self.json(200, {"v": 1, "ready": True})
        elif self.command == "GET" and self.path == "/__upwind/tasks":
            self.json(200, {"v": 1, **self.server.snapshot()})
        elif self.command == "POST" and self.path == "/__upwind/drain":
            idle = self.server.idle(DRAIN_SECONDS)
            self.json(200 if idle else 503, {"v": 1, "drained": idle, **self.server.snapshot()})
        else:
            self.answer(404, b"Not Found\n")

    def public_headers(self, url: urllib.parse.SplitResult) -> list[tuple[str, str]]:
        headers = []
        for name, value in self.headers.items():
            lower = name.lower()
            if lower.startswith(RESERVED_HEADER_PREFIX) or lower == "host":
                continue
            headers.append((name, value))
        headers.insert(0, ("host", url.netloc))
        return headers

    def visitor(self) -> tuple[str, int] | None:
        """Who asks, as the host tells it. The connection is the host's own, and its address, an
        internal one, would make every visitor pass for a trusted machine. The port is not told, and
        0 stands for it, as uvicorn has it behind a proxy. Nothing where the host does not know the
        address, as behind a proxy in front of its Node.js server."""
        host = self.headers.get("x-forwarded-for")
        return (host, 0) if host else None

    def body(self) -> Body:
        encoding = self.headers.get("transfer-encoding", "").lower()
        chunked = "chunked" in encoding
        length = self.headers.get("content-length")
        body = Body(self.rfile, None if chunked or length is None else int(length), chunked)
        if chunked and self.headers.get(BODY_HEADER) == "chunked":
            body = ChunkedUpload(body)
        self.received = body
        return body

    def serve(self, url: urllib.parse.SplitResult) -> None:
        try:
            name = urllib.parse.unquote(self.headers.get(ENTRY_HEADER, ""), errors="strict")
        except UnicodeDecodeError:
            name = ""
        entry = self.server.entries.get(name)
        if entry is None:
            self.answer(404, b"Not Found\n")
            return
        try:
            kind, value = entry.load()
            if kind == "handler":
                self.serve_handler(value, url)
            elif kind == "wsgi":
                self.serve_wsgi(value, url)
            else:
                self.server.lifespans.start(value)
                self.serve_asgi(value, url)
        except BaseException as error:  # noqa: BLE001 - an application's failure, an exit too, is the response's
            status, reason = self.failed(entry, error)
            if not getattr(self, "_headers_sent", False):
                with contextlib.suppress(OSError):
                    self.answer(status, reason)
        finally:
            try:
                self.wfile.flush()
            except OSError:
                pass

    def failed(self, entry: Entry, error: BaseException) -> tuple[int, bytes]:
        """Logs why a request failed, and gives what its client is told."""
        lost = None if self.received is None else self.received.failed
        if isinstance(error, EntryError):
            log(str(error))
        elif lost is not None and error is lost:
            # The client's failure, which the function let pass, or was told of and stopped for.
            log(f'"{entry.file}" could not read its request to the end: {error}')
        else:
            log(f'"{entry.file}" failed:\n{failure(error)}')
        if lost is None:
            return 500, b"Internal Server Error\n"
        # The client's too where the function raises an error of its own for it, as Starlette does.
        return (408, b"Request Timeout\n") if isinstance(lost, TimeoutError) else (400, b"Bad Request\n")

    def serve_handler(self, cls: type[http.server.BaseHTTPRequestHandler], url: Any) -> None:
        headers = self.public_headers(url)
        encodings = self.headers.get_all("transfer-encoding", [])
        if not encodings:
            self.run_handler(cls, url, headers, self.body())
            return

        # BaseHTTPRequestHandler leaves framing to the application. Body strips the chunks,
        # so give the application their decoded length, including zero for an empty upload.
        if len(encodings) != 1 or encodings[0].strip().lower() != "chunked":
            self.answer(400, b"Bad Request\n")
            return
        with tempfile.SpooledTemporaryFile(max_size=HANDLER_MEMORY_LIMIT) as replay:
            if not self.receive_chunks(replay):
                return
            headers = [
                (name, value) for name, value in headers
                if name.lower() not in ("transfer-encoding", "trailer", "content-length")
            ]
            headers.append(("Content-Length", str(replay.tell())))
            replay.seek(0)
            self.run_handler(cls, url, headers, replay)

    def receive_chunks(self, replay: tempfile.SpooledTemporaryFile[bytes]) -> bool:
        deadline = self.server.begin_upload(self.connection)
        if deadline is None:
            self.answer(503, b"Service Unavailable\n")
            return False
        try:
            fits = self.body().copy_chunks(replay, HANDLER_BODY_LIMIT)
        except (OSError, ValueError):
            # Shutdown of the read side at the deadline also looks like a client that has gone.
            if time.monotonic() < deadline:
                raise
            fits = False
        finally:
            self.server.end_upload(self.connection)
        if time.monotonic() >= deadline:
            self.answer(408, b"Request Timeout\n")
        elif not fits:
            self.answer(413, b"Content Too Large\n")
        else:
            return True
        return False

    def run_handler(
        self, cls: type[http.server.BaseHTTPRequestHandler], url: Any, headers: list[tuple[str, str]], body: HandlerBody
    ) -> None:
        # The application's own class answers on this connection, reading the request as the
        # client sent it, with the public URL: an instance of its own, with its own buffers, so
        # that what it buffers and fails before writing does not go out with the 500.
        target = urllib.parse.urlunsplit(("", "", url.path or "/", url.query, ""))
        lines = [f"{self.command} {urllib.parse.quote(target, safe=TARGET_SAFE)} HTTP/1.1"]
        lines.extend(f"{name}: {value}" for name, value in headers)
        head = ("\r\n".join(lines) + "\r\n\r\n").encode("latin-1")

        def send(data: bytes) -> None:
            # Only what the class writes starts the response: a failure before that answers 500.
            if data:
                self._headers_sent = True
            self.wfile.write(data)

        visitor = self.visitor() or ("", 0)
        handler = cls(HandlerConnection(self.connection, head, body, send), visitor, self.server)  # type: ignore[arg-type]
        # The standard library's server takes a timeout without raising it: one in what the class
        # waits on itself, another service say, or in a read of the body the client withholds.
        timed_out = getattr(handler, "_upwind_timed_out", None)
        if timed_out is not None:
            raise timed_out
        # What the class wrote is its response, but one whose write failed is cut short (`finish`).
        self.ended = True

    def environ(self, url: Any) -> dict[str, Any]:
        path = urllib.parse.unquote(url.path or "/", encoding="latin-1")
        host, port = address(url)
        scheme = url.scheme or "http"
        visitor = self.visitor()
        environ: dict[str, Any] = {
            "REQUEST_METHOD": self.command,
            "SCRIPT_NAME": "",
            "PATH_INFO": path,
            "QUERY_STRING": url.query,
            "SERVER_NAME": host,
            "SERVER_PORT": str(port),
            "SERVER_PROTOCOL": self.request_version,
            "REMOTE_ADDR": visitor[0] if visitor else "",
            "wsgi.version": (1, 0),
            "wsgi.url_scheme": scheme,
            "wsgi.input": io.BufferedReader(self.body()),
            # The input ends where the request's framing does, a length or the last chunk, so a
            # framework may read a chunked body to its end without a `CONTENT_LENGTH`.
            "wsgi.input_terminated": True,
            "wsgi.errors": sys.stderr,
            "wsgi.multithread": True,
            "wsgi.multiprocess": False,
            "wsgi.run_once": False,
        }
        for name, value in self.public_headers(url):
            if "_" in name:
                # An environ has one name for `X-Forwarded-For` and `X_Forwarded_For`, so a visitor's
                # own header would be read as the one it imitates: a host's, or the length or the type
                # of the body. Left out, as gunicorn, waitress and Django's own server leave it out.
                continue
            key = name.upper().replace("-", "_")
            if key == "CONTENT_TYPE":
                environ["CONTENT_TYPE"] = value
            elif key == "CONTENT_LENGTH":
                environ["CONTENT_LENGTH"] = value
            elif key == "TRANSFER_ENCODING":
                continue
            else:
                key = f"HTTP_{key}"
                environ[key] = f"{environ[key]},{value}" if key in environ else value
        return environ

    def start(self, status: int, reason: str, headers: Iterable[tuple[str, str]]) -> None:
        # Checked before anything is buffered, so that a refusal can still answer 500.
        checked = checked_headers(headers)
        self.send_response(status, reason or None)
        for name, value in checked:
            if name.lower() in ("connection", "transfer-encoding"):
                continue
            self.send_header(name, value)
        self.send_header("connection", "close")
        self.end_headers()
        self._headers_sent = True

    def serve_wsgi(self, app: Callable[..., Any], url: Any) -> None:
        state: dict[str, Any] = {}

        def start_response(status: str, headers: list[tuple[str, str]], exc_info: Any = None) -> Callable[[bytes], None]:
            if exc_info is not None and state.get("started"):
                raise exc_info[1].with_traceback(exc_info[2])
            state["status"] = status
            state["headers"] = headers
            return write

        def begin() -> None:
            if not state.get("started"):
                code, reason = wsgi_status(state["status"])
                self.start(code, reason, state["headers"])
                state["started"] = True

        def write(data: bytes) -> None:
            begin()
            if data and self.command != "HEAD":
                self.wfile.write(data)

        result = app(self.environ(url), start_response)
        try:
            for data in result:
                if data:
                    write(data)
            begin()
            self.ended = True
        finally:
            close = getattr(result, "close", None)
            if close is not None:
                close()

    def serve_asgi(self, app: Callable[..., Any], url: Any) -> None:
        body = self.body()
        host, port = address(url)
        scope = {
            "type": "http",
            "asgi": {"version": "3.0", "spec_version": "2.3"},
            "http_version": self.request_version.partition("/")[2] or "1.1",
            "method": self.command,
            "scheme": url.scheme or "http",
            "path": urllib.parse.unquote(url.path or "/"),
            "raw_path": (url.path or "/").encode("latin-1"),
            "query_string": url.query.encode("latin-1"),
            "root_path": "",
            "headers": [
                (name.lower().encode("latin-1"), value.encode("latin-1"))
                for name, value in self.public_headers(url)
            ],
            "client": self.visitor(),
            "server": (host, port),
            "state": self.server.lifespans.state(app),
        }
        loop = self.server.lifespans.loop
        self.worker = worker = RequestIO(loop, body)
        done = asyncio.run_coroutine_threadsafe(self.exchange(app, scope, worker), loop)
        worker.serve(done)
        error = done.result()
        if error is not None:
            raise error

    def watch_close(self, loop: asyncio.AbstractEventLoop, closed: asyncio.Future[None]) -> Callable[[], None]:
        """Resolves `closed` when the client closes the connection, read once the body is: an end of
        the stream there is the client gone, since the host does not end its side before it has
        read the response. Answers how to stop watching."""
        descriptor = self.connection.fileno()

        def readable() -> None:
            try:
                data = self.connection.recv(1, socket.MSG_PEEK | getattr(socket, "MSG_DONTWAIT", 0))
            except BlockingIOError:
                return
            except OSError:
                data = b""
            # Either way there is nothing more to watch for: bytes past the body are not a close.
            loop.remove_reader(descriptor)
            if not data and not closed.done():
                closed.set_result(None)

        loop.add_reader(descriptor, readable)
        return lambda: loop.remove_reader(descriptor)

    async def exchange(
        self, app: Callable[..., Any], scope: dict[str, Any], worker: RequestIO
    ) -> BaseException | None:
        """Serves an ASGI application its request, and answers the error the application failed with,
        for the request's own thread to raise (`call`)."""
        loop = asyncio.get_running_loop()
        # Once the body is read, `receive` says the client is gone when the response has ended or
        # the client has closed the connection, and not before: an application listening for a
        # disconnect while it streams must not hear one early, nor wait for one forever.
        answered = loop.create_future()
        closed = loop.create_future()
        unwatch: Callable[[], None] | None = None
        read = False
        # Why the body did not come to its end, once the application has been told: the client is gone.
        lost: BaseException | None = None
        pending: asyncio.Future[bytes] | None = None
        response: dict[str, Any] = {}

        def finish() -> None:
            if not answered.done():
                answered.set_result(None)

        async def receive() -> dict[str, Any]:
            nonlocal read, lost, unwatch, pending
            while True:
                if answered.done() or lost is not None:
                    # As ASGI has it, after the response: whatever of the body is left unread.
                    return {"type": "http.disconnect"}
                if read:
                    if unwatch is None:
                        unwatch = self.watch_close(loop, closed)
                    await asyncio.wait({answered, closed}, return_when=asyncio.FIRST_COMPLETED)
                    return {"type": "http.disconnect"}
                # A read that an earlier `receive` stopped waiting for (a timeout, a check for a
                # disconnect that does not wait) is this one's, so that what it gets is not lost.
                if pending is None:
                    pending = worker.read(CHUNK)
                reading = pending
                # Waited for even when done (`asyncio.wait` always yields), so that a `receive`
                # cancelled before it began, as Starlette's check for a disconnect is, stops here
                # and leaves the read for the next.
                await asyncio.wait({reading, answered}, return_when=asyncio.FIRST_COMPLETED)
                if answered.done():
                    # The response ended while the read waited: as after the response, the client
                    # is gone, and what the read got is not delivered.
                    return {"type": "http.disconnect"}
                if pending is not reading:
                    # Another `receive` that waited with this one took the read: this one goes on
                    # to the next, so that no part of the body is delivered twice.
                    continue
                pending = None
                lost = reading.exception()
                if lost is not None:
                    # As ASGI has it, for a client that has gone: no message ends a body cut short.
                    return {"type": "http.disconnect"}
                data = reading.result()
                if not data:
                    read = True
                    return {"type": "http.request", "body": b"", "more_body": False}
                return {"type": "http.request", "body": data, "more_body": True}

        async def send(message: dict[str, Any]) -> None:
            kind = message["type"]
            if kind == "http.response.start":
                response["status"] = message["status"]
                response["headers"] = [
                    (bytes(name).decode("latin-1"), bytes(value).decode("latin-1"))
                    for name, value in message.get("headers", [])
                ]
            elif kind == "http.response.body":
                if answered.done() or lost is not None:
                    # Nobody reads it: an application that took the disconnect for the body's end
                    # answers as if it had all of the body.
                    return
                data = message.get("body", b"")
                more = message.get("more_body", False)
                await worker.write(self.write_asgi, response, data, more)
                if not more:
                    finish()

        error = await call(app, scope, receive, send)
        finish()
        if unwatch is not None:
            unwatch()
        if pending is not None:
            # A read nobody takes now: one still waiting ends once the application has
            # returned (`RequestIO.end_reads`), and is not delivered.
            drop(pending)
        if error is None and not getattr(self, "_headers_sent", False):
            # A client that has gone gets nothing, and an application that stopped for it did not fail.
            if lost is not None:
                return lost
            if closed.done():
                return None
            if "status" not in response:
                raise RuntimeError("the ASGI application returned without a response")
            await worker.write(self.write_asgi, response, b"", False)
        return error

    def write_asgi(self, response: dict[str, Any], data: bytes, more: bool) -> None:
        if not getattr(self, "_headers_sent", False):
            self.start(response["status"], "", response["headers"])
        if data and self.command != "HEAD":
            self.wfile.write(data)
        self.wfile.flush()
        if not more:
            self.end_response()

    def end_response(self) -> None:
        """Ends the response once the application has sent all of it, as the connection's end is
        the response's: the client does not wait for what the application does after (a background
        task), which still holds the request until it returns. One whose write failed, which the
        application let pass, is cut short (`finish`)."""
        if self.wfile.failed:
            return
        self.ended = True
        try:
            self.connection.shutdown(socket.SHUT_WR)
        except OSError:
            pass


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    """The functions' server: a thread per connection, counted so that a drain can wait."""

    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = BACKLOG

    def __init__(self, address: tuple[str, int], root: str, entries: dict[str, str], token: str) -> None:
        super().__init__(address, Request, bind_and_activate=False)
        self.root = root
        self.token = token
        # A file is one function, under each pathname it answers (`/api/x`, `/api/x/index`).
        by_file: dict[str, Entry] = {}
        self.entries: dict[str, Entry] = {}
        for name, file in entries.items():
            if file not in by_file:
                by_file[file] = Entry(root, file)
            self.entries[name] = by_file[file]
        names = {module_name(file): os.path.join(root, file) for file in by_file}
        self.finder = EntryFinder({name: path for name, path in names.items() if importable(name)})
        sys.meta_path.insert(0, self.finder)
        self.lifespans = Lifespans()
        self.condition = threading.Condition()
        self.active = 0
        self.draining = False
        self.uploads: dict[socket.socket, float] = {}
        # Last, when `server_close` has all it closes: the standard library calls it where it cannot
        # bind, and it failed on what was not there yet, in place of saying that the port is taken.
        try:
            self.server_bind()
            self.server_activate()
        except BaseException:
            self.server_close()
            raise

    def server_close(self) -> None:
        super().server_close()
        self.lifespans.close()
        if self.finder in sys.meta_path:
            sys.meta_path.remove(self.finder)

    def begin_upload(self, connection: socket.socket) -> float | None:
        with self.condition:
            if len(self.uploads) >= HANDLER_UPLOADS:
                return None
            deadline = time.monotonic() + HANDLER_UPLOAD_SECONDS
            self.uploads[connection] = deadline
            return deadline

    def end_upload(self, connection: socket.socket) -> None:
        with self.condition:
            del self.uploads[connection]

    def service_actions(self) -> None:
        # The existing serve_forever loop checks at least every poll interval. Wake even a
        # readline waiting for the rest of a chunk header, leaving the socket open for a 408.
        if self.uploads:
            with self.condition:
                now = time.monotonic()
                for connection, deadline in self.uploads.items():
                    if now >= deadline:
                        with contextlib.suppress(OSError):
                            connection.shutdown(socket.SHUT_RD)

    def begin(self) -> bool:
        with self.condition:
            if self.draining:
                return False
            self.active += 1
            return True

    def end(self) -> None:
        with self.condition:
            self.active -= 1
            self.condition.notify_all()

    def snapshot(self) -> dict[str, Any]:
        with self.condition:
            return {"activeRequests": self.active, "backgroundTasks": 0, "draining": self.draining}

    def idle(self, timeout: float | None = None) -> bool:
        """Waits for the requests in flight, still taking new ones: whether none was left in time."""
        with self.condition:
            return self.condition.wait_for(lambda: self.active == 0, timeout)

    def drain(self, timeout: float | None = None) -> bool:
        """Stops taking requests, waits for those in flight, then ends the lifespans: whether they ended in time."""
        with self.condition:
            self.draining = True
        drained = self.idle(timeout)
        if drained:
            self.lifespans.shutdown()
        return drained


def read_entries(path: str) -> dict[str, str]:
    with open(path, encoding="utf-8") as file:
        data = json.load(file)
    return {str(name): str(entry["file"]) for name, entry in data["entries"].items()}


def stop_on_signals(server: Server) -> None:
    """SIGTERM and SIGINT drain the server, then stop it: from a thread, as serving holds this one."""

    def stop() -> None:
        server.drain(DRAIN_SECONDS)
        server.shutdown()

    def received(_signal: int, _frame: Any) -> None:
        threading.Thread(target=stop, daemon=True).start()

    signal.signal(signal.SIGTERM, received)
    signal.signal(signal.SIGINT, received)


def main() -> None:
    # Taken out of the environment before any module of the project's can read it.
    token = os.environ.pop(CONTROL_TOKEN_ENV, "")
    if len(token) < MIN_CONTROL_TOKEN_LENGTH:
        log(f"{CONTROL_TOKEN_ENV} must hold a control token of at least {MIN_CONTROL_TOKEN_LENGTH} characters")
        sys.exit(1)
    root = os.environ.get("UPWIND_PYTHON_ROOT") or os.getcwd()
    entries = read_entries(os.environ.get("UPWIND_PYTHON_ENTRIES") or os.path.join(HERE, "entries.json"))
    port = int(os.environ.get("PORT") or DEFAULT_PORT)
    # As on Vercel: the project's root is the working directory and first on the module path.
    os.chdir(root)
    if root in sys.path:
        sys.path.remove(root)
    sys.path.insert(0, root)
    try:
        server = Server(("0.0.0.0", port), root, entries, token)
    except OSError as error:
        log(f"cannot listen on port {port}: {error.strerror or error}")
        sys.exit(1)
    stop_on_signals(server)
    log(f"listening on {port} for {len(entries)} function(s)")
    server.serve_forever()
    server.server_close()


if __name__ == "__main__":
    main()
