import http.client
import json
import os
import tempfile
import threading
import time
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest import mock

TMP = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
os.environ["LIBRARY_DB"] = str(Path(TMP.name) / "test.db")

from server import accounts, admin, db, library, web

ROOMS = {"slots": ["09:00", "10:00"], "rooms": [{"id": "r1"}]}
TOMORROW = (date.today() + timedelta(days=1)).isoformat()


class Person:
    def __init__(self, port):
        self.port, self.session = port, None

    def __call__(self, method, path, body=None, **headers):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {k.replace("_", "-"): v for k, v in headers.items()}
        if method != "GET":
            headers.setdefault("Content-Type", "application/json")
        if self.session:
            headers["Cookie"] = f"session={self.session}"
        raw = json.dumps(body if body is not None else {}) if method != "GET" else None
        conn.request(method, path, raw, headers)
        res = conn.getresponse()
        text = res.read()
        for value in res.headers.get_all("Set-Cookie") or []:
            if value.startswith("session="):
                self.session = value.split(";")[0][8:]
                self.cookie_line = value
        self.headers = res.headers
        conn.close()
        try:
            return res.status, json.loads(text)
        except ValueError:
            return res.status, text

    def join(self, email, password="long-enough-1"):
        status, data = self("POST", "/api/auth/signup", {"email": email, "password": password})
        assert status == 200, data
        return data["user"]


