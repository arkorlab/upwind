"""Tests for server.py: python3 -m unittest discover -s packages/adapter/src/python."""

from __future__ import annotations

import asyncio
import contextlib
import errno
import gc
import http.client
import importlib
import json
import os
import shutil
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import textwrap
import threading
import time
import unittest
import urllib.parse
from collections.abc import Iterator
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import server  # noqa: E402 - after the path that finds it

TOKEN = "test-control-token-of-32-characters"

FILES = {
    "api/_shared.py": """
        GREETING = "hello"
    """,
    "api/handler.py": """
        import os
        from http.server import BaseHTTPRequestHandler

        from api._shared import GREETING

        class handler(BaseHTTPRequestHandler):
            def do_GET(self):
                body = f"{GREETING} {self.path} {self.headers['host']} {os.getcwd()}".encode()
                self.send_response(200)
                self.send_header("content-type", "text/plain")
                self.send_header("content-length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_POST(self):
                length = int(self.headers.get("content-length") or 0)
                data = self.rfile.read(length)
                self.send_response(201)
                for name in ("content-length", "transfer-encoding", "trailer", "content-type"):
                    for value in self.headers.get_all(name, []):
                        self.send_header("x-seen-" + name, value)
                self.end_headers()
                self.wfile.write(data[::-1])
    """,
    "api/property_handler.py": """
        from http.server import BaseHTTPRequestHandler

        class handler(BaseHTTPRequestHandler):
            # A method a property with no setter gives, which the standard library's server calls.
            @property
            def do_GET(self):
                return self.respond

            def respond(self):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"from a property")
    """,
    "api/wsgi.py": """
        def app(environ, start_response):
            body = environ["wsgi.input"].read()
            reserved = ",".join(sorted(key for key in environ if key.startswith("HTTP_X_UPWIND_")))
            start_response(
                "200 OK",
                [("content-type", "text/plain"), ("x-seen", environ.get("HTTP_X_SEEN", "")), ("x-reserved", reserved)],
            )
            yield f"{environ['PATH_INFO']}?{environ['QUERY_STRING']} {environ['HTTP_HOST']} ".encode()
            yield body
    """,
    "api/environ.py": """
        import json

        def app(environ, start_response):
            body = environ["wsgi.input"].read(int(environ.get("CONTENT_LENGTH") or 0))
            start_response("200 OK", [("content-type", "application/json")])
            seen = {key: value for key, value in environ.items() if isinstance(value, str)}
            return [json.dumps({"environ": seen, "body": body.decode()}).encode()]
    """,
    "api/asgi.py": """
        import asyncio

        state = {"started": 0, "ended": 0}

        async def app(scope, receive, send):
            if scope["type"] == "lifespan":
                while True:
                    message = await receive()
                    if message["type"] == "lifespan.startup":
                        state["started"] += 1
                        await send({"type": "lifespan.startup.complete"})
                    elif message["type"] == "lifespan.shutdown":
                        state["ended"] += 1
                        await send({"type": "lifespan.shutdown.complete"})
                        return
            body = b""
            while True:
                message = await receive()
                body += message.get("body", b"")
                if not message.get("more_body"):
                    break
            # A disconnect must not be heard while the response streams.
            disconnected = asyncio.ensure_future(receive())
            await send({"type": "http.response.start", "status": 200, "headers": [(b"content-type", b"text/plain")]})
            for part in (b"one ", b"two ", body):
                await send({"type": "http.response.body", "body": part, "more_body": True})
                await asyncio.sleep(0.01)
                assert not disconnected.done(), "heard a disconnect while streaming"
            await send({"type": "http.response.body", "body": f" {scope['path']} {state['started']}".encode()})
            disconnected.cancel()
    """,
    "api/slow.py": """
        import time

        def app(environ, start_response):
            time.sleep(0.5)
            start_response("200 OK", [])
            return [b"slow"]
    """,
    "api/lazy.py": """
        import os

        open(os.path.join(os.environ["LAZY_MARKER_DIR"], "imported"), "w").close()

        def app(environ, start_response):
            start_response("200 OK", [])
            return [b"lazy"]
    """,
    "api/broken.py": """
        raise RuntimeError("broken on import")
    """,
    "api/none.py": """
        value = 1
    """,
    "api/methodless.py": """
        from http.server import BaseHTTPRequestHandler

        class handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(204)
                self.end_headers()
    """,
    "api/alias/index.py": """
        served = []

        def app(environ, start_response):
            served.append(environ["PATH_INFO"])
            start_response("200 OK", [])
            return [f"{id(served)} {len(served)}".encode()]
    """,
    "api/terminated.py": """
        def app(environ, start_response):
            # Werkzeug's stream: a body without a length is read only where the server ended it.
            if environ.get("wsgi.input_terminated"):
                body = environ["wsgi.input"].read()
            elif "CONTENT_LENGTH" in environ:
                body = environ["wsgi.input"].read(int(environ["CONTENT_LENGTH"]))
            else:
                body = b""
            start_response("200 OK", [])
            return [body]
    """,
    "api/raises.py": """
        from http.server import BaseHTTPRequestHandler

        class handler(BaseHTTPRequestHandler):
            def do_GET(self):
                raise RuntimeError("failed before writing")

            def do_POST(self):
                # Buffered until the headers end: nothing has reached the client yet.
                self.send_response(200)
                self.send_header("x-started", "yes")
                raise RuntimeError("failed before the headers ended")
    """,
    # As one whose call to another service times out.
    "api/times_out.py": """
        from http.server import BaseHTTPRequestHandler

        class handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header("x-started", "yes")
                raise TimeoutError("the other service did not answer")
    """,
    "api/injected.py": """
        from http.server import BaseHTTPRequestHandler

        class handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.send_header("x-value", "a\\r\\nset-cookie: session=attacker")
                self.end_headers()
                self.wfile.write(b"injected")
    """,
    "api/injected_wsgi.py": """
        import urllib.parse

        def app(environ, start_response):
            value = urllib.parse.unquote(environ.get("HTTP_X_VALUE", ""))
            start_response("200 OK", [("x-value", value)])
            return [b"injected"]
    """,
    "api/injected_asgi.py": """
        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            await receive()
            await send({"type": "http.response.start", "status": 200, "headers": [(b"bad name", b"x")]})
            await send({"type": "http.response.body", "body": b"injected"})
    """,
    "api/status_wsgi.py": """
        import urllib.parse

        def app(environ, start_response):
            start_response(urllib.parse.unquote(environ["HTTP_X_STATUS"]), [])
            return [b"status"]
    """,
    "api/status_handler.py": """
        import urllib.parse
        from http.server import BaseHTTPRequestHandler

        class handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200, urllib.parse.unquote(self.headers["x-reason"]))
                self.end_headers()
                self.wfile.write(b"status")
    """,
    "api/visitor_wsgi.py": """
        def app(environ, start_response):
            start_response("200 OK", [])
            return [repr(environ["REMOTE_ADDR"]).encode()]
    """,
    "api/visitor_asgi.py": """
        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            await receive()
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": repr(scope["client"]).encode()})
    """,
    "api/visitor_handler.py": """
        from http.server import BaseHTTPRequestHandler

        class handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(repr(self.client_address).encode())
    """,
    "api/shared_state.py": """
        served = []

        def app(environ, start_response):
            served.append("shared_state")
            start_response("200 OK", [])
            return [",".join(served).encode()]
    """,
    "api/imports_state.py": """
        from api.shared_state import served

        def app(environ, start_response):
            served.append("imports_state")
            start_response("200 OK", [])
            return [",".join(served).encode()]
    """,
    "api/slow_start.py": """
        import asyncio
        import os

        def marked(name):
            return os.path.join(os.environ["LAZY_MARKER_DIR"], name)

        async def app(scope, receive, send):
            if scope["type"] == "lifespan":
                await receive()
                open(marked("slow-starting"), "w").close()
                for _ in range(500):
                    if os.path.exists(marked("slow-release")):
                        break
                    await asyncio.sleep(0.01)
                await send({"type": "lifespan.startup.complete"})
                await receive()
                await send({"type": "lifespan.shutdown.complete"})
                return
            await receive()
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"started"})
    """,
    "api/v1.0/dotted.py": """
        def app(environ, start_response):
            start_response("200 OK", [])
            return [__name__.encode()]
    """,
    "api/reports.py": """
        def app(environ, start_response):
            start_response("200 OK", [])
            return [b"reports"]
    """,
    "api/reports/daily.py": """
        def app(environ, start_response):
            start_response("200 OK", [])
            return [__name__.encode()]
    """,
    "api/charts/daily.py": """
        def app(environ, start_response):
            start_response("200 OK", [])
            return [b"nested " + __name__.encode()]
    """,
    "api/charts.daily.py": """
        from .helpers import LABEL

        def app(environ, start_response):
            start_response("200 OK", [])
            return [f"dotted {__name__} {LABEL}".encode()]
    """,
    "api/charts/helpers.py": """
        LABEL = "from api.charts.helpers"
    """,
    "api/initialized.py": """
        import io
        import os
        from http.server import BaseHTTPRequestHandler

        class handler(BaseHTTPRequestHandler):
            wbufsize = io.DEFAULT_BUFFER_SIZE

            def __init__(self, *args, **kwargs):
                self.prefix = "hello"
                super().__init__(*args, **kwargs)

            def setup(self):
                super().setup()
                self.greeting = "world"

            def do_GET(self):
                body = f"{self.prefix} {self.greeting} {self.path}".encode()
                self.send_response(200)
                self.send_header("content-length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def finish(self):
                super().finish()
                open(os.path.join(os.environ["LAZY_MARKER_DIR"], "handler-finished"), "w").close()
    """,
    "api/reads.py": """
        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            size = 0
            while True:
                message = await receive()
                size += len(message.get("body", b""))
                if not message.get("more_body"):
                    break
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": str(size).encode()})
    """,
    "api/answers_first.py": """
        import os

        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"answered"})
            # The body is left unread, and the client still sends it.
            message = await receive()
            open(os.path.join(os.environ["LAZY_MARKER_DIR"], "after-answer-" + message["type"]), "w").close()
    """,
    "api/answers_early.py": """
        import asyncio

        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            # As an application that gives up on a slow upload does: it waits for the body, and
            # answers before it has come.
            reading = asyncio.ensure_future(receive())
            await asyncio.sleep(0.1)
            await send({"type": "http.response.start", "status": 408, "headers": []})
            await send({"type": "http.response.body", "body": b"too slow"})
            reading.cancel()
    """,
    "api/first_read.py": """
        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            # As an application that answers from what the first read of the body brings.
            message = await receive()
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": str(len(message["body"])).encode()})
    """,
    "api/gives_up_a_read.py": """
        import asyncio

        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            # As an application that stops waiting for a read (a timeout, a check for a disconnect
            # that does not wait), then reads the body.
            try:
                await asyncio.wait_for(receive(), 0.1)
            except TimeoutError:
                pass
            body = b""
            while True:
                message = await receive()
                body += message.get("body", b"")
                if not message.get("more_body"):
                    break
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"[" + body + b"]"})
    """,
    "api/receives_together.py": """
        import asyncio

        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            # As an application that waits for two messages at once.
            first, second = await asyncio.gather(receive(), receive())
            body = first.get("body", b"") + b"|" + second.get("body", b"")
            message = second
            while message.get("more_body"):
                message = await receive()
                body += message.get("body", b"")
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"[" + body + b"]"})
    """,
    "api/checks_for_disconnect.py": """
        import asyncio

        async def check(receive):
            # As Starlette's `Request.is_disconnected()`: a receive that stops at its first wait.
            try:
                async with asyncio.timeout(0):
                    return await receive()
            except TimeoutError:
                return None

        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            await check(receive)
            # The body comes meanwhile, and the read the check left gets it.
            await asyncio.sleep(0.3)
            await check(receive)
            body = b""
            while True:
                message = await receive()
                body += message.get("body", b"")
                if not message.get("more_body"):
                    break
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"[" + body + b"]"})
    """,
    "api/answers_then_waits.py": """
        import asyncio
        import os

        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            # As one that answers before the body has come, and then waits for its pending read.
            pending = asyncio.ensure_future(receive())
            await asyncio.sleep(0.1)
            await send({"type": "http.response.start", "status": 408, "headers": []})
            await send({"type": "http.response.body", "body": b"too slow"})
            message = await pending
            open(os.path.join(os.environ["LAZY_MARKER_DIR"], "pending-" + message["type"]), "w").close()
    """,
    "api/lifespan_fails.py": """
        import asyncio
        import os

        async def app(scope, receive, send):
            if scope["type"] == "lifespan":
                await receive()
                await send({"type": "lifespan.startup.failed", "message": "no database"})
                try:
                    await receive()
                except asyncio.CancelledError:
                    open(os.path.join(os.environ["LAZY_MARKER_DIR"], "lifespan-cancelled"), "w").close()
                    raise
                return
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"started"})
    """,
    "api/flaky.py": """
        import os

        if not os.path.exists(os.path.join(os.environ["LAZY_MARKER_DIR"], "flaky-ready")):
            raise RuntimeError("not ready yet")

        def app(environ, start_response):
            start_response("200 OK", [])
            return [b"ready"]
    """,
    "api/background.py": """
        import asyncio
        import os

        def marked(name):
            return os.path.join(os.environ["LAZY_MARKER_DIR"], name)

        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            await receive()
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"sent"})
            # Work after the response, as a background task does, until the test ends it.
            for _ in range(3000):
                if os.path.exists(marked("background-release")):
                    break
                await asyncio.sleep(0.01)
            open(marked("background-done"), "w").close()
    """,
    "api/large_handler.py": """
        from http.server import BaseHTTPRequestHandler

        class handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                # In one write, sent as the client makes room for it.
                self.wfile.write(b"x" * (16 << 20))
    """,
    "api/large_wsgi.py": """
        def app(environ, start_response):
            start_response("200 OK", [])
            return [b"x" * (16 << 20)]
    """,
    "api/large_asgi.py": """
        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"x" * (16 << 20)})
    """,
    "api/cut_short_handler.py": """
        from http.server import BaseHTTPRequestHandler

        class handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"part")
                raise RuntimeError("failed after a part")
    """,
    "api/cut_short_by_a_timeout.py": """
        from http.server import BaseHTTPRequestHandler

        class handler(BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"part")
                # As a call to another service that times out, which the standard library's server
                # takes for the end of the request without raising it.
                raise TimeoutError("the rest did not come")
    """,
    "api/cut_short_wsgi.py": """
        def app(environ, start_response):
            start_response("200 OK", [])
            yield b"part"
            raise RuntimeError("failed after a part")
    """,
    "api/cut_short_asgi.py": """
        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"part", "more_body": True})
            raise RuntimeError("failed after a part")
    """,
    "api/挨拶.py": """
        def app(environ, start_response):
            start_response("200 OK", [])
            return ["こんにちは".encode()]
    """,
    "api/waits.py": """
        import os

        def mark(name):
            open(os.path.join(os.environ["LAZY_MARKER_DIR"], name), "w").close()

        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            while (await receive()).get("more_body"):
                pass
            mark("waiting")
            # Long work that stops when the client is gone, answering nothing.
            message = await receive()
            mark(message["type"])
    """,
    # Each leaves as its query says, before it answers or, with `&late`, after part of its answer.
    "api/_leaves.py": """
        import argparse
        import sys

        def leave(how):
            if how == "argparse":
                argparse.ArgumentParser().parse_args(["--unknown"])
            raise {"exit": SystemExit(0), "interrupt": KeyboardInterrupt(), "generator": GeneratorExit()}[how]
    """,
    "api/leaves_handler.py": """
        from http.server import BaseHTTPRequestHandler

        from api._leaves import leave

        class handler(BaseHTTPRequestHandler):
            def do_GET(self):
                how, _, late = self.path.partition("?")[2].partition("&")
                if late:
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(b"part")
                leave(how)
    """,
    "api/leaves_wsgi.py": """
        from api._leaves import leave

        def app(environ, start_response):
            how, _, late = environ["QUERY_STRING"].partition("&")
            if not late:
                leave(how)
            start_response("200 OK", [])
            return parts(how)

        def parts(how):
            yield b"part"
            leave(how)
    """,
    "api/leaves_asgi.py": """
        from api._leaves import leave

        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            how, _, late = scope["query_string"].decode().partition("&")
            if late:
                await send({"type": "http.response.start", "status": 200, "headers": []})
                await send({"type": "http.response.body", "body": b"part", "more_body": True})
            leave(how)
    """,
    # What an application leaves on the event loop, which every ASGI function runs on.
    "api/leaves_the_loop.py": """
        import asyncio
        import sys

        async def exits():
            sys.exit(3)

        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            loop = asyncio.get_running_loop()
            how = scope["query_string"].decode()
            if how == "task":
                loop.create_task(exits())
            elif how == "awaited":
                await loop.create_task(exits())
            elif how == "callback":
                loop.call_soon(sys.exit, 3)
            elif how == "stop":
                loop.stop()
            await asyncio.sleep(0.01)
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"whole"})
            if how == "after":
                sys.exit(3)
    """,
    "api/lifespan_exits.py": """
        import sys

        async def app(scope, receive, send):
            if scope["type"] == "lifespan":
                await receive()
                sys.exit("no database")
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": b"started"})
    """,
    # What each function got of its request's body: all of it, or how it was told that it did not.
    "api/_got.py": """
        GOT = []
    """,
    "api/stores_handler.py": """
        from http.server import BaseHTTPRequestHandler

        from api._got import GOT

        class handler(BaseHTTPRequestHandler):
            def do_POST(self):
                try:
                    GOT.append(self.rfile.read(int(self.headers["content-length"])))
                except Exception as error:
                    GOT.append(type(error).__name__)
                    raise
                self.send_response(200)
                self.end_headers()
    """,
    "api/stores_wsgi.py": """
        from api._got import GOT

        def app(environ, start_response):
            try:
                GOT.append(environ["wsgi.input"].read())
            except Exception as error:
                GOT.append(type(error).__name__)
                raise
            start_response("200 OK", [])
            return []
    """,
    "api/stores_asgi.py": """
        from api._got import GOT

        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            body, more = b"", True
            while more:
                message = await receive()
                if message["type"] == "http.disconnect":
                    GOT.append("http.disconnect")
                    return
                body, more = body + message["body"], message["more_body"]
            GOT.append(body)
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body"})
    """,
    # Answers with what it reads as it reads it, and takes whatever ends the reads for the end.
    "api/echoes.py": """
        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            await send({"type": "http.response.start", "status": 200, "headers": []})
            while (message := await receive()).get("more_body"):
                await send({"type": "http.response.body", "body": message["body"], "more_body": True})
            await send({"type": "http.response.body"})
    """,
    # Raises an error of its own once its client is gone, as Starlette does.
    "api/raises_at_a_disconnect.py": """
        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            while (await receive())["type"] != "http.disconnect":
                pass
            raise RuntimeError("the client is gone")
    """,
    # Each answers an upload without reading it.
    "api/refuses_handler.py": """
        from http.server import BaseHTTPRequestHandler

        class handler(BaseHTTPRequestHandler):
            def do_POST(self):
                self.send_response(413)
                self.end_headers()
                self.wfile.write(b"too large")
    """,
    "api/refuses_wsgi.py": """
        def app(environ, start_response):
            start_response("413 Content Too Large", [])
            return [b"too ", b"large"]
    """,
    "api/refuses_asgi.py": """
        async def app(scope, receive, send):
            if scope["type"] != "http":
                return
            await send({"type": "http.response.start", "status": 413, "headers": []})
            await send({"type": "http.response.body", "body": b"too large"})
    """,
}

