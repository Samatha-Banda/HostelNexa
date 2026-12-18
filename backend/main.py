"""HostelNexa Smart Agent - Multi-College SaaS FastAPI backend."""
import csv
import html as _h
import io
import os
import re
import secrets
import time as _time
import qrcode
import qrcode.image.svg as qsvg
from dotenv import load_dotenv
load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))
from datetime import datetime, timedelta
from contextlib import asynccontextmanager
from typing import Optional
from fastapi import FastAPI, Depends, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
import db as dbm
from db import db, new_id
import auth, agent, ai, seed, mess_billing as MB, time_sync as TS
import validators as V
from auth import current_user, require, public
from notify import notify, notify_role, send_email, now_iso, smtp_ready, sms_ready


@asynccontextmanager
async def lifespan(app):
    TS.sync_time(force=True)
    TS.start_sync_loop()
    seed.seed(); agent.start_scheduler()
    yield


app = FastAPI(title="HostelNexa Multi-College SaaS", version="2.0", lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
STAFF = ("warden", "admin")
ADMIN = ("admin",)


def get_or_404(col, _id, college_id=None):
    d = db[col].find_one({"_id": _id})
    if not d:
        raise HTTPException(404, "Record not found")
    if college_id and d.get("college_id") != college_id:
        raise HTTPException(403, "Access denied: record belongs to another college")
    return d


def run(fn, *a):
    try:
        return fn(*a)
    except ValueError as e:
        raise HTTPException(400, str(e))


def clean(l):
    return {k: v for k, v in l.items() if k not in ("parent_token", "parent_link")}


def college_of(u):
    return db.colleges.find_one({"_id": u.get("college_id")}) if u.get("college_id") else None


def auth_payload(u, col=None):
    col = col or college_of(u)
    return {"token": auth.make_token(u), "user": public(u), "college": col}


# ---------------- models ----------------
class Login(BaseModel):
    email: str
    password: str
    staff_role: str = ""


class StudentLogin(BaseModel):
    college_code: str
    roll_no: str
    password: str


class StudentJoin(BaseModel):
    college_code: str
    roll_no: str
    password: str
    email: str = ""


class RegisterCollege(BaseModel):
    college_name: str
    admin_name: str
    email: str
    password: str
    college_email: str = ""
    location: str = ""
    contact: str = ""


class WardenJoin(BaseModel):
    college_code: str
    name: str
    email: str
    password: str
    phone: str = ""
    staff_type: str = "Warden"


class ForgotPasswordIn(BaseModel):
    email: str


class ResetPasswordIn(BaseModel):
    password: str
    confirm_password: str = ""


class StudentManual(BaseModel):
    roll_no: str
    name: str
    gender: str = ""
    branch: str = ""
    year: str = "1"
    phone: str
    dob: str = ""
    email: str = ""
    parent_name: str
    parent_phone: str
    parent_email: str
    hostel: str = ""
    block: str = ""
    room: str = ""


class CsvUploadIn(BaseModel):
    csv_text: str


class StaffIn(BaseModel):
    name: str
    email: str
    password: str = "Pass@123"
    phone: str = ""
    staff_type: str = "Warden"


class HostelIn(BaseModel):
    name: str
    type: str = "Boys / Girls"
    blocks: str = ""
    capacity: int = 0
    warden_name: str = ""


class Profile(BaseModel):
    phone: str = ""
    block: str = ""
    room: str = ""
    parent_name: str = ""
    parent_email: str = ""
    parent_phone: str = ""
    emergency_contact: str = ""


class LeaveIn(BaseModel):
    from_dt: str
    to_dt: str
    destination: str
    reason: str
    leave_type: str = "Home Leave"
    leave_category: str = "Overnight Leave"
    detailed_explanation: str = ""
    contact_number: str = ""
    emergency_contact: str = ""
    supporting_doc: str = ""
    supporting_doc_name: str = ""


class LeaveAssistIn(BaseModel):
    leave_type: str = "Home Leave"
    leave_category: str = "Overnight Leave"
    from_dt: str = ""
    to_dt: str = ""
    destination: str = ""
    reason: str = ""
    detailed_explanation: str = ""
    contact_number: str = ""
    emergency_contact: str = ""
    supporting_doc_name: str = ""
    has_supporting_doc: bool = False
    polish_only: bool = False


class Decision(BaseModel):
    approve: bool
    note: str = ""


class ExtIn(BaseModel):
    new_return: str
    reason: str


class ComplaintIn(BaseModel):
    text: str


class ComplaintPatch(BaseModel):
    status: Optional[str] = None
    assigned_to: Optional[str] = None
    comment: str = ""


class MenuIn(BaseModel):
    day: str
    breakfast: str
    lunch: str
    snacks: str
    dinner: str


class FeedbackIn(BaseModel):
    meal: str
    rating: int
    remarks: str = ""


class AttIn(BaseModel):
    roll: str
    meal: str
    status: str = "PRESENT"
    date: str = ""


class DailyAttIn(BaseModel):
    student_id: str = ""
    roll: str = ""
    date: str = ""
    status: str
    meal: str = "daily"
    reason: str = ""


class MessSettingsIn(BaseModel):
    upi_id: str = ""
    payee_name: str = ""
    qr_image: Optional[str] = None
    daily_fee: float = 110.0
    partial_payments_enabled: bool = True
    payment_instructions: str = ""


class MessPaymentSubmitIn(BaseModel):
    billing_month: str = ""
    amount: float
    transaction_id: str
    include_previous_dues: bool = True
    payment_method: str = "UPI QR"
    notes: str = ""
    proof_image: str = ""


class MessPaymentVerifyIn(BaseModel):
    approve: bool
    reason: str = ""
    verified_amount: Optional[float] = None


class QrScanIn(BaseModel):
    token: str


class MessQrScanIn(BaseModel):
    token: str
    meal: str


class AnnIn(BaseModel):
    kind: str = "announcement"
    title: str
    content: str
    date: str = ""
    time: str = ""
    venue: str = ""
    audience: str = "all"


class SosIn(BaseModel):
    type: str
    details: str = ""


class ChatIn(BaseModel):
    message: str
    history: list = []


class PublicChatIn(BaseModel):
    message: str
    history: list = []
    tab: str = "student_join"


class TextIn(BaseModel):
    text: str


class DraftIn(BaseModel):
    text: str = ""
    kind: str = "announcement"
    title: str = ""
    date: str = ""
    time: str = ""
    venue: str = ""
    audience: str = "all"


class InfoIn(BaseModel):
    title: str
    text: str


class SettingsIn(BaseModel):
    parent_required: bool
    grace_minutes: int
    max_days: int
    reminder_minutes: int = 30
    auto_approve_hours: int = 0


# ---------------- auth & college onboarding ----------------
@app.post("/api/auth/register-college")
def register_college(b: RegisterCollege):
    cname = V.college_name(b.college_name)
    aname = V.name(b.admin_name, "Your name")
    email = V.gmail(b.email, "Admin email")
    V.password(b.password)
    cemail = V.gmail(b.college_email, "College email") if b.college_email.strip() else email
    contact = V.phone(b.contact, "Contact number") if b.contact.strip() else ""
    loc = b.location.strip()

    if db.colleges.find_one({"name_lower": cname.lower()}):
        raise HTTPException(400, "This college is already registered")
    if b.college_email.strip() and db.colleges.find_one({"email": cemail}):
        raise HTTPException(400, "College email is already registered")
    if db.users.find_one({"email": email}):
        raise HTTPException(400, "Admin email is already registered")

    code = seed.generate_college_code(cname)
    col = {
        "_id": new_id("COL"),
        "code": code,
        "name": cname,
        "name_lower": cname.lower(),
        "short_name": seed.short_name(cname),
        "email": cemail,
        "location": loc,
        "contact": contact,
        "created_at": now_iso(),
    }
    db.colleges.insert_one(col)
    admin = {
        "_id": new_id("U"),
        "role": "admin",
        "name": aname,
        "email": email,
        "password_hash": auth.hash_pw(b.password),
        "phone": contact,
        "college_id": col["_id"],
        "college_code": code,
        "college_name": cname,
        "created_at": now_iso(),
    }
    db.users.insert_one(admin)
    db.colleges.update_one({"_id": col["_id"]}, {"$set": {"admin_id": admin["_id"]}})
    col["admin_id"] = admin["_id"]
    seed.seed_college_defaults(col["_id"], created_by=aname)
    return auth_payload(admin, col)


@app.post("/api/auth/student-join")
def student_join(b: StudentJoin):
    code = V.college_code(b.college_code)
    roll = V.student_id(b.roll_no)
    V.password(b.password)
    col = db.colleges.find_one({"code": code})
    if not col:
        raise HTTPException(404, "Invalid college code. Check the code with your college admin.")
    u = db.users.find_one({"college_id": col["_id"], "role": "student", "student_id": roll})
    if not u:
        raise HTTPException(404, "Roll number not found for this college. Ask your College Admin to add your record first.")
    if u.get("claimed"):
        raise HTTPException(400, "Your student account is already active. Please use Student login.")

    upd = {"password_hash": auth.hash_pw(b.password), "claimed": True}
    if b.email.strip():
        em = V.gmail(b.email, "Email")
        existing = db.users.find_one({"email": em})
        if existing and existing["_id"] != u["_id"]:
            raise HTTPException(400, "Email is already used by another account")
        upd["email"] = em
    db.users.update_one({"_id": u["_id"]}, {"$set": upd})
    u = db.users.find_one({"_id": u["_id"]})
    return auth_payload(u, col)


@app.post("/api/auth/student-login")
def student_login(b: StudentLogin):
    code = V.college_code(b.college_code)
    roll = V.student_id(b.roll_no)
    V.min_password(b.password)
    col = db.colleges.find_one({"code": code})
    if not col:
        raise HTTPException(401, "Invalid college code")
    u = db.users.find_one({"college_id": col["_id"], "role": "student", "student_id": roll})
    if not u:
        raise HTTPException(401, "Roll number not found in this college")
    if not u.get("claimed") or not u.get("password_hash"):
        raise HTTPException(400, "Account not activated yet. Please tap Student join first.")
    if not auth.check_pw(b.password, u["password_hash"]):
        raise HTTPException(401, "Wrong roll number or password")
    return auth_payload(u, col)


@app.post("/api/auth/warden-join")
def warden_join(b: WardenJoin):
    code = V.college_code(b.college_code)
    wname = V.name(b.name, "Name")
    em = V.gmail(b.email, "Email")
    V.password(b.password)
    ph = V.phone(b.phone, "Phone") if b.phone.strip() else ""
    col = db.colleges.find_one({"code": code})
    if not col:
        raise HTTPException(404, "Invalid college code")
    if db.users.find_one({"email": em}):
        raise HTTPException(400, "Email already registered")
    st_type = b.staff_type.strip() or "Warden"
    u = {
        "_id": new_id("U"),
        "role": "warden",
        "staff_type": st_type,
        "name": wname,
        "email": em,
        "password_hash": auth.hash_pw(b.password),
        "phone": ph,
        "college_id": col["_id"],
        "college_code": col["code"],
        "college_name": col["name"],
        "created_at": now_iso(),
    }
    db.users.insert_one(u)
    return auth_payload(u, col)


@app.post("/api/auth/login")
def login(b: Login):
    em = b.email.lower().strip()
    if not (em.endswith("@hostel.com") and db.users.find_one({"email": em})):
        em = V.gmail(em, "Email")
    V.min_password(b.password)
    u = db.users.find_one({"email": em})
    if not u or not auth.check_pw(b.password, u.get("password_hash", "")):
        raise HTTPException(401, "Wrong email or password")
    sr = b.staff_role.strip().lower()
    if sr:
        actual = "College Admin" if u.get("role") == "admin" else (u.get("staff_type") or u.get("role", "")).title()
        if sr in ("admin", "college admin"):
            if u.get("role") != "admin":
                raise HTTPException(403, f"This account is {actual}, not College Admin")
        elif sr in ("warden", "watchman", "mess incharge"):
            st = (u.get("staff_type") or ("Warden" if u.get("role") == "warden" else "")).lower()
            if u.get("role") != "warden" or st != sr:
                raise HTTPException(403, f"This account is {actual}, not {b.staff_role.strip()}")
    return auth_payload(u)


@app.post("/api/auth/forgot-password")
def forgot_password(b: ForgotPasswordIn, request: Request):
    em = V.gmail(b.email, "Email")
    u = db.users.find_one({"email": em})
    if not u:
        raise HTTPException(404, "No account found with this @gmail.com address")
    if u.get("role") == "student" and not u.get("claimed"):
        raise HTTPException(400, "Your student account is not activated yet. Please use Student join first.")

    token = secrets.token_urlsafe(24)
    expires = (TS.now_ist() + timedelta(minutes=30)).isoformat(timespec="seconds")
    db.users.update_one({"_id": u["_id"]}, {"$set": {"reset_token": token, "reset_expires": expires}})

    link = f"{agent.public_base(str(request.base_url))}/reset-password.html?t={token}"
    e = _h.escape
    subject = "Reset your HostelNexa password"
    text = (
        f"Hello {u.get('name', 'User')},\n\n"
        f"We received a request to reset your HostelNexa password.\n"
        f"Open this link to set a new password (valid for 30 minutes):\n{link}\n\n"
        "If you did not request this, you can safely ignore this email.\n\n- HostelNexa"
    )
    body = (
        '<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;border:1px solid #dbeafe;border-radius:16px;overflow:hidden">'
        '<div style="background:#08479E;color:#fff;padding:18px"><h2 style="margin:0">Password Reset Request</h2></div>'
        f'<div style="padding:20px"><p>Hello <b>{e(u.get("name", "User"))}</b>,</p>'
        '<p>Click the button below to change your HostelNexa password. This link expires in 30 minutes.</p>'
        f'<p style="text-align:center;margin:26px 0"><a href="{link}" style="background:#2563EB;color:#fff;padding:13px 26px;border-radius:10px;text-decoration:none;font-weight:bold">Reset Password</a></p>'
        f'<p style="color:#64748b;font-size:12px">If the button does not work, open: {link}</p></div></div>'
    )
    status = send_email(em, subject, text, body, college_id=u.get("college_id"))
    print(f"[PASSWORD RESET] {em}: {link}")
    if status not in ("sent", "not_configured"):
        raise HTTPException(500, f"Could not send reset email ({status}). Please try again later.")
    return {
        "ok": True,
        "email_status": status,
        "message": (
            "Password reset link sent to your Gmail. Please check your inbox."
            if status == "sent"
            else "Reset link generated, but email is not configured on this server."
        ),
    }


def _reset_user_by_token(token: str):
    u = db.users.find_one({"reset_token": token}) if token else None
    if not u or u.get("reset_expires", "") < now_iso():
        raise HTTPException(404, "This password reset link is invalid or expired")
    return u


@app.get("/api/auth/reset-password/{token}")
def reset_password_view(token: str):
    u = _reset_user_by_token(token)
    return {"ok": True, "name": u.get("name"), "email": u.get("email"), "role": u.get("role")}


@app.post("/api/auth/reset-password/{token}")
def reset_password_submit(token: str, b: ResetPasswordIn):
    u = _reset_user_by_token(token)
    V.password(b.password)
    if b.confirm_password and b.password != b.confirm_password:
        raise HTTPException(400, "Passwords do not match")
    db.users.update_one(
        {"_id": u["_id"]},
        {"$set": {"password_hash": auth.hash_pw(b.password)}, "$unset": {"reset_token": "", "reset_expires": ""}},
    )
    return {"ok": True, "message": "Password changed successfully. You can now log in."}


@app.get("/api/me")
def me(u=Depends(current_user)):
    d = public(u)
    d["college"] = college_of(u)
    return d


@app.put("/api/me")
def update_me(b: Profile, u=Depends(current_user)):
    d = b.model_dump()
    if d["phone"]:
        d["phone"] = V.phone(d["phone"], "Your phone")
    if d["emergency_contact"]:
        d["emergency_contact"] = V.phone(d["emergency_contact"], "Emergency contact")
    if u["role"] == "student":
        d["parent_name"] = V.name(d["parent_name"], "Parent name")
        d["parent_phone"] = V.phone(d["parent_phone"], "Parent phone")
        d["parent_email"] = V.email_addr(d["parent_email"], "Parent email")
        if d["parent_phone"] == d["phone"]:
            raise HTTPException(400, "Parent phone must be different from your own phone")
    else:
        for k in ("parent_name", "parent_phone", "parent_email", "block", "room"):
            d.pop(k)
    db.users.update_one({"_id": u["_id"]}, {"$set": d})
    res = public(db.users.find_one({"_id": u["_id"]}))
    res["college"] = college_of(u)
    return res


@app.get("/api/health")
def health():
    return {
        "ok": True, "database": dbm.DB_MODE, "llm": bool(ai.KEY),
        "email": smtp_ready(), "sms": sms_ready(), "time": TS.time_payload(),
    }


@app.get("/api/time")
def get_server_time():
    TS.sync_time()
    return TS.time_payload()


# ---------------- admin: college, students, csv, staff, hostels ----------------
def _build_student_doc(data: dict, col: dict):
    roll = V.student_id(data.get("roll_no") or data.get("student_id"))
    sname = V.name(data.get("name"), "Student name")
    sphone = V.phone(data.get("phone"), "Student phone")
    pname = V.name(data.get("parent_name"), "Parent name")
    pphone = V.phone(data.get("parent_phone"), "Parent phone")
    pemail = V.email_addr(data.get("parent_email"), "Parent email")
    if pphone == sphone:
        raise HTTPException(400, "Parent phone must be different from student phone")
    yr = V.year_study(data.get("year") or "1")
    dob_v = V.dob(data.get("dob") or "")
    em = (data.get("email") or "").strip().lower()
    if em:
        em = V.email_addr(em, "Student email")
        if db.users.find_one({"email": em}):
            raise HTTPException(400, f"Email {em} is already registered")
    else:
        em = f"{roll.lower()}.{col['code'].lower()}@student.hostelnexa.local"
    if db.users.find_one({"college_id": col["_id"], "role": "student", "student_id": roll}):
        raise HTTPException(400, f"Roll number {roll} already exists in {col['name']}")
    return {
        "_id": new_id("U"),
        "role": "student",
        "college_id": col["_id"],
        "college_code": col["code"],
        "college_name": col["name"],
        "student_id": roll,
        "name": sname,
        "email": em,
        "password_hash": "",
        "claimed": False,
        "gender": (data.get("gender") or "").strip(),
        "branch": (data.get("branch") or "").strip().upper(),
        "year": yr,
        "dob": dob_v,
        "phone": sphone,
        "hostel": (data.get("hostel") or "").strip(),
        "block": (data.get("block") or "").strip(),
        "room": str(data.get("room") or "").strip(),
        "parent_name": pname,
        "parent_phone": pphone,
        "parent_email": pemail,
        "created_at": now_iso(),
    }


@app.get("/api/admin/college")
def admin_college(u=Depends(require(*ADMIN))):
    cid = u["college_id"]
    col = college_of(u)
    mess_dash = MB.get_college_billing_dashboard(cid, MB.current_month())
    return {
        "college": col,
        "stats": {
            "students": db.users.count_documents({"college_id": cid, "role": "student"}),
            "wardens": db.users.count_documents({"college_id": cid, "role": "warden"}),
            "hostels": db.hostels.count_documents({"college_id": cid}),
            "pending_leaves": db.leaves.count_documents({"college_id": cid, "status": "PENDING_WARDEN"}),
            "open_complaints": db.complaints.count_documents({"college_id": cid, "status": {"$ne": "Resolved"}}),
            "mess_revenue": mess_dash["summary"]["total_revenue"],
            "mess_collected": mess_dash["summary"]["total_collected"],
            "mess_pending": mess_dash["summary"]["total_pending_dues"],
            "mess_verifications": mess_dash["summary"]["pending_verifications"],
            "mess_paid_students": mess_dash["summary"]["paid_students"],
            "mess_partial_students": mess_dash["summary"]["partial_students"],
            "mess_pending_students": mess_dash["summary"]["pending_students"],
            "mess_present_today": mess_dash["summary"]["present_today"],
        },
    }


@app.get("/api/admin/students")
def admin_list_students(u=Depends(require(*STAFF))):
    cid = u["college_id"]
    return [public(x) for x in db.users.find({"college_id": cid, "role": "student"}).sort("created_at", -1)]


@app.post("/api/admin/students")
def admin_add_student(b: StudentManual, u=Depends(require(*ADMIN))):
    col = college_of(u)
    doc = _build_student_doc(b.model_dump(), col)
    db.users.insert_one(doc)
    return public(doc)


@app.put("/api/admin/students/{uid}")
def admin_edit_student(uid: str, b: StudentManual, u=Depends(require(*ADMIN))):
    cid = u["college_id"]
    s = get_or_404("users", uid, college_id=cid)
    if s.get("role") != "student":
        raise HTTPException(400, "Record is not a student")
    roll = V.student_id(b.roll_no)
    dup = db.users.find_one({"college_id": cid, "role": "student", "student_id": roll})
    if dup and dup["_id"] != uid:
        raise HTTPException(400, f"Roll number {roll} already exists in this college")
    upd = {
        "student_id": roll,
        "name": V.name(b.name, "Student name"),
        "gender": b.gender.strip(),
        "branch": b.branch.strip().upper(),
        "year": V.year_study(b.year),
        "dob": V.dob(b.dob),
        "phone": V.phone(b.phone, "Student phone"),
        "hostel": b.hostel.strip(),
        "block": b.block.strip(),
        "room": b.room.strip(),
        "parent_name": V.name(b.parent_name, "Parent name"),
        "parent_phone": V.phone(b.parent_phone, "Parent phone"),
        "parent_email": V.email_addr(b.parent_email, "Parent email"),
    }
    if b.email.strip():
        em = V.email_addr(b.email, "Email")
        d_em = db.users.find_one({"email": em})
        if d_em and d_em["_id"] != uid:
            raise HTTPException(400, "Email already in use")
        upd["email"] = em
    db.users.update_one({"_id": uid}, {"$set": upd})
    return public(db.users.find_one({"_id": uid}))


@app.delete("/api/admin/students/{uid}")
def admin_delete_student(uid: str, u=Depends(require(*ADMIN))):
    s = get_or_404("users", uid, college_id=u["college_id"])
    if s.get("role") != "student":
        raise HTTPException(400, "Record is not a student")
    db.users.delete_one({"_id": uid})
    return {"ok": True}


@app.post("/api/admin/students/csv")
def admin_upload_csv(b: CsvUploadIn, u=Depends(require(*ADMIN))):
    text = (b.csv_text or "").strip()
    if not text:
        raise HTTPException(400, "CSV file is empty")
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    if not reader.fieldnames:
        raise HTTPException(400, "CSV header row is missing")
    headers = [h.strip().lower() for h in reader.fieldnames if h]
    required = {"roll_no", "name", "phone", "parent_name", "parent_phone", "parent_email"}
    missing_cols = sorted(required - set(headers))
    if missing_cols:
        raise HTTPException(400, "Missing required CSV column(s): " + ", ".join(missing_cols))

    col = college_of(u)
    added, errors, seen_rolls = [], [], set()
    for idx, raw in enumerate(reader, start=2):
        row = {(k or "").strip().lower(): (v or "").strip() for k, v in raw.items() if k}
        if not any(row.values()):
            continue
        roll_preview = row.get("roll_no", "").upper()
        try:
            if roll_preview and roll_preview in seen_rolls:
                raise HTTPException(400, f"Duplicate roll_no {roll_preview} inside CSV")
            doc = _build_student_doc(row, col)
            db.users.insert_one(doc)
            seen_rolls.add(doc["student_id"])
            added.append(public(doc))
        except HTTPException as ex:
            errors.append({"row": idx, "roll_no": roll_preview or "-", "error": ex.detail})
        except Exception as ex:
            errors.append({"row": idx, "roll_no": roll_preview or "-", "error": str(ex)})
    return {"imported": len(added), "failed": len(errors), "errors": errors, "students": added}


@app.get("/api/admin/staff")
def admin_list_staff(u=Depends(require(*ADMIN))):
    return [public(x) for x in db.users.find({"college_id": u["college_id"], "role": "warden"}).sort("created_at", -1)]


@app.post("/api/admin/staff")
def admin_add_staff(b: StaffIn, u=Depends(require(*ADMIN))):
    col = college_of(u)
    sname = V.name(b.name, "Name")
    em = V.gmail(b.email, "Email")
    V.password(b.password)
    ph = V.phone(b.phone, "Phone") if b.phone.strip() else ""
    if db.users.find_one({"email": em}):
        raise HTTPException(400, "Email already registered")
    doc = {
        "_id": new_id("U"),
        "role": "warden",
        "staff_type": b.staff_type.strip() or "Warden",
        "name": sname,
        "email": em,
        "password_hash": auth.hash_pw(b.password),
        "phone": ph,
        "college_id": col["_id"],
        "college_code": col["code"],
        "college_name": col["name"],
        "created_at": now_iso(),
    }
    db.users.insert_one(doc)
    return public(doc)


@app.delete("/api/admin/staff/{uid}")
def admin_delete_staff(uid: str, u=Depends(require(*ADMIN))):
    s = get_or_404("users", uid, college_id=u["college_id"])
    if s.get("role") != "warden":
        raise HTTPException(400, "Can only remove staff accounts")
    db.users.delete_one({"_id": uid})
    return {"ok": True}


@app.get("/api/admin/hostels")
def admin_list_hostels(u=Depends(require(*STAFF))):
    return list(db.hostels.find({"college_id": u["college_id"]}).sort("created_at", -1))


@app.post("/api/admin/hostels")
def admin_add_hostel(b: HostelIn, u=Depends(require(*ADMIN))):
    if len(b.name.strip()) < 2:
        raise HTTPException(400, "Hostel name is required")
    doc = {
        "_id": new_id("H"),
        "college_id": u["college_id"],
        "name": b.name.strip(),
        "type": b.type.strip(),
        "blocks": b.blocks.strip(),
        "capacity": b.capacity,
        "warden_name": b.warden_name.strip(),
        "created_at": now_iso(),
    }
    db.hostels.insert_one(doc)
    return doc


@app.delete("/api/admin/hostels/{hid}")
def admin_delete_hostel(hid: str, u=Depends(require(*ADMIN))):
    get_or_404("hostels", hid, college_id=u["college_id"])
    db.hostels.delete_one({"_id": hid})
    return {"ok": True}


# ---------------- stats ----------------
@app.get("/api/stats")
def stats(u=Depends(current_user)):
    uid, cid = u["_id"], u.get("college_id")
    unread = db.notifications.count_documents({"user_id": uid, "read": False})
    if u["role"] == "student":
        return {
            "unread": unread,
            "active_leaves": db.leaves.count_documents({"student_id": uid, "status": {"$in": agent.ACTIVE}}),
            "open_complaints": db.complaints.count_documents({"student_id": uid, "status": {"$ne": "Resolved"}}),
            "attendance": ai.attendance_pct(uid),
        }
    return {
        "unread": unread,
        "pending_leaves": db.leaves.count_documents({"college_id": cid, "status": "PENDING_WARDEN"}),
        "awaiting_parent": db.leaves.count_documents({"college_id": cid, "status": "PENDING_PARENT"}),
        "approved": db.leaves.count_documents({"college_id": cid, "status": "APPROVED"}),
        "outside": db.leaves.count_documents({"college_id": cid, "status": "OUT"}),
        "overdue": db.leaves.count_documents({"college_id": cid, "status": "OVERDUE"}),
        "open_complaints": db.complaints.count_documents({"college_id": cid, "status": {"$ne": "Resolved"}}),
        "open_sos": db.sos.count_documents({"college_id": cid, "status": "Open"}),
        "students": db.users.count_documents({"college_id": cid, "role": "student"}),
        "wardens": db.users.count_documents({"college_id": cid, "role": "warden"}),
        "pending_ext": db.extensions.count_documents({"college_id": cid, "status": "PENDING"}),
        "today_meals": db.mess_attendance.count_documents({"college_id": cid, "date": TS.today_str()}),
    }


# ---------------- leave / gate ----------------
@app.post("/api/leaves")
def create_leave(b: LeaveIn, request: Request, u=Depends(require("student"))):
    return clean(run(agent.start_leave_workflow, u, b.model_dump(), str(request.base_url)))


@app.get("/api/leaves/my")
def my_leaves(request: Request, u=Depends(require("student"))):
    out = []
    base = str(request.base_url)
    for l in db.leaves.find({"student_id": u["_id"]}).sort("created_at", -1):
        cur_link = l.get("parent_link") or ""
        if l.get("parent_token") and (not cur_link or agent._is_stale_private_url(cur_link)):
            link = f"{agent.public_base(base)}/parent.html?t={l['parent_token']}"
        else:
            link = cur_link or (f"{agent.public_base(base)}/parent.html?t={l['parent_token']}" if l.get("parent_token") else None)
        l = clean(l); l["parent_link"] = link if l["status"] == "PENDING_PARENT" else None
        out.append(l)
    return out


@app.post("/api/leaves/{lid}/remind")
def remind(lid: str, request: Request, u=Depends(current_user)):
    l = get_or_404("leaves", lid, college_id=u.get("college_id"))
    if u["role"] == "student" and l["student_id"] != u["_id"]:
        raise HTTPException(403, "Not your request")
    run(agent.remind_parent, l, False, str(request.base_url))
    return l["parent_notify"]


# ---- public parent approval (no login; the secret link is the credential) ----
def _by_token(token):
    l = db.leaves.find_one({"parent_token": token}) if token else None
    if not l:
        raise HTTPException(404, "This approval link is invalid")
    return l


@app.get("/api/parent-action/{token}")
def parent_view(token: str):
    l = _by_token(token)
    return {k: l.get(k) for k in ["student_name", "roll", "block", "destination", "from_dt", "to_dt", "reason", "parent_name", "parent_status", "status"]}


@app.post("/api/parent-action/{token}")
def parent_act(token: str, b: Decision):
    l = _by_token(token); run(agent.parent_decision, l, b.approve, b.note)
    return {"ok": True, "parent_status": l["parent_status"]}


@app.get("/api/warden/leaves")
def warden_leaves(status: str = "", u=Depends(require(*STAFF))):
    q = {"college_id": u["college_id"]}
    if status:
        q["status"] = status
    out = []
    for x in db.leaves.find(q).sort("created_at", -1):
        x = clean(x)
        if x["status"] == "PENDING_WARDEN":
            x["ai_insight"] = ai.leave_insight(x)
        out.append(x)
    return out


@app.post("/api/leaves/{lid}/warden-decision")
def warden_dec(lid: str, b: Decision, u=Depends(require(*STAFF))):
    l = get_or_404("leaves", lid, college_id=u["college_id"])
    run(agent.warden_decision, l, u, b.approve, b.note)
    return {"ok": True}


@app.post("/api/leaves/{lid}/extension")
def ext(lid: str, b: ExtIn, u=Depends(require("student"))):
    l = get_or_404("leaves", lid, college_id=u["college_id"])
    if l["student_id"] != u["_id"]:
        raise HTTPException(403, "Not your request")
    return run(agent.request_extension, l, u, b.new_return, b.reason)


@app.get("/api/extensions")
def exts(u=Depends(require(*STAFF))):
    return list(db.extensions.find({"college_id": u["college_id"], "status": "PENDING"}).sort("created_at", -1))


@app.post("/api/extensions/{eid}/decision")
def ext_dec(eid: str, b: Decision, u=Depends(require(*STAFF))):
    e = get_or_404("extensions", eid, college_id=u["college_id"])
    if e["status"] != "PENDING":
        raise HTTPException(400, "Already decided")
    agent.extension_decision(e, u, b.approve)
    return e


@app.get("/api/gate/search")
def gate_search(q: str = "", u=Depends(require(*STAFF))):
    ql = q.lower().strip()
    res = [
        l for l in db.leaves.find({"college_id": u["college_id"], "status": {"$in": ["APPROVED", "OUT", "OVERDUE"]}}).sort("from_dt", 1)
        if not ql or ql in (l["student_name"] + " " + str(l["roll"]) + " " + str(l["pass_code"]) + " " + l["_id"]).lower()
    ]
    keep = ["_id", "student_name", "roll", "block", "from_dt", "to_dt", "destination", "status", "pass_code", "exit_time", "return_time"]
    return [{k: l.get(k) for k in keep} for l in res]


@app.post("/api/gate/{lid}/exit")
def gate_exit(lid: str, force: bool = False, u=Depends(require(*STAFF))):
    l = get_or_404("leaves", lid, college_id=u["college_id"])
    run(agent.mark_exit, l, u, force)
    return {"ok": True, "status": l["status"]}


@app.get("/api/gate/logs")
def gate_logs(u=Depends(require(*STAFF))):
    out = list(db.gate_logs.find({"college_id": u["college_id"]}).sort("time", -1).limit(15))
    for g in out:
        if not g.get("student_name"):
            s = db.users.find_one({"_id": g["student_id"]}); g["student_name"] = s["name"] if s else "Student"
    return out


@app.get("/api/agent/activity")
def activity(u=Depends(require(*STAFF))):
    items = []
    for l in db.leaves.find({"college_id": u["college_id"]}).sort("created_at", -1).limit(30):
        items += [{**a, "student_name": l["student_name"]} for a in l.get("agent_log", [])]
    return sorted(items, key=lambda x: x["time"], reverse=True)[:12]


@app.post("/api/gate/{lid}/return")
def gate_return(lid: str, u=Depends(require(*STAFF))):
    l = get_or_404("leaves", lid, college_id=u["college_id"])
    run(agent.mark_return, l, u)
    return {"ok": True, "status": l["status"]}


@app.get("/api/gate/outside")
def outside(u=Depends(require(*STAFF))):
    return [clean(x) for x in db.leaves.find({"college_id": u["college_id"], "status": {"$in": ["OUT", "OVERDUE"]}}).sort("to_dt", 1)]


# ---------------- complaints ----------------
@app.post("/api/complaints")
def complaint(b: ComplaintIn, u=Depends(require("student"))):
    if len(b.text.strip()) < 8:
        raise HTTPException(400, "Please describe the problem in a bit more detail")
    cid = u["college_id"]
    a = ai.classify_complaint(b.text)
    c = {
        "_id": new_id("CP"), "college_id": cid, "student_id": u["_id"], "student_name": u["name"],
        "block": u.get("block"), "room": u.get("room"), "text": b.text.strip(),
        "category": a["category"], "priority": a["priority"], "location": a["location"], "summary": a["summary"],
        "assigned_to": a["routed_to"], "engine": a["engine"], "status": "Submitted", "created_at": now_iso(),
        "history": [{"status": "Submitted", "time": now_iso(), "by": u["name"], "note": f"Auto-classified as {a['category']} ({a['priority']}) and routed to {a['routed_to']}"}],
    }
    db.complaints.insert_one(c)
    notify_role("warden", "New complaint", f"{a['category']}: {a['summary']}", "info", college_id=cid)
    return c


@app.get("/api/complaints/my")
def my_complaints(u=Depends(require("student"))):
    return list(db.complaints.find({"student_id": u["_id"]}).sort("created_at", -1))


@app.get("/api/warden/complaints")
def all_complaints(u=Depends(require(*STAFF))):
    return list(db.complaints.find({"college_id": u["college_id"]}).sort("created_at", -1))


@app.patch("/api/complaints/{cid}")
def patch_complaint(cid: str, b: ComplaintPatch, u=Depends(require(*STAFF))):
    c = get_or_404("complaints", cid, college_id=u["college_id"])
    if b.status:
        if b.status not in ("Submitted", "In Progress", "Resolved"):
            raise HTTPException(400, "Invalid status")
        c["status"] = b.status
    if b.assigned_to:
        c["assigned_to"] = b.assigned_to
    c["history"].append({"status": c["status"], "time": now_iso(), "by": u["name"], "note": b.comment or (f"Assigned to {b.assigned_to}" if b.assigned_to else "Status updated")})
    db.complaints.replace_one({"_id": cid}, c)
    notify(c["student_id"], f"Complaint {c['status']}", f"{c['_id']}: {c['summary']}", "success" if c["status"] == "Resolved" else "info", college_id=u["college_id"])
    return c


# ---------------- mess ----------------
DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


@app.get("/api/mess/menu")
def menu(u=Depends(current_user)):
    cid = u.get("college_id")
    m = {(d.get("day") or d["_id"]): {**d, "_id": d.get("day") or d["_id"]} for d in db.menus.find({"college_id": cid})}
    return {"today": TS.weekday_str(), "week": [m[d] for d in DAYS if d in m]}


@app.post("/api/mess/menu")
def set_menu(b: MenuIn, u=Depends(require(*STAFF))):
    if b.day not in DAYS:
        raise HTTPException(400, "Invalid day")
    cid = u["college_id"]
    mid = f"{cid}_{b.day}"
    db.menus.replace_one({"_id": mid}, {"_id": mid, "college_id": cid, "day": b.day, **b.model_dump(exclude={"day"}), "updated_by": u["name"]}, upsert=True)
    return {"ok": True}


@app.post("/api/mess/feedback")
def feedback(b: FeedbackIn, u=Depends(require("student"))):
    if not 1 <= b.rating <= 5 or b.meal not in ("breakfast", "lunch", "snacks", "dinner"):
        raise HTTPException(400, "Choose a meal and a rating from 1 to 5")
    day = TS.today_str()
    if db.feedback.find_one({"student_id": u["_id"], "date": day, "meal": b.meal}):
        raise HTTPException(400, f"You already rated today's {b.meal}")
    db.feedback.insert_one({
        "_id": new_id("F"), "college_id": u["college_id"], "student_id": u["_id"], "student_name": u["name"],
        "date": day, "meal": b.meal, "rating": b.rating, "remarks": b.remarks.strip(), "response": "", "created_at": now_iso(),
    })
    return {"ok": True}


@app.get("/api/mess/feedback/summary")
def fb_summary(u=Depends(require(*STAFF))):
    items = list(db.feedback.find({"college_id": u["college_id"]}).sort("created_at", -1)); per = {}
    for f in items:
        per.setdefault(f["meal"], []).append(f["rating"])
    words = ["cold", "oil", "oily", "salt", "raw", "late", "dirty", "spicy", "tasteless", "less", "hair", "stale", "bad"]
    issues = {w: sum(w in f["remarks"].lower() for f in items) for w in words}
    avg = {m: round(sum(v) / len(v), 1) for m, v in per.items()}
    return {"averages": avg, "count": len(items), "issues": sorted([(k, v) for k, v in issues.items() if v], key=lambda x: -x[1])[:5],
            "recent": items[:10], "ai_summary": ai.summarize_feedback(items, avg)}


@app.post("/api/mess/feedback/{fid}/respond")
def fb_respond(fid: str, b: TextIn, u=Depends(require(*STAFF))):
    f = get_or_404("feedback", fid, college_id=u["college_id"])
    db.feedback.update_one({"_id": fid}, {"$set": {"response": b.text}})
    notify(f["student_id"], "Warden replied to your feedback", b.text, "info", college_id=u["college_id"])
    return {"ok": True}


@app.get("/api/mess/attendance/me")
def my_att(u=Depends(require("student"))):
    day = TS.today_str()
    cid = u["college_id"]
    recs = list(db.mess_attendance.find({"student_id": u["_id"]}).sort("time", -1).limit(30))
    today_recs = [r for r in recs if r.get("date") == day and MB._att_status(r) == "PRESENT"]
    bill = MB.recalculate_student_month_bill(cid, u, MB.current_month(), persist=True)
    return {
        "percent": ai.attendance_pct(u["_id"]),
        "today": day,
        "today_records": today_recs,
        "records": recs,
        "bill": bill,
    }


@app.post("/api/mess/attendance")
def mark_att(b: AttIn, u=Depends(require(*STAFF))):
    cid = u["college_id"]
    s = db.users.find_one({"college_id": cid, "student_id": b.roll.strip().upper(), "role": "student"})
    if not s:
        raise HTTPException(404, "No student with this Roll No in your college")
    if b.meal not in ("breakfast", "lunch", "snacks", "dinner"):
        raise HTTPException(400, "Invalid meal")
    day = run(MB.validate_date, b.date)
    st = (b.status or "PRESENT").strip().upper()
    if st not in ("PRESENT", "ABSENT"):
        raise HTTPException(400, "Status must be PRESENT or ABSENT")
    existing = db.mess_attendance.find_one({"student_id": s["_id"], "date": day, "meal": b.meal})
    if existing:
        if MB._att_status(existing) == st:
            raise HTTPException(400, f"{s['name']} is already marked {st} for {b.meal} ({day})")
        db.mess_attendance.update_one(
            {"_id": existing["_id"]},
            {"$set": {"status": st, "updated_at": now_iso(), "updated_by": u["name"]}},
        )
    else:
        db.mess_attendance.insert_one({
            "_id": new_id("MA"), "college_id": cid, "student_id": s["_id"], "roll": s["student_id"],
            "name": s["name"], "date": day, "month": day[:7], "meal": b.meal, "status": st,
            "time": now_iso(), "recorded_by": u["name"], "via": "Manual",
        })
    bill = MB.recalculate_student_month_bill(cid, s, day[:7], persist=True)
    if day[:7] < MB.current_month():
        MB.recalculate_student_month_bill(cid, s, MB.current_month(), persist=True)
    return {"ok": True, "name": s["name"], "status": st, "date": day, "bill": bill}


@app.get("/api/mess/attendance/today")
def att_today(u=Depends(require(*STAFF))):
    return list(db.mess_attendance.find({"college_id": u["college_id"], "date": TS.today_str()}).sort("time", -1))


# ---------------- Dynamic 60s Student QR (Gate + Mess) ----------------
QR_TTL_SECONDS = 60


def _ensure_qr_identity(u: dict) -> str:
    qrid = u.get("qr_identity")
    if not qrid:
        qrid = "QRI-" + secrets.token_hex(6).upper()
        db.users.update_one({"_id": u["_id"]}, {"$set": {"qr_identity": qrid}})
        u["qr_identity"] = qrid
    return qrid


def _qr_svg(payload: str) -> str:
    qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=10, border=4)
    qr.add_data(payload)
    qr.make(fit=True)
    img = qr.make_image(image_factory=qsvg.SvgPathImage)
    buf = io.BytesIO()
    img.save(buf)
    svg = buf.getvalue().decode("utf-8")
    if svg.startswith("<?xml"):
        svg = svg.split("?>", 1)[1].lstrip()
    # Add crisp edge rendering and solid white background for reliable screen/photo scanning
    svg = svg.replace("<svg ", '<svg shape-rendering="crispEdges" ', 1)
    if "fill=" not in svg.split("<path", 1)[-1]:
        svg = svg.replace("<path ", '<path fill="#000000" ', 1)
    idx = svg.find(">")
    if idx != -1:
        svg = svg[: idx + 1] + '<rect width="100%" height="100%" fill="#ffffff"/>' + svg[idx + 1 :]
    return svg


