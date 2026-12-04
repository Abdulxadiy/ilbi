"""The production edge sends a Content-Security-Policy and never logs a link token.

Runs the shipped Nginx files (frontend/ilbi/nginx.main.conf and nginx.prod.conf)
with a local nginx binary on loopback ports, in front of a throwaway web root
and a throwaway upstream. Nothing of the application is started.

Run: python -m unittest discover -s tests/deployment -p 'test_edge_policy.py' -v
Requires nginx and openssl on PATH (audit SEC-05, SEC-10).
"""
import getpass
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


class Upstream(BaseHTTPRequestHandler):
    def do_GET(self):
        payload = json.dumps({"path": self.path, "referer": self.headers.get("Referer")}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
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
        for name in ("conf.d", "tls", "logs", "temp", "web/assets", "downloads", "static"):
            (folder / name).mkdir(parents=True)
        (folder / "web/index.html").write_text("<!doctype html><title>fixture</title>", encoding="utf-8")
        (folder / "web/assets/app.js").write_text("// fixture", encoding="utf-8")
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
    def get(cls, path, headers=None, method="GET"):
        connection = http.client.HTTPSConnection(HOST, context=cls.context, timeout=5)
        connection.sock = cls.context.wrap_socket(
            socket.create_connection(("127.0.0.1", cls.https_port), timeout=5), server_hostname=HOST,
        )
        try:
            connection.request(method, path, headers={"Host": HOST, **(headers or {})})
            response = connection.getresponse()
            return response.status, {name.lower(): value for name, value in response.getheaders()}, response.read()
        finally:
            connection.close()

    def log(self, name="access.log"):
        time.sleep(0.2)  # the log line is written after the response is sent
        return (self.folder / "logs" / name).read_text(encoding="utf-8")

    def test_every_kind_of_response_carries_the_policy(self):
        for path, expected in (
            ("/", 200), ("/login", 200), ("/catalog?search=sut", 200), (f"/setup-account?token={TOKEN}", 200),
            ("/assets/app.js", 200), ("/assets/missing.js", 404), ("/downloads/releases.json", 200),
            ("/api/v1/auth/profile/", 200), ("/.env", 404),
        ):
            with self.subTest(path=path):
                status, headers, _ = self.get(path)
                self.assertEqual(status, expected)
                self.assertIn("content-security-policy", headers)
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
