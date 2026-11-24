CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT NOT NULL DEFAULT '',
  password_hash TEXT,
  google_sub    TEXT UNIQUE,
  role          TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'librarian')),
  card_number   TEXT NOT NULL UNIQUE,
  notify_email  INTEGER NOT NULL DEFAULT 1,
  notify_sms    INTEGER NOT NULL DEFAULT 0,
  notify_due    INTEGER NOT NULL DEFAULT 1,
  notify_hold   INTEGER NOT NULL DEFAULT 1,
  created_on    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS books (
  id                INTEGER PRIMARY KEY,
  title             TEXT NOT NULL CHECK (title <> ''),
  author            TEXT NOT NULL DEFAULT '',
  isbn              TEXT UNIQUE,
  cover             TEXT,
  summary           TEXT NOT NULL DEFAULT '',
  genre             TEXT NOT NULL DEFAULT '',
  format            TEXT NOT NULL DEFAULT 'print' CHECK (format IN ('print', 'ebook', 'audiobook')),
  age_group         TEXT NOT NULL DEFAULT 'adult' CHECK (age_group IN ('kids', 'teen', 'adult')),
  language          TEXT NOT NULL DEFAULT '',
  pub_year          INTEGER,
  page_count        INTEGER,
  call_number       TEXT NOT NULL DEFAULT '',
  section           TEXT NOT NULL DEFAULT '',
  total_copies      INTEGER NOT NULL DEFAULT 1 CHECK (total_copies >= 0),
  times_checked_out INTEGER NOT NULL DEFAULT 0,
  rating            REAL,
  date_added        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS loans (
  id               INTEGER PRIMARY KEY,
  book_id          INTEGER NOT NULL REFERENCES books(id),
  user_id          INTEGER NOT NULL REFERENCES users(id),
  checked_out_on   TEXT NOT NULL,
  due_on           TEXT NOT NULL,
  renewals         INTEGER NOT NULL DEFAULT 0,
  extension_status TEXT CHECK (extension_status IN ('pending', 'approved', 'denied')),
  extension_reason TEXT NOT NULL DEFAULT '',
  returned_on      TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_loan ON loans(book_id, user_id) WHERE returned_on IS NULL;

CREATE TABLE IF NOT EXISTS holds (
  id        INTEGER PRIMARY KEY,
  book_id   INTEGER NOT NULL REFERENCES books(id),
  user_id   INTEGER NOT NULL REFERENCES users(id),
  branch_id TEXT,
  placed_on TEXT NOT NULL,
  status    TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'ready', 'fulfilled', 'cancelled'))
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_hold ON holds(book_id, user_id) WHERE status IN ('waiting', 'ready');

CREATE TABLE IF NOT EXISTS room_bookings (
  id      INTEGER PRIMARY KEY,
  room_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  date    TEXT NOT NULL,
  slot    TEXT NOT NULL,
  UNIQUE (room_id, date, slot)
);

CREATE TABLE IF NOT EXISTS submissions (
  id         INTEGER PRIMARY KEY,
  type       TEXT NOT NULL CHECK (type IN ('donation', 'purchase-suggestion', 'contact')),
  user_id    INTEGER REFERENCES users(id),
  data       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'received',
  created_on TEXT NOT NULL
);

CREATE VIEW IF NOT EXISTS book_status AS
SELECT b.*,
  b.total_copies
    - (SELECT COUNT(*) FROM loans l WHERE l.book_id = b.id AND l.returned_on IS NULL)
    - (SELECT COUNT(*) FROM holds h WHERE h.book_id = b.id AND h.status = 'ready') AS copies_available,
  (SELECT COUNT(*) FROM holds h WHERE h.book_id = b.id AND h.status IN ('waiting', 'ready')) AS hold_count
FROM books b;
