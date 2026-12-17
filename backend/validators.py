"""Input rules for sign-up, college registration, CSV import, and profile."""
import re
from datetime import datetime
from fastapi import HTTPException

GMAIL = re.compile(r"^[a-z0-9](?:[a-z0-9._%+-]*[a-z0-9])?@gmail\.com$")
EMAIL = re.compile(r"^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$")


def bad(msg):
    raise HTTPException(400, msg)


def gmail(v, label="Email"):
    v = (v or "").strip().lower()
    if not GMAIL.match(v) or ".." in v:
        bad(f"{label} must be a valid Gmail address like name@gmail.com")
    return v


def email_addr(v, label="Email"):
    v = (v or "").strip().lower()
    if not EMAIL.match(v) or ".." in v:
        bad(f"{label} must be a valid email address")
    return v


def phone(v, label="Phone"):
    v = (v or "").strip()
    if not re.fullmatch(r"[6-9]\d{9}", v):
        bad(f"{label} must be a 10-digit mobile number (digits only, starting with 6, 7, 8 or 9)")
    return v


def name(v, label="Name"):
    v = (v or "").strip()
    if not re.fullmatch(r"[A-Za-z][A-Za-z .'-]{1,59}", v):
        bad(f"{label} must contain letters only")
    return v


def college_name(v):
    v = (v or "").strip()
    if len(v) < 3 or len(v) > 120:
        bad("College name must be between 3 and 120 characters")
    return v


def college_code(v):
    v = (v or "").strip().upper()
    if not re.fullmatch(r"[A-Z0-9]{4,12}", v):
        bad("College code must be 4-12 letters or digits")
    return v


def student_id(v):
    v = (v or "").strip().upper()
    if not re.fullmatch(r"[A-Z0-9]{4,16}", v):
        bad("Roll number / Student ID must be 4-16 letters/digits, like 23281A1222")
    return v


def year_study(v):
    s = str(v or "").strip()
    if s not in ("1", "2", "3", "4", "5"):
        bad("Year of study must be between 1 and 5")
    return s


def dob(v):
    s = (v or "").strip()
    if not s:
        return ""
    try:
        datetime.strptime(s, "%Y-%m-%d")
    except ValueError:
        bad("DOB must be in YYYY-MM-DD format")
    return s


def password(v):
    v = v or ""
    rules = [(len(v) >= 8, "at least 8 characters"), (re.search(r"[A-Z]", v), "an uppercase letter"),
             (re.search(r"[a-z]", v), "a lowercase letter"), (re.search(r"\d", v), "a number"),
             (re.search(r"[^A-Za-z0-9\s]", v), "a special character like ! @ # $")]
    missing = [m for ok, m in rules if not ok]
    if re.search(r"\s", v):
        missing.append("no spaces")
    if missing:
        bad("Password needs: " + ", ".join(missing))
    return v


def min_password(v):
    v = v or ""
    if len(v) < 8 or re.search(r"\s", v):
        bad("Password must be at least 8 characters with no spaces")
    return v
