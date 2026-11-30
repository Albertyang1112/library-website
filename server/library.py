import re
import sqlite3
from datetime import date, datetime, timedelta

from .db import ApiError, read_data, transaction

LOAN_DAYS = 21
RENEW_DAYS = 14
MAX_RENEWALS = 1
HOLD_PICKUP_DAYS = 3
FINE_PER_DAY = 0


def today():
    return date.today().isoformat()


def add_days(iso, days):
    return (date.fromisoformat(iso) + timedelta(days=days)).isoformat()


def book_json(row):
    return {
        "id": str(row["id"]), "title": row["title"], "author": row["author"], "isbn": row["isbn"] or "",
        "cover": row["cover"], "summary": row["summary"], "genre": row["genre"], "format": row["format"],
        "ageGroup": row["age_group"], "language": row["language"], "pubYear": row["pub_year"],
        "pageCount": row["page_count"], "callNumber": row["call_number"], "section": row["section"],
        "totalCopies": row["total_copies"], "copiesAvailable": max(0, row["copies_available"]),
        "holdCount": row["hold_count"], "timesCheckedOut": row["times_checked_out"], "rating": row["rating"],
        "dateAdded": row["date_added"],
    }


def list_books(conn):
    return [book_json(r) for r in conn.execute("SELECT * FROM book_status ORDER BY title COLLATE NOCASE")]


def find_book(conn, book_id):
    row = conn.execute("SELECT * FROM book_status WHERE id = ?", (book_id,)).fetchone()
    if not row:
        raise ApiError("We couldn't find that book.", 404)
    return row


def fill_holds(conn, book_id):
    while True:
        if find_book(conn, book_id)["copies_available"] < 1:
            return
        nxt = conn.execute("SELECT id FROM holds WHERE book_id = ? AND status = 'waiting' ORDER BY id LIMIT 1", (book_id,)).fetchone()
        if not nxt:
            return
        conn.execute("UPDATE holds SET status = 'ready', ready_on = ? WHERE id = ?", (today(), nxt["id"]))


def expire_holds(conn):
    cutoff = add_days(today(), -HOLD_PICKUP_DAYS)
    stale = conn.execute("SELECT id, book_id FROM holds WHERE status = 'ready' AND ready_on < ?", (cutoff,)).fetchall()
    if not stale:
        return
    with transaction(conn):
        for row in stale:
            conn.execute("UPDATE holds SET status = 'cancelled', expired_on = ? WHERE id = ? AND status = 'ready'", (today(), row["id"]))
        for book_id in {row["book_id"] for row in stale}:
            fill_holds(conn, book_id)


def pickup_by(row):
    return add_days(row["ready_on"], HOLD_PICKUP_DAYS) if row["status"] == "ready" and row["ready_on"] else None


def open_loan(conn, user_id, book_id):
    return conn.execute("SELECT * FROM loans WHERE user_id = ? AND book_id = ? AND returned_on IS NULL", (user_id, book_id)).fetchone()


def open_hold(conn, user_id, book_id):
    return conn.execute("SELECT * FROM holds WHERE user_id = ? AND book_id = ? AND status IN ('waiting', 'ready')", (user_id, book_id)).fetchone()


def need_loan(conn, user_id, book_id):
    loan = open_loan(conn, user_id, book_id)
    if not loan:
        raise ApiError("You don't have this book checked out.")
    return loan


def loan_json(row):
    return {"bookId": str(row["book_id"]), "checkedOutOn": row["checked_out_on"], "dueDate": row["due_on"],
            "renewals": row["renewals"], "extensionStatus": row["extension_status"],
            "returnRequestedOn": row["return_requested_on"]}


def request_return(conn, user_id, book_id):
    with transaction(conn):
        loan = need_loan(conn, user_id, book_id)
        if loan["return_requested_on"]:
            raise ApiError("You've already returned this book. A librarian will confirm it.")
        conn.execute("UPDATE loans SET return_requested_on = ? WHERE id = ?", (today(), loan["id"]))
    return loan_json(open_loan(conn, user_id, book_id))


