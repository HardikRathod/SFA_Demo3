from base64 import b64decode
from contextlib import asynccontextmanager
from datetime import date
import json
import math
import os
from pathlib import Path
import re
from urllib.parse import urlsplit
from uuid import UUID, uuid4

from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
import psycopg
from psycopg.types.json import Jsonb

from .auth import hash_password, initialize_auth, require_session, router as auth_router
from .db import connect
from .role_rules import SAMPLE_FIELDS, SAMPLE_ROLES, validate_new_assignments, validate_role

ROOT = Path(__file__).resolve().parent.parent
MASTERS = json.loads((ROOT / "src/admin-masters.json").read_text(encoding="utf-8"))


@asynccontextmanager
async def lifespan(app):
    with connect() as db:
        db.execute("SELECT pg_advisory_xact_lock(726583401)")
        db.execute("""
            CREATE TABLE IF NOT EXISTS admin_records (
                id uuid PRIMARY KEY,
                master text NOT NULL,
                fields jsonb NOT NULL CHECK (jsonb_typeof(fields) = 'object'),
                created_at timestamptz NOT NULL DEFAULT now(),
                updated_at timestamptz NOT NULL DEFAULT now()
            )
        """)
        db.execute("CREATE INDEX IF NOT EXISTS admin_records_master_idx ON admin_records (master, created_at, id)")
        backfill_city_countries(db)
        backfill_company_addresses(db)
        db.execute("""
            CREATE TABLE IF NOT EXISTS admin_migrations (
                name text PRIMARY KEY,
                applied_at timestamptz NOT NULL DEFAULT now()
            )
        """)
        seed_navigation(db, "seed-admin-navigation-v1", MASTERS)
        seed_navigation(db, "seed-codes-navigation-v1", ("codes",))
        seed_navigation(db, "seed-territories-navigation-v1", ("territories",))
        initialize_roles(db)
        initialize_branches(db)
        initialize_auth(db)
    yield


app = FastAPI(title="Fieldline Admin API", lifespan=lifespan)
app.include_router(auth_router)


@app.middleware("http")
async def prevent_api_caching(request: Request, call_next):
    response = await call_next(request)
    if request.url.path.startswith(("/api/auth/", "/api/admin")):
        response.headers["Cache-Control"] = "no-store"
    return response


@app.exception_handler(psycopg.OperationalError)
async def database_unavailable(request: Request, exc: psycopg.OperationalError):
    return JSONResponse(status_code=503, content={"detail": "PostgreSQL is currently unavailable."})


def get_master(master):
    if master not in MASTERS:
        raise HTTPException(404, "Master not found.")
    return MASTERS[master]


def backfill_city_countries(db):
    db.execute("""
        UPDATE admin_records AS city
        SET fields = city.fields || jsonb_build_object('countryId', state.fields ->> 'countryId')
        FROM admin_records AS state
        WHERE city.master = 'cities'
          AND state.master = 'states'
          AND city.fields ->> 'stateId' = state.id::text
          AND NOT (city.fields ? 'countryId')
    """)


def backfill_company_addresses(db):
    db.execute("""
        UPDATE admin_records AS company
        SET fields = company.fields || jsonb_build_object('registeredAddress', location.fields ->> 'address')
        FROM admin_records AS location
        WHERE company.master = 'companies'
          AND location.master = 'locations'
          AND company.fields ->> 'locationId' = location.id::text
          AND COALESCE(location.fields ->> 'address', '') <> ''
          AND NOT (company.fields ? 'registeredAddress')
    """)


