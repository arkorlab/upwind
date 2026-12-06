"""Tests for server.py: python3 -m unittest discover -s packages/adapter/src/python."""

from __future__ import annotations

import http.client
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import textwrap
import threading
import time
import unittest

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
                data = self.rfile.read(length) if length else self.rfile.read()
                self.send_response(201)
                self.end_headers()
                self.wfile.write(data[::-1])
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
}

ENTRIES = {
    "/api/handler": "api/handler.py",
    "/api/wsgi": "api/wsgi.py",
    "/api/asgi": "api/asgi.py",
    "/api/slow": "api/slow.py",
    "/api/lazy": "api/lazy.py",
    "/api/broken": "api/broken.py",
    "/api/none": "api/none.py",
    "/api/methodless": "api/methodless.py",
}


class ServerTest(unittest.TestCase):
    root: str
    marker: str
    cwd: str
    instance: server.Server
    thread: threading.Thread

    @classmethod
    def setUpClass(cls) -> None:
        cls.root = tempfile.mkdtemp(prefix="upwind-python-")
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
        cls.instance.server_close()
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

    def test_answers_a_method_the_handler_lacks_with_501(self) -> None:
        self.assertEqual(self.request("PUT", "/x", entry="/api/methodless")[0], 501)
        self.assertEqual(self.request("GET", "/x", entry="/api/methodless")[0], 204)

    def test_reads_a_body_by_length_and_by_chunks(self) -> None:
        status, _, body = self.request("POST", "/x", entry="/api/handler", body=b"abc")
        self.assertEqual((status, body), (201, b"cba"))
        status, _, body = self.request("POST", "/x", entry="/api/wsgi", body=iter([b"ab", b"cd"]), url="http://h/p?x")
        self.assertEqual((status, body), (200, b"/p?x h abcd"))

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
            time.sleep(0.1)
            status, body = get("POST", "/__upwind/drain")
            self.assertEqual(
                (status, json.loads(body)),
                (200, {"v": 1, "drained": True, "activeRequests": 0, "backgroundTasks": 0, "draining": False}),
            )
            # The host's drain answered once the request in flight had, and asks nothing to stop.
            self.assertEqual(slow, [(200, b"done")])
            worker.join()
            self.assertEqual(get("GET", "/x", "/slow"), (200, b"done"))
            # A signal's drain stops taking requests.
            self.assertTrue(instance.drain(1.0))
            self.assertEqual(get("GET", "/x", "/slow")[0], 503)
            self.assertEqual(json.loads(get("GET", "/__upwind/tasks")[1])["draining"], True)
            instance.shutdown()
            instance.server_close()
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

    def test_keeps_the_control_token_from_the_project_and_stops_on_sigterm(self) -> None:
        root = tempfile.mkdtemp(prefix="upwind-python-process-")
        try:
            os.makedirs(os.path.join(root, "api"))
            with open(os.path.join(root, "api", "env.py"), "w", encoding="utf-8") as file:
                file.write(
                    textwrap.dedent(
                        """
                        import os

                        def app(environ, start_response):
                            start_response("200 OK", [])
                            return [os.environ.get("UPWIND_CONTROL_TOKEN", "absent").encode(), b" ", os.getcwd().encode()]
                        """
                    )
                )
            with open(os.path.join(root, "entries.json"), "w", encoding="utf-8") as file:
                json.dump({"entries": {"/api/env": {"file": "api/env.py"}}}, file)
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
                self.assertEqual(self.get("/api/env", "/api/env"), (200, f"absent {os.path.realpath(root)}".encode()))
                process.send_signal(signal.SIGTERM)
                self.assertEqual(process.wait(timeout=10), 0)
            finally:
                if process.poll() is None:
                    process.kill()
                    process.wait()
                process.stderr.close()
        finally:
            shutil.rmtree(root, ignore_errors=True)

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


class ModuleNameTest(unittest.TestCase):
    def test_names_modules_as_vercel_does(self) -> None:
        self.assertEqual(server.module_name("api/compute.py"), "api.compute")
        self.assertEqual(server.module_name("api/v1/__init__.py"), "api.v1")
        self.assertEqual(server.module_name("api\\x.py"), "api.x")


if __name__ == "__main__":
    unittest.main()
