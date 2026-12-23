#!/usr/bin/env python3
"""Local server for Matrix Expense Tracker (Python standard library only).

Serves the website and stores all data in  data/expenses.xlsx  next to this file.
  GET  /api/data  -> the .xlsx file (404 if not created yet)
  GET  /api/meta  -> {"exists": bool, "mtime": float, "path": str}
  POST /api/data  -> replace the .xlsx (body = file bytes). Header X-Base-Mtime guards against
                     overwriting edits made in Excel meanwhile (returns 409 on conflict).
A dated backup is kept in data/backups/ (one per day, last 30 days).
"""
import json, os, shutil, socket, sys, time
from datetime import date
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(ROOT, "data")
BACKUP_DIR = os.path.join(DATA_DIR, "backups")
DATA_FILE = os.path.join(DATA_DIR, "expenses.xlsx")
PORT = int(os.environ.get("PORT", "8080"))
MAX_BYTES = 50 * 1024 * 1024


def mtime():
    return os.path.getmtime(DATA_FILE) if os.path.exists(DATA_FILE) else 0


def backup():
    if not os.path.exists(DATA_FILE):
        return
    os.makedirs(BACKUP_DIR, exist_ok=True)
    target = os.path.join(BACKUP_DIR, f"expenses-{date.today().isoformat()}.xlsx")
    if not os.path.exists(target):
        shutil.copy2(DATA_FILE, target)
    old = sorted(f for f in os.listdir(BACKUP_DIR) if f.endswith(".xlsx"))
    for f in old[:-30]:
        os.remove(os.path.join(BACKUP_DIR, f))


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):  # keep the terminal quiet except for saves/errors
        if "/api/data" in (args[0] if args else "") and "POST" in args[0]:
            sys.stderr.write(time.strftime("%H:%M:%S ") + "saved data/expenses.xlsx\n")

    def json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/api/meta":
            return self.json(200, {"exists": os.path.exists(DATA_FILE), "mtime": mtime(), "path": DATA_FILE})
        if path == "/api/data":
            if not os.path.exists(DATA_FILE):
                return self.json(404, {"error": "not found"})
            with open(DATA_FILE, "rb") as f:
                body = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("X-Mtime", str(mtime()))
            self.end_headers()
            return self.wfile.write(body)
        if path.startswith("/data/"):  # never serve the data folder as static files
            return self.json(404, {"error": "not found"})
        return super().do_GET()

    def do_POST(self):
        if self.path.split("?")[0] != "/api/data":
            return self.json(404, {"error": "not found"})
        n = int(self.headers.get("Content-Length", "0"))
        if n <= 0 or n > MAX_BYTES:
            return self.json(400, {"error": "bad size"})
        body = self.rfile.read(n)
        if body[:2] != b"PK":  # .xlsx files are zip archives
            return self.json(400, {"error": "not an xlsx file"})
        base = self.headers.get("X-Base-Mtime")
        force = self.headers.get("X-Force") == "1"
        if not force and base is not None and os.path.exists(DATA_FILE) and abs(float(base) - mtime()) > 0.001:
            return self.json(409, {"error": "file changed on disk", "mtime": mtime()})
        os.makedirs(DATA_DIR, exist_ok=True)
        backup()
        tmp = DATA_FILE + ".tmp"
        with open(tmp, "wb") as f:
            f.write(body)
        try:
            os.replace(tmp, DATA_FILE)
        except PermissionError:
            os.remove(tmp)
            return self.json(423, {"error": "file is locked - close it in Excel and try again"})
        self.json(200, {"ok": True, "mtime": mtime()})


def lan_ip():
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except OSError:
        return None


if __name__ == "__main__":
    os.makedirs(DATA_DIR, exist_ok=True)
    srv = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    print(f"\n  Matrix Expense Tracker running\n  Data file : {DATA_FILE}")
    print(f"  Laptop    : http://localhost:{PORT}")
    ip = lan_ip()
    if ip:
        print(f"  Phone     : http://{ip}:{PORT}  (same Wi-Fi)")
    print("  Press Ctrl+C to stop.\n")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
