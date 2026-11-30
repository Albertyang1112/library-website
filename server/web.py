import json
import mimetypes
import os
import re
import secrets
import sys
import traceback
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, quote, unquote, urlsplit

from . import accounts, admin, library
from .db import ROOT, ApiError, connect

SITE_FILE = re.compile(r"(?:[a-z0-9-]+\.html|(?:css|js|assets|data)/[\w./-]+\.(?:css|js|json|jpg|jpeg|png|webp|svg))", re.I)
mimetypes.add_type("text/javascript", ".js")

CSP = ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' https: data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'")


def load_env():
    path = ROOT / ".env"
    for line in path.read_text(encoding="utf-8").splitlines() if path.exists() else []:
        key, sep, value = line.partition("=")
        if sep and not key.lstrip().startswith("#"):
            os.environ.setdefault(key.strip(), value.strip().strip("\"'"))


ROUTES = []


def route(method, pattern, who="anyone"):
    def add(func):
        ROUTES.append((method, re.compile(pattern), who, func))
        return func
    return add


@route("GET", r"/api/books")
def _(r): return library.list_books(r.conn)


@route("GET", r"/api/books/(\d+)")
def _(r, book_id): return library.book_json(library.find_book(r.conn, book_id))


@route("GET", r"/api/me")
def _(r): return {"user": accounts.user_json(r.user) if r.user else None}


@route("GET", r"/api/me/books", "member")
def _(r): return library.my_books(r.conn, r.user["id"])


@route("PATCH", r"/api/me/notifications", "member")
def _(r): return accounts.update_notifications(r.conn, r.user["id"], r.data)


@route("POST", r"/api/me/password", "member")
def _(r):
    accounts.change_password(r.conn, r.user, r.data.get("current"), r.data.get("new"), r.token)
    return {}


@route("POST", r"/api/auth/signup")
def _(r):
    user = accounts.create_user(r.conn, r.data.get("email"), r.data.get("name"), password=accounts.check_password(r.data.get("password")))
    r.sign_in(user)
    return {"user": accounts.user_json(user)}


@route("POST", r"/api/auth/signin")
def _(r):
    user = accounts.sign_in(r.conn, r.data.get("email"), r.data.get("password"), r.client_address[0])
    r.sign_in(user)
    return {"user": accounts.user_json(user)}


@route("POST", r"/api/auth/signout")
def _(r):
    accounts.end_session(r.conn, r.token)
    r.set_cookie("session", "", 0)
    return {}


@route("GET", r"/api/auth/options")
def _(r): return {"google": bool(r.google)}


@route("GET", r"/api/auth/google/start")
def _(r):
    if not r.google:
        return r.redirect("/signin.html?error=google-off")
    if r.headers.get("Host") != urlsplit(r.base).netloc:
        return r.redirect(f"{r.base}/api/auth/google/start?next={quote(r.query.get('next', ''))}")
    state, nonce = secrets.token_urlsafe(24), secrets.token_urlsafe(24)
    r.set_cookie("google", json.dumps([state, nonce, safe_next(r.query.get("next"))]), 600)
    return r.redirect(accounts.google_url(r.google[0], r.callback, state, nonce))


@route("GET", r"/api/auth/google/callback")
def _(r):
    try:
        state, nonce, after = json.loads(r.cookie("google"))
        if not secrets.compare_digest(state, r.query.get("state", "")) or not r.query.get("code") or not r.google:
            raise ValueError
        claims = accounts.google_claims(r.query["code"], *r.google, r.callback, nonce)
        r.sign_in(accounts.google_user(r.conn, claims))
    except (ApiError, ValueError, TypeError):
        after = "signin.html?error=google-failed"
    r.set_cookie("google", "", 0)
    return r.redirect("/" + after)


@route("POST", r"/api/loans", "member")
def _(r): return library.check_out(r.conn, r.user["id"], r.data.get("bookId"))


@route("POST", r"/api/loans/(\d+)/renew", "member")
def _(r, book_id): return library.renew(r.conn, r.user["id"], book_id)


@route("POST", r"/api/loans/(\d+)/return", "member")
def _(r, book_id): return library.request_return(r.conn, r.user["id"], book_id)