def initialize_branches(db):
    db.execute("CREATE SEQUENCE IF NOT EXISTS admin_branch_number START WITH 1001")
    db.execute("""
        UPDATE admin_records AS branch
        SET fields = jsonb_build_object(
            'addressLine1', COALESCE(location.fields ->> 'address', ''),
            'postalCode', COALESCE(location.fields ->> 'postalCode', ''),
            'cityId', COALESCE(city.id::text, ''),
            'stateId', COALESCE(city.fields ->> 'stateId', ''),
            'countryId', COALESCE(city.fields ->> 'countryId', ''),
            'enforceGeofence', 'No'
        ) || branch.fields
        FROM admin_records AS location
        LEFT JOIN admin_records AS city ON city.master = 'cities' AND city.id::text = location.fields ->> 'cityId'
        WHERE branch.master = 'branches'
          AND branch.fields ->> 'locationId' = location.id::text
          AND NOT (branch.fields ? 'branchNumber')
    """)
    db.execute("""
        UPDATE admin_records
        SET fields = fields || jsonb_build_object('branchNumber', nextval('admin_branch_number'))
        WHERE master = 'branches' AND NOT (fields ? 'branchNumber')
    """)
    db.execute("""
        UPDATE admin_records
        SET fields = fields || jsonb_build_object('type', 'Head Office')
        WHERE master = 'branches' AND fields ->> 'type' = 'Head office'
    """)


def load_records(db):
    records = {key: [] for key in MASTERS}
    for record_id, master, fields, created_at in db.execute(
        "SELECT id, master, fields, created_at FROM admin_records ORDER BY created_at, id"
    ):
        if master in records:
            record = {"id": str(record_id)}
            for field in MASTERS[master]["fields"]:
                key = field["key"]
                if not field.get("writeOnly") and (key in fields or field.get("multiple") or field.get("type") == "bankGrid"):
                    record[key] = fields.get(key, [])
            if master == "companies" and "addressLine1" not in record and fields.get("registeredAddress"):
                record["addressLine1"] = fields["registeredAddress"]
            if master == "branches":
                record["gstStateCode"] = record.get("gstNumber", "")[:2]
            if master == "roles":
                record["createdAt"] = created_at.isoformat()
            if master == "users":
                record["status"] = fields.get("status", "Active")
                record["hasPassword"] = bool(fields.get("passwordHash"))
                if "firstName" not in record and fields.get("name"):
                    record["firstName"], _, record["lastName"] = fields["name"].partition(" ")
                if "mobileNo1" not in record:
                    record["mobileNo1"] = fields.get("phone", "")
            records[master].append(record)
    return records


def seed_navigation(db, migration, master_keys):
    if db.execute("SELECT 1 FROM admin_migrations WHERE name = %s", (migration,)).fetchone():
        return

    records = load_records(db)
    existing_routes = {menu["route"] for menu in records["menus"]}
    missing = [
        key for key in master_keys
        if MASTERS[key].get("navigation", True) and f"/admin/{key}" not in existing_routes
    ]
    if missing:
        admin_module = next((module for module in records["modules"] if module["code"].casefold() == "admin"), None)
        if admin_module is None:
            admin_module = {
                "id": insert_seed(db, "modules", {
                    "code": "ADMIN", "name": "Admin", "description": "", "status": "Active",
                }),
            }
        names = {
            menu["name"].casefold() for menu in records["menus"] if menu["moduleId"] == admin_module["id"]
        }
        codes = {menu["code"].casefold() for menu in records["menus"]}
        for key in missing:
            label = unique_seed_value(MASTERS[key]["title"], names)
            code = unique_seed_value(f"ADMIN-{key.upper()}", codes)
            insert_seed(db, "menus", {
                "code": code, "name": label, "moduleId": admin_module["id"], "route": f"/admin/{key}",
                "sortOrder": str(list(MASTERS).index(key) * 10), "status": "Active",
            })
    db.execute("INSERT INTO admin_migrations (name) VALUES (%s)", (migration,))


def next_role_id(db):
    return db.execute("SELECT nextval('admin_role_number')").fetchone()[0]