def _staff_subtype(u: dict) -> str:
    return (u.get("staff_type") or ("Warden" if u.get("role") == "warden" else "")).strip().lower()


def _require_gate_scanner(u=Depends(require(*STAFF))):
    if u.get("role") == "warden" and _staff_subtype(u) not in ("watchman", "warden"):
        raise HTTPException(403, "Only Watchman, Warden, or Admin can use the Gate QR Scanner")
    return u


def _require_mess_scanner(u=Depends(require(*STAFF))):
    if u.get("role") == "warden" and _staff_subtype(u) not in ("mess incharge", "warden"):
        raise HTTPException(403, "Only Mess Incharge, Warden, or Admin can use the Mess QR Scanner")
    return u


def _require_mess_admin(u=Depends(require(*STAFF))):
    if u.get("role") == "warden" and _staff_subtype(u) != "mess incharge":
        raise HTTPException(403, "Only authorized Mess Incharge or College Admin can manage mess billing & payments")
    return u


def _validate_qr_token(raw_token: str, scanner: dict):
    raw = (raw_token or "").strip()
    if raw.lower().startswith("upi://"):
        raise HTTPException(400, "That is a UPI Payment QR code. Please scan the Student's Digital QR from Profile → My QR Code.")
    m = re.search(r"HNQR1\.[A-Za-z0-9_-]+", raw)
    tok = m.group(0) if m else raw
    if not tok or not tok.startswith("HNQR1."):
        print(f"[QR SCAN] Invalid format by {scanner.get('email')}: raw={raw[:40]!r}")
        raise HTTPException(400, "Invalid QR Code. Please scan a valid HostelNexa student QR (Profile → My QR Code).")
    rec = db.qr_tokens.find_one({"token": tok})
    if not rec:
        print(f"[QR SCAN] Token not found in DB ({dbm.DB_MODE}) by {scanner.get('email')}: tok={tok}")
        raise HTTPException(404, "Invalid QR Code. Token not recognized on this server — ensure Student & Scanner use the same site URL and refresh Student's My QR Code.")
    if rec.get("college_id") != scanner.get("college_id"):
        print(f"[QR SCAN] College mismatch: token={rec.get('college_id')} scanner={scanner.get('college_id')}")
        raise HTTPException(403, "Access denied: QR code belongs to another college")
    if rec.get("revoked") or _time.time() > float(rec.get("expires_at", 0)):
        print(f"[QR SCAN] Expired/revoked: tok={tok} revoked={rec.get('revoked')}")
        raise HTTPException(400, "QR Code Expired. Please refresh your QR Code.")
    stu = db.users.find_one({"_id": rec.get("student_id"), "role": "student"})
    if not stu or stu.get("college_id") != scanner.get("college_id"):
        raise HTTPException(404, "Student account not found for this QR Code")
    if stu.get("qr_identity") != rec.get("qr_identity"):
        raise HTTPException(400, "QR Code Expired. Please refresh your QR Code.")
    return rec, stu


