#!/usr/bin/env python3
"""Local server for Matrix Expense Tracker (Python standard library only).

Serves the website and stores all data in  data/expenses.xlsx  next to this file.
  GET  /api/data  -> the .xlsx file (404 if not created yet)
  GET  /api/mf/search?q=  -> mutual fund schemes from AMFI (official daily NAV file)
  GET  /api/mf/nav?codes=  -> latest NAV for AMFI scheme codes
  GET  /api/quote?symbols= -> stock / gold / FX prices (Yahoo Finance, unofficial, ~15 min delay)
  GET  /api/meta  -> {"exists": bool, "mtime": float, "path": str}
  POST /api/data  -> replace the .xlsx (body = file bytes). Header X-Base-Mtime guards against
                     overwriting edits made in Excel meanwhile (returns 409 on conflict).
A dated backup is kept in data/backups/ (one per day, last 30 days).

PIN lock: /api/data, /api/meta and /api/pin need a session (header X-Session) from
  POST /api/unlock {"pin"}  -> {"token", "isDefault"}   (first time the PIN is 0000)
  POST /api/pin {"old","new"} -> change the PIN (4-8 digits); POST /api/lock -> end the session
  GET  /api/lock            -> {"locked", "isDefault", "encrypted", "canEncrypt"}
  POST /api/recover {"code","new"} -> forgot PIN: the recovery code shown when the PIN was set
After 5 wrong tries the PIN (and recovery) entry pauses for 30 s, doubling each time up to 15 min.
The PIN is also the password of data/expenses.xlsx (Excel's own encryption), when the optional
msoffcrypto-tool package is installed (pip3 install --user msoffcrypto-tool). Its salted hash is kept in
data/pin.json; the PIN itself only lives in memory while the server runs.
"""
import hashlib, hmac, io, json, os, re, secrets, shutil, socket, sys, time, threading, urllib.parse, urllib.request, zipfile
import xml.etree.ElementTree as ET
from datetime import date
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(ROOT, "data")
BACKUP_DIR = os.path.join(DATA_DIR, "backups")
DATA_FILE = os.path.join(DATA_DIR, "expenses.xlsx")
PORT = int(os.environ.get("PORT", "8080"))
MAX_BYTES = 50 * 1024 * 1024
PIN_FILE = os.path.join(DATA_DIR, "pin.json")
ADMIN_FILE = os.path.join(DATA_DIR, ".admin-token")  # lets scripts on this Mac use the API once unlocked
DEFAULT_PIN = "0000"
try:
    import msoffcrypto
    from msoffcrypto.format.ooxml import OOXMLFile
    CAN_ENCRYPT = True
except Exception:
    CAN_ENCRYPT = False

_auth = {"pin": None, "sessions": {}, "fails": {}}
_auth_lock = threading.Lock()
ADMIN_TOKEN = secrets.token_hex(24)
SESSION_SECONDS = 12 * 3600


def pin_hash(pin, salt):
    return hashlib.pbkdf2_hmac("sha256", pin.encode(), bytes.fromhex(salt), 200_000).hex()


def pin_record():
    try:
        with open(PIN_FILE) as f:
            return json.load(f)
    except Exception:
        return None


def recovery_key(code, salt):
    import base64
    return base64.urlsafe_b64encode(hashlib.pbkdf2_hmac("sha256", code.replace("-", "").upper().encode(), bytes.fromhex(salt), 200_000))


def save_pin(pin):
    """Store the PIN's hash plus the PIN locked with a new recovery code. Returns the recovery code (shown once)."""
    salt = secrets.token_hex(16)
    rec = {"salt": salt, "hash": pin_hash(pin, salt), "changed": time.strftime("%Y-%m-%d %H:%M")}
    code = None
    if CAN_ENCRYPT:
        from cryptography.fernet import Fernet
        alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        raw = "".join(secrets.choice(alphabet) for _ in range(12))
        code = "-".join(raw[i:i + 4] for i in range(0, 12, 4))
        rec["rsalt"] = secrets.token_hex(16)
        rec["rpin"] = Fernet(recovery_key(code, rec["rsalt"])).encrypt(pin.encode()).decode()
    tmp = PIN_FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(rec, f)
    os.chmod(tmp, 0o600)
    os.replace(tmp, PIN_FILE)
    return code


def pin_from_recovery(code):
    rec = pin_record()
    if not rec or "rpin" not in rec:
        return None
    try:
        from cryptography.fernet import Fernet
        return Fernet(recovery_key(code, rec["rsalt"])).decrypt(rec["rpin"].encode()).decode()
    except Exception:
        return None


