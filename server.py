import os
from http.server import HTTPServer, SimpleHTTPRequestHandler

TARGET_DATASET = os.path.join("data", "riwayat_laporan_encrypted.json")

class JagaRimbaHandler(SimpleHTTPRequestHandler):
    def do_POST(self):
        if self.path == "/api/sync-reports":
            length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(length).decode("utf-8")
            os.makedirs("data", exist_ok=True)
            with open(TARGET_DATASET, "w", encoding="utf-8") as f:
                f.write(body)
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"status":"synced"}')
        else:
            self.send_error(404)

if __name__ == "__main__":
    print("Server Jaga Rimba aktif di http://localhost:8000")
    HTTPServer(("127.0.0.1", 8000), JagaRimbaHandler).serve_forever()