def initialize_roles(db):
    db.execute("CREATE SEQUENCE IF NOT EXISTS admin_role_number")
    roles = load_records(db)["roles"]
    for role in roles:
        if "roleId" in role:
            continue
        admin = role["code"].upper() == "ADM"
        defaults = {
            "roleId": next_role_id(db), "level": "1" if admin else "3",
            "roleType": "System" if admin else "Custom", "platforms": ["Web", "Mobile"],
            "dataScope": "All" if admin else "Self", "reportsToRoleId": "",
            "isApprover": "Yes" if admin else "No", "createdBy": "Unrecorded",
        }
        db.execute("UPDATE admin_records SET fields = %s || fields WHERE id = %s", (Jsonb(defaults), UUID(role["id"])))
        role.update({key: value for key, value in defaults.items() if key not in role})

    migration = "seed-role-catalog-v1"
    if db.execute("SELECT 1 FROM admin_migrations WHERE name = %s", (migration,)).fetchone():
        return
    by_code = {role["code"].upper(): role for role in roles}
    for sample in SAMPLE_ROLES:
        fields = dict(zip(SAMPLE_FIELDS, sample))
        if fields["code"] in by_code:
            continue
        parent = by_code.get(fields.pop("parentCode"))
        level = fields["level"]
        fields.update(
            level=str(level), roleId=next_role_id(db), createdBy="System",
            reportsToRoleId=parent["id"] if parent and int(parent["level"]) < level else "",
        )
        role_id = insert_seed(db, "roles", fields)
        by_code[fields["code"]] = {**fields, "id": role_id}
    db.execute("INSERT INTO admin_migrations (name) VALUES (%s)", (migration,))


def unique_seed_value(base, occupied):
    value = base
    number = 2
    while value.casefold() in occupied:
        value = f"{base}-{number}"
        number += 1
    occupied.add(value.casefold())
    return value


def insert_seed(db, master, fields):
    record_id = uuid4()
    db.execute("INSERT INTO admin_records (id, master, fields) VALUES (%s, %s, %s)", (record_id, master, Jsonb(fields)))
    return str(record_id)


def normalize(value):
    return value.casefold()


def invalid(message):
    raise HTTPException(422, message)


def parse_fields(master, payload):
    values = {}
    for field in get_master(master)["fields"]:
        key, label = field["key"], field["label"]
        if field.get("readOnly") and not field.get("submitDerived"):
            continue
        if field.get("type") == "bankGrid":
            values[key] = parse_bank_accounts(payload.get(key, []), field["fields"])
            continue
        if field.get("multiple"):
            value = payload.get(key, [])
            if not isinstance(value, list) or any(not isinstance(item, str) for item in value):
                invalid(f"{label} must be a list of record IDs.")
            if not value and not field.get("optional"):
                invalid(f"{label} is required.")
            if "choices" in field and not set(value).issubset(field["choices"]):
                invalid(f"Choose valid options for {label.lower()}.")
            values[key] = list(dict.fromkeys(value))
            continue
        value = payload.get(key, "")
        if not isinstance(value, str):
            invalid(f"{label} must be a string.")
        if field.get("writeOnly"):
            if value and (not value.strip() or len(value.encode("utf-8")) > 1024):
                invalid("Password must contain nonblank characters and be at most 1024 bytes.")
            values[key] = value
            continue
        value = value.strip()
        if field.get("uppercase"):
            value = value.upper()
        values[key] = value
        if not value:
            required = not field.get("optional") or (
                "requiredWhen" in field and all(payload.get(key) == expected for key, expected in field["requiredWhen"].items())
            )
            if required and not field.get("derivedFrom"):
                invalid(f"{label} is required.")
            continue
        if "choices" in field and value not in field["choices"]:
            invalid(f"Choose a valid option for {label.lower()}.")
        if "pattern" in field and not re.fullmatch(field["pattern"], value):
            invalid(f"{label} has an invalid format.")
        if field.get("type") == "photo":
            validate_image(value, label, field.get("imageTypes", ["jpeg", "png", "webp"]))
        if field.get("type") == "url":
            validate_url(value, label)
        if field.get("type") == "email" and not re.fullmatch(r"[^@\s]+@[^@\s]+", value):
            invalid(f"{label} has an invalid format.")
        if field.get("type") == "date":
            try:
                values[key] = date.fromisoformat(value).isoformat()
            except ValueError:
                invalid(f"{label} must be a valid date.")
        if field.get("type") == "decimal":
            try:
                number = float(value)
                if not math.isfinite(number) or not field["min"] <= number <= field["max"]:
                    raise ValueError
            except ValueError:
                invalid(f"{label} must be between {field['min']} and {field['max']}.")
        if field.get("type") == "number":
            if not re.fullmatch(r"[0-9]{1,10}", value) or int(value) < field.get("min", 0):
                invalid(f"{label} must be a whole number of at least {field.get('min', 0)} and up to 10 digits.")
            if "max" in field and int(value) > field["max"]:
                invalid(f"{label} must be between {field['min']} and {field['max']}.")
    if master == "users":
        values["username"] = values["email"]
    if set(payload) - set(values):
        invalid("The request contains unknown fields.")
    return values