ENTRIES = {
    "/api/alias": "api/alias/index.py",
    "/api/alias/index": "api/alias/index.py",
    "/api/environ": "api/environ.py",
    "/api/terminated": "api/terminated.py",
    "/api/raises": "api/raises.py",
    "/api/times_out": "api/times_out.py",
    "/api/injected": "api/injected.py",
    "/api/injected_wsgi": "api/injected_wsgi.py",
    "/api/injected_asgi": "api/injected_asgi.py",
    "/api/status_wsgi": "api/status_wsgi.py",
    "/api/shared_state": "api/shared_state.py",
    "/api/visitor_wsgi": "api/visitor_wsgi.py",
    "/api/visitor_asgi": "api/visitor_asgi.py",
    "/api/visitor_handler": "api/visitor_handler.py",
    "/api/imports_state": "api/imports_state.py",
    "/api/slow_start": "api/slow_start.py",
    "/api/v1.0/dotted": "api/v1.0/dotted.py",
    "/api/reports": "api/reports.py",
    "/api/reports/daily": "api/reports/daily.py",
    "/api/charts/daily": "api/charts/daily.py",
    "/api/charts.daily": "api/charts.daily.py",
    "/api/initialized": "api/initialized.py",
    "/api/reads": "api/reads.py",
    "/api/answers_first": "api/answers_first.py",
    "/api/answers_early": "api/answers_early.py",
    "/api/first_read": "api/first_read.py",
    "/api/gives_up_a_read": "api/gives_up_a_read.py",
    "/api/receives_together": "api/receives_together.py",
    "/api/checks_for_disconnect": "api/checks_for_disconnect.py",
    "/api/answers_then_waits": "api/answers_then_waits.py",
    "/api/lifespan_fails": "api/lifespan_fails.py",
    "/api/flaky": "api/flaky.py",
    "/api/background": "api/background.py",
    "/api/status_handler": "api/status_handler.py",
    "/api/挨拶": "api/挨拶.py",
    "/api/large_handler": "api/large_handler.py",
    "/api/large_wsgi": "api/large_wsgi.py",
    "/api/large_asgi": "api/large_asgi.py",
    "/api/cut_short_handler": "api/cut_short_handler.py",
    "/api/cut_short_by_a_timeout": "api/cut_short_by_a_timeout.py",
    "/api/cut_short_wsgi": "api/cut_short_wsgi.py",
    "/api/cut_short_asgi": "api/cut_short_asgi.py",
    "/api/waits": "api/waits.py",
    "/api/handler": "api/handler.py",
    "/api/property_handler": "api/property_handler.py",
    "/api/wsgi": "api/wsgi.py",
    "/api/asgi": "api/asgi.py",
    "/api/slow": "api/slow.py",
    "/api/lazy": "api/lazy.py",
    "/api/broken": "api/broken.py",
    "/api/none": "api/none.py",
    "/api/methodless": "api/methodless.py",
    "/api/leaves_handler": "api/leaves_handler.py",
    "/api/leaves_wsgi": "api/leaves_wsgi.py",
    "/api/leaves_asgi": "api/leaves_asgi.py",
    "/api/leaves_the_loop": "api/leaves_the_loop.py",
    "/api/lifespan_exits": "api/lifespan_exits.py",
    "/api/stores_handler": "api/stores_handler.py",
    "/api/stores_wsgi": "api/stores_wsgi.py",
    "/api/stores_asgi": "api/stores_asgi.py",
    "/api/echoes": "api/echoes.py",
    "/api/raises_at_a_disconnect": "api/raises_at_a_disconnect.py",
    "/api/refuses_handler": "api/refuses_handler.py",
    "/api/refuses_wsgi": "api/refuses_wsgi.py",
    "/api/refuses_asgi": "api/refuses_asgi.py",
}


