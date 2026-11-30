import json
import sys

from server import db
from server.importer import import_books
from server.library import list_books

LIVE = ("id", "copiesAvailable", "holdCount", "timesCheckedOut")

USAGE = """Library chores, run from this folder:

  python manage.py make-librarian someone@example.com   give an existing account the librarian role
  python manage.py import-books 200                     add books from Open Library (needs internet)
  python manage.py export-books                         save the books to data/books.json, so they can be committed
"""


def main(args):
    db.init()
    conn = db.connect()
    try:
        if len(args) == 2 and args[0] == "make-librarian":
            found = conn.execute("UPDATE users SET role = 'librarian' WHERE email = ?", (args[1].strip(),)).rowcount
            print("Done. That account is now a librarian." if found else "No account has that email. Create it on the site first.")
            return 0 if found else 1
        if args[:1] == ["import-books"] and len(args) <= 2 and (len(args) == 1 or args[1].isdigit()):
            added = import_books(conn, int(args[1]) if len(args) == 2 else 200)
            print(f"Added {added} books.")
            return 0
        if args == ["export-books"]:
            books = [{k: v for k, v in b.items() if k not in LIVE} for b in list_books(conn)]
            (db.ROOT / "data" / "books.json").write_text(json.dumps(books, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            print(f"Saved {len(books)} books to data/books.json")
            return 0
        print(USAGE)
        return 1
    finally:
        conn.close()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
