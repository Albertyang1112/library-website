import http.client
import json
import re
import time
import urllib.parse
import urllib.request

from .admin import clean_book
from .db import ApiError, insert_book

AGENT = "library-website-book-import/1.0"

SUBJECTS = [
    ("Juvenile fiction", "Children's", {"juvenile fiction", "children's fiction", "children's stories"}),
    ("Young adult fiction", "Young Adult", {"young adult fiction"}),
    ("Mystery", "Mystery", {"mystery", "mystery fiction", "detective and mystery stories"}),
    ("Science fiction", "Science Fiction", {"science fiction"}),
    ("Fantasy", "Fantasy", {"fantasy", "fantasy fiction"}),
    ("Romance", "Romance", {"romance", "love stories", "romance fiction"}),
    ("Historical fiction", "Historical Fiction", {"historical fiction"}),
    ("Poetry", "Poetry", {"poetry"}),
    ("Biography", "Biography", {"biography", "autobiography"}),
    ("History", "History", {"history"}),
    ("Science", "Science", {"science"}),
    ("Fiction", "Fiction", {"fiction"}),
]

NONFICTION = ("History", "Science", "Biography")

LANGUAGES = {
    "eng": "English", "spa": "Spanish", "fre": "French", "ger": "German", "ita": "Italian", "por": "Portuguese",
    "jpn": "Japanese", "chi": "Chinese", "kor": "Korean", "rus": "Russian", "ara": "Arabic", "hin": "Hindi",
}

FIELDS = "key,title,author_name,first_publish_year,isbn,cover_i,subject,language,number_of_pages_median,ddc,ratings_average"


def fetch(path, **params):
    url = f"https://openlibrary.org{path}?{urllib.parse.urlencode(params)}"
    for attempt in range(4):
        try:
            request = urllib.request.Request(url, headers={"User-Agent": AGENT, "Accept": "application/json"})
            with urllib.request.urlopen(request, timeout=30) as res:
                time.sleep(1)
                return json.load(res)
        except (OSError, ValueError, http.client.HTTPException):
            time.sleep(2 * (attempt + 1))
    raise ApiError(f"Open Library didn't answer: {path}", 502)


def age_group(genre):
    return {"Children's": "kids", "Young Adult": "teen"}.get(genre, "adult")


def clean_summary(text):
    text = re.split(r"\n-{3,}|\n\s*\[\d+\]:|\n\s*(?:Contains|Also contained in):", text)[0]
    text = re.sub(r"\(\[source\]\[\d+\]\)", "", text, flags=re.I)
    text = re.sub(r"\[(?:Also at|Source)[^\]]*\]", "", text, flags=re.I)
    text = re.sub(r"\[(\d+)\]\([^)]*\)", "", text)
    text = re.sub(r"\[([^\]]+)\]\s*\([^)]*\)", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\[\d+\]", r"\1", text)
    text = re.sub(r"\(\[source\]\[\d+\]\)|\[source\]\([^)]*\)|https?://\S+", "", text, flags=re.I)
    text = re.sub(r"[ \t]+\n", "\n", text).strip()[:2000]
    return re.sub(r"\n?\[[^\]\n]*(?:\]\([^)\n]*)?$", "", text).strip()


SCRIPTS = [(0x370, 0x52F), (0x590, 0xFFF), (0x1100, 0x11FF), (0x2E80, 0x9FFF), (0xAC00, 0xD7AF)]
NON_LATIN = re.compile("[" + "".join(f"{chr(low)}-{chr(high)}" for low, high in SCRIPTS) + "]")


def summary(work_key):
    text = fetch(f"{work_key}.json").get("description") or ""
    return clean_summary(text.get("value", "") if isinstance(text, dict) else str(text))


def call_number(doc, genre):
    author = re.sub(r"[^A-Za-z]", "", doc["author_name"][0].split()[-1]).upper()[:3]
    if genre not in NONFICTION:
        return f"{'J ' if genre == 'Children' + chr(39) + 's' else 'YA ' if genre == 'Young Adult' else ''}FIC {author}".strip()
    numbers = [d for d in doc.get("ddc", []) if re.fullmatch(r"[1-9]\d{2}(\.\d+)?", d)]
    common = max(numbers, key=lambda d: sum(n[:3] == d[:3] for n in numbers), default=None)
    return f"{common} {author}" if common else ""


def fits(doc, genre, tags):
    top = [t.lower().strip() for t in doc.get("subject", [])[:8]]
    if not tags & set(top):
        return False
    return genre not in NONFICTION or not any("fiction" in t or "novel" in t for t in top)


def to_book(doc, genre):
    isbn = next((i for i in doc.get("isbn", []) if re.fullmatch(r"97[89]\d{10}", i)), None)
    languages = doc.get("language", [])
    language = LANGUAGES.get("eng" if "eng" in languages else (languages or [""])[0], "")
    return {
        "title": doc["title"][:300], "author": ", ".join(doc["author_name"][:2]), "isbn": isbn,
        "cover": f"https://covers.openlibrary.org/b/id/{doc['cover_i']}-L.jpg", "genre": genre,
        "format": "print", "ageGroup": age_group(genre), "language": language,
        "pubYear": doc.get("first_publish_year"), "pageCount": doc.get("number_of_pages_median"),
        "callNumber": call_number(doc, genre), "totalCopies": 1,
    }


def import_books(conn, count, log=print):
    added = 0
    for index, (subject, genre, tags) in enumerate(SUBJECTS):
        if added >= count:
            break
        per_subject = -(-(count - added) // (len(SUBJECTS) - index))
        docs = fetch("/search.json", q=f'subject:"{subject}" language:eng', sort="rating", limit=min(100, per_subject * 6), fields=FIELDS)["docs"]
        taken = 0
        for doc in docs:
            if taken >= per_subject or added >= count:
                break
            if not (doc.get("title") and doc.get("author_name") and doc.get("cover_i") and doc.get("first_publish_year")):
                continue
            if not fits(doc, genre, tags) or NON_LATIN.search(doc["title"] + doc["author_name"][0]):
                continue
            book = to_book(doc, genre)
            exists = conn.execute("SELECT 1 FROM books WHERE lower(title) = lower(?) AND lower(author) = lower(?) OR isbn = ?",
                                  (book["title"], book["author"], book["isbn"])).fetchone()
            if exists:
                continue
            book["summary"] = summary(doc["key"])
            values = clean_book(book)
            rating = doc.get("ratings_average")
            values["rating"] = round(rating, 1) if rating else None
            insert_book(conn, values)
            taken += 1
            added += 1
            log(f"{added:>4}  {genre:<18} {book['title'][:60]}")
    return added