def pin_ok(pin):
    rec = pin_record()
    if not rec:
        return pin == DEFAULT_PIN
    if "hash" not in rec:
        return False
    return hmac.compare_digest(pin_hash(pin, rec["salt"]), rec["hash"])


def pin_off():
    """PIN lock switched off in Profile: no PIN screen, files stored without a password."""
    return bool((pin_record() or {}).get("off"))


def is_encrypted(data):
    return data[:8] == bytes.fromhex("d0cf11e0a1b11ae1")


def decrypt(data, pin):
    if not is_encrypted(data):
        return data
    if not CAN_ENCRYPT:
        raise RuntimeError("the file is password protected: install msoffcrypto-tool (pip3 install --user msoffcrypto-tool)")
    f = msoffcrypto.OfficeFile(io.BytesIO(data))
    f.load_key(password=pin)
    out = io.BytesIO()
    f.decrypt(out)
    return out.getvalue()


def encrypt(data, pin):
    if not CAN_ENCRYPT or not pin:
        return data
    out = io.BytesIO()
    OOXMLFile(io.BytesIO(data)).encrypt(pin, out)
    return out.getvalue()


def write_atomic(path, body):
    tmp = path + ".tmp"
    with open(tmp, "wb") as f:
        f.write(body)
    os.replace(tmp, path)


def reencrypt_all(old_pin, new_pin):
    """Protect the data file and its backups with new_pin (plain files, or files that open with old_pin)."""
    files = [DATA_FILE] + ([os.path.join(BACKUP_DIR, f) for f in os.listdir(BACKUP_DIR) if f.endswith(".xlsx")] if os.path.isdir(BACKUP_DIR) else [])
    for path in files:
        if not os.path.exists(path):
            continue
        try:
            with open(path, "rb") as f:
                raw = f.read()
            if old_pin == new_pin and is_encrypted(raw):
                continue  # already protected with this PIN
            plain = decrypt(raw, old_pin) if is_encrypted(raw) else raw
            st = os.stat(path)
            write_atomic(path, encrypt(plain, new_pin))
            if path != DATA_FILE:
                os.utime(path, (st.st_atime, st.st_mtime))  # keep backup dates
        except Exception as e:
            print(f"  could not protect {os.path.basename(path)}: {e}", flush=True)


def read_data():
    with open(DATA_FILE, "rb") as f:
        return decrypt(f.read(), _auth["pin"])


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


UA = {"User-Agent": "Mozilla/5.0 (Macintosh) ExpenseTracker/1.0"}
_amfi = {"at": 0, "rows": []}
_quotes = {}
_lock = threading.Lock()


def http_get(url, timeout=20):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
        return r.read()


def amfi_rows():
    """Parse AMFI NAVAll.txt (cached 3 hours)."""
    with _lock:
        if time.time() - _amfi["at"] < 3 * 3600 and _amfi["rows"]:
            return _amfi["rows"]
        txt = None
        for url in ("https://portal.amfiindia.com/spages/NAVAll.txt", "https://www.amfiindia.com/spages/NAVAll.txt"):
            try:
                txt = http_get(url, 40).decode("utf-8", "ignore")
                break
            except Exception:
                continue
        if txt is None:
            if _amfi["rows"]:
                return _amfi["rows"]
            raise RuntimeError("AMFI unreachable")
        rows = []
        for line in txt.splitlines():
            f = line.split(";")
            if len(f) < 6 or not f[0].strip().isdigit():
                continue
            try:
                nav = float(f[-2])
            except ValueError:
                continue
            name = " - ".join(x.strip() for x in f[3:-2] if x.strip() and x.strip() != "-")
            rows.append({"code": f[0].strip(), "name": name, "nav": nav, "date": f[-1].strip()})
        _amfi.update(at=time.time(), rows=rows)
        return rows


