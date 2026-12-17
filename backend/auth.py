import os, hashlib, hmac, secrets, jwt
from datetime import datetime, timedelta, timezone
from fastapi import Depends, HTTPException
from fastapi.security import HTTPBearer
from db import db

SECRET = os.getenv("JWT_SECRET", "dev-secret-change-me-please-32chars")
bearer = HTTPBearer(auto_error=False)


def hash_pw(pw, salt=None):
    salt = salt or secrets.token_hex(8)
    h = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 100_000).hex()
    return f"{salt}${h}"


def check_pw(pw, stored):
    if not stored or "$" not in stored:
        return False
    salt = stored.split("$")[0]
    return hmac.compare_digest(hash_pw(pw, salt), stored)


def make_token(u):
    exp = datetime.now(timezone.utc) + timedelta(hours=12)
    payload = {"sub": u["_id"], "role": u["role"], "college_id": u.get("college_id"), "exp": exp}
    return jwt.encode(payload, SECRET, algorithm="HS256")


def current_user(cred=Depends(bearer)):
    if not cred:
        raise HTTPException(401, "Please log in to continue")
    try:
        data = jwt.decode(cred.credentials, SECRET, algorithms=["HS256"])
    except Exception:
        raise HTTPException(401, "Session expired. Please log in again")
    u = db.users.find_one({"_id": data["sub"]})
    if not u:
        raise HTTPException(401, "Account not found")
    if data.get("college_id") and u.get("college_id") != data.get("college_id"):
        raise HTTPException(401, "Session college mismatch. Please log in again")
    return u


def require(*roles):
    def dep(u=Depends(current_user)):
        if u["role"] not in roles:
            raise HTTPException(403, "Your role is not allowed to do this")
        return u
    return dep


def public(u):
    return {k: v for k, v in u.items() if k != "password_hash"}
