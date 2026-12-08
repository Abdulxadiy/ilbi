"""The production edge: security headers, link tokens kept out of logs, compression and caching.

Runs the shipped Nginx files (frontend/ilbi/nginx.main.conf and nginx.prod.conf)
with a local nginx binary on loopback ports, in front of a throwaway web root
and a throwaway upstream. Nothing of the application is started.

Run: python -m unittest discover -s tests/deployment -p 'test_edge_policy.py' -v
Requires nginx and openssl on PATH (audit SEC-05, SEC-10, OPS-04, OPS-05, OPS-06, OPS-07).
"""
import collections
import getpass
import gzip
import http.client
import json
import os
import re
import shutil
import socket
import ssl
import subprocess
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FRONTEND = ROOT / "frontend/ilbi"
HOST = "production.example"
TOKEN = "synthetic-link-token-0123456789abcdef"


def executable(name):
    path = shutil.which(name) or next(
        (candidate for candidate in (f"/usr/sbin/{name}", f"/usr/local/sbin/{name}") if os.path.exists(candidate)), None
    )
    if not path:
        raise RuntimeError(f"Required test executable is missing: {name}")
    return path


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


PICTURE = b"\x89PNG\r\n\x1a\n" + os.urandom(4096)


class Upstream(BaseHTTPRequestHandler):
    """Stands in for the application: JSON for the API, a picture for /media/."""

    protocol_version = "HTTP/1.1"
    served = collections.Counter()

    def do_GET(self):
        path = self.path.split("?")[0]
        type(self).served[self.path] += 1
        status, content_type, cache = 200, "application/json", None
        if path.startswith("/media/"):
            payload, content_type, cache = PICTURE, "image/png", "public, max-age=3600"
            if path.endswith("missing.png"):
                status, payload, content_type, cache = 404, b"Not found", "text/plain", None
        elif path == "/api/v1/catalog/variants/":
            payload = json.dumps({"results": [{"id": index, "name": f"Mahsulot {index}"} for index in range(400)]}).encode()
        else:
            payload = json.dumps({"path": self.path, "referer": self.headers.get("Referer")}).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        if cache:
            self.send_header("Cache-Control", cache)
        # What Django's own middleware adds to every response.
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Strict-Transport-Security", "max-age=1")
        self.end_headers()
        self.wfile.write(payload)

    do_POST = do_GET

    def log_message(self, *args):
        pass


class EdgePolicyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        nginx, openssl = executable("nginx"), executable("openssl")
        scratch = tempfile.TemporaryDirectory(prefix="ilbi-edge-policy-")
        cls.addClassCleanup(scratch.cleanup)
        cls.folder = folder = Path(scratch.name)
        os.chmod(folder, 0o755)
        for name in ("conf.d", "tls", "logs", "temp", "cache", "web/assets", "downloads", "static"):
            (folder / name).mkdir(parents=True)
        (folder / "web/index.html").write_text("<!doctype html><title>fixture</title>", encoding="utf-8")
        (folder / "web/assets/app.js").write_text("// fixture", encoding="utf-8")
        cls.script = "".join(f"export const value{index} = {index};\n" for index in range(2000))
        (folder / "web/assets/index-4f2a.js").write_text(cls.script, encoding="utf-8")
        (folder / "web/assets/index-4f2a.css").write_text(".rule { color: red }\n" * 400, encoding="utf-8")
        (folder / "web/assets/photo-91bc.png").write_bytes(PICTURE)
        (folder / "downloads/setup.exe").write_bytes(b"MZ" + bytes(4096))
        (folder / "downloads/releases.json").write_text('{"schema": 1}', encoding="utf-8")
        subprocess.run(  # noqa: S603 - fixed arguments, generated paths
            [
                openssl, "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2",
                "-subj", f"/CN={HOST}", "-addext", f"subjectAltName=DNS:{HOST}",
                "-keyout", str(folder / "tls/privkey.pem"), "-out", str(folder / "tls/fullchain.pem"),
            ],
            check=True, capture_output=True, timeout=60,
        )

        upstream = ThreadingHTTPServer(("127.0.0.1", 0), Upstream)
        threading.Thread(target=upstream.serve_forever, daemon=True).start()
        cls.addClassCleanup(upstream.server_close)
        cls.addClassCleanup(upstream.shutdown)

        cls.http_port, cls.https_port = free_port(), free_port()
        site = (FRONTEND / "nginx.prod.conf").read_text(encoding="utf-8")
        # Only what ties the files to the container is replaced: host name, ports, paths, upstream.
        for old, new in (
            ("${PUBLIC_HOST}", HOST),
            ("${SECURE_HSTS_SECONDS}", "3600"),
            ("listen 80 default_server;", f"listen 127.0.0.1:{cls.http_port} default_server;"),
            ("listen 80;", f"listen 127.0.0.1:{cls.http_port};"),
            ("listen 443 ssl default_server;", f"listen 127.0.0.1:{cls.https_port} ssl default_server;"),
            ("listen 443 ssl;", f"listen 127.0.0.1:{cls.https_port} ssl;"),
            ("/etc/nginx/tls/", f"{folder}/tls/"),
            ("root /usr/share/nginx/html;", f"root {folder}/web;"),
            ("http://ilbi:8000", f"http://127.0.0.1:{upstream.server_address[1]}"),
            ("/var/www/downloads/", f"{folder}/downloads/"),
            ("/var/www/static/", f"{folder}/static/"),
            ("/var/cache/nginx/ilbi_media", f"{folder}/cache/media"),
        ):
            assert old in site, old
            site = site.replace(old, new)
        assert "${" not in site
        (folder / "conf.d/default.conf").write_text(site, encoding="utf-8")

        main = (FRONTEND / "nginx.main.conf").read_text(encoding="utf-8")
        temp_paths = "".join(
            f"    {kind}_temp_path {folder}/temp/{kind};\n" for kind in ("client_body", "proxy", "fastcgi", "uwsgi", "scgi")
        )
        for old, new in (
            ("user  nginx;", f"user  {getpass.getuser()};" if os.geteuid() == 0 else ""),
            ("/var/log/nginx/error.log", f"{folder}/logs/error.log"),
            ("/run/nginx.pid", f"{folder}/nginx.pid"),
            ("/var/log/nginx/access.log", f"{folder}/logs/access.log"),
            ("/etc/nginx/conf.d/*.conf", f"{folder}/conf.d/*.conf"),
            ("http {\n", "http {\n" + temp_paths),
        ):
            assert old in main, old
            main = main.replace(old, new)
        (folder / "nginx.conf").write_text(main, encoding="utf-8")

        command = [nginx, "-c", str(folder / "nginx.conf"), "-e", str(folder / "logs/error.log")]
        # The shipped files must pass Nginx's own configuration checker.
        checked = subprocess.run([*command, "-t"], capture_output=True, text=True, timeout=30)  # noqa: S603
        assert checked.returncode == 0, checked.stderr
        subprocess.run(command, check=True, capture_output=True, timeout=30)  # noqa: S603
        cls.addClassCleanup(subprocess.run, [*command, "-s", "quit"], capture_output=True, timeout=30)
        cls.context = ssl.create_default_context(cafile=str(folder / "tls/fullchain.pem"))
        for _ in range(100):
            try:
                if cls.get("/")[0] == 200:
                    return
            except (OSError, http.client.HTTPException):
                time.sleep(0.05)
        raise AssertionError("The edge did not start: " + (folder / "logs/error.log").read_text(encoding="utf-8"))

    @classmethod
    def connect(cls, source="127.0.0.1"):
        connection = http.client.HTTPSConnection(HOST, context=cls.context, timeout=5)
        connection.sock = cls.context.wrap_socket(
            socket.create_connection(("127.0.0.1", cls.https_port), timeout=5, source_address=(source, 0)),
            server_hostname=HOST,
        )
        return connection

    @classmethod
    def get(cls, path, headers=None, method="GET"):
        connection = cls.connect()
        try:
            connection.request(method, path, headers={"Host": HOST, **(headers or {})})
            response = connection.getresponse()
            return response.status, {name.lower(): value for name, value in response.getheaders()}, response.read()
        finally:
            connection.close()

    @classmethod
    def header_values(cls, path):
        """Every value of every header, so that a header sent twice is seen twice."""
        connection = cls.connect()
        try:
            connection.request("GET", path, headers={"Host": HOST})
            response = connection.getresponse()
            response.read()
            values = collections.defaultdict(list)
            for name, value in response.getheaders():
                values[name.lower()].append(value)
            return values
        finally:
            connection.close()

    def log(self, name="access.log"):
        time.sleep(0.2)  # the log line is written after the response is sent
        return (self.folder / "logs" / name).read_text(encoding="utf-8")

    def test_every_kind_of_response_carries_the_policy(self):
        for path, expected in (
            ("/", 200), ("/login", 200), ("/catalog?search=sut", 200), (f"/setup-account?token={TOKEN}", 200),
            ("/assets/app.js", 200), ("/assets/missing.js", 404), ("/downloads/releases.json", 200),
            ("/api/v1/auth/profile/", 200), ("/.env", 404), ("/media/products/policy.png", 200),
            ("/media/products/missing.png", 404), ("/downloads/setup.exe", 200),
        ):
            with self.subTest(path=path):
                status, headers, _ = self.get(path)
                self.assertEqual(status, expected)
                self.assertIn("content-security-policy", headers)
                self.assertIn("camera=(self)", headers["permissions-policy"])
                self.assertEqual(headers["x-content-type-options"], "nosniff")
                self.assertEqual(headers["x-frame-options"], "DENY")
                self.assertIn("max-age=3600", headers["strict-transport-security"])

    def test_the_policy_lets_code_come_only_from_the_site_itself(self):
        policy = dict(
            (part.split()[0], part.split()[1:]) for part in self.get("/")[1]["content-security-policy"].split(";") if part.strip()
        )
        self.assertEqual(policy["default-src"], ["'self'"])
        self.assertEqual(policy["script-src"], ["'self'"])
        self.assertEqual(policy["connect-src"], ["'self'"])
        self.assertEqual(policy["object-src"], ["'none'"])
        self.assertEqual(policy["base-uri"], ["'self'"])
        self.assertEqual(policy["form-action"], ["'self'"])
        self.assertEqual(policy["frame-ancestors"], ["'none'"])
        for directive, sources in policy.items():
            self.assertNotIn("'unsafe-eval'", sources, directive)
            self.assertNotIn("*", sources, directive)
            if directive != "style-src":
                self.assertNotIn("'unsafe-inline'", sources, directive)
        # Hosts other than the site: the two font hosts, and pictures over https.
        external = {source for sources in policy.values() for source in sources if "." in source}
        self.assertEqual(external, {"https://fonts.googleapis.com", "https://fonts.gstatic.com"})

    def test_the_page_is_built_without_inline_scripts(self):
        """script-src 'self' would silently stop an inline script; keep the page free of them."""
        page = (FRONTEND / "index.html").read_text(encoding="utf-8")
        scripts = re.findall(r"<script\b([^>]*)>(.*?)</script>", page, flags=re.S)
        self.assertTrue(scripts)
        for attributes, body in scripts:
            if attributes.strip() == 'type="application/ld+json"':
                # A data block for search engines: browsers never run it. It must be plain JSON.
                self.assertIsInstance(json.loads(body), dict)
                continue
            self.assertIn("src=", attributes)
            self.assertEqual(body.strip(), "")
        self.assertIsNone(re.search(r"\son[a-z]+\s*=", page))
        self.assertNotIn("javascript:", page)
        self.assertTrue((FRONTEND / "public/theme-init.js").is_file())

    def test_the_setup_page_sends_no_referrer(self):
        _, setup, body = self.get(f"/setup-account?token={TOKEN}")
        self.assertEqual(setup["referrer-policy"], "no-referrer")
        self.assertEqual(setup["cache-control"], "no-store")
        self.assertIn(b"fixture", body)
        self.assertEqual(self.get("/login")[1]["referrer-policy"], "strict-origin-when-cross-origin")

    def test_a_link_token_never_reaches_the_logs(self):
        referer = {"Referer": f"https://{HOST}/setup-account?utm=mail&token={TOKEN}"}
        self.get(f"/setup-account?token={TOKEN}")
        self.get(f"/setup-account?lang=uz&token={TOKEN}&next=1")
        self.get(f"/api/v1/auth/password-reset/verify/?token={TOKEN}")
        self.get(f"/reset-password?TOKEN={TOKEN}")
        self.get("/assets/app.js", referer)
        self.get("/api/v1/auth/password-reset/verify/", referer, method="POST")
        self.get("/catalog?search=tokenizer&page=2")

        log = self.log()
        self.assertNotIn(TOKEN, log)
        self.assertNotIn(TOKEN, self.log("error.log"))
        # What happened is still readable: the path, and that a token was sent.
        self.assertIn('"GET /setup-account?token=- HTTP/1.1" 200', log)
        self.assertIn('"GET /api/v1/auth/password-reset/verify/?token=- HTTP/1.1" 200', log)
        self.assertIn('"GET /reset-password?token=- HTTP/1.1" 200', log)
        self.assertIn(f'"GET /assets/app.js HTTP/1.1" 200 10 "https://{HOST}/setup-account?token=-"', log)
        self.assertIn('"POST /api/v1/auth/password-reset/verify/ HTTP/1.1" 200', log)
        # Ordinary addresses are logged as before.
        self.assertIn('"GET /catalog?search=tokenizer&page=2 HTTP/1.1" 200', log)

    def test_the_upstream_still_receives_the_real_request(self):
        """Masking is for the log only; the application must get the token it was sent."""
        _, _, body = self.get(f"/api/v1/auth/password-reset/verify/?token={TOKEN}")
        self.assertEqual(json.loads(body)["path"], f"/api/v1/auth/password-reset/verify/?token={TOKEN}")

    def test_the_browser_gets_one_copy_of_each_security_header(self):
        """The application adds its own; two copies that disagree leave the choice to the browser."""
        for path in ("/api/v1/auth/profile/", "/media/products/headers.png", "/", "/assets/app.js"):
            with self.subTest(path=path):
                values = self.header_values(path)
                self.assertEqual(values["x-content-type-options"], ["nosniff"])
                self.assertEqual(values["x-frame-options"], ["DENY"])
                self.assertEqual(values["referrer-policy"], ["strict-origin-when-cross-origin"])
                self.assertEqual(values["strict-transport-security"], ["max-age=3600"])
                self.assertEqual(len(values["content-security-policy"]), 1)
                self.assertEqual(len(values["permissions-policy"]), 1)

    def test_only_the_camera_and_the_microphone_are_left_to_the_pages(self):
        policy = dict(part.strip().split("=", 1) for part in self.get("/")[1]["permissions-policy"].split(","))
        self.assertEqual({name for name, allowed in policy.items() if allowed != "()"}, {"camera", "microphone"})
        self.assertEqual({policy["camera"], policy["microphone"]}, {"(self)"})
        for feature in ("geolocation", "payment", "usb", "display-capture"):
            self.assertEqual(policy[feature], "()", feature)
        # The scanner and the voice recorder exist; a feature they need must not be switched off.
        self.assertTrue((FRONTEND / "src/components/common/CameraBarcodeScanner.jsx").is_file())
        self.assertTrue((FRONTEND / "src/components/support/VoiceRecorder.jsx").is_file())

    def test_text_is_sent_compressed_and_binary_files_are_not(self):
        accept = {"Accept-Encoding": "gzip"}
        for path, original in (
            ("/assets/index-4f2a.js", self.script.encode()),
            ("/assets/index-4f2a.css", (".rule { color: red }\n" * 400).encode()),
            ("/api/v1/catalog/variants/", None),
        ):
            with self.subTest(path=path):
                status, headers, body = self.get(path, accept)
                self.assertEqual(status, 200)
                self.assertEqual(headers.get("content-encoding"), "gzip")
                self.assertIn("Accept-Encoding", headers["vary"])
                plain = gzip.decompress(body)
                self.assertLess(len(body) * 3, len(plain))
                if original is not None:
                    self.assertEqual(plain, original)
                else:
                    self.assertEqual(len(json.loads(plain)["results"]), 400)
                # A client that did not ask for it gets the plain bytes.
                status, headers, body = self.get(path)
                self.assertNotIn("content-encoding", headers)
                self.assertEqual(body, plain)
        for path in ("/assets/photo-91bc.png", "/media/products/compress.png", "/downloads/setup.exe"):
            with self.subTest(path=path):
                status, headers, _ = self.get(path, accept)
                self.assertEqual(status, 200)
                self.assertNotIn("content-encoding", headers)

    def test_the_page_shell_is_checked_on_every_visit_and_versioned_files_are_kept(self):
        for path in ("/", "/index.html", "/login", "/catalog?search=sut", "/pos"):
            with self.subTest(path=path):
                status, headers, body = self.get(path)
                self.assertEqual((status, headers["cache-control"]), (200, "no-cache"))
                self.assertIn(b"fixture", body)
                # Unchanged, the shell costs a 304 without a body.
                status, again, body = self.get(path, {"If-None-Match": headers["etag"]})
                self.assertEqual((status, body, again["cache-control"]), (304, b"", "no-cache"))
        kept = ", ".join(self.header_values("/assets/index-4f2a.js")["cache-control"])
        self.assertIn("immutable", kept)
        self.assertIn("max-age=31536000", kept)
        # A file a new release removed is a plain 404, never the page shell with status 200.
        status, headers, body = self.get("/assets/index-0ld0.js")
        self.assertEqual(status, 404)
        self.assertNotIn(b"fixture", body)

    def test_a_picture_is_read_from_the_application_once(self):
        path = "/media/products/kept.png"
        first = self.get(path)
        second = self.get(path)
        self.assertEqual((first[0], second[0]), (200, 200))
        self.assertEqual((first[1]["x-cache-status"], second[1]["x-cache-status"]), ("MISS", "HIT"))
        self.assertEqual(first[2], PICTURE)
        self.assertEqual(second[2], PICTURE)
        self.assertEqual(Upstream.served[path], 1)
        # The browser is told the same hour as before.
        self.assertEqual(second[1]["cache-control"], "public, max-age=3600")
        self.assertEqual(second[1]["content-type"], "image/png")
        # Another address (a version in the query string) is another picture.
        self.assertEqual(self.get(path + "?v=2")[1]["x-cache-status"], "MISS")
        self.assertEqual(self.get(path + "?v=2")[1]["x-cache-status"], "HIT")
        # "No such picture" is remembered for a minute, not an hour.
        missing = "/media/products/gone/missing.png"
        self.assertEqual([self.get(missing)[0], self.get(missing)[0]], [404, 404])
        self.assertEqual(Upstream.served[missing], 1)
        # Hidden files are refused at the edge and never asked of the application.
        self.assertEqual(self.get("/media/.env")[0], 404)
        self.assertEqual(Upstream.served["/media/.env"], 0)
        # The API is never kept at the edge.
        for _ in range(2):
            self.assertNotIn("x-cache-status", self.get("/api/v1/catalog/variants/")[1])
        self.assertEqual(Upstream.served["/api/v1/catalog/variants/"] >= 2, True)

    def test_pictures_have_a_budget_of_their_own(self):
        """A flood of picture requests is cut off without touching the API allowance."""
        path, source = "/media/products/flood.png", "127.0.0.2"
        statuses, rejections, lock = collections.Counter(), [], threading.Lock()

        def flood():  # eight connections at once, so that a slow machine still outruns the refill
            connection = self.connect(source)
            try:
                for _ in range(400):
                    connection.request("GET", path, headers={"Host": HOST})
                    response = connection.getresponse()
                    body = response.read()
                    with lock:
                        statuses[response.status] += 1
                        if response.status == 429 and not rejections:
                            rejections.append((dict((name.lower(), value) for name, value in response.getheaders()), body))
            finally:
                connection.close()

        workers = [threading.Thread(target=flood) for _ in range(8)]
        for worker in workers:
            worker.start()
        for worker in workers:
            worker.join(timeout=60)
        self.assertEqual(set(statuses), {200, 429})
        # A catalogue page of pictures opened by several cashiers at once passes.
        self.assertGreaterEqual(statuses[200], 480)
        headers, body = rejections[0]
        self.assertEqual(json.loads(body)["error"]["code"], "throttled")
        self.assertEqual(headers["retry-after"], "1")
        self.assertEqual(Upstream.served[path], 1)
        # The same address still has its whole API allowance.
        api = self.connect(source)
        try:
            api.request("GET", "/api/v1/auth/profile/", headers={"Host": HOST})
            self.assertEqual(api.getresponse().status, 200)
        finally:
            api.close()
        # Another address is not affected.
        self.assertEqual(self.get(path)[0], 200)

    def test_the_image_uses_the_main_configuration_under_test(self):
        dockerfile = (FRONTEND / "Dockerfile").read_text(encoding="utf-8")
        self.assertIn("COPY nginx.main.conf /etc/nginx/nginx.conf", dockerfile)
        self.assertIn("COPY nginx.prod.conf /etc/nginx/templates/default.conf.template", dockerfile)
        main = (FRONTEND / "nginx.main.conf").read_text(encoding="utf-8")
        self.assertIn("access_log  /var/log/nginx/access.log  ilbi;", main)
        self.assertIn("include /etc/nginx/conf.d/*.conf;", main)
        # Nothing in the files may depend on a variable the container does not substitute.
        template = (FRONTEND / "nginx.prod.conf").read_text(encoding="utf-8")
        self.assertEqual(set(re.findall(r"\$\{(\w+)\}", template + main)), {"PUBLIC_HOST", "SECURE_HSTS_SECONDS"})


if __name__ == "__main__":
    unittest.main()