def quote(sym):
    """Latest price + previous close from Yahoo's chart endpoint (cached 10 minutes)."""
    c = _quotes.get(sym)
    if c and time.time() - c["t"] < 600:
        return c["q"]
    url = "https://query1.finance.yahoo.com/v8/finance/chart/" + urllib.parse.quote(sym) + "?range=5d&interval=1d"
    m = json.loads(http_get(url, 15))["chart"]["result"][0]["meta"]
    q = {"price": m.get("regularMarketPrice"), "prev": m.get("chartPreviousClose"), "currency": m.get("currency"),
         "name": m.get("longName") or m.get("shortName") or sym, "time": m.get("regularMarketTime")}
    _quotes[sym] = {"t": time.time(), "q": q}
    return q


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):  # keep the terminal quiet except for saves/errors
        if "/api/data" in (args[0] if args else "") and "POST" in args[0]:
            sys.stderr.write(time.strftime("%H:%M:%S ") + "saved data/expenses.xlsx\n")

    def session_ok(self):
        if pin_off():
            return True
        tok = self.headers.get("X-Session", "")
        if tok and hmac.compare_digest(tok, ADMIN_TOKEN) and self.client_address[0] in ("127.0.0.1", "::1"):
            return _auth["pin"] is not None
        with _auth_lock:
            exp = _auth["sessions"].get(tok)
            if not exp or exp < time.time() or _auth["pin"] is None:
                return False
            _auth["sessions"][tok] = time.time() + SESSION_SECONDS
            return True

    def locked(self):
        return self.json(401, {"locked": True, "error": "Enter your PIN"})

    def body_json(self):
        n = int(self.headers.get("Content-Length", "0") or 0)
        try:
            return json.loads(self.rfile.read(n) or b"{}") if 0 < n < 4096 else {}
        except ValueError:
            return {}

    def json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0]
        qs = urllib.parse.parse_qs(self.path.partition("?")[2])
        try:
            if path == "/api/mf/search":
                words = (qs.get("q", [""])[0]).lower().split()
                hits = [r for r in amfi_rows() if all(w in r["name"].lower() or w == r["code"] for w in words)] if words else []
                return self.json(200, hits[:25])
            if path == "/api/mf/nav":
                codes = set((qs.get("codes", [""])[0]).split(","))
                return self.json(200, {r["code"]: {"nav": r["nav"], "date": r["date"], "name": r["name"]} for r in amfi_rows() if r["code"] in codes})
            if path == "/api/quote":
                out = {}
                for sym in [x for x in (qs.get("symbols", [""])[0]).split(",") if x][:60]:
                    try:
                        out[sym] = quote(sym)
                    except Exception as e:
                        out[sym] = {"error": str(e)[:100]}
                return self.json(200, out)
        except Exception as e:
            return self.json(502, {"error": str(e)[:200]})
        if path == "/api/lock":
            return self.json(200, {"locked": not self.session_ok(), "enabled": not pin_off(), "isDefault": pin_record() is None, "canEncrypt": CAN_ENCRYPT,
                                   "encrypted": os.path.exists(DATA_FILE) and is_encrypted(open(DATA_FILE, "rb").read(8))})
        if path in ("/api/meta", "/api/data") and not self.session_ok():
            return self.locked()
        if path == "/api/meta":
            return self.json(200, {"exists": os.path.exists(DATA_FILE), "mtime": mtime(), "path": DATA_FILE})
        if path == "/api/data":
            if not os.path.exists(DATA_FILE):
                return self.json(404, {"error": "not found"})
            try:
                body = read_data()
            except Exception:  # the password was changed outside the app (e.g. in Excel): ask for the PIN again
                with _auth_lock:
                    _auth["pin"] = None
                    _auth["sessions"].clear()
                return self.json(401, {"locked": True, "error": "The file's password no longer matches - enter the current PIN"})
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
        path = self.path.split("?")[0]
        if path == "/api/unlock":
            return self.unlock()
        if path == "/api/lock":
            with _auth_lock:
                _auth["sessions"].pop(self.headers.get("X-Session", ""), None)
            return self.json(200, {"ok": True})
        if path == "/api/pin":
            return self.change_pin()
        if path == "/api/recover":
            return self.recover()
        if path == "/api/pin/disable":
            return self.disable_pin()
        if path == "/api/pin/enable":
            return self.enable_pin()
        if path != "/api/data":
            return self.json(404, {"error": "not found"})
        if not self.session_ok():
            return self.locked()
        n = int(self.headers.get("Content-Length", "0"))
        if n <= 0 or n > MAX_BYTES:
            return self.json(400, {"error": "bad size"})
        body = self.rfile.read(n)
        if body[:2] != b"PK":  # .xlsx files are zip archives
            return self.json(400, {"error": "not an xlsx file"})
        base = self.headers.get("X-Base-Mtime")
        # X-Force is ignored: a page holding an older copy must load the newer file, never overwrite it
        if base is not None and os.path.exists(DATA_FILE) and abs(float(base) - mtime()) > 0.001:
            return self.json(409, {"error": "file changed on disk", "mtime": mtime()})
        if os.path.exists(DATA_FILE):
            try:
                gone = dropped_parts(body)
            except Exception:
                return self.json(401, {"locked": True, "error": "Enter the current PIN"})
            if gone:  # refused even with X-Force: never let an outdated page strip data
                print(f"  refused a save that would remove: {', '.join(gone[:8])}", flush=True)
                return self.json(412, {"error": "This page is an old version of the app. Reload it (Cmd+Shift+R). Saving would remove: " + ", ".join(gone[:8]), "outdated": True})
        os.makedirs(DATA_DIR, exist_ok=True)
        backup()
        tmp = DATA_FILE + ".tmp"
        with open(tmp, "wb") as f:
            f.write(encrypt(body, _auth["pin"]))
        try:
            os.replace(tmp, DATA_FILE)
        except PermissionError:
            os.remove(tmp)
            return self.json(423, {"error": "file is locked - close it in Excel and try again"})
        self.json(200, {"ok": True, "mtime": mtime()})

    def throttled(self):
        with _auth_lock:
            cnt, until = _auth["fails"].get(self.client_address[0], (0, 0))
        return int(until - time.time()) + 1 if until > time.time() else 0

    def failed(self, what):
        ip = self.client_address[0]
        with _auth_lock:
            cnt = _auth["fails"].get(ip, (0, 0))[0] + 1
            wait = 0 if cnt < 5 else min(900, 30 * 2 ** (cnt - 5))
            _auth["fails"][ip] = (cnt, time.time() + wait)
        print(time.strftime("%H:%M:%S ") + f"wrong {what} from {ip}", flush=True)
        return self.json(401, {"error": f"Wrong {what}" + (f". Locked for {wait} seconds." if wait else f" ({5 - cnt} tries left before a pause)")})

    def start_session(self, pin):
        with _auth_lock:
            _auth["fails"].pop(self.client_address[0], None)
            _auth["pin"] = pin
            tok = secrets.token_hex(24)
            _auth["sessions"][tok] = time.time() + SESSION_SECONDS
        return tok

    def recover(self):
        """Forgot PIN: the recovery code opens the stored PIN, the files move to a new PIN and a new code is issued."""
        if self.throttled():
            return self.json(429, {"error": f"Too many wrong tries. Try again in {self.throttled()} seconds."})
        b = self.body_json()
        new = str(b.get("new", ""))
        if not re.fullmatch(r"\d{4,8}", new) or new == DEFAULT_PIN:
            return self.json(400, {"error": "The new PIN must be 4 to 8 digits, not 0000"})
        old = pin_from_recovery(str(b.get("code", "")))
        if old is None:
            return self.failed("recovery code")
        reencrypt_all(old, new)
        code = save_pin(new)
        with _auth_lock:
            _auth["sessions"].clear()
        tok = self.start_session(new)
        print(time.strftime("%H:%M:%S ") + "PIN reset with the recovery code", flush=True)
        return self.json(200, {"token": tok, "recovery": code, "isDefault": False})

    def unlock(self):
        if pin_off():
            return self.json(200, {"token": "", "isDefault": False, "off": True})
        if self.throttled():
            return self.json(429, {"error": f"Too many wrong PINs. Try again in {self.throttled()} seconds."})
        pin = str(self.body_json().get("pin", ""))
        if not pin_ok(pin):
            return self.failed("PIN")
        first = _auth["pin"] is None
        tok = self.start_session(pin)
        if first and CAN_ENCRYPT:  # protect the file (and plain backups) with the PIN
            reencrypt_all(pin, pin)
        return self.json(200, {"token": tok, "isDefault": pin_record() is None, "encrypted": CAN_ENCRYPT})

    def disable_pin(self):
        """Profile -> PIN lock off: needs the current PIN; removes the password from the file and backups."""
        if pin_off():
            return self.json(200, {"ok": True})
        if not self.session_ok():
            return self.locked()
        if self.throttled():
            return self.json(429, {"error": f"Too many wrong tries. Try again in {self.throttled()} seconds."})
        pin = str(self.body_json().get("pin", ""))
        if not pin_ok(pin):
            return self.failed("PIN")
        reencrypt_all(pin, None)
        tmp = PIN_FILE + ".tmp"
        with open(tmp, "w") as f:
            json.dump({"off": True, "changed": time.strftime("%Y-%m-%d %H:%M")}, f)
        os.replace(tmp, PIN_FILE)
        with _auth_lock:
            _auth["pin"] = None
            _auth["sessions"].clear()
        print(time.strftime("%H:%M:%S ") + "PIN lock switched off", flush=True)
        return self.json(200, {"ok": True, "mtime": mtime()})

    def enable_pin(self):
        """Profile -> PIN lock on: set a new PIN, protect the file and backups, return a session and recovery code."""
        if not pin_off():
            return self.json(400, {"error": "The PIN lock is already on"})
        new = str(self.body_json().get("new", ""))
        if not re.fullmatch(r"\d{4,8}", new) or new == DEFAULT_PIN:
            return self.json(400, {"error": "The PIN must be 4 to 8 digits, not 0000"})
        reencrypt_all(None, new)
        code = save_pin(new)
        tok = self.start_session(new)
        print(time.strftime("%H:%M:%S ") + "PIN lock switched on", flush=True)
        return self.json(200, {"ok": True, "token": tok, "recovery": code, "mtime": mtime()})

    def change_pin(self):
        if not self.session_ok():
            return self.locked()
        b = self.body_json()
        old, new = str(b.get("old", "")), str(b.get("new", ""))
        if not pin_ok(old):
            return self.json(403, {"error": "Current PIN is wrong"})
        if not re.fullmatch(r"\d{4,8}", new):
            return self.json(400, {"error": "The new PIN must be 4 to 8 digits"})
        if new == DEFAULT_PIN:
            return self.json(400, {"error": "Pick a PIN other than 0000"})
        reencrypt_all(old, new)
        code = save_pin(new)
        with _auth_lock:
            _auth["pin"] = new
            keep = self.headers.get("X-Session", "")
            _auth["sessions"] = {k: v for k, v in _auth["sessions"].items() if k == keep}  # other devices must unlock again
        print(time.strftime("%H:%M:%S ") + "PIN changed", flush=True)
        return self.json(200, {"ok": True, "mtime": mtime(), "recovery": code})


