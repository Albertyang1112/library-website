import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = Path(os.environ.get("LIBRARY_DB", ROOT / "instance" / "library.db"))


class ApiError(Exception):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status = status


def connect():
    conn = sqlite3.connect(DB_PATH, timeout=10, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


@contextmanager
def transaction(conn):
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    conn.execute("COMMIT")


def read_data(name):
    return json.loads((ROOT / "data" / f"{name}.json").read_text(encoding="utf-8"))


BOOK_FIELDS = {
    "title": "title", "author": "author", "isbn": "isbn", "cover": "cover", "summary": "summary",
    "genre": "genre", "format": "format", "ageGroup": "age_group", "language": "language",
    "pubYear": "pub_year", "pageCount": "page_count", "callNumber": "call_number", "section": "section",
    "totalCopies": "total_copies", "rating": "rating", "dateAdded": "date_added",
}


def insert_book(conn, values):
    cols = [c for c in values if values[c] is not None]
    marks = ", ".join("?" * len(cols))
    return conn.execute(f"INSERT INTO books ({', '.join(cols)}) VALUES ({marks})", [values[c] for c in cols]).lastrowid


ADDED_COLUMNS = [
    ("loans", "return_requested_on", "TEXT"),
    ("holds", "ready_on", "TEXT"),
    ("holds", "expired_on", "TEXT"),
]


def upgrade(conn):
    for table, column, kind in ADDED_COLUMNS:
        existing = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})")}
        if column not in existing:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {kind}")
    conn.execute("UPDATE holds SET ready_on = ? WHERE status = 'ready' AND ready_on IS NULL", (date.today().isoformat(),))


def init():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    is_new = not DB_PATH.exists()
    conn = connect()
    try:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.executescript((ROOT / "server" / "schema.sql").read_text(encoding="utf-8"))
        upgrade(conn)
        if is_new:
            with transaction(conn):
                for book in read_data("books"):
                    if book.get("title"):
                        values = {col: book.get(key) or None for key, col in BOOK_FIELDS.items()}
                        values["total_copies"] = book.get("totalCopies", 1)
                        values["date_added"] = values["date_added"] or date.today().isoformat()
                        insert_book(conn, values)
    finally:
        conn.close()