@app.post("/api/qr/token")
def issue_qr_token(u=Depends(require("student"))):
    qrid = _ensure_qr_identity(u)
    now_ts = _time.time()
    # Revoke any previously active tokens for this student so old QRs cannot be reused
    db.qr_tokens.update_many(
        {"student_id": u["_id"], "revoked": False},
        {"$set": {"revoked": True, "revoked_at": now_iso()}},
    )
    token = "HNQR1." + secrets.token_urlsafe(24)
    exp_ts = now_ts + QR_TTL_SECONDS
    doc = {
        "_id": new_id("QRT"),
        "token": token,
        "student_id": u["_id"],
        "qr_identity": qrid,
        "college_id": u["college_id"],
        "issued_at": now_ts,
        "expires_at": exp_ts,
        "issued_iso": now_iso(),
        "revoked": False,
        "gate_used": False,
        "mess_meals": [],
    }
    db.qr_tokens.insert_one(doc)
    campus_status = u.get("campus_status") or ("OUTSIDE" if db.leaves.find_one({"student_id": u["_id"], "status": {"$in": ["OUT", "OVERDUE"]}}) else "INSIDE")
    return {
        "token": token,
        "qr_svg": _qr_svg(token),
        "expires_in": QR_TTL_SECONDS,
        "issued_at": now_ts,
        "expires_at": exp_ts,
        "student_name": u["name"],
        "roll": u.get("student_id") or "",
        "campus_status": campus_status,
    }