def xlsx_layout(data):
    """{sheet name: set of header names} of an .xlsx, read with the standard library only."""
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
          "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
          "p": "http://schemas.openxmlformats.org/package/2006/relationships"}
    z = zipfile.ZipFile(io.BytesIO(data))
    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", ns):
            shared.append("".join(t.text or "" for t in si.iter("{%s}t" % ns["m"])))
    rels = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("xl/_rels/workbook.xml.rels")).findall("p:Relationship", ns)}
    out = {}
    for sh in ET.fromstring(z.read("xl/workbook.xml")).find("m:sheets", ns).findall("m:sheet", ns):
        target = rels.get(sh.get("{%s}id" % ns["r"]), "")
        path = target.lstrip("/") if target.startswith("/") else "xl/" + target
        heads = set()
        if path in z.namelist():
            row = ET.fromstring(z.read(path)).find("m:sheetData/m:row", ns)
            for c in (row if row is not None else []):
                t, v = c.get("t"), c.find("m:v", ns)
                if t == "s" and v is not None:
                    val = shared[int(v.text)]
                elif t == "inlineStr":
                    val = "".join(x.text or "" for x in c.iter("{%s}t" % ns["m"]))
                else:
                    val = v.text if v is not None else ""
                if val and val.strip():
                    heads.add(val.strip())
        out[sh.get("name")] = heads
    return out