def parse_bank_accounts(value, columns):
    if not isinstance(value, list):
        invalid("Bank accounts must be a list.")
    keys = {column["key"] for column in columns}
    accounts = []
    for index, item in enumerate(value, start=1):
        if not isinstance(item, dict) or set(item) - keys:
            invalid(f"Bank account {index} has invalid fields.")
        account = {}
        for column in columns:
            key, label = column["key"], column["label"]
            if column.get("type") == "checkbox":
                selected = item.get(key, False)
                if not isinstance(selected, bool):
                    invalid(f"Bank account {index}: {label} must be checked or unchecked.")
                account[key] = selected
            else:
                text = item.get(key, "")
                if not isinstance(text, str):
                    invalid(f"Bank account {index}: {label} must be text.")
                if not text.strip() and not column.get("optional"):
                    invalid(f"Bank account {index}: {label} is required.")
                account[key] = text.strip()
        accounts.append(account)
    if sum(account["isDefault"] for account in accounts) > 1:
        invalid("Select only one default bank account.")
    return accounts


def validate_url(value, label):
    try:
        url = urlsplit(value)
        if url.scheme not in ("http", "https") or not url.hostname or any(char.isspace() for char in value):
            raise ValueError
    except ValueError:
        invalid(f"{label} must be a valid HTTP or HTTPS URL.")


def validate_image(value, label, allowed):
    header, _, content = value.partition(",")
    if len(content) > 2_796_204:
        invalid(f"{label} must be at most 2 MB.")
    format_error = f"{label} must use one of these image formats: {', '.join(item.upper() for item in allowed)}."
    kind = header.removeprefix("data:image/").removesuffix(";base64")
    if kind not in allowed or header != f"data:image/{kind};base64":
        invalid(format_error)
    try:
        image = b64decode(content, validate=True)
    except ValueError:
        invalid(format_error)
    if len(image) > 2_097_152:
        invalid(f"{label} must be at most 2 MB.")
    signatures = {"jpeg": b"\xff\xd8\xff", "png": b"\x89PNG\r\n\x1a\n", "webp": b"RIFF"}
    if not image.startswith(signatures[kind]) or (kind == "webp" and image[8:12] != b"WEBP"):
        invalid(format_error)