class ServerTest(unittest.TestCase):
    def setUp(self):
        for suffix in ("", "-wal", "-shm"):
            Path(str(db.DB_PATH) + suffix).unlink(missing_ok=True)
        with mock.patch.object(db, "read_data", return_value=[]):
            db.init()
        accounts._failures.clear()
        self.httpd = web.Server(("127.0.0.1", 0), web.Handler)
        self.port = self.httpd.server_port
        threading.Thread(target=self.httpd.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True).start()
        self.quiet = mock.patch.object(web.Handler, "log_message", lambda *a: None)
        self.quiet.start()

    def tearDown(self):
        self.quiet.stop()
        self.httpd.shutdown()
        self.httpd.server_close()

    def person(self, email=None):
        p = Person(self.port)
        if email:
            p.join(email)
        return p

    def librarian(self):
        p = self.person("lib@test.example")
        self.sql("UPDATE users SET role = 'librarian' WHERE email = 'lib@test.example'")
        return p

    def sql(self, query, *args):
        conn = db.connect()
        rows = conn.execute(query, args).fetchall()
        conn.close()
        return rows

    def add_book(self, lib, copies=1, title="T"):
        status, book = lib("POST", "/api/admin/books", {"title": title, "totalCopies": copies})
        self.assertEqual(status, 200, book)
        return book["id"]

    def book(self, book_id):
        return self.person()("GET", f"/api/books/{book_id}")[1]


    def test_sign_up_in_and_out(self):
        p = self.person()
        self.assertIsNone(p("GET", "/api/me")[1]["user"])
        self.assertEqual(p.join("A@Test.example")["email"], "a@test.example")
        self.assertIn("HttpOnly", p.cookie_line)
        self.assertIn("SameSite=Lax", p.cookie_line)
        old = p.session
        p("POST", "/api/auth/signout")
        p.session = old
        self.assertIsNone(p("GET", "/api/me")[1]["user"])
        self.assertEqual(p("POST", "/api/auth/signin", {"email": "a@test.example", "password": "wrong-password"})[0], 401)
        self.assertEqual(p("POST", "/api/auth/signin", {"email": "a@test.example", "password": "long-enough-1"})[0], 200)
        self.assertEqual(self.person()("POST", "/api/auth/signup", {"email": "a@TEST.example", "password": "long-enough-1"})[0], 409)
        self.assertEqual(self.person()("POST", "/api/auth/signup", {"email": "b@test.example", "password": "short"})[0], 400)
        self.assertEqual(self.person()("POST", "/api/auth/signup", {"email": "nope", "password": "long-enough-1"})[0], 400)

    def test_signup_cannot_choose_a_role(self):
        _, data = self.person()("POST", "/api/auth/signup", {"email": "x@test.example", "password": "long-enough-1", "role": "librarian"})
        self.assertEqual(data["user"]["role"], "member")

    def test_passwords_and_cookies_are_not_stored(self):
        p = self.person("a@test.example")
        dump = str([tuple(r) for t in ("users", "sessions") for r in self.sql(f"SELECT * FROM {t}")])
        self.assertNotIn("long-enough-1", dump)
        self.assertNotIn(p.session, dump)

    def test_guessing_is_slowed(self):
        self.person("a@test.example")
        p = self.person()
        for _ in range(10):
            p("POST", "/api/auth/signin", {"email": "a@test.example", "password": "wrong-password"})
        self.assertEqual(p("POST", "/api/auth/signin", {"email": "a@test.example", "password": "long-enough-1"})[0], 429)

    def test_change_password_signs_out_other_devices(self):
        a, b = self.person("a@test.example"), self.person()
        b("POST", "/api/auth/signin", {"email": "a@test.example", "password": "long-enough-1"})
        self.assertEqual(a("POST", "/api/me/password", {"current": "bad", "new": "another-one-2"})[0], 403)
        self.assertEqual(a("POST", "/api/me/password", {"current": "long-enough-1", "new": "another-one-2"})[0], 200)
        self.assertIsNotNone(a("GET", "/api/me")[1]["user"])
        self.assertIsNone(b("GET", "/api/me")[1]["user"])

    def test_notifications(self):
        p = self.person("a@test.example")
        self.assertTrue(p("PATCH", "/api/me/notifications", {"sms": True})[1]["sms"])
        self.assertTrue(p("GET", "/api/me")[1]["user"]["notifications"]["sms"])

    def test_google_claims_are_checked(self):
        good = {"aud": "me", "iss": "https://accounts.google.com", "exp": time.time() + 60, "email_verified": True, "sub": "1", "nonce": "n"}
        accounts.check_claims(good, "me", "n")
        for bad in ({"aud": "other"}, {"iss": "evil"}, {"exp": 1}, {"email_verified": False}, {"sub": ""}, {"nonce": "x"}):
            with self.assertRaises(db.ApiError):
                accounts.check_claims({**good, **bad}, "me", "n")

    def test_google_takes_over_an_unproven_account(self):
        squatter = self.person("owner@test.example")
        conn = db.connect()
        user = accounts.google_user(conn, {"sub": "g1", "email": "owner@test.example", "name": "O"})
        self.assertEqual(accounts.google_user(conn, {"sub": "g1", "email": "changed@test.example"})["id"], user["id"])
        conn.close()
        self.assertIsNone(squatter("GET", "/api/me")[1]["user"])
        self.assertEqual(squatter("POST", "/api/auth/signin", {"email": "owner@test.example", "password": "long-enough-1"})[0], 401)

    def test_google_flow_rejects_bad_state_and_is_off_by_default(self):
        with mock.patch.dict(os.environ, {"GOOGLE_CLIENT_ID": "", "GOOGLE_CLIENT_SECRET": ""}):
            p = self.person()
            self.assertEqual(p("GET", "/api/auth/options")[1], {"google": False})
            self.assertEqual(p("GET", "/api/auth/google/start")[0], 302)
            self.assertEqual(p.headers["Location"], "/signin.html?error=google-off")
        with mock.patch.dict(os.environ, {"GOOGLE_CLIENT_ID": "id", "GOOGLE_CLIENT_SECRET": "s", "BASE_URL": f"http://127.0.0.1:{self.port}"}):
            p("GET", "/api/auth/google/start?next=//evil.example")
            self.assertTrue(p.headers["Location"].startswith("https://accounts.google.com/"))
            p("GET", "/api/auth/google/callback?state=forged&code=x")
            self.assertEqual(p.headers["Location"], "/signin.html?error=google-failed")


    def test_checkout_hold_return_pickup(self):
        lib, a, b, c = self.librarian(), *[self.person(f"{x}@test.example") for x in "abc"]
        book = self.add_book(lib)
        self.assertEqual(a("POST", "/api/loans", {"bookId": book})[0], 200)
        self.assertEqual(self.book(book)["copiesAvailable"], 0)
        self.assertEqual(a("POST", "/api/loans", {"bookId": book})[0], 400)
        self.assertEqual(b("POST", "/api/loans", {"bookId": book})[0], 400)
        self.assertEqual(b("POST", "/api/holds", {"bookId": book})[1]["position"], 1)
        self.assertEqual(c("POST", "/api/holds", {"bookId": book})[1]["position"], 2)
        self.assertEqual(b("POST", "/api/holds", {"bookId": book})[0], 400)
        self.assertEqual(a("POST", f"/api/loans/{book}/renew")[0], 400)
        loan = lib("GET", "/api/admin/loans")[1][0]["id"]
        self.assertEqual(lib("POST", f"/api/admin/loans/{loan}/return")[0], 200)
        self.assertEqual(self.book(book)["copiesAvailable"], 0)
        self.assertTrue(b("GET", "/api/me/books")[1]["holds"][0]["readyForPickup"])
        self.assertEqual(c("POST", "/api/loans", {"bookId": book})[0], 400)
        self.assertEqual(a("POST", "/api/loans", {"bookId": book})[0], 400)
        self.assertEqual(b("DELETE", f"/api/holds/{book}")[0], 200)
        self.assertEqual(c("POST", "/api/loans", {"bookId": book})[0], 200)
        self.assertEqual(self.book(book)["holdCount"], 0)
        self.assertEqual(len(a("GET", "/api/me/books")[1]["history"]), 1)

    def test_hold_refused_when_available(self):
        lib = self.librarian()
        self.assertEqual(lib("POST", "/api/holds", {"bookId": self.add_book(lib)})[0], 400)

    def test_pickup_location_only_with_branches(self):
        lib, a, b = self.librarian(), self.person("a@test.example"), self.person("b@test.example")
        book = self.add_book(lib)
        a("POST", "/api/loans", {"bookId": book})
        with mock.patch.object(library, "read_data", return_value=[{"id": "x"}, {"id": "y"}]):
            self.assertEqual(b("POST", "/api/holds", {"bookId": book})[0], 400)
            self.assertEqual(b("POST", "/api/holds", {"bookId": book, "branchId": "y"})[1]["branchId"], "y")

    def test_last_copy_goes_to_one_person(self):
        lib = self.librarian()
        book = self.add_book(lib)
        people = [self.person(f"p{i}@test.example") for i in range(8)]
        results = []
        threads = [threading.Thread(target=lambda p=p: results.append(p("POST", "/api/loans", {"bookId": book})[0])) for p in people]
        [t.start() for t in threads]
        [t.join() for t in threads]
        self.assertEqual(sorted(results), [200] + [400] * 7)

    def test_renew_and_extension(self):
        lib, a = self.librarian(), self.person("a@test.example")
        book = self.add_book(lib)
        due = a("POST", "/api/loans", {"bookId": book})[1]["dueDate"]
        self.assertEqual(a("POST", f"/api/loans/{book}/renew")[1]["dueDate"], library.add_days(due, 14))
        a("POST", f"/api/loans/{book}/renew")
        self.assertEqual(a("POST", f"/api/loans/{book}/renew")[0], 400)
        self.assertEqual(a("POST", f"/api/loans/{book}/extension", {"reason": "more time"})[1]["extensionStatus"], "pending")
        self.assertEqual(a("POST", f"/api/loans/{book}/extension")[0], 400)
        loan = lib("GET", "/api/admin/loans")[1][0]["id"]
        self.assertEqual(lib("POST", f"/api/admin/loans/{loan}/extension", {"approve": True})[0], 200)
        self.assertEqual(a("GET", "/api/me/books")[1]["loans"][0]["dueDate"], library.add_days(due, 42))

    def test_overdue_renews_from_today(self):
        lib = self.librarian()
        book = self.add_book(lib)
        lib("POST", "/api/loans", {"bookId": book})
        self.sql("UPDATE loans SET due_on = '2020-01-01'")
        self.assertEqual(lib("POST", f"/api/loans/{book}/renew")[1]["dueDate"], library.add_days(library.today(), 14))


    def test_rooms(self):
        a, b = self.person("a@test.example"), self.person("b@test.example")
        with mock.patch.object(library, "read_data", return_value=ROOMS):
            want = {"roomId": "r1", "date": TOMORROW, "slot": "09:00"}
            status, booking = a("POST", "/api/bookings", want)
            self.assertEqual(status, 200)
            self.assertEqual(b("POST", "/api/bookings", want)[0], 400)
            self.assertEqual([s["status"] for s in a("GET", f"/api/rooms/r1/slots?date={TOMORROW}")[1]], ["mine", "open"])
            self.assertEqual([s["status"] for s in self.person()("GET", f"/api/rooms/r1/slots?date={TOMORROW}")[1]], ["booked", "open"])
            for bad in ({"slot": "03:00"}, {"date": "2020-01-01"}, {"date": "soon"}):
                self.assertEqual(a("POST", "/api/bookings", {**want, **bad})[0], 400)
            self.assertEqual(b("DELETE", f"/api/bookings/{booking['id']}")[0], 404)
            self.assertEqual(a("DELETE", f"/api/bookings/{booking['id']}")[0], 200)

    def test_forms(self):
        p = self.person()
        self.assertEqual(p("POST", "/api/submissions/contact", {"name": "n", "email": "e", "topic": "t", "message": "m"})[0], 200)
        self.assertEqual(p("POST", "/api/submissions/contact", {"name": "n"})[0], 400)
        self.assertEqual(p("POST", "/api/submissions/other", {})[0], 404)


    def test_only_librarians_manage(self):
        a = self.person("a@test.example")
        for method, path in [("POST", "/api/admin/books"), ("PUT", "/api/admin/books/1"), ("DELETE", "/api/admin/books/1"), ("GET", "/api/admin/users"),
                             ("POST", "/api/admin/users"), ("PATCH", "/api/admin/users/1"), ("GET", "/api/admin/loans"),
                             ("POST", "/api/admin/loans/1/return"), ("POST", "/api/admin/loans/1/extension")]:
            self.assertEqual(a(method, path)[0], 403, path)
            self.assertEqual(self.person()(method, path)[0], 401, path)

    def test_manage_books(self):
        lib = self.librarian()
        book = {"title": "T", "isbn": "1", "pubYear": "1999", "totalCopies": "2", "pageCount": "", "summary": "s"}
        _, made = lib("POST", "/api/admin/books", book)
        self.assertEqual((made["pubYear"], made["copiesAvailable"], made["pageCount"]), (1999, 2, None))
        self.assertEqual(lib("POST", "/api/admin/books", book)[0], 409)
        for bad in ({"title": " "}, {"totalCopies": "-1"}, {"pubYear": "soon"}, {"format": "scroll"}, {"cover": "javascript:alert(1)"}):
            self.assertEqual(lib("POST", "/api/admin/books", {**book, "isbn": "2", **bad})[0], 400, bad)
        path = f"/api/admin/books/{made['id']}"
        self.assertEqual(lib("PUT", path, {"title": "New", "totalCopies": 2})[1]["summary"], "")
        lib("POST", "/api/loans", {"bookId": made["id"]})
        self.assertEqual(lib("PUT", path, {"title": "New", "totalCopies": 0})[0], 400)
        self.assertEqual(lib("DELETE", path)[0], 409)
        self.assertEqual(lib("DELETE", f"/api/admin/books/{self.add_book(lib)}")[0], 200)

    def test_more_copies_fill_holds(self):
        lib, a = self.librarian(), self.person("a@test.example")
        book = self.add_book(lib)
        lib("POST", "/api/loans", {"bookId": book})
        a("POST", "/api/holds", {"bookId": book})
        lib("PUT", f"/api/admin/books/{book}", {"title": "T", "totalCopies": 2})
        self.assertTrue(a("GET", "/api/me/books")[1]["holds"][0]["readyForPickup"])

    def test_manage_people(self):
        lib = self.librarian()
        _, u = lib("POST", "/api/admin/users", {"email": "n@test.example", "password": "long-enough-1"})
        p = self.person()
        self.assertEqual(p("POST", "/api/auth/signin", {"email": "n@test.example", "password": "long-enough-1"})[0], 200)
        self.assertEqual(lib("PATCH", f"/api/admin/users/{u['id']}", {"password": "reset-it-now-3"})[0], 200)
        self.assertIsNone(p("GET", "/api/me")[1]["user"])
        self.assertEqual(lib("PATCH", f"/api/admin/users/{u['id']}", {"role": "king"})[0], 400)
        me = lib("GET", "/api/me")[1]["user"]["id"]
        self.assertEqual(lib("PATCH", f"/api/admin/users/{me}", {"role": "member"})[0], 400)
        self.assertNotIn("scrypt", json.dumps(lib("GET", "/api/admin/users")[1]))


    def test_private_files_are_never_served(self):
        p = self.person()
        for path in ("/server/web.py", "/run.py", "/.git/config", "/.env", "/.env.example", "/instance/library.db", "/README.md", "/tests/test_server.py",
                     "/../run.py", "/css/../run.py", "/css/../.env", "/css/%2e%2e/run.py", "/css/..%2f..%2frun.py", "/data/..%5c..%5crun.py", "/js/../server/schema.sql", "//etc/passwd", "/C:/x.css"):
            self.assertEqual(p("GET", path)[0], 404, path)
        self.assertEqual(p("GET", "/pages/index.html")[0], 404)
        for path in ("/", "/index.html", "/admin.html", "/js/api.js", "/css/base.css", "/data/rooms.json", "/assets/images/rooms.jpg"):
            self.assertEqual(p("GET", path)[0], 200, path)
        self.assertEqual(p.headers["Cache-Control"], "no-cache")

    def test_other_sites_cannot_act_for_the_user(self):
        p = self.person("a@test.example")
        self.assertEqual(p("POST", "/api/loans", {}, Origin="https://evil.example")[0], 403)
        self.assertEqual(p("POST", "/api/loans", {}, Origin="http://localhost:1")[0], 403)
        self.assertEqual(p("POST", "/api/loans", {}, Content_Type="text/plain")[0], 415)
        self.assertEqual(p("GET", "/api/me", Host="evil.example")[0], 400)

    def test_bad_requests_do_not_crash(self):
        p = self.person("a@test.example")
        for body in ([], "x", 5, {"bookId": {"a": 1}}, {"bookId": None}, {"bookId": "1 OR 1=1"}):
            self.assertIn(p("POST", "/api/loans", body)[0], (400, 404), body)
        self.assertEqual(p("POST", "/api/submissions/contact", {"message": "x" * 70000})[0], 413)
        self.assertEqual(p("GET", "/api/nope")[0], 404)
        self.assertEqual(p("GET", "/api/books/999")[0], 404)

    def test_safe_next(self):
        for bad in ("https://evil.example", "//evil.example", "javascript:alert(1)", "signin.html", "a/b.html", "", None, "x.html\r\nSet-Cookie: a"):
            self.assertEqual(web.safe_next(bad), "index.html", bad)
        self.assertEqual(web.safe_next("book.html?id=1"), "book.html?id=1")


if __name__ == "__main__":
    unittest.main()