@app.post("/api/gate/qr-scan")
def gate_qr_scan(b: QrScanIn, u=Depends(_require_gate_scanner)):
    rec, stu = _validate_qr_token(b.token, u)
    if rec.get("gate_used"):
        raise HTTPException(400, "Gate transaction already recorded for this QR Code. Wait for next refresh.")
    cid = u["college_id"]
    sid = stu["_id"]

    active_out = db.leaves.find_one({"college_id": cid, "student_id": sid, "status": {"$in": ["OUT", "OVERDUE"]}}, sort=[("exit_time", -1)])
    approved_leave = db.leaves.find_one({"college_id": cid, "student_id": sid, "status": "APPROVED"}, sort=[("from_dt", 1)])

    if active_out:
        run(agent.mark_return, active_out, u)
        action = "RETURN"
        campus_status = "INSIDE"
        leave_id = active_out["_id"]
        updated_leave = db.leaves.find_one({"_id": leave_id}) or active_out
        outpass_status = updated_leave.get("status", "RETURNED")
        event_time = updated_leave.get("return_time") or now_iso()
    elif approved_leave:
        if TS.now_ist() > datetime.fromisoformat(approved_leave["to_dt"]):
            raise HTTPException(400, "Outpass has expired (expected return time has already passed).")
        run(agent.mark_exit, approved_leave, u, True)
        action = "EXIT"
        campus_status = "OUTSIDE"
        leave_id = approved_leave["_id"]
        updated_leave = db.leaves.find_one({"_id": leave_id}) or approved_leave
        outpass_status = updated_leave.get("status", "OUT")
        event_time = updated_leave.get("exit_time") or now_iso()
    else:
        raise HTTPException(400, "No approved and valid outpass found for gate exit. Apply for an outpass and get approval first.")

    db.users.update_one(
        {"_id": sid},
        {"$set": {"campus_status": campus_status, "last_gate_action": action, "last_gate_time": event_time}},
    )
    db.qr_tokens.update_one({"_id": rec["_id"]}, {"$set": {"gate_used": True, "gate_action": action, "gate_time": event_time}})
    return {
        "ok": True,
        "action": action,
        "outpass_status": outpass_status,
        "campus_status": campus_status,
        "student_name": stu["name"],
        "roll": stu.get("student_id") or "",
        "block": stu.get("block") or "",
        "room": stu.get("room") or "",
        "leave_id": leave_id,
        "time": event_time,
        "message": f"{action} recorded for {stu['name']} (Outpass {outpass_status})",
    }


