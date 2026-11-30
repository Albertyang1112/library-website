import sqlite3

from .accounts import check_password, create_user, get_user, hash_password, user_json
from .db import BOOK_FIELDS, ApiError, insert_book, transaction
from .library import RENEW_DAYS, add_days, book_json, check_date, fill_holds, find_book, pickup_by, today

NUMBERS = {"pubYear": (-3000, 2200), "pageCount": (1, 100000), "totalCopies": (0, 10000)}


def clean_book(data):
    values = {}
    for key, column in BOOK_FIELDS.items():
        if key == "rating":
            continue
        value = data.get(key)
        value = value.strip() if isinstance(value, str) else value
        if value in ("", None):
            values[column] = None
        elif key in NUMBERS:
            low, high = NUMBERS[key]
            try:
                values[column] = int(value)
            except (TypeError, ValueError):
                raise ApiError(f"{key} must be a whole number.") from None
            if not low <= values[column] <= high:
                raise ApiError(f"{key} must be between {low} and {high}.")
        else:
            values[column] = str(value)[:4000]
    if not values["title"]:
        raise ApiError("A book needs a title.")
    if values["format"] not in (None, "print", "ebook", "audiobook"):
        raise ApiError("Format must be print, ebook or audiobook.")
    if values["age_group"] not in (None, "kids", "teen", "adult"):
        raise ApiError("Age group must be kids, teen or adult.")
    if values["cover"] and not values["cover"].startswith(("https://", "assets/")):
        raise ApiError("A cover must be an https:// link or a file in assets/.")
    values["date_added"] = check_date(values["date_added"]) if values["date_added"] else today()
    if values["total_copies"] is None:
        values["total_copies"] = 1
    return values


def add_book(conn, data):
    values = clean_book(data)
    try:
        book_id = insert_book(conn, values)
    except sqlite3.IntegrityError:
        raise ApiError("Another book already has that ISBN.", 409) from None
    return book_json(find_book(conn, book_id))


def edit_book(conn, book_id, data):
    values = clean_book(data)
    blanks = {"author": "", "summary": "", "genre": "", "language": "", "call_number": "", "section": "", "format": "print", "age_group": "adult"}
    values = {c: blanks.get(c) if v is None else v for c, v in values.items()}
    with transaction(conn):
        book = find_book(conn, book_id)
        in_use = book["total_copies"] - book["copies_available"]
        if values["total_copies"] < in_use:
            raise ApiError(f"{in_use} copies are checked out or on the hold shelf, so there can't be fewer than that.")
        try:
            conn.execute(f"UPDATE books SET {', '.join(c + ' = ?' for c in values)} WHERE id = ?", [*values.values(), book_id])
        except sqlite3.IntegrityError:
            raise ApiError("Another book already has that ISBN.", 409) from None
        fill_holds(conn, book_id)
    return book_json(find_book(conn, book_id))


def delete_book(conn, book_id):
    try:
        if not conn.execute("DELETE FROM books WHERE id = ?", (book_id,)).rowcount:
            raise ApiError("We couldn't find that book.", 404)
    except sqlite3.IntegrityError:
        raise ApiError("This book has been borrowed or reserved, so its history must be kept. Set its copies to 0 instead.", 409) from None


def list_users(conn):
    keys = ("id", "email", "name", "role", "accountNumber", "memberSince")
    return [{k: user_json(r)[k] for k in keys} for r in conn.execute("SELECT * FROM users ORDER BY email")]


def add_user(conn, data):
    role = data.get("role") or "member"
    if role not in ("member", "librarian"):
        raise ApiError("Role must be member or librarian.")
    return user_json(create_user(conn, data.get("email"), data.get("name"), password=check_password(data.get("password")), role=role))


def edit_user(conn, me, user_id, data):
    with transaction(conn):
        user = get_user(conn, user_id)
        if not user:
            raise ApiError("We couldn't find that person.", 404)
        if "role" in data:
            if data["role"] not in ("member", "librarian"):
                raise ApiError("Role must be member or librarian.")
            if user["id"] == me["id"] and data["role"] != "librarian":
                raise ApiError("You can't remove your own librarian role.")
            conn.execute("UPDATE users SET role = ? WHERE id = ?", (data["role"], user_id))
        if data.get("password"):
            if user["id"] == me["id"]:
                raise ApiError("Change your own password in Account settings.")
            conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(check_password(data["password"])), user_id))
            conn.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
    return user_json(get_user(conn, user_id))


def list_loans(conn):
    rows = conn.execute("""SELECT l.*, b.title, u.email FROM loans l JOIN books b ON b.id = l.book_id JOIN users u ON u.id = l.user_id
                           WHERE l.returned_on IS NULL ORDER BY l.return_requested_on IS NULL, l.due_on""")
    return [{"id": str(r["id"]), "title": r["title"], "email": r["email"], "dueDate": r["due_on"],
             "extensionStatus": r["extension_status"], "extensionReason": r["extension_reason"],
             "returnRequestedOn": r["return_requested_on"]} for r in rows]


def _open_loan(conn, loan_id):
    loan = conn.execute("SELECT * FROM loans WHERE id = ? AND returned_on IS NULL", (loan_id,)).fetchone()
    if not loan:
        raise ApiError("That loan isn't open.", 404)
    return loan


def return_loan(conn, loan_id):
    with transaction(conn):
        loan = _open_loan(conn, loan_id)
        conn.execute("UPDATE loans SET returned_on = ? WHERE id = ?", (loan["return_requested_on"] or today(), loan_id))
        fill_holds(conn, loan["book_id"])


def reject_return(conn, loan_id):
    with transaction(conn):
        loan = _open_loan(conn, loan_id)
        if not loan["return_requested_on"]:
            raise ApiError("That book wasn't marked as returned.")
        conn.execute("UPDATE loans SET return_requested_on = NULL WHERE id = ?", (loan_id,))


def decide_extension(conn, loan_id, approve):
    with transaction(conn):
        loan = _open_loan(conn, loan_id)
        if loan["extension_status"] != "pending":
            raise ApiError("There is no extension request to answer.")
        due = add_days(max(loan["due_on"], today()), RENEW_DAYS) if approve else loan["due_on"]
        conn.execute("UPDATE loans SET extension_status = ?, due_on = ? WHERE id = ?", ("approved" if approve else "denied", due, loan_id))


def book_waitlist(conn, book_id):
    find_book(conn, book_id)
    rows = conn.execute("""SELECT h.*, u.email, u.name FROM holds h JOIN users u ON u.id = h.user_id
                           WHERE h.book_id = ? AND h.status IN ('waiting', 'ready') ORDER BY h.id""", (book_id,))
    return [{"position": n, "email": r["email"], "name": r["name"], "placedOn": r["placed_on"], "branchId": r["branch_id"],
             "readyForPickup": r["status"] == "ready", "pickupBy": pickup_by(r)} for n, r in enumerate(rows, start=1)]
