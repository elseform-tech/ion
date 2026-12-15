"""A loopback HTTPS feed for the disposable ion update test."""
import shutil
import ssl
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

root = Path(sys.argv[1])


class Feed(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path not in {"/latest.json", "/ion-update.app.tar.gz", "/ion-update.AppImage"}:
            self.send_error(404)
            return
        path = root / "feed" / self.path[1:]
        if not path.is_file():
            if path.suffix == ".json":
                self.send_response(204)
                self.end_headers()
            else:
                self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json" if path.suffix == ".json" else "application/gzip")
        self.send_header("Content-Length", str(path.stat().st_size))
        self.end_headers()
        with path.open("rb") as source:
            if path.suffix == ".json":
                shutil.copyfileobj(source, self.wfile)
                return
            # Briefly pace the local transfer so progress can be seen in the native window.
            for chunk in iter(lambda: source.read(512 * 1024), b""):
                self.wfile.write(chunk)
                time.sleep(0.15)


with ThreadingHTTPServer(("127.0.0.1", 0), Feed) as server:
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(root / "server.pem", root / "server.key")
    server.socket = tls.wrap_socket(server.socket, server_side=True)
    (root / "origin").write_text(f"https://127.0.0.1:{server.server_port}\n")
    server.serve_forever()