# Functions that answer 16 MiB in one write.
LARGE = ("/api/large_handler", "/api/large_wsgi", "/api/large_asgi")
# Functions that fail after writing part of their response.
CUT_SHORT = ("/api/cut_short_handler", "/api/cut_short_by_a_timeout", "/api/cut_short_wsgi", "/api/cut_short_asgi")
# One of each kind of function that fails by an exit, that reads its body, and that answers without.
LEAVES = ("/api/leaves_handler", "/api/leaves_wsgi", "/api/leaves_asgi")
STORES = ("/api/stores_handler", "/api/stores_wsgi", "/api/stores_asgi")
REFUSES = ("/api/refuses_handler", "/api/refuses_wsgi", "/api/refuses_asgi")


def chunks(*parts: bytes) -> bytes:
    """Parts of a body as chunks, without the last one that ends it."""
    return b"".join(b"%x\r\n%b\r\n" % (len(part), part) for part in parts)


LAST_CHUNK = b"0\r\n\r\n"
CHUNKED = b"transfer-encoding: chunked\r\n"
# How the app Function marks an upload it put in chunks itself.
FUNCTION_CHUNKS = CHUNKED + b"x-upwind-python-body: chunked\r\n"


def reading_threads() -> list[threading.Thread]:
    """The threads reading an ASGI request's body (`server.RequestIO`)."""
    return [thread for thread in threading.enumerate() if thread.name == server.BODY_THREAD]


def connection_threads() -> list[threading.Thread]:
    """The threads each serving a connection (`socketserver.ThreadingMixIn`), until it is closed."""
    return [thread for thread in threading.enumerate() if "process_request_thread" in thread.name]


@contextlib.contextmanager
def logged() -> Iterator[list[str]]:
    """What the server logs meanwhile."""
    messages: list[str] = []
    with mock.patch.object(server, "log", messages.append):
        yield messages


def close(instance: server.Server) -> None:
    """Closes a server, and its event loop, which a server's own process ends with. Python tells of a
    loop left open as it exits, and so after the result of the tests, which is read from the end."""
    instance.server_close()
    instance.lifespans.thread.join(5)
    instance.lifespans.loop.close()