@app.post("/api/mess/qr-scan")
def mess_qr_scan(b: MessQrScanIn, u=Depends(_require_mess_scanner)):
    meal = (b.meal or "").strip().lower()
    if meal not in ("breakfast", "lunch", "snacks", "dinner"):
        raise HTTPException(400, "Please select a valid meal (breakfast, lunch, snacks, or dinner)")
    rec, stu = _validate_qr_token(b.token, u)
    cid = u["college_id"]
    day = TS.today_str()
    existing_today = list(db.mess_attendance.find({"student_id": stu["_id"], "date": day}))
    if any(MB._att_status(r) == "PRESENT" for r in existing_today):
        raise HTTPException(400, "Your attendance has already been recorded for today.")

    when_iso = now_iso()
    db.mess_attendance.insert_one({
        "_id": new_id("MA"),
        "college_id": cid,
        "student_id": stu["_id"],
        "roll": stu.get("student_id") or "",
        "name": stu["name"],
        "date": day,
        "month": day[:7],
        "meal": meal,
        "status": "PRESENT",
        "time": when_iso,
        "recorded_by": u["name"],
        "via": "QR",
    })
    db.qr_tokens.update_one({"_id": rec["_id"]}, {"$addToSet": {"mess_meals": meal}})
    bill = MB.recalculate_student_month_bill(cid, stu, day[:7], persist=True)
    return {
        "ok": True,
        "student_name": stu["name"],
        "roll": stu.get("student_id") or "",
        "block": stu.get("block") or "",
        "room": stu.get("room") or "",
        "meal": meal,
        "date": day,
        "time": when_iso,
        "bill": bill,
        "message": f"{stu['name']} marked present for {meal} ({day}) · Monthly Bill ₹{bill['total_mess_fee']:.0f}",
    }