@route("DELETE", r"/api/loans/(\d+)/return", "member")
def _(r, book_id): return library.cancel_return(r.conn, r.user["id"], book_id)


@route("POST", r"/api/loans/(\d+)/extension", "member")
def _(r, book_id): return library.request_extension(r.conn, r.user["id"], book_id, str(r.data.get("reason") or ""))


@route("POST", r"/api/holds", "member")
def _(r): return library.place_hold(r.conn, r.user["id"], r.data.get("bookId"), r.data.get("branchId"))


@route("DELETE", r"/api/holds/(\d+)", "member")
def _(r, book_id):
    library.cancel_hold(r.conn, r.user["id"], book_id)
    return {}


@route("GET", r"/api/rooms/([\w-]+)/slots")
def _(r, room_id): return library.room_slots(r.conn, r.user["id"] if r.user else None, room_id, r.query.get("date"))


@route("POST", r"/api/bookings", "member")
def _(r): return library.book_room(r.conn, r.user["id"], r.data.get("roomId"), r.data.get("date"), r.data.get("slot"))


@route("DELETE", r"/api/bookings/(\d+)", "member")
def _(r, booking_id):
    library.cancel_booking(r.conn, r.user["id"], booking_id)
    return {}


@route("POST", r"/api/admin/books", "librarian")
def _(r): return admin.add_book(r.conn, r.data)


@route("PUT", r"/api/admin/books/(\d+)", "librarian")
def _(r, book_id): return admin.edit_book(r.conn, book_id, r.data)


@route("GET", r"/api/admin/books/(\d+)/waitlist", "librarian")
def _(r, book_id): return admin.book_waitlist(r.conn, book_id)


@route("DELETE", r"/api/admin/books/(\d+)", "librarian")
def _(r, book_id):
    admin.delete_book(r.conn, book_id)
    return {}


@route("GET", r"/api/admin/users", "librarian")
def _(r): return admin.list_users(r.conn)


@route("POST", r"/api/admin/users", "librarian")
def _(r): return admin.add_user(r.conn, r.data)


@route("PATCH", r"/api/admin/users/(\d+)", "librarian")
def _(r, user_id): return admin.edit_user(r.conn, r.user, user_id, r.data)


@route("GET", r"/api/admin/loans", "librarian")
def _(r): return admin.list_loans(r.conn)


@route("POST", r"/api/admin/loans/(\d+)/return", "librarian")
def _(r, loan_id):
    admin.return_loan(r.conn, loan_id)
    return {}


@route("POST", r"/api/admin/loans/(\d+)/not-received", "librarian")
def _(r, loan_id):
    admin.reject_return(r.conn, loan_id)
    return {}


@route("POST", r"/api/admin/loans/(\d+)/extension", "librarian")
def _(r, loan_id):
    admin.decide_extension(r.conn, loan_id, r.data.get("approve") is True)
    return {}


def safe_next(text):
    ok = re.fullmatch(r"[a-z-]+\.html(\?[^#\s]*)?", text or "") and not text.startswith("signin.html")
    return text if ok else "index.html"