class ServerTest(unittest.TestCase):
    root: str
    marker: str
    cwd: str
    instance: server.Server
    thread: threading.Thread

    @classmethod
    def setUpClass(cls) -> None:
        # The real path, as `os.getcwd()` answers it once the server is in it: macOS's temporary
        # directory is under `/var`, a link to `/private/var`.
        cls.root = os.path.realpath(tempfile.mkdtemp(prefix="upwind-python-"))
        cls.marker = tempfile.mkdtemp(prefix="upwind-python-marker-")
        os.environ["LAZY_MARKER_DIR"] = cls.marker
        for name, source in FILES.items():
            path = os.path.join(cls.root, name)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8") as file:
                file.write(textwrap.dedent(source))
        cls.cwd = os.getcwd()
        os.chdir(cls.root)
        sys.path.insert(0, cls.root)
        cls.instance = server.Server(("127.0.0.1", 0), cls.root, ENTRIES, TOKEN)
        cls.thread = threading.Thread(target=cls.instance.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.instance.drain()
        cls.instance.shutdown()
        close(cls.instance)
        os.chdir(cls.cwd)
        sys.path.remove(cls.root)
        shutil.rmtree(cls.root, ignore_errors=True)
        shutil.rmtree(cls.marker, ignore_errors=True)

    def request(
        self,
        method: str,
        path: str,
        entry: str | None = None,
        url: str | None = None,
        body: bytes | None = None,
        headers: dict[str, str] | None = None,
        token: str | None = TOKEN,
    ) -> tuple[int, dict[str, str], bytes]:
        connection = http.client.HTTPConnection("127.0.0.1", self.instance.server_address[1], timeout=10)
        sent = dict(headers or {})
        if token is not None:
            sent[server.CONTROL_TOKEN_HEADER] = token
        if entry is not None:
            sent[server.ENTRY_HEADER] = entry
        if url is None and entry is not None:
            url = f"http://example.com{path}"
        if url is not None:
            sent[server.REQUEST_URL_HEADER] = url
        connection.request(method, path, body=body, headers=sent)
        response = connection.getresponse()
        data = response.read()
        connection.close()
        return response.status, {name.lower(): value for name, value in response.getheaders()}, data

    def test_answers_control_requests_as_a_native_function_does(self) -> None:
        status, _, body = self.request("GET", "/__upwind/ready")
        self.assertEqual((status, json.loads(body)), (200, {"v": 1, "ready": True}))
        # The server is the class's: a request of an earlier test has answered before its handler
        # ends, so one may still be in flight. Control requests are never counted.
        self.assertTrue(self.instance.idle(5))
        status, headers, body = self.request("GET", "/__upwind/tasks")
        self.assertEqual(
            (status, headers["cache-control"], json.loads(body)),
            (200, "no-store", {"v": 1, "activeRequests": 0, "backgroundTasks": 0, "draining": False}),
        )
        self.assertEqual(self.request("GET", "/__upwind/other")[0], 404)
        self.assertEqual(self.request("POST", "/__upwind/ready")[0], 404)
        # With a public URL, the same path is a function's, and no function answers it.
        self.assertEqual(self.request("GET", "/__upwind/ready", url="https://example.com/__upwind/ready")[0], 404)

    def test_refuses_a_public_url_a_host_never_sends(self) -> None:
        for url in ("ftp://example.com/x", "https://user:secret@example.com/x", "https://example.com/x#part", "/x"):
            with self.subTest(url=url):
                self.assertEqual(self.request("GET", "/x", entry="/api/wsgi", url=url)[0], 400)

    def test_refuses_a_request_without_the_control_token(self) -> None:
        self.assertEqual(self.request("GET", "/__upwind/ready", token=None)[0], 403)
        self.assertEqual(self.request("GET", "/x", entry="/api/wsgi", token="wrong")[0], 403)

    def test_serves_a_request_handler_class_with_the_public_url(self) -> None:
        status, _, body = self.request(
            "GET",
            "/internal",
            entry="/api/handler",
            url="https://example.com/api/rewritten?q=1",
        )
        self.assertEqual(status, 200)
        # The URL the client asked for, the project root as the working directory, and a
        # module the function imports from `api/` by its absolute name.
        self.assertEqual(body.decode(), f"hello /api/rewritten?q=1 example.com {self.root}")

    def test_names_the_visitor_and_never_the_connection_of_the_host(self) -> None:
        # The connection's own address is a loopback or an internal one, which an application may trust.
        cases = [
            ("/api/visitor_wsgi", "'203.0.113.7'", "''"),
            ("/api/visitor_asgi", "('203.0.113.7', 0)", "None"),
            ("/api/visitor_handler", "('203.0.113.7', 0)", "('', 0)"),
        ]
        for entry, known, unknown in cases:
            with self.subTest(entry=entry):
                _, _, body = self.request("GET", "/x", entry=entry, headers={"x-forwarded-for": "203.0.113.7"})
                self.assertEqual(body.decode(), known)
                _, _, body = self.request("GET", "/x", entry=entry)
                self.assertEqual(body.decode(), unknown)

    def test_runs_a_request_handler_class_as_a_standard_library_server_does(self) -> None:
        status, _, body = self.request("GET", "/internal", entry="/api/initialized", url="https://example.com/api/initialized?x=1")
        self.assertEqual((status, body), (200, b"hello world /api/initialized?x=1"))
        self.wait_for("handler-finished")
        status, _, body = self.request("GET", "/internal", entry="/api/property_handler")
        self.assertEqual((status, body), (200, b"from a property"))

    def test_keeps_a_client_that_sends_slowly_from_holding_up_other_asgi_requests(self) -> None:
        # More than the event loop's default executor has threads (32 at most).
        held = [self.held_request("/api/reads", b"content-length: 100\r\n\r\nx") for _ in range(40)]
        try:
            self.wait_until_active(40)
            time.sleep(0.2)
            started = time.monotonic()
            self.assertEqual(self.request("POST", "/x", entry="/api/reads", body=b"abc")[::2], (200, b"3"))
            self.assertLess(time.monotonic() - started, 2)
        finally:
            for connection in held:
                connection.close()
        self.wait_until_active(0)

    def test_tells_an_asgi_application_that_answered_its_request_is_over(self) -> None:
        connection = self.held_request("/api/answers_first", b"content-length: 100\r\n\r\nx")
        try:
            # Without the rest of the body, which the application does not read.
            self.wait_for("after-answer-http.disconnect")
            connection.settimeout(5)
            received = b""
            while chunk := connection.recv(65536):
                received += chunk
            self.assertTrue(received.startswith(b"HTTP/1.1 200 "))
            self.assertTrue(received.endswith(b"answered"))
        finally:
            connection.close()
        self.wait_until_active(0)

    def test_answers_while_an_asgi_application_waits_for_the_body(self) -> None:
        connection = self.held_request("/api/answers_early", b"content-length: 100\r\n\r\n")
        try:
            # Without the body, for which the application's read still waits.
            connection.settimeout(5)
            received = b""
            while chunk := connection.recv(65536):
                received += chunk
            self.assertTrue(received.startswith(b"HTTP/1.1 408 "))
            self.assertTrue(received.endswith(b"too slow"))
            self.wait_until_active(0)
            # The read ends with the request, with the client's side of the connection still open.
            deadline = time.monotonic() + 5
            while reading_threads():
                if time.monotonic() > deadline:
                    self.fail("a read of the request's body outlived it")
                time.sleep(0.02)
        finally:
            connection.close()

    def test_ends_a_pending_asgi_read_with_a_disconnect_once_the_response_ends(self) -> None:
        connection = self.held_request("/api/answers_then_waits", b"content-length: 100\r\n\r\n")
        try:
            connection.settimeout(5)
            received = b""
            while chunk := connection.recv(65536):
                received += chunk
            self.assertTrue(received.endswith(b"too slow"))
            # The application hears that the client is gone, as after the response, and returns while
            # the client still withholds the body.
            self.wait_for("pending-http.disconnect")
            self.wait_until_active(0)
        finally:
            connection.close()

    def test_gives_an_asgi_read_what_has_come_of_a_slow_body(self) -> None:
        connection = self.held_request("/api/first_read", b"content-length: 100\r\n\r\nx")
        try:
            connection.settimeout(5)
            received = b""
            while chunk := connection.recv(65536):
                received += chunk
            # The one byte sent, while the client withholds the other 99.
            self.assertTrue(received.startswith(b"HTTP/1.1 200 "))
            self.assertTrue(received.endswith(b"\r\n\r\n1"))
        finally:
            connection.close()

    def test_keeps_what_a_read_an_asgi_application_gave_up_on_gets(self) -> None:
        connection = self.held_request("/api/gives_up_a_read", b"content-length: 4\r\n\r\n")
        try:
            # After the application has stopped waiting for its first read.
            time.sleep(0.3)
            connection.sendall(b"abcd")
            connection.settimeout(5)
            received = b""
            while chunk := connection.recv(65536):
                received += chunk
            self.assertTrue(received.startswith(b"HTTP/1.1 200 "))
            self.assertTrue(received.endswith(b"\r\n\r\n[abcd]"))
        finally:
            connection.close()

    def test_reads_a_whole_length_of_a_body_sent_in_parts(self) -> None:
        for entry, answer in (("/api/handler", b"dcba"), ("/api/wsgi", b"abcd")):
            with self.subTest(entry=entry):
                connection = self.held_request(entry, b"content-length: 4\r\n\r\nab")
                try:
                    time.sleep(0.2)
                    connection.sendall(b"cd")
                    connection.settimeout(5)
                    received = b""
                    while chunk := connection.recv(65536):
                        received += chunk
                    self.assertTrue(received.endswith(answer))
                finally:
                    connection.close()

    def test_gives_each_of_two_asgi_receives_its_own_part_of_the_body(self) -> None:
        connection = self.held_request("/api/receives_together", b"content-length: 4\r\n\r\n")
        try:
            # Both receives wait before any of the body has come.
            time.sleep(0.2)
            connection.sendall(b"ab")
            time.sleep(0.2)
            connection.sendall(b"cd")
            connection.settimeout(5)
            received = b""
            while chunk := connection.recv(65536):
                received += chunk
            self.assertTrue(received.endswith(b"\r\n\r\n[ab|cd]"))
        finally:
            connection.close()

    def test_leaves_a_read_done_to_the_receive_after_a_check_for_a_disconnect(self) -> None:
        connection = self.held_request("/api/checks_for_disconnect", b"content-length: 4\r\n\r\n")
        try:
            time.sleep(0.1)
            connection.sendall(b"abcd")
            connection.settimeout(5)
            received = b""
            while chunk := connection.recv(65536):
                received += chunk
            self.assertTrue(received.endswith(b"\r\n\r\n[abcd]"))
        finally:
            connection.close()

    def test_closes_a_connection_whose_client_withholds_its_body(self) -> None:
        # As Node.js's own server: 300 seconds; shortened here to see it close.
        self.assertEqual(server.Request.timeout, 300)
        idle = server.Request.timeout
        server.Request.timeout = 0.5
        try:
            for entry in ("/api/handler", "/api/gives_up_a_read"):
                with self.subTest(entry=entry):
                    connection = self.held_request(entry, b"content-length: 4\r\n\r\nab")
                    try:
                        connection.settimeout(5)
                        started = time.monotonic()
                        received = b""
                        while chunk := connection.recv(65536):
                            received += chunk
                        # Answered, or closed, once the client has sent nothing for the timeout.
                        self.assertLess(time.monotonic() - started, 4)
                        self.assertFalse(received.startswith(b"HTTP/1.1 200 "))
                    finally:
                        connection.close()
                    self.wait_until_active(0)
        finally:
            server.Request.timeout = idle

    def test_sends_one_large_write_to_a_client_that_reads_it_slowly(self) -> None:
        # The timeout bounds each wait for room to write, not the whole of one write.
        idle = server.Request.timeout
        server.Request.timeout = 0.25
        try:
            for entry in LARGE:
                with self.subTest(entry=entry):
                    connection = self.narrow_request(entry)
                    try:
                        started = time.monotonic()
                        received = bytearray()
                        unpaused = 0
                        while chunk := connection.recv(65536):
                            received += chunk
                            unpaused += len(chunk)
                            if unpaused >= 65536:
                                # Slowly, but never so long that a send waits out the timeout.
                                time.sleep(0.005)
                                unpaused = 0
                        head, _, body = bytes(received).partition(b"\r\n\r\n")
                        self.assertEqual(head.split(b" ", 2)[1], b"200")
                        self.assertEqual(len(body), 16 << 20)
                        # All of it, in longer than the timeout.
                        self.assertGreater(time.monotonic() - started, 2 * server.Request.timeout)
                    finally:
                        connection.close()
                    self.wait_until_active(0)
        finally:
            server.Request.timeout = idle

    def test_resets_a_connection_whose_response_is_cut_short(self) -> None:
        # A response that ends with the connection is not taken for all of it when it was not.
        idle = server.Request.timeout
        server.Request.timeout = 0.25
        try:
            for entry in (*LARGE, *CUT_SHORT):
                with self.subTest(entry=entry):
                    connection = self.narrow_request(entry)
                    try:
                        if entry in LARGE:
                            # A client that stops reading: the write waits past the timeout.
                            connection.recv(1)
                            time.sleep(4 * server.Request.timeout)
                        with self.assertRaises(ConnectionResetError):
                            while connection.recv(65536):
                                pass
                    finally:
                        connection.close()
                    self.wait_until_active(0)
        finally:
            server.Request.timeout = idle

    def narrow_request(self, entry: str, query: str = "") -> socket.socket:
        """A GET whose client makes little room for the response, so that the server waits on it."""
        connection = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        connection.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 32768)
        connection.settimeout(10)
        connection.connect(("127.0.0.1", self.instance.server_address[1]))
        connection.sendall(
            (
                "GET /x HTTP/1.1\r\nhost: example.com\r\n"
                f"{server.CONTROL_TOKEN_HEADER}: {TOKEN}\r\n"
                f"{server.ENTRY_HEADER}: {entry}\r\n"
                f"{server.REQUEST_URL_HEADER}: http://example.com{entry}{query}\r\n\r\n"
            ).encode()
        )
        return connection

    def test_cancels_an_asgi_lifespan_that_failed_to_start(self) -> None:
        self.assertEqual(self.request("GET", "/x", entry="/api/lifespan_fails")[0], 500)
        self.wait_for("lifespan-cancelled")

    def held_request(self, entry: str, rest: bytes) -> socket.socket:
        """A request whose headers and the start of whose body are sent, and the rest not."""
        connection = socket.create_connection(("127.0.0.1", self.instance.server_address[1]), timeout=10)
        connection.sendall(
            (
                "POST /x HTTP/1.1\r\nhost: example.com\r\n"
                f"{server.CONTROL_TOKEN_HEADER}: {TOKEN}\r\n"
                f"{server.ENTRY_HEADER}: {entry}\r\n"
                f"{server.REQUEST_URL_HEADER}: http://example.com{entry}\r\n"
            ).encode()
            + rest
        )
        return connection

    def wait_until_active(self, count: int) -> None:
        deadline = time.monotonic() + 10
        while self.instance.snapshot()["activeRequests"] != count:
            if time.monotonic() > deadline:
                self.fail(f"{self.instance.snapshot()['activeRequests']} requests in flight, not {count}")
            time.sleep(0.02)

    def test_answers_a_method_the_handler_lacks_with_501(self) -> None:
        self.assertEqual(self.request("PUT", "/x", entry="/api/methodless")[0], 501)
        self.assertEqual(self.request("GET", "/x", entry="/api/methodless")[0], 204)

    def test_reads_a_body_by_length_and_by_chunks(self) -> None:
        status, _, body = self.request("POST", "/x", entry="/api/handler", body=b"abc")
        self.assertEqual((status, body), (201, b"cba"))
        status, _, body = self.request("POST", "/x", entry="/api/wsgi", body=iter([b"ab", b"cd"]), url="http://h/p?x")
        self.assertEqual((status, body), (200, b"/p?x h abcd"))

    def test_handler_reads_decoded_chunks_by_content_length(self) -> None:
        for chunks in ([], [b'{"hello":', b'"world"}'], ["挨拶".encode(), b"x" * (server.HANDLER_MEMORY_LIMIT + 1)]):
            with self.subTest(size=sum(map(len, chunks))):
                status, headers, body = self.request(
                    "POST", "/x", entry="/api/handler", body=iter(chunks),
                    headers={"Trailer": "Digest", "Content-Type": "application/json"},
                )
                sent = b"".join(chunks)
                self.assertEqual((status, body), (201, sent[::-1]))
                self.assertEqual(headers.get("x-seen-content-length"), str(len(sent)))
                self.assertEqual(headers["x-seen-content-type"], "application/json")
                self.assertNotIn("x-seen-transfer-encoding", headers)
                self.assertNotIn("x-seen-trailer", headers)

    def test_handler_sees_one_length_and_no_chunk_extensions_or_trailers(self) -> None:
        request = (
            b"Transfer-Encoding: Chunked\r\nTrailer: Digest\r\nContent-Length: 99\r\n\r\n"
            b"2;part=1\r\nab\r\n1\r\nc\r\n0\r\nDigest: ignored\r\n\r\n"
        )
        with self.held_request("/api/handler", request) as connection:
            with http.client.HTTPResponse(connection) as response:
                response.begin()
                self.assertEqual(response.headers.get_all("x-seen-content-length"), ["3"])
                self.assertIsNone(response.getheader("x-seen-trailer"))
                self.assertIsNone(response.getheader("x-seen-transfer-encoding"))
                self.assertEqual(response.read(), b"cba")

    def test_dispatches_a_fixed_length_handler_before_the_body_arrives(self) -> None:
        # This handler fails immediately. Waiting for the upload before invoking it would hang.
        with self.held_request("/api/raises", b"content-length: 417\r\n\r\n") as connection:
            with http.client.HTTPResponse(connection) as response:
                response.begin()
                self.assertEqual(response.status, 500)

    def test_does_not_pass_partial_chunks_to_a_handler(self) -> None:
        for chunks in (b"4\r\nab", b"2\r\nab\r\n", b"2\r\nab\r\n0\r\n", b"oops\r\n"):
            with self.subTest(chunks=chunks):
                with self.held_request("/api/handler", b"Transfer-Encoding: chunked\r\n\r\n" + chunks) as connection:
                    connection.shutdown(socket.SHUT_WR)
                    with http.client.HTTPResponse(connection) as response:
                        response.begin()
                        self.assertEqual(response.status, 400)

    def test_limits_concurrent_chunked_uploads_only(self) -> None:
        limit = server.HANDLER_UPLOADS
        server.HANDLER_UPLOADS = 1
        try:
            with self.held_request("/api/handler", b"Transfer-Encoding: chunked\r\n\r\n") as pending:
                until = time.monotonic() + 5
                while not self.instance.uploads:
                    if time.monotonic() >= until:
                        self.fail("handler upload never started")
                    time.sleep(0.01)
                self.assertEqual(self.request("POST", "/x", entry="/api/handler", body=iter([b"a"]))[0], 503)
                self.assertEqual(self.request("POST", "/x", entry="/api/handler", body=b"a")[0], 201)
                pending.sendall(b"0\r\n\r\n")
                with http.client.HTTPResponse(pending) as response:
                    response.begin()
                    self.assertEqual(response.status, 201)
            self.assertEqual(self.request("POST", "/x", entry="/api/handler", body=iter([b"a"]))[0], 201)
        finally:
            server.HANDLER_UPLOADS = limit

    def test_chunked_upload_deadline_interrupts_an_incomplete_line(self) -> None:
        seconds = server.HANDLER_UPLOAD_SECONDS
        server.HANDLER_UPLOAD_SECONDS = 0.1
        try:
            with self.held_request("/api/handler", b"Transfer-Encoding: chunked\r\n\r\n1\r\na\r\n2") as pending:
                pending.settimeout(5)
                with http.client.HTTPResponse(pending) as response:
                    response.begin()
                    self.assertEqual(response.status, 408)
            self.assertFalse(self.instance.uploads)
        finally:
            server.HANDLER_UPLOAD_SECONDS = seconds

    def test_bounds_the_body_buffered_for_a_handler(self) -> None:
        limit = server.HANDLER_BODY_LIMIT
        server.HANDLER_BODY_LIMIT = 4
        try:
            for last, expected in ((b"cd", 201), (b"cde", 413)):
                status, _, _ = self.request("POST", "/x", entry="/api/handler", body=iter([b"ab", last]))
                self.assertEqual(status, expected)
            self.assertEqual(self.request("POST", "/x", entry="/api/handler", body=b"abcde")[0], 201)
        finally:
            server.HANDLER_BODY_LIMIT = limit

    def test_serves_wsgi_with_headers_and_without_reserved_ones(self) -> None:
        status, headers, body = self.request(
            "GET",
            "/x",
            entry="/api/wsgi",
            url="https://example.com/api/wsgi?a=b",
            headers={"x-seen": "yes", "x-upwind-other": "no"},
        )
        self.assertEqual(
            (status, headers["x-seen"], headers["x-reserved"], body),
            (200, "yes", "", b"/api/wsgi?a=b example.com "),
        )

    def test_leaves_a_header_named_with_an_underscore_out_of_the_environ(self) -> None:
        # In an environ, `X_Forwarded_For` is `X-Forwarded-For`: the header a host sets and an
        # application believes, which its visitor would otherwise add to, or bring where there is none.
        status, _, answered = self.request(
            "POST",
            "/x",
            entry="/api/environ",
            body=b"payload",
            headers={
                "X-Forwarded-For": "203.0.113.7",
                "X_Forwarded_For": "198.51.100.1",
                "X-Forwarded_Proto": "http",
                "X_User": "somebody",
                "x_upwind_other": "no",
                "Content-Type": "application/json",
                "Content_Type": "text/plain",
                "Content_Length": "0",
            },
        )
        self.assertEqual(status, 200)
        seen = json.loads(answered)
        environ = seen["environ"]
        self.assertEqual(environ["HTTP_X_FORWARDED_FOR"], "203.0.113.7")
        self.assertEqual(environ["CONTENT_TYPE"], "application/json")
        # The length of the body is the one it was sent with, so all of it is there to read.
        self.assertEqual((environ["CONTENT_LENGTH"], seen["body"]), ("7", "payload"))
        others = {"HTTP_X_FORWARDED_PROTO", "HTTP_X_USER", "HTTP_X_UPWIND_OTHER"}
        self.assertEqual(others & environ.keys(), set())

    def test_joins_the_values_of_a_header_sent_twice(self) -> None:
        connection = http.client.HTTPConnection("127.0.0.1", self.instance.server_address[1], timeout=10)
        connection.putrequest("GET", "/x")
        connection.putheader(server.CONTROL_TOKEN_HEADER, TOKEN)
        connection.putheader(server.ENTRY_HEADER, "/api/environ")
        connection.putheader(server.REQUEST_URL_HEADER, "http://example.com/x")
        connection.putheader("X-Seen", "one")
        connection.putheader("x-seen", "two")
        connection.endheaders()
        environ = json.loads(connection.getresponse().read())["environ"]
        connection.close()
        self.assertEqual(environ["HTTP_X_SEEN"], "one,two")

    def test_serves_asgi_streaming_after_its_lifespan_started(self) -> None:
        status, _, body = self.request("POST", "/x", entry="/api/asgi", url="https://example.com/api/asgi", body=b"payload")
        self.assertEqual((status, body), (200, b"one two payload /api/asgi 1"))
        # The lifespan starts once, whatever number of requests follow.
        self.assertEqual(self.request("POST", "/x", entry="/api/asgi", body=b"")[2][-1:], b"1")

    def test_imports_a_function_on_its_first_request_only(self) -> None:
        marker = os.path.join(self.marker, "imported")
        self.assertFalse(os.path.exists(marker))
        self.assertEqual(self.request("GET", "/x", entry="/api/lazy")[2], b"lazy")
        self.assertTrue(os.path.exists(marker))

    def test_answers_500_for_a_module_that_fails_or_defines_no_entry(self) -> None:
        self.assertEqual(self.request("GET", "/x", entry="/api/broken")[0], 500)
        self.assertEqual(self.request("GET", "/x", entry="/api/none")[0], 500)
        self.assertEqual(self.request("GET", "/x", entry="/api/missing")[0], 404)

    def test_imports_a_file_once_for_every_pathname_it_answers(self) -> None:
        first = self.request("GET", "/x", entry="/api/alias")[2].split()
        second = self.request("GET", "/x", entry="/api/alias/index")[2].split()
        # One module: the same state, and each request counted by it.
        self.assertEqual((first[0], second[0]), (first[0], first[0]))
        self.assertEqual(int(second[1]), int(first[1]) + 1)

    def test_shares_a_module_another_function_imported_first(self) -> None:
        self.assertEqual(self.request("GET", "/x", entry="/api/imports_state")[2], b"imports_state")
        # The module the first function imported, not a second copy that starts over.
        self.assertEqual(
            self.request("GET", "/x", entry="/api/shared_state")[2], b"imports_state,shared_state"
        )

    def test_loads_a_module_whose_directory_is_no_module_name_from_its_file(self) -> None:
        for _ in range(2):
            status, _, body = self.request("GET", "/x", entry="/api/v1.0/dotted")
            self.assertEqual((status, body), (200, b"api.v1.0.api/v1%2E0/dotted"))

    def test_serves_a_function_beside_another_function_of_its_directory_name(self) -> None:
        # `api.reports` is a module, not a package: its neighbour loads from its file alone.
        self.assertEqual(self.request("GET", "/x", entry="/api/reports/daily")[::2], (200, b"api.reports.daily"))
        self.assertEqual(self.request("GET", "/x", entry="/api/reports")[::2], (200, b"reports"))

    def test_keeps_a_dotted_file_apart_from_the_module_its_name_reads_as(self) -> None:
        # In the package Vercel's name puts it in: its relative import resolves as on Vercel.
        dotted = b"dotted api.charts.api/charts%2Edaily from api.charts.helpers"
        for _ in range(2):
            self.assertEqual(self.request("GET", "/x", entry="/api/charts.daily")[::2], (200, dotted))
            self.assertEqual(self.request("GET", "/x", entry="/api/charts/daily")[::2], (200, b"nested api.charts.daily"))

    def test_imports_a_module_that_failed_again_on_the_next_request(self) -> None:
        self.assertEqual(self.request("GET", "/x", entry="/api/flaky")[0], 500)
        open(os.path.join(self.marker, "flaky-ready"), "w").close()
        self.assertEqual(self.request("GET", "/x", entry="/api/flaky")[::2], (200, b"ready"))

    def test_ends_an_asgi_response_before_the_work_the_application_does_after(self) -> None:
        try:
            started = time.monotonic()
            status, _, body = self.request("GET", "/x", entry="/api/background")
            self.assertEqual((status, body), (200, b"sent"))
            self.assertLess(time.monotonic() - started, 5)
            self.assertFalse(os.path.exists(os.path.join(self.marker, "background-done")))
        finally:
            open(os.path.join(self.marker, "background-release"), "w").close()
        self.wait_for("background-done")

    def test_starts_one_application_without_holding_up_another(self) -> None:
        self.assertEqual(self.request("GET", "/x", entry="/api/asgi")[0], 200)
        results: list[tuple[int, bytes]] = []

        def slow() -> None:
            status, _, body = self.request("GET", "/x", entry="/api/slow_start")
            results.append((status, body))

        thread = threading.Thread(target=slow)
        thread.start()
        try:
            self.wait_for("slow-starting")
            started = time.monotonic()
            self.assertEqual(self.request("GET", "/x", entry="/api/asgi")[0], 200)
            self.assertLess(time.monotonic() - started, 1.0)
        finally:
            open(os.path.join(self.marker, "slow-release"), "w").close()
            thread.join()
        self.assertEqual(results, [(200, b"started")])

    def test_marks_the_wsgi_input_as_ending_with_the_body(self) -> None:
        status, _, body = self.request("POST", "/x", entry="/api/terminated", body=iter([b"ab", b"cd"]))
        self.assertEqual((status, body), (200, b"abcd"))
        status, _, body = self.request("POST", "/x", entry="/api/terminated", body=b"fixed")
        self.assertEqual((status, body), (200, b"fixed"))

    def test_answers_500_for_a_handler_that_fails_before_it_writes(self) -> None:
        self.assertEqual(self.request("GET", "/x", entry="/api/raises")[0], 500)
        status, headers, _ = self.request("POST", "/x", entry="/api/raises", body=b"")
        self.assertEqual((status, "x-started" in headers), (500, False))

    def test_answers_500_for_a_handler_that_times_out_before_it_writes(self) -> None:
        # The standard library's server ends the request there, and answers nothing.
        with logged() as messages:
            status, headers, _ = self.request("GET", "/x", entry="/api/times_out")
        self.assertEqual((status, "x-started" in headers), (500, False))
        self.assertIn("TimeoutError: the other service did not answer", "".join(messages))

    def test_answers_500_alone_for_a_handler_that_fails_after_a_continue(self) -> None:
        status, headers, _ = self.request(
            "POST", "/x", entry="/api/raises", body=b"x", headers={"expect": "100-continue"}
        )
        self.assertEqual((status, "x-started" in headers), (500, False))

    def test_answers_500_for_a_status_line_that_would_end_the_line(self) -> None:
        attack = "OK%0D%0Aset-cookie: session=attacker"
        for entry, headers in (
            ("/api/status_wsgi", {"x-status": f"200 {attack}"}),
            ("/api/status_wsgi", {"x-status": "2000 OK"}),
            ("/api/status_wsgi", {"x-status": "%EF%BC%92%EF%BC%90%EF%BC%90 OK"}),
            ("/api/status_handler", {"x-reason": attack}),
        ):
            with self.subTest(entry=entry, headers=headers):
                status, sent, _ = self.request("GET", "/x", entry=entry, headers=headers)
                self.assertEqual((status, "set-cookie" in sent), (500, False))
        for entry, headers, expected in (
            ("/api/status_wsgi", {"x-status": "201 Made it"}, 201),
            ("/api/status_wsgi", {"x-status": "202"}, 202),
            ("/api/status_handler", {"x-reason": "Fine\tthanks"}, 200),
        ):
            with self.subTest(entry=entry, headers=headers):
                status, _, body = self.request("GET", "/x", entry=entry, headers=headers)
                self.assertEqual((status, body), (expected, b"status"))

    def test_answers_500_for_a_header_that_would_end_the_header(self) -> None:
        for entry, headers in (
            ("/api/injected", {}),
            ("/api/injected_wsgi", {"x-value": "a%0D%0Aset-cookie: session=attacker"}),
            ("/api/injected_asgi", {}),
            # Not Latin-1, which PEP 3333 asks for: the 500 is the response's only status line.
            ("/api/injected_wsgi", {"x-value": "%E2%9C%93"}),
        ):
            with self.subTest(entry=entry, headers=headers):
                status, sent, _ = self.request("GET", "/x", entry=entry, headers=headers)
                self.assertEqual((status, "set-cookie" in sent, "x-value" in sent), (500, False, False))
        # Decoded from the request, as an application may decode it.
        status, sent, _ = self.request(
            "GET",
            "/x",
            entry="/api/injected_wsgi",
            headers={"x-value": "plain"},
        )
        self.assertEqual((status, sent["x-value"]), (200, "plain"))

    def test_finds_an_entry_by_its_percent_encoded_pathname(self) -> None:
        status, _, body = self.request("GET", "/x", entry=urllib.parse.quote("/api/挨拶"))
        self.assertEqual((status, body.decode()), (200, "こんにちは"))
        self.assertEqual(self.request("GET", "/x", entry="/api/%FF")[0], 404)

    def test_tells_an_asgi_application_when_its_client_has_gone(self) -> None:
        connection = socket.create_connection(("127.0.0.1", self.instance.server_address[1]), timeout=10)
        connection.sendall(
            (
                "GET /x HTTP/1.1\r\nhost: example.com\r\ncontent-length: 0\r\n"
                f"{server.CONTROL_TOKEN_HEADER}: {TOKEN}\r\n"
                f"{server.ENTRY_HEADER}: /api/waits\r\n"
                f"{server.REQUEST_URL_HEADER}: http://example.com/api/waits\r\n\r\n"
            ).encode()
        )
        self.wait_for("waiting")
        # Still connected: no disconnect yet.
        time.sleep(0.2)
        self.assertFalse(os.path.exists(os.path.join(self.marker, "http.disconnect")))
        connection.close()
        self.wait_for("http.disconnect")

    def wait_for(self, name: str) -> None:
        deadline = time.monotonic() + 5
        while not os.path.exists(os.path.join(self.marker, name)):
            if time.monotonic() > deadline:
                self.fail(f"no {name}")
            time.sleep(0.02)

    def test_fails_a_request_alone_whose_function_exits(self) -> None:
        for entry, others in zip(LEAVES, ("/api/handler", "/api/wsgi", "/api/asgi"), strict=True):
            for how, error in (
                ("argparse", "SystemExit: 2"),
                ("exit", "SystemExit: 0"),
                ("interrupt", "KeyboardInterrupt"),
                ("generator", "GeneratorExit"),
            ):
                with self.subTest(entry=entry, how=how):
                    with logged() as messages:
                        self.assertEqual(self.request("GET", f"{entry}?{how}", entry=entry)[0], 500)
                    # Logged with where it was raised.
                    self.assertEqual(len(messages), 1)
                    self.assertIn(f'"{entry[1:]}.py" failed:', messages[0])
                    self.assertIn("in leave", messages[0])
                    self.assertIn(error, messages[0])
                    self.assertEqual(self.request("GET", "/x", entry=others)[0], 200)

    def test_cuts_a_response_short_whose_function_exits(self) -> None:
        for entry in LEAVES:
            with self.subTest(entry=entry), logged() as messages:
                connection = self.narrow_request(entry, "?exit&late")
                with connection, self.assertRaises(ConnectionResetError):
                    while connection.recv(65536):
                        pass
                self.wait_until_active(0)
                self.assertIn("SystemExit: 0", "".join(messages))
        self.assertEqual(self.request("GET", "/x", entry="/api/asgi")[0], 200)

    def test_keeps_the_event_loop_whatever_an_asgi_application_leaves_on_it(self) -> None:
        for how, status in (("task", 200), ("awaited", 500), ("callback", 200), ("stop", 200), ("after", 200)):
            with self.subTest(how=how), logged() as messages:
                answer = self.request("GET", f"/x?{how}", entry="/api/leaves_the_loop")
                self.assertEqual((answer[0], answer[2]), (status, b"whole" if status == 200 else b"Internal Server Error\n"))
                self.wait_until_active(0)
                self.assertEqual("SystemExit: 3" in "".join(messages), how != "stop")
                self.assertEqual(self.request("GET", "/x", entry="/api/asgi")[0], 200)
        # asyncio says of a task nobody awaits that it failed once it is collected: before the last
        # test, whose `OK` ends what the suite writes.
        gc.collect()

    def test_answers_500_for_an_asgi_lifespan_that_exits_as_it_starts(self) -> None:
        # Each request starts it anew, as one of a module that fails to import does.
        for _ in range(2):
            with logged() as messages:
                self.assertEqual(self.request("GET", "/x", entry="/api/lifespan_exits")[0], 500)
            self.assertIn("SystemExit: no database", "".join(messages))
        self.assertEqual(self.request("GET", "/x", entry="/api/asgi")[0], 200)

    def got(self) -> list[object]:
        """What the functions of `STORES` got of the bodies sent since it was last asked."""
        module = importlib.import_module("api._got")
        found, module.GOT[:] = list(module.GOT), []
        return found

    def cut_uploads(self) -> list[tuple[str, bytes, bool]]:
        """Uploads whose client closes the connection before the body's end: a name, what is sent,
        and whether the length is known."""
        return [
            ("part of a length", b"content-length: 10\r\n\r\nabc", True),
            ("none of a length", b"content-length: 10\r\n\r\n", True),
            ("no chunk", CHUNKED + b"\r\n", False),
            ("part of a chunk's size", CHUNKED + b"\r\n" + chunks(b"ab") + b"1", False),
            ("part of a chunk", CHUNKED + b"\r\n4\r\nab", False),
            ("a chunk without its end", CHUNKED + b"\r\n2\r\nab", False),
            ("no last chunk", CHUNKED + b"\r\n" + chunks(b"ab"), False),
            ("part of the last chunk", CHUNKED + b"\r\n" + chunks(b"ab") + b"0\r\n", False),
            # A Worker ends the request itself whole; the Function's own last chunk is missing.
            ("no last chunk of the Function's", FUNCTION_CHUNKS + b"\r\n" + chunks(chunks(b"ab")) + LAST_CHUNK, False),
            ("part of a chunk of the Function's", FUNCTION_CHUNKS + b"\r\n" + chunks(b"4\r\nab") + LAST_CHUNK, False),
            ("nothing of the Function's", FUNCTION_CHUNKS + b"\r\n" + LAST_CHUNK, False),
        ]

    def test_fails_the_read_of_a_body_that_is_cut_short(self) -> None:
        for entry, told in zip(STORES, ("ConnectionResetError", "ConnectionResetError", "http.disconnect"), strict=True):
            for name, sent, has_length in self.cut_uploads():
                with self.subTest(entry=entry, upload=name), logged() as messages:
                    self.got()
                    with self.held_request(entry, sent) as connection:
                        connection.shutdown(socket.SHUT_WR)
                        with http.client.HTTPResponse(connection) as response:
                            response.begin()
                            self.assertEqual(response.status, 400)
                    # A handler class is given a chunked body once all of it has come.
                    self.assertEqual(self.got(), [told] if has_length or entry != "/api/stores_handler" else [])
                    self.assertEqual(
                        messages,
                        [
                            f'"{entry[1:]}.py" could not read its request to the end: [Errno {errno.ECONNRESET}] '
                            "the client closed the connection before it had sent the whole body"
                        ],
                    )

    def test_fails_the_read_of_a_body_whose_client_has_gone(self) -> None:
        for entry, told in zip(STORES, ("ConnectionResetError", "ConnectionResetError", "http.disconnect"), strict=True):
            for reset in (False, True):
                with self.subTest(entry=entry, reset=reset):
                    self.got()
                    connection = self.held_request(entry, b"content-length: 10\r\n\r\nabc")
                    self.wait_until_active(1)
                    if reset:
                        connection.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
                    connection.close()
                    self.wait_until_active(0)
                    self.assertEqual(self.got(), [told])

    def test_answers_408_to_a_client_that_withholds_its_body(self) -> None:
        idle = server.Request.timeout
        server.Request.timeout = 0.2
        try:
            for entry, told in zip(STORES, ("TimeoutError", "TimeoutError", "http.disconnect"), strict=True):
                with self.subTest(entry=entry), logged() as messages:
                    self.got()
                    with self.held_request(entry, b"content-length: 10\r\n\r\nabc") as connection:
                        with http.client.HTTPResponse(connection) as response:
                            response.begin()
                            self.assertEqual(response.status, 408)
                    self.assertEqual(self.got(), [told])
                    self.assertEqual(messages, [f'"{entry[1:]}.py" could not read its request to the end: timed out'])
        finally:
            server.Request.timeout = idle

    def test_answers_400_whatever_an_asgi_application_makes_of_a_cut_body(self) -> None:
        # One that takes the disconnect for the body's end, whose answer would say of the part that
        # came that it was all of it, and one that raises an error of its own, which is logged.
        for entry, message in (("/api/reads", ""), ("/api/raises_at_a_disconnect", "RuntimeError: the client is gone")):
            with self.subTest(entry=entry), logged() as messages:
                with self.held_request(entry, b"content-length: 10\r\n\r\nabc") as connection:
                    connection.shutdown(socket.SHUT_WR)
                    with http.client.HTTPResponse(connection) as response:
                        response.begin()
                        self.assertEqual(response.status, 400)
                self.assertIn(message, "".join(messages))
        # Once some of the answer has gone out, the rest of it is cut short.
        with self.held_request("/api/echoes", b"content-length: 10\r\n\r\nabc") as connection:
            received = b""
            while not received.endswith(b"abc"):
                received += connection.recv(65536)
            connection.shutdown(socket.SHUT_WR)
            with self.assertRaises(ConnectionResetError):
                connection.recv(1)

    def test_takes_a_body_out_of_the_chunks_the_app_function_put_it_in(self) -> None:
        inner = chunks(b"ab", b"cdefg") + LAST_CHUNK
        for entry in STORES:
            for name, sent in (
                ("as they were made", chunks(inner)),
                ("a byte at a time", chunks(*(inner[at : at + 1] for at in range(len(inner))))),
            ):
                with self.subTest(entry=entry, chunks=name):
                    self.got()
                    with self.held_request(entry, FUNCTION_CHUNKS + b"\r\n" + sent + LAST_CHUNK) as connection:
                        with http.client.HTTPResponse(connection) as response:
                            response.begin()
                            self.assertEqual(response.status, 200)
                    self.assertEqual(self.got(), [b"abcdefg"])
            with self.subTest(entry=entry, chunks="the request's own last one missing"):
                with self.held_request(entry, FUNCTION_CHUNKS + b"\r\n" + chunks(inner)) as connection:
                    connection.shutdown(socket.SHUT_WR)
                    with http.client.HTTPResponse(connection) as response:
                        response.begin()
                        self.assertEqual(response.status, 200)
                self.assertEqual(self.got(), [b"abcdefg"])
        # An upload that only looks like that is the client's own.
        self.assertEqual(self.request("POST", "/x", entry="/api/stores_wsgi", body=iter([inner]))[0], 200)
        self.assertEqual(self.got(), [inner])

    def test_answers_a_client_that_is_still_sending_a_body_nobody_reads(self) -> None:
        upload = b"x" * (8 << 20)
        for entry in REFUSES:
            for name, body in (("a length", upload), ("chunks", iter([upload]))):
                with self.subTest(entry=entry, framing=name):
                    status, _, answer = self.request("POST", "/x", entry=entry, body=body)
                    self.assertEqual((status, answer), (413, b"too large"))
        # The server's own answers, which run no function.
        for expected, entry, token in ((403, "/api/refuses_wsgi", "wrong"), (404, "/api/unknown", TOKEN), (500, "/api/none", TOKEN)):
            with self.subTest(status=expected):
                self.assertEqual(self.request("POST", "/x", entry=entry, token=token, body=upload)[0], expected)
        with mock.patch.object(server, "HANDLER_BODY_LIMIT", 4):
            self.assertEqual(self.request("POST", "/x", entry="/api/handler", body=iter([upload]))[0], 413)

    def test_reads_on_what_a_function_left_of_a_body_within_limits(self) -> None:
        def trickle(connection: socket.socket) -> None:
            while True:
                connection.sendall(b"x")
                time.sleep(0.01)

        def flood(connection: socket.socket) -> None:
            while True:
                connection.sendall(b"x" * 65536)

        for name, limits, sends in (
            ("a client that sends no more", {"LINGER_IDLE_SECONDS": 0.2}, None),
            ("a client that sends on slowly", {"LINGER_SECONDS": 0.3}, trickle),
            ("a client that sends on without end", {"LINGER_BYTES": 1 << 20}, flood),
        ):
            for entry in REFUSES:
                with self.subTest(client=name, entry=entry), mock.patch.multiple(server, **limits):
                    self.wait_until_closed()
                    started = time.monotonic()
                    with self.held_request(entry, b"content-length: 1000000000000\r\n\r\nx") as connection:
                        # The answer is there at once, and holds no request in flight.
                        received = b""
                        while data := connection.recv(65536):
                            received += data
                        self.assertTrue(received.endswith(b"too large"))
                        self.wait_until_active(0)
                        if sends is not None:
                            with self.assertRaises((BrokenPipeError, ConnectionResetError)):
                                sends(connection)
                        self.wait_until_closed()
                    self.assertLess(time.monotonic() - started, 1.5)

    def wait_until_closed(self) -> None:
        deadline = time.monotonic() + 10
        while threads := connection_threads():
            if time.monotonic() > deadline:
                self.fail(f"{len(threads)} connections still open")
            time.sleep(0.01)

    def test_keeps_the_connections_of_a_burst_until_it_takes_them(self) -> None:
        # Not serving yet, as in a burst that comes faster than connections are taken: the kernel
        # holds them. One it has no room for connects once its client tries again, a second later.
        instance = server.Server(("127.0.0.1", 0), self.root, {}, TOKEN)
        with contextlib.ExitStack() as opened:
            opened.callback(close, instance)
            for _ in range(100):
                opened.enter_context(socket.create_connection(instance.server_address, timeout=0.5))

    def test_serves_requests_in_parallel(self) -> None:
        results: list[int] = []
        started = time.monotonic()
        threads = [
            threading.Thread(target=lambda: results.append(self.request("GET", "/x", entry="/api/slow")[0]))
            for _ in range(4)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        self.assertEqual(results, [200] * 4)
        self.assertLess(time.monotonic() - started, 1.5)


class DrainTest(unittest.TestCase):
    def test_waits_for_requests_in_flight_and_drains_on_a_signal(self) -> None:
        root = tempfile.mkdtemp(prefix="upwind-python-drain-")
        try:
            os.makedirs(os.path.join(root, "drainapi"))
            with open(os.path.join(root, "drainapi", "slow.py"), "w", encoding="utf-8") as file:
                file.write(
                    textwrap.dedent(
                        """
                        import time

                        def app(environ, start_response):
                            time.sleep(0.4)
                            start_response("200 OK", [])
                            return [b"done"]
                        """
                    )
                )
            sys.path.insert(0, root)
            instance = server.Server(("127.0.0.1", 0), root, {"/slow": "drainapi/slow.py"}, TOKEN)
            thread = threading.Thread(target=instance.serve_forever, daemon=True)
            thread.start()
            port = instance.server_address[1]

            def get(method: str, path: str, entry: str | None = None) -> tuple[int, bytes]:
                connection = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
                headers = {server.CONTROL_TOKEN_HEADER: TOKEN}
                if entry:
                    headers[server.ENTRY_HEADER] = entry
                    headers[server.REQUEST_URL_HEADER] = f"http://example.com{path}"
                connection.request(method, path, headers=headers)
                response = connection.getresponse()
                result = (response.status, response.read())
                connection.close()
                return result

            slow: list[tuple[int, bytes]] = []
            worker = threading.Thread(target=lambda: slow.append(get("GET", "/x", "/slow")))
            worker.start()
            # In flight once the server counts it, however long the thread took to start.
            deadline = time.monotonic() + 5
            while json.loads(get("GET", "/__upwind/tasks")[1])["activeRequests"] != 1:
                self.assertLess(time.monotonic(), deadline, "the request never started")
                time.sleep(0.01)
            status, body = get("POST", "/__upwind/drain")
            self.assertEqual(
                (status, json.loads(body)),
                (200, {"v": 1, "drained": True, "activeRequests": 0, "backgroundTasks": 0, "draining": False}),
            )
            # The host's drain answered once the request in flight had, and asks nothing to stop.
            worker.join()
            self.assertEqual(slow, [(200, b"done")])
            self.assertEqual(get("GET", "/x", "/slow"), (200, b"done"))
            # A signal's drain stops taking requests.
            self.assertTrue(instance.drain(1.0))
            self.assertEqual(get("GET", "/x", "/slow")[0], 503)
            self.assertEqual(json.loads(get("GET", "/__upwind/tasks")[1])["draining"], True)
            instance.shutdown()
            close(instance)
        finally:
            if root in sys.path:
                sys.path.remove(root)
            shutil.rmtree(root, ignore_errors=True)


class ProcessTest(unittest.TestCase):
    """The server as a host starts it: its own process, configured by its environment."""

    def start(self, root: str, token: str) -> subprocess.Popen[bytes]:
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            self.port = probe.getsockname()[1]
        environment = {
            "PATH": os.environ.get("PATH", ""),
            "PORT": str(self.port),
            "UPWIND_CONTROL_TOKEN": token,
            "UPWIND_PYTHON_ROOT": root,
            "UPWIND_PYTHON_ENTRIES": os.path.join(root, "entries.json"),
        }
        return subprocess.Popen(
            [sys.executable, "-I", "-B", os.path.join(HERE, "server.py")],
            env=environment,
            stderr=subprocess.PIPE,
        )

    def get(self, path: str, entry: str | None = None) -> tuple[int, bytes]:
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {server.CONTROL_TOKEN_HEADER: TOKEN}
        if entry:
            headers[server.ENTRY_HEADER] = entry
            headers[server.REQUEST_URL_HEADER] = f"http://example.com{path}"
        connection.request("GET", path, headers=headers)
        response = connection.getresponse()
        result = (response.status, response.read())
        connection.close()
        return result

    @contextlib.contextmanager
    def serving(self, functions: dict[str, str]) -> Iterator[tuple[str, subprocess.Popen[bytes]]]:
        """The server, answering for a project of these functions: its root, and its process."""
        root = tempfile.mkdtemp(prefix="upwind-python-process-")
        try:
            os.makedirs(os.path.join(root, "api"))
            for name, source in functions.items():
                with open(os.path.join(root, "api", f"{name}.py"), "w", encoding="utf-8") as file:
                    file.write(textwrap.dedent(source))
            with open(os.path.join(root, "entries.json"), "w", encoding="utf-8") as file:
                json.dump({"entries": {f"/api/{name}": {"file": f"api/{name}.py"} for name in functions}}, file)
            process = self.start(root, TOKEN)
            try:
                deadline = time.monotonic() + 10
                while True:
                    try:
                        if self.get("/__upwind/ready")[0] == 200:
                            break
                    except OSError:
                        pass
                    self.assertLess(time.monotonic(), deadline, "the server never answered ready")
                    time.sleep(0.05)
                yield root, process
            finally:
                if process.poll() is None:
                    process.kill()
                    process.wait()
                process.stderr.close()
        finally:
            shutil.rmtree(root, ignore_errors=True)

    def test_keeps_the_control_token_from_the_project_and_stops_on_sigterm(self) -> None:
        env = """
            import os

            def app(environ, start_response):
                start_response("200 OK", [])
                return [os.environ.get("UPWIND_CONTROL_TOKEN", "absent").encode(), b" ", os.getcwd().encode()]
        """
        with self.serving({"env": env}) as (root, process):
            self.assertEqual(self.get("/api/env", "/api/env"), (200, f"absent {os.path.realpath(root)}".encode()))
            process.send_signal(signal.SIGTERM)
            self.assertEqual(process.wait(timeout=10), 0)

    def test_stops_on_sigterm_whatever_exits_in_an_asgi_function(self) -> None:
        exits = """
            import sys

            async def app(scope, receive, send):
                sys.exit(f"left by {scope['type']}")
        """
        # A lifespan that starts, and exits as it ends: another's still ends.
        ends = """
            import sys

            async def app(scope, receive, send):
                if scope["type"] == "lifespan":
                    await receive()
                    await send({"type": "lifespan.startup.complete"})
                    await receive()
                    print("ending NAME", file=sys.stderr, flush=True)
                    sys.exit("left by NAME")
                await send({"type": "http.response.start", "status": 200, "headers": []})
                await send({"type": "http.response.body", "body": b"NAME"})
        """
        functions = {"exits": exits, "one": ends.replace("NAME", "one"), "two": ends.replace("NAME", "two")}
        with self.serving(functions) as (_, process):
            self.assertEqual(self.get("/x", "/api/exits")[0], 500)
            for name in ("one", "two"):
                self.assertEqual(self.get("/x", f"/api/{name}"), (200, name.encode()))
            process.send_signal(signal.SIGTERM)
            _, stderr = process.communicate(timeout=10)
            self.assertEqual(process.returncode, 0)
            for text in (b"left by lifespan", b"ending one", b"left by one", b"ending two", b"left by two"):
                self.assertIn(text, stderr)

    def test_refuses_to_start_without_a_long_enough_token(self) -> None:
        root = tempfile.mkdtemp(prefix="upwind-python-process-")
        try:
            with open(os.path.join(root, "entries.json"), "w", encoding="utf-8") as file:
                json.dump({"entries": {}}, file)
            process = self.start(root, "short")
            _, stderr = process.communicate(timeout=10)
            self.assertEqual(process.returncode, 1)
            self.assertIn(b"UPWIND_CONTROL_TOKEN", stderr)
        finally:
            shutil.rmtree(root, ignore_errors=True)

    def test_says_which_port_it_cannot_listen_on(self) -> None:
        with self.serving({}) as (root, _):
            environment = {
                "PATH": os.environ.get("PATH", ""),
                "PORT": str(self.port),
                "UPWIND_CONTROL_TOKEN": TOKEN,
                "UPWIND_PYTHON_ROOT": root,
                "UPWIND_PYTHON_ENTRIES": os.path.join(root, "entries.json"),
            }
            second = subprocess.run(
                [sys.executable, "-I", "-B", os.path.join(HERE, "server.py")],
                env=environment,
                stderr=subprocess.PIPE,
                timeout=10,
            )
            self.assertEqual(second.returncode, 1)
            self.assertIn(f"cannot listen on port {self.port}: ".encode(), second.stderr)
            self.assertNotIn(b"Traceback", second.stderr)


class LifespanShutdownTest(unittest.TestCase):
    @contextlib.contextmanager
    def lifespans(self) -> Iterator[server.Lifespans]:
        lifespans = server.Lifespans()
        try:
            yield lifespans
        finally:

            async def settled() -> None:
                tasks = [task for task in asyncio.all_tasks() if task is not asyncio.current_task()]
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)

            lifespans.run(settled())
            lifespans.close()
            lifespans.thread.join(5)
            lifespans.loop.close()

    def test_ends_every_lifespan_at_once_and_cancels_one_too_slow_to_end(self) -> None:
        ended: list[str] = []

        def application(name: str, stalls: bool) -> object:
            async def app(scope: dict, receive: object, send: object) -> None:
                await receive()  # type: ignore[operator]
                await send({"type": "lifespan.startup.complete"})  # type: ignore[operator]
                await receive()  # type: ignore[operator]
                try:
                    if stalls:
                        await asyncio.sleep(60)
                    ended.append(name)
                    await send({"type": "lifespan.shutdown.complete"})  # type: ignore[operator]
                except asyncio.CancelledError:
                    ended.append(f"{name} cancelled")
                    raise

            return app

        with self.lifespans() as lifespans:
            for app in (application("slow", True), application("quick", False)):
                lifespans.start(app)
            started = time.monotonic()
            lifespans.shutdown(0.5)
            self.assertLess(time.monotonic() - started, 3)
            deadline = time.monotonic() + 5
            while len(ended) < 2 and time.monotonic() < deadline:
                time.sleep(0.02)
            self.assertEqual(sorted(ended), ["quick", "slow cancelled"])

    def test_stops_waiting_for_an_application_that_holds_up_the_event_loop(self) -> None:
        held = threading.Event()

        async def app(scope: dict, receive: object, send: object) -> None:
            await receive()  # type: ignore[operator]
            await send({"type": "lifespan.startup.complete"})  # type: ignore[operator]
            await receive()  # type: ignore[operator]
            held.wait(20)

        with self.lifespans() as lifespans, logged() as messages:
            lifespans.start(app)
            started = time.monotonic()
            try:
                lifespans.shutdown(0.1)
                self.assertLess(time.monotonic() - started, 5)
            finally:
                held.set()
            self.assertIn("held up", "".join(messages))

    def test_logs_once_why_a_lifespan_failed_to_end(self) -> None:
        def application(raises: bool) -> object:
            async def app(scope: dict, receive: object, send: object) -> None:
                await receive()  # type: ignore[operator]
                await send({"type": "lifespan.startup.complete"})  # type: ignore[operator]
                await receive()  # type: ignore[operator]
                await send({"type": "lifespan.shutdown.failed", "message": "no connection"})  # type: ignore[operator]
                if raises:
                    # As Starlette does, which says it in the message as well.
                    raise RuntimeError("no connection")

            return app

        for raises in (False, True):
            with self.subTest(raises=raises), self.lifespans() as lifespans, logged() as messages:
                lifespans.start(application(raises))
                lifespans.shutdown(5)
                self.assertEqual(len([message for message in messages if "no connection" in message]), 1, messages)


class ModuleNameTest(unittest.TestCase):
    def test_names_modules_as_vercel_does(self) -> None:
        self.assertEqual(server.module_name("api/compute.py"), "api.compute")
        self.assertEqual(server.module_name("api/v1/__init__.py"), "api.v1")
        self.assertEqual(server.module_name("api\\x.py"), "api.x")

    def test_names_a_module_whose_path_has_a_dot_in_its_package_by_its_path(self) -> None:
        self.assertEqual(server.module_name("api/v1.0/x.py"), "api.v1.0.api/v1%2E0/x")
        self.assertEqual(server.module_name("api/charts.daily.py"), "api.charts.api/charts%2Edaily")
        self.assertNotEqual(server.module_name("api/a%2Eb.c.py"), server.module_name("api/a.b.c.py"))
        self.assertFalse(server.importable(server.module_name("api/x.csv.py")))
        self.assertTrue(server.importable(server.module_name("api/x-y/z.py")))


if __name__ == "__main__":
    unittest.main()