# ---------------- Smart Mess Fee Management ----------------
@app.get("/api/mess/student/overview")
def mess_student_overview(month: str = "", u=Depends(require("student"))):
    return run(MB.student_mess_overview, u["college_id"], u, month)


@app.post("/api/mess/payments")
def mess_student_submit_payment(b: MessPaymentSubmitIn, u=Depends(require("student"))):
    return run(MB.submit_mess_payment, u["college_id"], u, b.model_dump())


@app.get("/api/mess/payments/my")
def mess_student_my_payments(u=Depends(require("student"))):
    return sorted(
        list(db.mess_payments.find({"college_id": u["college_id"], "student_id": u["_id"]})),
        key=lambda x: x.get("payment_date") or "",
        reverse=True,
    )


@app.get("/api/mess/settings")
def mess_get_settings(u=Depends(_require_mess_admin)):
    return MB.get_mess_settings(u["college_id"])


@app.put("/api/mess/settings")
def mess_put_settings(b: MessSettingsIn, u=Depends(_require_mess_admin)):
    return run(MB.save_mess_settings, u["college_id"], b.model_dump(), u)


@app.get("/api/mess/billing/dashboard")
def mess_billing_dashboard(month: str = "", u=Depends(_require_mess_admin)):
    return run(MB.get_college_billing_dashboard, u["college_id"], month)