class Handler(BaseHTTPRequestHandler):
    server_version, sys_version = "Library", ""
    protocol_version = "HTTP/1.1"
    timeout = 30

    def handle_any(self):
        self.out_headers, self.conn, self.redirect_to = [], None, None
        try:
            self.base = os.environ.get("BASE_URL", f"http://localhost:{self.server.server_port}").rstrip("/")
            self.callback = f"{self.base}/api/auth/google/callback"
            pair = (os.environ.get("GOOGLE_CLIENT_ID"), os.environ.get("GOOGLE_CLIENT_SECRET"))
            self.google = pair if all(pair) else None
            body = self.read_body()
            port = self.server.server_port
            if self.headers.get("Host") not in {f"localhost:{port}", f"127.0.0.1:{port}", urlsplit(self.base).netloc}:
                raise ApiError("Unknown address.", 400)
            url = urlsplit(self.path)
            if not url.path.startswith("/api/"):
                return self.send_file(url.path)
            self.query = {k: v[0] for k, v in parse_qs(url.query).items()}
            self.data = self.check_write(body)
            result = self.call_api(url.path)
            if self.redirect_to:
                self.out_headers.append(("Location", self.redirect_to))
                return self.reply(302, b"", "text/plain")
            self.send_json(200, result)
        except ApiError as err:
            self.send_json(err.status, {"error": str(err)})
        except (ConnectionError, TimeoutError):
            self.close_connection = True
        except Exception:
            traceback.print_exc(file=sys.stderr)
            self.send_json(500, {"error": "Something went wrong on the server."})
        finally:
            if self.conn:
                self.conn.close()

    do_GET = do_HEAD = do_POST = do_PUT = do_PATCH = do_DELETE = handle_any

    def read_body(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = -1
        if not 0 <= length <= 65536 or self.headers.get("Transfer-Encoding"):
            self.close_connection = True
            raise ApiError("That's too much to send at once.", 413)
        return self.rfile.read(length)

    def check_write(self, body):
        if self.command in ("GET", "HEAD"):
            return {}
        origin = self.headers.get("Origin")
        if origin and urlsplit(origin).netloc != self.headers.get("Host"):
            raise ApiError("That request came from another site.", 403)
        if (self.headers.get("Content-Type") or "").split(";")[0].strip() != "application/json":
            raise ApiError("Send JSON.", 415)
        try:
            data = json.loads(body or b"{}")
        except ValueError:
            data = None
        if not isinstance(data, dict):
            raise ApiError("Send a JSON object.")
        for value in data.values():
            if not isinstance(value, (str, int, float, bool, type(None))):
                raise ApiError("Send plain values.")
        return data

    def call_api(self, path):
        for method, pattern, who, func in ROUTES:
            match = pattern.fullmatch(path)
            if match and method == ("GET" if self.command == "HEAD" else self.command):
                self.conn = connect()
                self.token = self.cookie("session")
                self.user = accounts.session_user(self.conn, self.token)
                library.expire_holds(self.conn)
                if who != "anyone" and not self.user:
                    raise ApiError("Sign in first.", 401)
                if who == "librarian" and self.user["role"] != "librarian":
                    raise ApiError("Only librarians can do that.", 403)
                return func(self, *match.groups())
        raise ApiError("Not found.", 404)

    def sign_in(self, user):
        self.set_cookie("session", accounts.start_session(self.conn, user["id"]), accounts.SESSION_DAYS * 86400)

    def cookie(self, name):
        try:
            morsel = SimpleCookie(self.headers.get("Cookie") or "").get(name)
        except Exception:
            return None
        return unquote(morsel.value) if morsel else None

    def set_cookie(self, name, value, max_age):
        secure = "; Secure" if self.base.startswith("https:") else ""
        self.out_headers.append(("Set-Cookie", f"{name}={quote(value, safe='')}; Path=/; Max-Age={max_age}; HttpOnly; SameSite=Lax{secure}"))

    def redirect(self, url):
        self.redirect_to = url

    def send_file(self, path):
        if self.command not in ("GET", "HEAD"):
            raise ApiError("Not allowed.", 405)
        name = unquote(path).lstrip("/") or "index.html"
        target = (ROOT / "pages" / name if "/" not in name else ROOT / name).resolve()
        if not SITE_FILE.fullmatch(name) or not target.is_relative_to(ROOT) or any(p.startswith(".") for p in name.split("/")) or not target.is_file():
            return self.reply(404, b"Page not found.", "text/plain; charset=utf-8")
        kind = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if kind.startswith("text/") or kind == "application/json":
            kind += "; charset=utf-8"
        self.reply(200, target.read_bytes(), kind)

    def send_json(self, status, value):
        self.reply(status, json.dumps(value).encode(), "application/json; charset=utf-8")

    def reply(self, status, body, kind):
        self.send_response(status)
        for key, value in [("Content-Type", kind), ("Content-Length", str(len(body))), ("Cache-Control", "no-store" if self.path.startswith("/api/") else "no-cache"),
                           ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "same-origin"), ("Content-Security-Policy", CSP), *self.out_headers]:
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def log_message(self, fmt, *args):
        sys.stderr.write(f"{self.command} {self.path.split('?')[0]} {args[1] if len(args) > 1 else ''}\n" if getattr(self, "path", None) else "bad request\n")


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = False


def serve(port):
    load_env()
    server = Server(("127.0.0.1", port), Handler)
    print(f"Library running at http://localhost:{port}  (Ctrl+C to stop)")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
