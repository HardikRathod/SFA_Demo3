from getpass import getpass
import re
from uuid import uuid4

from psycopg.types.json import Jsonb

from .auth import ACTIVE_USER, hash_password
from .db import connect


def main():
    email = input("First administrator email: ").strip()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+", email):
        raise SystemExit("Enter a valid email address.")
    password = getpass("Password: ")
    if not password.strip() or len(password.encode("utf-8")) > 1024:
        raise SystemExit("Enter a nonblank password of at most 1024 bytes.")
    if getpass("Confirm password: ") != password:
        raise SystemExit("Passwords do not match.")

    with connect() as db:
        db.execute("SELECT pg_advisory_xact_lock(726583401)")
        if db.execute(f"""
            SELECT 1 FROM admin_records AS u WHERE {ACTIVE_USER}
            AND COALESCE(u.fields ->> 'passwordHash', '') <> ''
            AND COALESCE(u.fields ->> 'twoFactorMethod', 'Off') = 'Off'
            LIMIT 1
        """).fetchone():
            raise SystemExit("An active sign-in account already exists.")
        if db.execute("""
            SELECT 1 FROM admin_records WHERE master = 'users'
            AND (lower(fields ->> 'email') = lower(%s) OR lower(fields ->> 'username') = lower(%s))
        """, (email, email)).fetchone():
            raise SystemExit("That email or user name is already in use.")
        profile = {
            "email": email, "username": email, "firstName": "Administrator",
            "passwordHash": hash_password(password), "twoFactorMethod": "Off", "status": "Active",
        }
        db.execute("INSERT INTO admin_records (id, master, fields) VALUES (%s, 'users', %s)",
                   (uuid4(), Jsonb(profile)))
    print("Administrator account created.")


if __name__ == "__main__":
    main()
