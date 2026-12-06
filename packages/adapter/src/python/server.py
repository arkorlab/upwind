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
function that imports another's module shares it with that function; where its directory's name
is not a module's (`api/v1.0/`), it is loaded from its file alone.

What the module defines is served as Vercel's Python runtime serves it:

- `handler`, a subclass of `http.server.BaseHTTPRequestHandler`: its `do_<METHOD>` answers the
  request, on the connection itself, and a method it lacks is answered 501;
- `app` or `application`, a WSGI application (`app(environ, start_response)`), or an ASGI one
  (`async app(scope, receive, send)`, or an object whose `asgi` attribute is one), whose
  lifespan starts before its first request, holding up no other function's, and ends when the
  server drains.

`app` is taken before `application`, and either before `handler`. A module that fails to import,
or defines none of them, answers 500 and writes why to standard error.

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
percent-encoded as JavaScript's `encodeURI` encodes it (404 for one the build did not list). Every `x-upwind-*` header is taken off before the
function sees the request, and `host` is the public URL's.

SIGTERM and SIGINT drain the server: it stops taking requests (503), waits up to 30 seconds for
those in flight, ends every ASGI lifespan, and stops.

One request per connection: the response ends when the connection closes. The host keeps its
side of the connection open until it has read the response: once the request's body is read, an
end of what the host sends is taken for the client gone, and an ASGI application hears
`http.disconnect`. A response header with a line break, or a status line whose code is not three
digits or whose reason has a line break or a control character, from any function, answers 500
instead of being written.
"""

from __future__ import annotations

import asyncio
import concurrent.futures
import hmac
import http.client
import http.server
import importlib.abc
import importlib.machinery
import importlib.util
import inspect
import io
import json
import os
import re
import signal
import socket
import socketserver
import sys
import threading
import traceback
import urllib.parse
from collections.abc import Callable, Iterable, Sequence
from types import ModuleType
from typing import Any

CONTROL_TOKEN_HEADER = "x-upwind-control-token"
REQUEST_URL_HEADER = "x-upwind-request-url"
ENTRY_HEADER = "x-upwind-python-entry"
RESERVED_HEADER_PREFIX = "x-upwind-"
CONTROL_TOKEN_ENV = "UPWIND_CONTROL_TOKEN"
MIN_CONTROL_TOKEN_LENGTH = 32

ENTRY_NAMES = ("app", "application", "handler")
DEFAULT_PORT = 8080
DRAIN_SECONDS = 30.0
CHUNK = 65536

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


class Written:
    """A connection's writer that notes its first write: until then, a failure can still answer 500."""

    def __init__(self, stream: Any, written: Callable[[], None]) -> None:
        self.stream = stream
        self.written = written

    def write(self, data: Any) -> Any:
        if data:
            self.written()
        return self.stream.write(data)

    def __getattr__(self, name: str) -> Any:
        return getattr(self.stream, name)


def log(message: str) -> None:
    sys.stderr.write(f"upwind python: {message}\n")
    sys.stderr.flush()


def module_name(file: str) -> str:
    """The name a function's module is imported as, as Vercel names it: `api/x.py` is `api.x`. Where
    a directory's or the file's own name has a dot (`api/v1.0/x.py`, `api/x.csv.py`), a dotted name
    would misname the module and could name another one, so the module is named by its path
    (`api/v1.0/x`) and loaded from its file alone (`importable`)."""
    name = file.replace("\\", "/")
    if name.endswith(".py"):
        name = name[: -len(".py")]
    if name.endswith("/__init__"):
        name = name[: -len("/__init__")]
    return name if "." in name else name.replace("/", ".")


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
        return "handler", value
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