def cancel_return(conn, user_id, book_id):
    with transaction(conn):
        loan = need_loan(conn, user_id, book_id)
        if not loan["return_requested_on"]:
            raise ApiError("This book isn't marked as returned.")
        conn.execute("UPDATE loans SET return_requested_on = NULL WHERE id = ?", (loan["id"],))
    return loan_json(open_loan(conn, user_id, book_id))


def not_returned(loan):
    if loan["return_requested_on"]:
        raise ApiError("You've already returned this book.")


def hold_json(conn, row):
    position = conn.execute("SELECT COUNT(*) FROM holds WHERE book_id = ? AND status IN ('waiting', 'ready') AND id <= ?",
                            (row["book_id"], row["id"])).fetchone()[0]
    return {"bookId": str(row["book_id"]), "branchId": row["branch_id"], "placedOn": row["placed_on"],
            "position": position, "readyForPickup": row["status"] == "ready", "pickupBy": pickup_by(row)}


def check_out(conn, user_id, book_id):
    with transaction(conn):
        book = find_book(conn, book_id)
        if open_loan(conn, user_id, book_id):
            raise ApiError("You already have this book checked out.")
        hold = open_hold(conn, user_id, book_id)
        if hold and hold["status"] == "ready":
            conn.execute("UPDATE holds SET status = 'fulfilled' WHERE id = ?", (hold["id"],))
        elif book["copies_available"] < 1:
            raise ApiError("No copies are available right now. Place a hold instead.")
        elif hold:
            conn.execute("UPDATE holds SET status = 'fulfilled' WHERE id = ?", (hold["id"],))
        conn.execute("INSERT INTO loans (book_id, user_id, checked_out_on, due_on) VALUES (?, ?, ?, ?)",
                     (book_id, user_id, today(), add_days(today(), LOAN_DAYS)))
        conn.execute("UPDATE books SET times_checked_out = times_checked_out + 1 WHERE id = ?", (book_id,))
    return loan_json(open_loan(conn, user_id, book_id))


def place_hold(conn, user_id, book_id, branch_id):
    branches = [b["id"] for b in read_data("branches")]
    with transaction(conn):
        book = find_book(conn, book_id)
        if open_loan(conn, user_id, book_id):
            raise ApiError("You already have this book checked out.")
        if open_hold(conn, user_id, book_id):
            raise ApiError("You already have a hold on this book.")
        if book["copies_available"] > 0:
            raise ApiError("A copy is available now, so you can check it out instead.")
        if not branch_id and len(branches) == 1:
            branch_id = branches[0]
        if len(branches) > 1 and branch_id not in branches:
            raise ApiError("Choose a pickup location.")
        if branch_id not in branches:
            branch_id = None
        conn.execute("INSERT INTO holds (book_id, user_id, branch_id, placed_on) VALUES (?, ?, ?, ?)",
                     (book_id, user_id, branch_id, today()))
    return hold_json(conn, open_hold(conn, user_id, book_id))


def cancel_hold(conn, user_id, book_id):
    with transaction(conn):
        hold = open_hold(conn, user_id, book_id)
        if not hold:
            raise ApiError("You don't have a hold on this book.")
        conn.execute("UPDATE holds SET status = 'cancelled' WHERE id = ?", (hold["id"],))
        fill_holds(conn, book_id)


def renew(conn, user_id, book_id):
    with transaction(conn):
        loan = need_loan(conn, user_id, book_id)
        not_returned(loan)
        if loan["renewals"] >= MAX_RENEWALS:
            raise ApiError("You've already used this borrow's renewal. You can request an extension instead.")
        start = max(loan["due_on"], today())
        conn.execute("UPDATE loans SET due_on = ?, renewals = renewals + 1 WHERE id = ?", (add_days(start, RENEW_DAYS), loan["id"]))
    return loan_json(open_loan(conn, user_id, book_id))


def request_extension(conn, user_id, book_id, reason):
    with transaction(conn):
        loan = need_loan(conn, user_id, book_id)
        not_returned(loan)
        if loan["extension_status"] == "pending":
            raise ApiError("You already asked for an extension on this book.")
        conn.execute("UPDATE loans SET extension_status = 'pending', extension_reason = ? WHERE id = ?", (reason[:500], loan["id"]))
    return loan_json(open_loan(conn, user_id, book_id))