@app.get("/api/mess/billing/student/{student_id}")
def mess_billing_student_detail(student_id: str, month: str = "", u=Depends(_require_mess_admin)):
    return run(MB.get_student_detail_for_staff, u["college_id"], student_id, month)


@app.post("/api/mess/attendance/daily")
def mess_daily_attendance(b: DailyAttIn, u=Depends(_require_mess_admin)):
    cid = u["college_id"]
    stu = None
    if b.student_id.strip():
        stu = db.users.find_one({"_id": b.student_id.strip(), "college_id": cid, "role": "student"})
    elif b.roll.strip():
        stu = db.users.find_one({"college_id": cid, "student_id": b.roll.strip().upper(), "role": "student"})
    if not stu:
        raise HTTPException(404, "Student not found in your college")
    return run(MB.record_daily_attendance, cid, stu, b.date, b.status, u, b.meal, "Daily", b.reason)


@app.get("/api/mess/payments")
def mess_list_payments(status: str = "", month: str = "", u=Depends(_require_mess_admin)):
    return MB.list_college_payments(u["college_id"], status, month)


@app.post("/api/mess/payments/{pid}/verify")
def mess_verify_payment(pid: str, b: MessPaymentVerifyIn, u=Depends(_require_mess_admin)):
    try:
        return MB.verify_or_reject_payment(u["college_id"], pid, u, b.approve, b.reason, b.verified_amount)
    except PermissionError as e:
        raise HTTPException(403, str(e))
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.get("/api/mess/reports")
def mess_reports(u=Depends(_require_mess_admin)):
    return MB.list_monthly_reports(u["college_id"])


@app.get("/api/mess/reports/csv")
def mess_reports_csv(month: str = "", u=Depends(_require_mess_admin)):
    fname, content = run(MB.build_monthly_csv, u["college_id"], month)
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