class Body(io.RawIOBase):
    """A request's body, read off the connection as its framing says: a length, or chunks."""

    def __init__(self, stream: Any, length: int | None, chunked: bool) -> None:
        super().__init__()
        self.stream = stream
        self.remaining = length
        self.chunked = chunked
        self.chunk_left = 0
        self.done = not chunked and (length is None or length == 0)

    def readable(self) -> bool:
        return True

    def _next_chunk(self) -> None:
        line = self.stream.readline(CHUNK)
        size = line.split(b";", 1)[0].strip()
        self.chunk_left = int(size, 16) if size else 0
        if self.chunk_left == 0:
            # The trailer, if any, up to the blank line that ends it.
            while True:
                trailer = self.stream.readline(CHUNK)
                if trailer in (b"\r\n", b"\n", b""):
                    break
            self.done = True

    def readinto(self, buffer: Any) -> int:
        if self.done or len(buffer) == 0:
            return 0
        if self.chunked:
            if self.chunk_left == 0:
                self._next_chunk()
                if self.done:
                    return 0
            want = min(len(buffer), self.chunk_left)
        else:
            assert self.remaining is not None
            want = min(len(buffer), self.remaining)
        data = self.stream.read(want)
        if not data:
            self.done = True
            return 0
        size = len(data)
        buffer[:size] = data
        if self.chunked:
            self.chunk_left -= size
            if self.chunk_left == 0:
                self.stream.readline(CHUNK)
        else:
            assert self.remaining is not None
            self.remaining -= size
            if self.remaining == 0:
                self.done = True
        return size


class Lifespans:
    """The event loop ASGI applications run on, and the lifespan each has been started with."""

    def __init__(self) -> None:
        self.loop = asyncio.new_event_loop()
        self.thread = threading.Thread(target=self.loop.run_forever, name="asgi", daemon=True)
        self.thread.start()
        self.lock = threading.Lock()
        self.started: dict[int, Any] = {}
        self.starting: dict[int, concurrent.futures.Future[Any]] = {}

    def run(self, coroutine: Any) -> Any:
        return asyncio.run_coroutine_threadsafe(coroutine, self.loop).result()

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
        task = self.loop.create_task(app(scope, receive, send))
        waiting = self.loop.create_task(sent.get())
        done, _ = await asyncio.wait({task, waiting}, return_when=asyncio.FIRST_COMPLETED)
        if waiting not in done:
            # The application returned or raised without answering: it has no lifespan.
            waiting.cancel()
            if not task.cancelled() and task.exception() is not None:
                log(f"an ASGI application does not support the lifespan: {task.exception()!r}")
            return None
        message = waiting.result()
        if message["type"] == "lifespan.startup.failed":
            raise EntryError(f"the ASGI lifespan failed to start: {message.get('message', '')}")
        return (task, received, sent, scope["state"])

    def shutdown(self) -> None:
        with self.lock:
            started = [value for value in self.started.values() if value is not None]
            self.started.clear()
        for task, received, sent, _ in started:
            try:
                self.run(self._shutdown(task, received, sent))
            except Exception:  # noqa: BLE001 - one application's failure does not stop the rest
                log(f"an ASGI lifespan failed to end:\n{traceback.format_exc()}")

    async def _shutdown(self, task: Any, received: Any, sent: Any) -> None:
        await received.put({"type": "lifespan.shutdown"})
        waiting = self.loop.create_task(sent.get())
        await asyncio.wait({task, waiting}, return_when=asyncio.FIRST_COMPLETED)
        waiting.cancel()

    def state(self, app: Any) -> dict[str, Any]:
        started = self.started.get(id(app))
        return dict(started[3]) if started else {}