def my_books(conn, user_id):
    def with_book(item):
        row = conn.execute("SELECT * FROM book_status WHERE id = ?", (item["bookId"],)).fetchone()
        return {**item, "book": book_json(row) if row else None}

    loans = [loan_json(r) for r in conn.execute("SELECT * FROM loans WHERE user_id = ? AND returned_on IS NULL ORDER BY due_on", (user_id,))]
    holds = [hold_json(conn, r) for r in conn.execute("SELECT * FROM holds WHERE user_id = ? AND status IN ('waiting', 'ready') ORDER BY id", (user_id,))]
    history = [{"bookId": str(r["book_id"]), "returnedOn": r["returned_on"]} for r in
               conn.execute("SELECT * FROM loans WHERE user_id = ? AND returned_on IS NOT NULL ORDER BY returned_on DESC", (user_id,))]
    since = add_days(today(), -14)
    expired = [{"bookId": str(r["book_id"]), "expiredOn": r["expired_on"]} for r in
               conn.execute("SELECT * FROM holds WHERE user_id = ? AND expired_on >= ? ORDER BY expired_on DESC", (user_id, since))]
    fines = []
    for loan in loans:
        handed_back = date.fromisoformat(loan["returnRequestedOn"]) if loan["returnRequestedOn"] else date.today()
        late = (handed_back - date.fromisoformat(loan["dueDate"])).days
        if FINE_PER_DAY and late > 0:
            fines.append({"bookId": loan["bookId"], "amount": round(late * FINE_PER_DAY, 2), "reason": "Overdue"})
    bookings = [booking_json(r) for r in conn.execute("SELECT * FROM room_bookings WHERE user_id = ? AND date >= ? ORDER BY date, slot", (user_id, today()))]
    return {"loans": [with_book(x) for x in loans], "holds": [with_book(x) for x in holds],
            "fines": [with_book(x) for x in fines], "history": [with_book(x) for x in history], "bookings": bookings,
            "expiredHolds": [with_book(x) for x in expired]}


def booking_json(row):
    return {"id": str(row["id"]), "roomId": row["room_id"], "date": row["date"], "slot": row["slot"]}


def check_date(text):
    try:
        if not re.fullmatch(r"\d{4}-\d\d-\d\d", text or ""):
            raise ValueError
        return date.fromisoformat(text).isoformat()
    except ValueError:
        raise ApiError("Choose a valid date.") from None


def room_slots(conn, user_id, room_id, day):
    data = read_data("rooms")
    day = check_date(day)
    if room_id not in [r["id"] for r in data["rooms"]]:
        raise ApiError("We couldn't find that room.", 404)
    taken = {r["slot"]: r["user_id"] for r in conn.execute("SELECT slot, user_id FROM room_bookings WHERE room_id = ? AND date = ?", (room_id, day))}
    return [{"time": s, "status": "open" if s not in taken else "mine" if taken[s] == user_id else "booked"} for s in data["slots"]]


def book_room(conn, user_id, room_id, day, slot):
    slots = {s["time"]: s["status"] for s in room_slots(conn, user_id, room_id, day)}
    if slot not in slots:
        raise ApiError("That time slot doesn't exist.")
    if f"{day} {slot}" < datetime.now().strftime("%Y-%m-%d %H:%M"):
        raise ApiError("Choose a time that hasn't passed.")
    try:
        cur = conn.execute("INSERT INTO room_bookings (room_id, user_id, date, slot) VALUES (?, ?, ?, ?)", (room_id, user_id, day, slot))
    except sqlite3.IntegrityError:
        raise ApiError("Sorry, that time slot is already booked.") from None
    return booking_json(conn.execute("SELECT * FROM room_bookings WHERE id = ?", (cur.lastrowid,)).fetchone())


def cancel_booking(conn, user_id, booking_id):
    if not conn.execute("DELETE FROM room_bookings WHERE id = ? AND user_id = ?", (booking_id, user_id)).rowcount:
        raise ApiError("We couldn't find that booking.", 404)
