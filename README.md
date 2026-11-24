# Library Website

Plain HTML, CSS and JavaScript pages, with a small Python server and a SQLite database.
See the team's feature list doc for the full feature set.

## Running it

You need Python 3.10 or newer and nothing else. From this folder:

```
python run.py
```

Then open http://localhost:8000. The first run creates an empty database in `instance/library.db`.
Live Server and `python -m http.server` won't work any more: they can't reach the database.

**First librarian:** create an account on the site, then run
`python manage.py make-librarian you@example.com`. A "Manage books and people" link appears in Account settings.

**Tests:** `python -m unittest`

## What goes to GitHub

| Committed | Not committed (see `.gitignore`) |
|---|---|
| All the code, `server/schema.sql` (the tables), `data/*.json` | `instance/` (the live database: emails, password hashes, loans) |
| `.env.example` | `.env` (Google secret) |

So everyone gets the same tables but their own local data. To share the **books**, run
`python manage.py export-books`, which saves them to `data/books.json`. A brand-new database loads that file.
If you change `schema.sql` for a table that already exists, delete `instance/` and start again (this erases your local data).

## How the code fits together

```
run.py, manage.py     start the server; library chores
server/schema.sql     the database tables
server/library.py     the rules: checkouts, holds, renewals, rooms, forms
server/accounts.py    accounts, passwords, sessions, Google sign-in
server/admin.py       what librarians can do
server/web.py         the web server and the list of /api addresses
tests/                server tests
pages/                one HTML file per page; the addresses stay short (localhost:8000/catalog.html)
css/                  base.css (variables, header, footer), components.css, pages/
js/api.js             ★ THE data layer: every page gets and changes data through it
js/auth.js            who is signed in
js/layout.js          draws the header, nav and footer on every page
js/utils.js           dates, escapeHTML, URL params, form validation
js/components/        bookCard.js (book tiles), form.js (form submit handling)
js/pages/*.js         one script per page
data/*.json           branches, rooms (edit by hand), books (export)
```

### The rules that keep us from breaking each other's pages

1. **Pages only use `js/api.js` and `js/auth.js`** to reach data.
2. **Always `await` api functions, and wrap anything that changes data in `try/catch`.** The error's message can be
   shown straight to the user.
3. **Put real rules in `server/`**, not only in the page. Anyone can call the server directly.
4. **Only edit your own page's HTML/JS/CSS.** Announce changes to shared files first.
5. **Use the CSS variables** instead of hardcoded colors.
6. **Run any data or user-typed value through `escapeHTML()`** before putting it in `innerHTML`.

### Fields for the hand-edited files

- branches: `id, name, address, phone, hours` (hours = day name → text). With two or more, holds ask for a pickup location.
- rooms (in `rooms.json`): `id, name, branchId, capacity, features` (features = list of text)

## Accounts

- Email and password, or Google once it's set up. Emails aren't verified and there's no "forgot password" email;
  a librarian can reset a password.
- **Google:** in Google Cloud, create a web OAuth client whose redirect URI is
  `http://localhost:8000/api/auth/google/callback`. Copy `.env.example` to `.env`, fill in the ID and secret, and restart.
- The built-in server is for development and demos on your own computer. Put a production server and HTTPS in front
  before real people use it. The rules don't depend on it, so moving to Flask means replacing only `server/web.py`.
- Overdue fines are off until the team sets `FINE_PER_DAY` in `server/library.py`.

**Renew vs. request an extension:** renewing is instant, up to 2 times, and blocked if someone has a hold.
An extension is a request a librarian approves or denies.

## Who's doing what

Put names in the right-hand column. The feature doc has the details.

| Track | Pages | Core | Stretch | Who |
|---|---|---|---|---|
| Catalog | `catalog`, `suggest` | Search + autocomplete, 6 filters, 6 sorts, no-results message, load more | Suggest a purchase | |
| Book & borrowing | `book` | Details, shelf location, availability, Check out / Reserve + pickup branch | More by this author / similar | |
| My Books | `my-books` | Loans + Renew / Extension, overdue & due-soon highlighting, holds + Cancel, ready-for-pickup notice, fines, room bookings | Borrowing history | |
| Rooms | `rooms` | Room list, date + slot grid, confirmation | – | |
| Info pages | `index`, `hours`, `about`, `faq` | Home sections, hours, static pages | – | |
| Forms & account | `signin`, `admin`, `contact`, `donate`, `card`, `settings` | Validation, barcode (JsBarcode), notification toggles | Newsletter / volunteer signup | |

Later (stretch): donation approvals, reviews & ratings, wishlist,
recommendations, dark mode / larger text, reading challenges, announcement banner (`ANNOUNCEMENT` in `layout.js`).

## Phases

1. **Frontend and database** (now): this folder.
2. **Flask** (optional): replace `server/web.py`.
3. **React** (optional): rebuild the pages. `api.js`, `auth.js` and the server can stay.