def dropped_parts(new_body):
    """Sheets or columns the saved file has that the upload would remove (a page running old code)."""
    old_raw = read_data()  # raises if the PIN no longer opens the file
    try:
        old = xlsx_layout(old_raw)
        new = xlsx_layout(new_body)
    except Exception:
        return []
    gone = []
    for sheet, cols in old.items():
        if sheet not in new:
            gone.append(sheet)
        else:
            gone += [f"{sheet}.{c}" for c in sorted(cols - new[sheet])]
    return gone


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
    with open(ADMIN_FILE, "w") as f:
        f.write(ADMIN_TOKEN)
    os.chmod(ADMIN_FILE, 0o600)
    print(f"\n  Matrix Expense Tracker running\n  Data file : {DATA_FILE}")
    print("  PIN lock  : " + ("off (turn it on in Profile)" if pin_off() else "on" + ("" if pin_record() else " (first time: PIN 0000, change it in Settings)"))
          + ("" if CAN_ENCRYPT else "\n  !! The xlsx is NOT password protected: run  pip3 install --user msoffcrypto-tool"))
    print(f"  Laptop    : http://localhost:{PORT}")
    ip = lan_ip()
    if ip:
        print(f"  Phone     : http://{ip}:{PORT}  (same Wi-Fi)")
    print("  Press Ctrl+C to stop.\n")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
