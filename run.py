import sys

from server import db, web

if __name__ == "__main__":
    db.init()
    web.serve(int(sys.argv[1]) if len(sys.argv) > 1 else 8000)