def validate_relationships(master, entry, records, record_id):
    if master in ("companies", "branches") and entry["cityId"]:
        city = next((row for row in records["cities"] if row["id"] == entry["cityId"]), None)
        if city is None:
            invalid("Choose a valid option for city.")
        for key in ("stateId", "countryId"):
            if entry[key] and entry[key] != city[key]:
                invalid("The selected state and country must match the city.")
            entry[key] = city[key]
    schema = get_master(master)
    existing = [record for record in records[master] if record["id"] != record_id]
    for field in schema["fields"]:
        key = field["key"]
        if field.get("readOnly") and key not in entry:
            continue
        value = entry[key]
        if field.get("derivedFrom") and not field.get("optional") and not value:
            invalid(f"{field['label']} is required.")
        if field.get("unique") and any(normalize(record.get(key, "")) == normalize(value) for record in existing):
            raise HTTPException(409, f"{field['label']} already exists.")
        if field.get("source") and value:
            ids = value if field.get("multiple") else [value]
            match = field.get("match")
            allowed = {
                record["id"] for record in records[field["source"]]
                if (not match or record[match] == entry[match]) and all(
                    normalize(record.get(key, "")) == normalize(expected)
                    for key, expected in field.get("sourceFilter", {}).items()
                )
            }
            if not allowed.issuperset(ids):
                invalid(f"Choose a valid option for {field['label'].lower()}.")
    unique = schema.get("uniqueBy")
    if unique and any(all(normalize(record[key]) == normalize(entry[key]) for key in unique) for record in existing):
        raise HTTPException(409, "A record already exists with this combination.")
    if master == "branches":
        validate_branch(entry, records)
    if master == "codes" and record_id:
        for target, key, code_type in (("companies", "industryId", "Industry"), ("branches", "zoneCodeId", "Zone")):
            if normalize(entry["codeType"]) != normalize(code_type) and any(
                row.get(key) == record_id for row in records[target]
            ):
                raise HTTPException(409, f"This {code_type.lower()} code is in use.")
    if master == "roles":
        validate_role(entry, records, record_id)
    if master in ("users", "rights"):
        validate_new_assignments(master, entry, records, record_id)
    if master in ("states", "cities") and record_id:
        parent_key, location_key = ("countryId", "stateId") if master == "states" else ("stateId", "cityId")
        previous = next(record for record in records[master] if record["id"] == record_id)
        if previous[parent_key] != entry[parent_key] and any(
            row.get(location_key) == record_id
            for related_master in ("users", "companies", "branches") for row in records[related_master]
        ):
            raise HTTPException(409, "Update linked users, companies, and branches before changing this location's parent.")
    if master == "companies" and entry["financialYearStart"] and entry["financialYearEnd"]:
        if entry["financialYearEnd"] < entry["financialYearStart"]:
            invalid("Financial year end must be on or after financial year start.")
    if master == "users":
        previous = next((record for record in records["users"] if record["id"] == record_id), None)
        branch = next(row for row in records["branches"] if row["id"] == entry["branchId"])
        if branch["status"] == "Inactive" and (not previous or previous.get("branchId") != branch["id"]):
            invalid("An inactive branch cannot be assigned to a user.")
        if not entry["password"] and not (previous and previous["hasPassword"]):
            invalid("Password is required.")
        if entry["dateOfBirth"] > entry["dateOfJoining"]:
            invalid("Date of joining must be on or after date of birth.")
        if entry["dateOfLeaving"] and entry["dateOfLeaving"] < entry["dateOfJoining"]:
            invalid("Date of leaving must be on or after date of joining.")
    if master == "rights" and entry["endsOn"] and entry["endsOn"] < entry["startsOn"]:
        invalid("The end date must be on or after the start date.")
    if master == "configurations":
        validate_configuration(entry["valueType"], entry["value"])


def validate_branch(entry, records):
    country = next(row for row in records["countries"] if row["id"] == entry["countryId"])
    if country["isoCode"].upper() == "IN":
        if not re.fullmatch(r"[0-9]{6}", entry["postalCode"]):
            invalid("PIN code must be 6 digits for India.")
        if entry["mobile"] and not re.fullmatch(r"[0-9]{10}", entry["mobile"]):
            invalid("Branch mobile must be 10 digits for India.")


def validate_configuration(value_type, value):
    if value_type == "Boolean" and value not in ("true", "false"):
        invalid("Enter true or false.")
    if value_type == "Number":
        try:
            if not math.isfinite(float(value)):
                raise ValueError
        except ValueError:
            invalid("Enter a finite number.")
    if value_type == "JSON":
        try:
            json.loads(value, parse_constant=lambda token: invalid("Enter valid JSON."))
        except (ValueError, RecursionError):
            invalid("Enter valid JSON.")


def require_record(records, master, record_id):
    if not any(record["id"] == str(record_id) for record in records[master]):
        raise HTTPException(404, "Record not found.")


@app.get("/api/maps-config", dependencies=[Depends(require_session)])
def maps_config():
    return {"browserKey": os.getenv("GOOGLE_MAPS_BROWSER_KEY", ""), "mapId": os.getenv("GOOGLE_MAPS_MAP_ID", "")}


@app.get("/api/health")
def health():
    with connect() as db:
        db.execute("SELECT 1")
    return {"status": "ok"}


@app.get("/api/admin", dependencies=[Depends(require_session)])
def list_records():
    with connect() as db:
        return load_records(db)