# ---------------- announcements / notifications ----------------
@app.post("/api/announcements")
def post_ann(b: AnnIn, u=Depends(require(*STAFF))):
    cid = u["college_id"]
    a = {"_id": new_id("A"), "college_id": cid, **b.model_dump(), "created_by": u["name"], "created_at": now_iso(), "acks": []}
    db.announcements.insert_one(a)
    for s in db.users.find({"college_id": cid, "role": "student"}):
        if b.audience == "all" or b.audience == s.get("block"):
            notify(s["_id"], ("Meeting: " if b.kind == "meeting" else "Notice: ") + b.title, b.content[:120], "info", college_id=cid)
            if s.get("email") and not s["email"].endswith(".hostelnexa.local"):
                send_email(s["email"], b.title, b.content, college_id=cid)
    return a


@app.get("/api/announcements")
def list_ann(u=Depends(current_user)):
    q = {"college_id": u["college_id"]}
    if u["role"] not in STAFF:
        q["audience"] = {"$in": ["all", u.get("block", "all")]}
    return list(db.announcements.find(q).sort("created_at", -1).limit(30))


@app.post("/api/announcements/{aid}/ack")
def ack(aid: str, u=Depends(current_user)):
    get_or_404("announcements", aid, college_id=u["college_id"])
    db.announcements.update_one({"_id": aid}, {"$addToSet": {"acks": u["name"]}})
    return {"ok": True}


@app.put("/api/announcements/{aid}")
def edit_ann(aid: str, b: AnnIn, u=Depends(require(*STAFF))):
    a = get_or_404("announcements", aid, college_id=u["college_id"])
    if not b.title.strip() or not b.content.strip():
        raise HTTPException(400, "Title and content are required")
    a.update({
        **b.model_dump(),
        "title": b.title.strip(),
        "content": b.content.strip(),
        "updated_by": u["name"],
        "updated_at": now_iso(),
    })
    db.announcements.replace_one({"_id": aid}, a)
    return a


@app.delete("/api/announcements/{aid}")
def delete_ann(aid: str, u=Depends(require(*STAFF))):
    get_or_404("announcements", aid, college_id=u["college_id"])
    db.announcements.delete_one({"_id": aid})
    return {"ok": True}


@app.get("/api/notifications")
def notifs(u=Depends(current_user)):
    return list(db.notifications.find({"user_id": u["_id"]}).sort("created_at", -1).limit(40))


@app.post("/api/notifications/read-all")
def read_all(u=Depends(current_user)):
    db.notifications.update_many({"user_id": u["_id"]}, {"$set": {"read": True}})
    return {"ok": True}


# ---------------- SOS / info ----------------
@app.post("/api/sos")
def sos(b: SosIn, u=Depends(require("student"))):
    cid = u["college_id"]
    s = {
        "_id": new_id("SOS"), "college_id": cid, "student_id": u["_id"], "student_name": u["name"],
        "roll": u.get("student_id"), "block": u.get("block"), "room": u.get("room"),
        "phone": u.get("phone"), "type": b.type, "details": b.details, "status": "Open", "created_at": now_iso(),
    }
    db.sos.insert_one(s)
    for r in ("warden", "admin"):
        notify_role(r, f"SOS: {b.type}", f"{u['name']} - {u.get('block','')} {u.get('room','')}. {b.details}", "alert", college_id=cid)
    return s


@app.get("/api/sos")
def list_sos(u=Depends(require(*STAFF))):
    return list(db.sos.find({"college_id": u["college_id"]}).sort("created_at", -1).limit(30))


@app.post("/api/sos/{sid}/resolve")
def resolve_sos(sid: str, u=Depends(require(*STAFF))):
    get_or_404("sos", sid, college_id=u["college_id"])
    db.sos.update_one({"_id": sid}, {"$set": {"status": "Resolved", "resolved_by": u["name"]}})
    return {"ok": True}


@app.get("/api/info")
def info(u=Depends(current_user)):
    return list(db.knowledge.find({"college_id": u["college_id"]}))


@app.post("/api/info")
def add_info(b: InfoIn, u=Depends(require(*STAFF))):
    if not b.title.strip() or not b.text.strip():
        raise HTTPException(400, "Title and details are required")
    doc = {"_id": new_id("K"), "college_id": u["college_id"], "title": b.title.strip(), "text": b.text.strip()}
    db.knowledge.insert_one(doc)
    return doc


@app.put("/api/info/{kid}")
def edit_info(kid: str, b: InfoIn, u=Depends(require(*ADMIN))):
    doc = get_or_404("knowledge", kid, college_id=u["college_id"])
    if not b.title.strip() or not b.text.strip():
        raise HTTPException(400, "Title and details are required")
    doc.update({"title": b.title.strip(), "text": b.text.strip(), "updated_by": u["name"], "updated_at": now_iso()})
    db.knowledge.replace_one({"_id": kid}, doc)
    return doc


@app.delete("/api/info/{kid}")
def delete_info(kid: str, u=Depends(require(*ADMIN))):
    get_or_404("knowledge", kid, college_id=u["college_id"])
    db.knowledge.delete_one({"_id": kid})
    return {"ok": True}


# ---------------- AI ----------------
@app.get("/api/ai/assistant")
def get_assistant(u=Depends(current_user)):
    return ai.get_assistant_profile(u)


@app.post("/api/ai/chat")
def chat(b: ChatIn, u=Depends(current_user)):
    if not b.message.strip():
        raise HTTPException(400, "Please enter a message")
    return ai.answer(u, b.message.strip(), b.history)


@app.post("/api/ai/public-chat")
def public_chat(b: PublicChatIn):
    if not b.message.strip():
        raise HTTPException(400, "Please enter a message")
    return ai.answer_public(b.message.strip(), b.history, b.tab)


@app.post("/api/ai/complaint-analyze")
def analyze(b: TextIn, u=Depends(current_user)):
    return ai.classify_complaint(b.text)


@app.post("/api/ai/draft")
def draft(b: DraftIn, u=Depends(require(*STAFF))):
    return {
        "text": ai.draft_announcement(
            b.text,
            kind=b.kind,
            title=b.title,
            date=b.date,
            time=b.time,
            venue=b.venue,
            audience=b.audience,
        )
    }


@app.post("/api/ai/parse-leave")
def parse_leave(b: TextIn, u=Depends(require("student"))):
    if len(b.text.strip()) < 6:
        raise HTTPException(400, "Tell the AI where and when you want to go")
    return ai.parse_leave_text(b.text)


@app.post("/api/ai/leave-assist")
def leave_assist(b: LeaveAssistIn, u=Depends(require("student"))):
    s = agent.settings(u.get("college_id"))
    return ai.assist_leave_application(u, b.model_dump(), max_days=s.get("max_days", 7))


@app.post("/api/agent/leave-workflow")
def leave_workflow(b: LeaveIn, request: Request, u=Depends(require("student"))):
    l = run(agent.start_leave_workflow, u, b.model_dump(), str(request.base_url))
    return {"leave_id": l["_id"], "status": l["status"], "steps": l["agent_log"]}


# ---------------- admin users / settings ----------------
@app.get("/api/admin/users")
def users(u=Depends(require(*STAFF))):
    return [public(x) for x in db.users.find({"college_id": u["college_id"]}).sort("created_at", -1)]


@app.get("/api/admin/settings")
def get_settings(u=Depends(require(*STAFF))):
    return agent.settings(u["college_id"])


@app.put("/api/admin/settings")
def put_settings(b: SettingsIn, u=Depends(require(*STAFF))):
    cid = u["college_id"]
    sid = f"main_{cid}"
    db.settings.replace_one({"_id": sid}, {"_id": sid, "college_id": cid, **b.model_dump()}, upsert=True)
    return agent.settings(cid)


@app.delete("/api/admin/settings")
def reset_settings(u=Depends(require(*ADMIN))):
    cid = u["college_id"]
    db.settings.delete_one({"_id": f"main_{cid}"})
    return agent.settings(cid)


# ---------------- frontend (served from ../frontend) ----------------
FRONT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "frontend")
if os.path.isdir(FRONT):
    app.mount("/", StaticFiles(directory=FRONT, html=True), name="frontend")