class Request(http.server.BaseHTTPRequestHandler):
    """One connection: the host's control requests, or a request for a function."""

    protocol_version = "HTTP/1.1"
    server: Server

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

    def body(self) -> Body:
        encoding = self.headers.get("transfer-encoding", "").lower()
        chunked = "chunked" in encoding
        length = self.headers.get("content-length")
        return Body(self.rfile, None if chunked or length is None else int(length), chunked)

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
            if kind == "asgi":
                self.server.lifespans.start(value)
        except EntryError as error:
            log(str(error))
            self.answer(500, b"Internal Server Error\n")
            return
        try:
            if kind == "handler":
                self.serve_handler(value, url)
            elif kind == "wsgi":
                self.serve_wsgi(value, url)
            else:
                self.serve_asgi(value, url)
        except Exception:  # noqa: BLE001 - an application's failure is the response's
            log(f'"{entry.file}" failed:\n{traceback.format_exc()}')
            if not getattr(self, "_headers_sent", False):
                try:
                    self.answer(500, b"Internal Server Error\n")
                except OSError:
                    pass
        finally:
            try:
                self.wfile.flush()
            except OSError:
                pass

    def serve_handler(self, cls: type[http.server.BaseHTTPRequestHandler], url: Any) -> None:
        # The application's own class answers on this connection, as if it had read the request.
        handler = cls.__new__(cls)
        handler.__dict__.update(self.__dict__)
        # Its own: what it buffers and fails before writing must not go out with the 500.
        handler._headers_buffer = []  # type: ignore[attr-defined]
        handler.path = urllib.parse.urlunsplit(("", "", url.path or "/", url.query, ""))
        message = http.client.HTTPMessage()
        for name, value in self.public_headers(url):
            message[name] = value
        handler.headers = message
        handler.rfile = io.BufferedReader(self.body())
        handler.close_connection = True
        # Only what the class writes starts the response: a failure before that still answers 500.
        handler.wfile = Written(self.wfile, self.wrote)
        send_header = handler.send_header
        send_response_only = handler.send_response_only

        def checked_send_header(keyword: str, value: str) -> None:
            # Refused as an application's WSGI or ASGI header is, before it reaches the buffer.
            checked_headers([(str(keyword), str(value))])
            send_header(keyword, value)

        def checked_send_response_only(code: int, message: str | None = None) -> None:
            # `send_response` and `send_error` write their status line through it.
            checked_status(code, message)
            send_response_only(code, message)

        handler.send_header = checked_send_header  # type: ignore[method-assign]
        handler.send_response_only = checked_send_response_only  # type: ignore[method-assign]
        method = getattr(handler, f"do_{self.command}", None)
        if method is None:
            handler.send_error(501, f"Unsupported method ({self.command!r})")
            return
        method()
        handler.wfile.flush()

    def wrote(self) -> None:
        self._headers_sent = True

    def environ(self, url: Any) -> dict[str, Any]:
        path = urllib.parse.unquote(url.path or "/", encoding="latin-1")
        host, port = address(url)
        scheme = url.scheme or "http"
        environ: dict[str, Any] = {
            "REQUEST_METHOD": self.command,
            "SCRIPT_NAME": "",
            "PATH_INFO": path,
            "QUERY_STRING": url.query,
            "SERVER_NAME": host,
            "SERVER_PORT": str(port),
            "SERVER_PROTOCOL": self.request_version,
            "REMOTE_ADDR": self.client_address[0] if self.client_address else "",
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
            "client": (self.client_address[0], self.client_address[1])
            if self.client_address
            else None,
            "server": (host, port),
            "state": self.server.lifespans.state(app),
        }
        self.server.lifespans.run(self.exchange(app, scope, body))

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

    async def exchange(self, app: Callable[..., Any], scope: dict[str, Any], body: Body) -> None:
        loop = asyncio.get_running_loop()
        # Once the body is read, `receive` says the client is gone when the response has ended or
        # the client has closed the connection, and not before: an application listening for a
        # disconnect while it streams must not hear one early, nor wait for one forever.
        answered = loop.create_future()
        closed = loop.create_future()
        unwatch: Callable[[], None] | None = None
        read = False
        response: dict[str, Any] = {}

        def finish() -> None:
            if not answered.done():
                answered.set_result(None)

        async def receive() -> dict[str, Any]:
            nonlocal read, unwatch
            if read:
                if unwatch is None:
                    unwatch = self.watch_close(loop, closed)
                await asyncio.wait({answered, closed}, return_when=asyncio.FIRST_COMPLETED)
                return {"type": "http.disconnect"}
            data = await loop.run_in_executor(None, body.read, CHUNK)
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
                if answered.done():
                    return
                data = message.get("body", b"")
                more = message.get("more_body", False)
                await loop.run_in_executor(None, self.write_asgi, response, data, more)
                if not more:
                    finish()

        try:
            await app(scope, receive, send)
        finally:
            finish()
            if unwatch is not None:
                unwatch()
        if not getattr(self, "_headers_sent", False):
            # A client that has gone gets nothing, and an application that stopped for it did not fail.
            if closed.done():
                return
            if "status" not in response:
                raise RuntimeError("the ASGI application returned without a response")
            self.write_asgi(response, b"", False)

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
        task), which still holds the request until it returns."""
        try:
            self.connection.shutdown(socket.SHUT_WR)
        except OSError:
            pass


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    """The functions' server: a thread per connection, counted so that a drain can wait."""

    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address: tuple[str, int], root: str, entries: dict[str, str], token: str) -> None:
        super().__init__(address, Request)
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

    def server_close(self) -> None:
        super().server_close()
        if self.finder in sys.meta_path:
            sys.meta_path.remove(self.finder)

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
    server = Server(("0.0.0.0", port), root, entries, token)
    stop_on_signals(server)
    log(f"listening on {port} for {len(entries)} function(s)")
    server.serve_forever()
    server.server_close()


if __name__ == "__main__":
    main()