@app.get("/api/admin/{master}", dependencies=[Depends(require_session)])
def list_master(master: str):
    get_master(master)
    with connect() as db:
        return load_records(db)[master]


@app.post("/api/admin/{master}", status_code=201, dependencies=[Depends(require_session)])
def create_record(master: str, payload: dict):
    return write_record(master, payload)


@app.put("/api/admin/{master}/{record_id}", dependencies=[Depends(require_session)])
def update_record(master: str, record_id: UUID, payload: dict):
    return write_record(master, payload, record_id)


def write_record(master, payload, record_id=None):
    entry = parse_fields(master, payload)
    password_hash = hash_password(entry["password"]) if master == "users" and entry["password"] else None
    with connect() as db:
        # Serialize writes so validation observes the last committed relationships.
        db.execute("SELECT pg_advisory_xact_lock(726583401)")
        records = load_records(db)
        if record_id:
            require_record(records, master, record_id)
        validate_relationships(master, entry, records, str(record_id) if record_id else None)
        stored = entry.copy()
        if master == "branches" and record_id is None:
            stored["branchNumber"] = db.execute("SELECT nextval('admin_branch_number')").fetchone()[0]
        if master == "roles" and record_id is None:
            stored.update(roleId=next_role_id(db), createdBy="Local API")
        if master == "users":
            del entry["password"], stored["password"]
            if password_hash:
                stored["passwordHash"] = password_hash
            entry["hasPassword"] = True
        if record_id:
            db.execute(
                "UPDATE admin_records SET fields = fields || %s, updated_at = now() WHERE id = %s",
                (Jsonb(stored), record_id),
            )
            if password_hash:
                db.execute("DELETE FROM admin_sessions WHERE user_id = %s", (record_id,))
            if master == "states":
                db.execute("""
                    UPDATE admin_records
                    SET fields = fields || jsonb_build_object('countryId', %s::text), updated_at = now()
                    WHERE master = 'cities' AND fields ->> 'stateId' = %s
                      AND fields ->> 'countryId' IS DISTINCT FROM %s
                """, (entry["countryId"], str(record_id), entry["countryId"]))
        else:
            record_id = uuid4()
            db.execute("INSERT INTO admin_records (id, master, fields) VALUES (%s, %s, %s)", (record_id, master, Jsonb(stored)))
        if master == "branches":
            branch_number = db.execute(
                "SELECT fields -> 'branchNumber' FROM admin_records WHERE id = %s", (record_id,),
            ).fetchone()[0]
            entry.update(branchNumber=branch_number, gstStateCode=entry["gstNumber"][:2])
        if master == "roles":
            role_fields, created_at = db.execute(
                "SELECT fields, created_at FROM admin_records WHERE id = %s", (record_id,),
            ).fetchone()
            entry.update(roleId=role_fields["roleId"], createdBy=role_fields["createdBy"], createdAt=created_at.isoformat())
    return {**entry, "id": str(record_id)}


@app.delete("/api/admin/{master}/{record_id}", status_code=204, dependencies=[Depends(require_session)])
def delete_record(master: str, record_id: UUID):
    get_master(master)
    target = str(record_id)
    with connect() as db:
        db.execute("SELECT pg_advisory_xact_lock(726583401)")
        records = load_records(db)
        require_record(records, master, record_id)
        if master == "roles" and any(role["id"] == target and role["roleType"] == "System" for role in records["roles"]):
            raise HTTPException(409, "System roles cannot be deleted.")
        for key, schema in MASTERS.items():
            for field in schema["fields"]:
                if field.get("source") != master:
                    continue
                for record in records[key]:
                    value = record.get(field["key"], [] if field.get("multiple") else "")
                    referenced = target in value if field.get("multiple") else target == value
                    if referenced:
                        raise HTTPException(409, f"This record is in use in {schema['title']}.")
        db.execute("DELETE FROM admin_records WHERE id = %s", (record_id,))
    return Response(status_code=204)


if (ROOT / "dist/index.html").is_file():
    app.mount("/", StaticFiles(directory=ROOT / "dist", html=True), name="frontend")
