"""Smart Mess Attendance, Automatic Billing, Payment & Reporting Engine."""
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP, InvalidOperation
import io
import re
from urllib.parse import quote
import qrcode
import qrcode.image.svg as qsvg

from db import db, new_id
from notify import notify, now_iso
import time_sync as TS

DEFAULT_DAILY_FEE = Decimal("110.00")
DEFAULT_QR_URL = "/mess-payment-qr.jpg"
DEFAULT_PAYEE_NAME = "Union Bank - 1800 (Mess Account)"
MEALS = ("breakfast", "lunch", "snacks", "dinner")
DEFAULT_INSTRUCTIONS = (
    "Scan the Mess Incharge UPI QR code using any UPI app (GPay, PhonePe, Paytm), "
    "complete the transfer, and submit your UPI Transaction ID / UTR below for verification."
)


def _dec(val, default="0.00") -> Decimal:
    if val is None or val == "":
        return Decimal(default)
    try:
        return Decimal(str(val)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError):
        return Decimal(default)


def _money(val) -> float:
    return float(_dec(val))


def current_month() -> str:
    return TS.current_month_str()


def current_day() -> str:
    return TS.today_str()


def validate_month(month: str | None) -> str:
    m = (month or "").strip()
    if not m:
        return current_month()
    if not re.fullmatch(r"20\d{2}-(0[1-9]|1[0-2])", m):
        raise ValueError("Billing month must be in YYYY-MM format")
    return m


def validate_date(day: str | None) -> str:
    d = (day or "").strip()
    if not d:
        return current_day()
    try:
        parsed = datetime.strptime(d, "%Y-%m-%d")
    except ValueError:
        raise ValueError("Attendance date must be in YYYY-MM-DD format")
    if parsed.date() > TS.now_ist().date():
        raise ValueError("Attendance date cannot be in the future")
    return d


def _validate_data_image(raw: str | None, max_len: int = 2_200_000) -> str:
    val = (raw or "").strip()
    if not val:
        return ""
    if len(val) > max_len:
        raise ValueError("Uploaded image is too large (max ~1.5 MB)")
    if not re.match(r"^data:image/(png|jpeg|jpg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$", val, re.I):
        raise ValueError("Invalid image format. Upload PNG, JPG, or WEBP.")
    return val


def _upi_qr_svg(upi_id: str, payee_name: str, amount: Decimal | None = None, note: str = "HostelNexa Mess Fee") -> str:
    upi = (upi_id or "").strip()
    if not upi:
        return ""
    params = f"pa={quote(upi)}&pn={quote((payee_name or 'Hostel Mess').strip())}&cu=INR&tn={quote(note[:60])}"
    if amount is not None and amount > Decimal("0.00"):
        params += f"&am={amount:.2f}"
    uri = f"upi://pay?{params}"
    qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=8, border=3)
    qr.add_data(uri)
    qr.make(fit=True)
    img = qr.make_image(image_factory=qsvg.SvgPathImage)
    buf = io.BytesIO()
    img.save(buf)
    svg = buf.getvalue().decode("utf-8")
    if svg.startswith("<?xml"):
        svg = svg.split("?>", 1)[1].lstrip()
    svg = svg.replace("<svg ", '<svg shape-rendering="crispEdges" ', 1)
    idx = svg.find(">")
    if idx != -1:
        svg = svg[: idx + 1] + '<rect width="100%" height="100%" fill="#ffffff"/>' + svg[idx + 1 :]
    return svg


def notify_mess_managers(cid: str, title: str, message: str, msg_type: str = "info"):
    for u in db.users.find({"college_id": cid}):
        role = u.get("role")
        stype = (u.get("staff_type") or "").strip().lower()
        if role == "admin" or (role == "warden" and stype == "mess incharge"):
            notify(u["_id"], title, message, msg_type, college_id=cid)


# ---------------- Mess Payment Settings ----------------
def get_mess_settings(cid: str) -> dict:
    sid = f"mess_{cid}"
    doc = db.mess_settings.find_one({"_id": sid}) or {}
    daily_fee = _dec(doc.get("daily_fee"), str(DEFAULT_DAILY_FEE))
    if daily_fee <= Decimal("0.00"):
        daily_fee = DEFAULT_DAILY_FEE
    return {
        "_id": sid,
        "college_id": cid,
        "upi_id": (doc.get("upi_id") or "").strip(),
        "payee_name": (doc.get("payee_name") or DEFAULT_PAYEE_NAME).strip(),
        "qr_image": doc.get("qr_image") or "",
        "default_qr_url": DEFAULT_QR_URL,
        "daily_fee": float(daily_fee),
        "partial_payments_enabled": bool(doc.get("partial_payments_enabled", True)),
        "payment_instructions": (doc.get("payment_instructions") or DEFAULT_INSTRUCTIONS).strip(),
        "updated_at": doc.get("updated_at") or "",
        "updated_by": doc.get("updated_by") or "",
    }


def save_mess_settings(cid: str, payload: dict, actor: dict) -> dict:
    cur = get_mess_settings(cid)
    upi_id = (payload.get("upi_id") or "").strip()
    if upi_id and not re.fullmatch(r"[A-Za-z0-9._-]{2,64}@[A-Za-z0-9]{2,32}", upi_id):
        raise ValueError("Enter a valid UPI ID (e.g., college.mess@okaxis)")
    payee_name = (payload.get("payee_name") or "").strip()
    if len(payee_name) > 80:
        raise ValueError("Payee name must be 80 characters or fewer")
    try:
        fee = _dec(payload.get("daily_fee", cur["daily_fee"]), str(DEFAULT_DAILY_FEE))
    except Exception:
        raise ValueError("Daily mess fee must be a valid number")
    if fee < Decimal("1.00") or fee > Decimal("10000.00"):
        raise ValueError("Daily mess fee must be between ₹1 and ₹10,000")

    qr_img_raw = payload.get("qr_image")
    if qr_img_raw is None:
        qr_image = cur["qr_image"]
    elif qr_img_raw == "":
        qr_image = ""
    else:
        qr_image = _validate_data_image(qr_img_raw)

    instructions = (payload.get("payment_instructions") or DEFAULT_INSTRUCTIONS).strip()[:600]
    partial_enabled = bool(payload.get("partial_payments_enabled", True))
    old_fee = _dec(cur["daily_fee"])

    sid = f"mess_{cid}"
    doc = {
        "_id": sid,
        "college_id": cid,
        "upi_id": upi_id,
        "payee_name": payee_name,
        "qr_image": qr_image,
        "daily_fee": float(fee),
        "partial_payments_enabled": partial_enabled,
        "payment_instructions": instructions or DEFAULT_INSTRUCTIONS,
        "updated_at": now_iso(),
        "updated_by": actor.get("name", ""),
    }
    db.mess_settings.replace_one({"_id": sid}, doc, upsert=True)

    if old_fee != fee:
        db.mess_audit.insert_one({
            "_id": new_id("MAUD"),
            "college_id": cid,
            "student_id": "",
            "month": current_month(),
            "date": current_day(),
            "action": "DAILY_FEE_UPDATED",
            "detail": f"Daily mess fee changed from ₹{old_fee} to ₹{fee}",
            "old_status": str(old_fee),
            "new_status": str(fee),
            "by_id": actor.get("_id", ""),
            "by_name": actor.get("name", ""),
            "created_at": now_iso(),
        })
        recalculate_college_month_bills(cid, current_month())

    return doc


def get_public_payment_settings(cid: str, amount: Decimal | None = None, note: str = "HostelNexa Mess Fee") -> dict:
    s = get_mess_settings(cid)
    upi_svg = _upi_qr_svg(s["upi_id"], s["payee_name"] or DEFAULT_PAYEE_NAME, amount=amount, note=note) if s["upi_id"] else ""
    return {
        "upi_id": s["upi_id"],
        "payee_name": s["payee_name"],
        "qr_image": s["qr_image"],
        "default_qr_url": DEFAULT_QR_URL,
        "upi_qr_svg": upi_svg,
        "daily_fee": s["daily_fee"],
        "partial_payments_enabled": s["partial_payments_enabled"],
        "payment_instructions": s["payment_instructions"],
        "configured": True,
    }


# ---------------- Attendance Summarization ----------------
def _att_status(rec: dict) -> str:
    st = (rec.get("status") or "PRESENT").strip().upper()
    return "ABSENT" if st == "ABSENT" else "PRESENT"


def summarize_student_month_attendance(cid: str, sid: str, month: str) -> dict:
    all_recs = [
        r for r in db.mess_attendance.find({"college_id": cid, "student_id": sid})
        if str(r.get("date") or "").startswith(month)
    ]
    by_date: dict[str, list[dict]] = {}
    meals_attended = 0
    for r in all_recs:
        d = r.get("date") or ""
        if not d:
            continue
        st = _att_status(r)
        if st == "PRESENT" and (r.get("meal") or "").lower() in MEALS:
            meals_attended += 1
        by_date.setdefault(d, []).append({
            "_id": r.get("_id"),
            "meal": (r.get("meal") or "daily").lower(),
            "status": st,
            "time": r.get("time") or "",
            "via": r.get("via") or "Manual",
            "recorded_by": r.get("recorded_by") or "",
            "updated_by": r.get("updated_by") or "",
        })

    present_dates = []
    absent_dates = []
    daily_breakdown = []
    for d in sorted(by_date.keys(), reverse=True):
        entries = sorted(by_date[d], key=lambda x: x.get("time") or "", reverse=True)
        day_status = "PRESENT" if any(e["status"] == "PRESENT" for e in entries) else "ABSENT"
        if day_status == "PRESENT":
            present_dates.append(d)
        else:
            absent_dates.append(d)
        daily_breakdown.append({
            "date": d,
            "status": day_status,
            "meals": [e["meal"] for e in entries if e["status"] == "PRESENT" and e["meal"] in MEALS],
            "entries": entries,
        })

    return {
        "month": month,
        "present_days": len(present_dates),
        "absent_days": len(absent_dates),
        "meals_attended": meals_attended,
        "present_dates": sorted(present_dates),
        "absent_dates": sorted(absent_dates),
        "daily_breakdown": daily_breakdown,
    }


def _verified_paid_by_month(cid: str, sid: str) -> tuple[dict[str, Decimal], dict[str, Decimal]]:
    """Return (verified_by_month, pending_verification_by_month)."""
    verified: dict[str, Decimal] = {}
    pending_verif: dict[str, Decimal] = {}
    for p in db.mess_payments.find({"college_id": cid, "student_id": sid}):
        vst = (p.get("verification_status") or "PENDING").upper()
        if vst == "VERIFIED":
            allocs = p.get("allocations")
            if isinstance(allocs, list) and allocs:
                for a in allocs:
                    m = a.get("month")
                    if m:
                        verified[m] = verified.get(m, Decimal("0.00")) + _dec(a.get("amount"))
            else:
                m = p.get("billing_month") or current_month()
                verified[m] = verified.get(m, Decimal("0.00")) + _dec(p.get("amount"))
        elif vst == "PENDING":
            m = p.get("billing_month") or current_month()
            pending_verif[m] = pending_verif.get(m, Decimal("0.00")) + _dec(p.get("amount"))
    return verified, pending_verif


def _student_known_months(cid: str, sid: str) -> list[str]:
    months = {current_month()}
    for r in db.mess_attendance.find({"college_id": cid, "student_id": sid}):
        d = r.get("date") or ""
        if len(d) >= 7:
            months.add(d[:7])
    for b in db.mess_bills.find({"college_id": cid, "student_id": sid}):
        if b.get("month"):
            months.add(b["month"])
    for p in db.mess_payments.find({"college_id": cid, "student_id": sid}):
        if p.get("billing_month"):
            months.add(p["billing_month"])
        for a in p.get("allocations") or []:
            if a.get("month"):
                months.add(a["month"])
    return sorted(months)


def _compute_single_month_core(
    cid: str,
    stu: dict,
    month: str,
    daily_fee_override: Decimal | None = None,
    paid_map: dict[str, Decimal] | None = None,
    pending_verif_map: dict[str, Decimal] | None = None,
) -> dict:
    sid = stu["_id"]
    att = summarize_student_month_attendance(cid, sid, month)
    bill_id = f"MB_{cid}_{sid}_{month}"
    existing = db.mess_bills.find_one({"_id": bill_id})
    cur_m = current_month()

    if daily_fee_override is not None:
        daily_fee = daily_fee_override
    elif month < cur_m and existing and existing.get("daily_fee"):
        daily_fee = _dec(existing.get("daily_fee"), str(DEFAULT_DAILY_FEE))
    else:
        daily_fee = _dec(get_mess_settings(cid)["daily_fee"], str(DEFAULT_DAILY_FEE))

    total_mess_fee = (Decimal(att["present_days"]) * daily_fee).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    if paid_map is None or pending_verif_map is None:
        paid_map, pending_verif_map = _verified_paid_by_month(cid, sid)

    amount_paid = paid_map.get(month, Decimal("0.00")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    month_pending = max(Decimal("0.00"), (total_mess_fee - amount_paid)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    advance_credit = max(Decimal("0.00"), (amount_paid - total_mess_fee)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    pending_verification = pending_verif_map.get(month, Decimal("0.00")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    return {
        "_id": bill_id,
        "college_id": cid,
        "student_id": sid,
        "roll": stu.get("student_id") or "",
        "student_name": stu.get("name") or "",
        "department": stu.get("branch") or "",
        "hostel": stu.get("hostel") or "",
        "block": stu.get("block") or "",
        "room": stu.get("room") or "",
        "month": month,
        "present_days": att["present_days"],
        "absent_days": att["absent_days"],
        "meals_attended": att["meals_attended"],
        "present_dates": att["present_dates"],
        "daily_fee": float(daily_fee),
        "total_mess_fee": float(total_mess_fee),
        "amount_paid": float(amount_paid),
        "month_pending": float(month_pending),
        "advance_credit": float(advance_credit),
        "pending_verification": float(pending_verification),
        "existing": existing,
    }


def _persist_bill_if_changed(doc: dict, existing: dict | None):
    keys = (
        "roll", "student_name", "department", "hostel", "block", "room",
        "present_days", "absent_days", "meals_attended", "present_dates",
        "daily_fee", "total_mess_fee", "amount_paid", "month_pending",
        "previous_dues", "previous_dues_breakdown", "pending_amount",
        "pending_verification", "status",
    )
    if existing and all(existing.get(k) == doc.get(k) for k in keys):
        return
    db.mess_bills.replace_one({"_id": doc["_id"]}, doc, upsert=True)


def recalculate_student_month_bill(cid: str, stu: dict, month: str | None = None, persist: bool = True) -> dict:
    m = validate_month(month)
    sid = stu["_id"]
    paid_map, pending_verif_map = _verified_paid_by_month(cid, sid)
    all_months = sorted(set(_student_known_months(cid, sid)) | {m})

    prev_dues = Decimal("0.00")
    prev_breakdown = []
    for pm in all_months:
        if pm >= m:
            continue
        pcore = _compute_single_month_core(cid, stu, pm, paid_map=paid_map, pending_verif_map=pending_verif_map)
        pm_pend = _dec(pcore["month_pending"])
        if pm_pend > Decimal("0.00"):
            prev_dues += pm_pend
            prev_breakdown.append({"month": pm, "pending": float(pm_pend)})

    core = _compute_single_month_core(cid, stu, m, paid_map=paid_map, pending_verif_map=pending_verif_map)
    existing = core.pop("existing")
    total_fee = _dec(core["total_mess_fee"])
    paid = _dec(core["amount_paid"])
    month_pending = _dec(core["month_pending"])
    overall_pending = (month_pending + prev_dues).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

    if overall_pending <= Decimal("0.00"):
        status = "PAID"
    elif paid > Decimal("0.00"):
        status = "PARTIAL"
    else:
        status = "PENDING"

    doc = {
        **core,
        "previous_dues": float(prev_dues.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)),
        "previous_dues_breakdown": prev_breakdown,
        "pending_amount": float(overall_pending),
        "status": status,
        "updated_at": existing.get("updated_at") if (existing and not persist) else now_iso(),
    }
    if persist:
        _persist_bill_if_changed(doc, existing)
    return doc


def recalculate_college_month_bills(cid: str, month: str | None = None) -> list[dict]:
    m = validate_month(month)
    students = list(db.users.find({"college_id": cid, "role": "student"}))
    bills = []
    for stu in students:
        bills.append(recalculate_student_month_bill(cid, stu, m, persist=True))
    return bills


# ---------------- Attendance Recording & Correction ----------------
def record_daily_attendance(
    cid: str,
    stu: dict,
    day: str,
    status: str,
    actor: dict,
    meal: str = "daily",
    via: str = "Daily",
    reason: str = "",
) -> dict:
    day = validate_date(day)
    st = (status or "").strip().upper()
    if st not in ("PRESENT", "ABSENT"):
        raise ValueError("Attendance status must be PRESENT or ABSENT")
    meal_clean = (meal or "daily").strip().lower()
    if meal_clean not in (*MEALS, "daily"):
        meal_clean = "daily"
    month = day[:7]

    existing = list(db.mess_attendance.find({"college_id": cid, "student_id": stu["_id"], "date": day}))
    old_status = "NOT MARKED"
    if existing:
        old_status = "PRESENT" if any(_att_status(r) == "PRESENT" for r in existing) else "ABSENT"

    old_bill = recalculate_student_month_bill(cid, stu, month, persist=False)
    when = now_iso()

    if existing:
        audit_entry = {
            "time": when,
            "by": actor.get("name", ""),
            "from": old_status,
            "to": st,
            "reason": reason.strip(),
        }
        for r in existing:
            db.mess_attendance.update_one(
                {"_id": r["_id"]},
                {
                    "$set": {
                        "status": st,
                        "month": month,
                        "updated_at": when,
                        "updated_by": actor.get("name", ""),
                    },
                    "$push": {"audit_history": audit_entry},
                },
            )
    else:
        db.mess_attendance.insert_one({
            "_id": new_id("MA"),
            "college_id": cid,
            "student_id": stu["_id"],
            "roll": stu.get("student_id") or "",
            "name": stu.get("name") or "",
            "date": day,
            "month": month,
            "meal": meal_clean,
            "status": st,
            "time": when,
            "recorded_by": actor.get("name", ""),
            "via": via,
        })

    new_bill = recalculate_student_month_bill(cid, stu, month, persist=True)
    if month < current_month():
        recalculate_student_month_bill(cid, stu, current_month(), persist=True)

    db.mess_audit.insert_one({
        "_id": new_id("MAUD"),
        "college_id": cid,
        "student_id": stu["_id"],
        "roll": stu.get("student_id") or "",
        "student_name": stu.get("name") or "",
        "month": month,
        "date": day,
        "action": "ATTENDANCE_UPDATED" if existing else "ATTENDANCE_RECORDED",
        "detail": reason.strip() or f"{stu.get('name')} attendance for {day}: {old_status} -> {st}",
        "old_status": old_status,
        "new_status": st,
        "old_bill": old_bill["total_mess_fee"],
        "new_bill": new_bill["total_mess_fee"],
        "by_id": actor.get("_id", ""),
        "by_name": actor.get("name", ""),
        "created_at": when,
    })
    return {"bill": new_bill, "old_status": old_status, "new_status": st, "date": day}


# ---------------- Student Dashboard Mess Payload ----------------
def student_mess_overview(cid: str, stu: dict, month: str | None = None) -> dict:
    m = validate_month(month)
    sid = stu["_id"]
    bill = recalculate_student_month_bill(cid, stu, m, persist=True)
    att = summarize_student_month_attendance(cid, sid, m)
    months = sorted(set(_student_known_months(cid, sid)) | {m}, reverse=True)

    history = []
    for hm in months:
        history.append(recalculate_student_month_bill(cid, stu, hm, persist=True))

    payments = sorted(
        list(db.mess_payments.find({"college_id": cid, "student_id": sid})),
        key=lambda x: x.get("payment_date") or "",
        reverse=True,
    )
    settings = get_public_payment_settings(
        cid,
        amount=_dec(bill["pending_amount"]),
        note=f"MessFee-{m}-{stu.get('student_id') or ''}",
    )

    return {
        "month": m,
        "available_months": months,
        "summary": {
            "current_month": m,
            "present_days": bill["present_days"],
            "absent_days": bill["absent_days"],
            "total_meals_attended": bill["meals_attended"],
            "daily_mess_charge": bill["daily_fee"],
            "total_monthly_mess_fee": bill["total_mess_fee"],
        },
        "bill": bill,
        "attendance": att,
        "billing_history": history,
        "payments": payments,
        "payment_settings": settings,
    }


# ---------------- Student Payment Submission & Staff Verification ----------------
def validate_upi_transaction_id(raw_tx: str) -> str:
    tx_id = re.sub(r"\s+", "", (raw_tx or "").strip().upper())
    if not re.fullmatch(r"(?:\d{12}|T\d{18,26}|(?:UTR|UPI|AXL|YBL|IBL|OK|SBI|HDFC|ICICI)[A-Z0-9]{9,24})", tx_id):
        raise ValueError("Invalid UPI Transaction ID / UTR. Enter the exact 12-digit numeric UTR (e.g. 435219876543) or PhonePe Transaction ID (T...) from your UPI receipt.")
    if tx_id in ("012345678901", "123456789012", "987654321098") or len(set(tx_id)) < 4:
        raise ValueError("Invalid or dummy UPI Transaction ID / UTR. Enter the real UTR from your payment app.")
    return tx_id


def submit_mess_payment(cid: str, stu: dict, payload: dict) -> dict:
    m = validate_month(payload.get("billing_month"))
    include_prev = bool(payload.get("include_previous_dues", True))
    tx_id = validate_upi_transaction_id(payload.get("transaction_id") or "")

    try:
        amt = _dec(payload.get("amount"))
    except Exception:
        raise ValueError("Enter a valid payment amount")
    if amt <= Decimal("0.00"):
        raise ValueError("Payment amount must be greater than ₹0")
    if amt > Decimal("100000.00"):
        raise ValueError("Payment amount cannot exceed ₹1,00,000 per transaction")

    # Prevent duplicate transaction IDs across pending or verified payments
    for p in db.mess_payments.find({"college_id": cid, "transaction_id": tx_id}):
        if (p.get("verification_status") or "").upper() in ("PENDING", "VERIFIED"):
            raise ValueError(f"Transaction ID {tx_id} has already been submitted or verified")

    bill = recalculate_student_month_bill(cid, stu, m, persist=True)
    month_due = _dec(bill["month_pending"])
    prev_due = _dec(bill["previous_dues"])
    max_due = (month_due + prev_due) if include_prev else month_due
    if not include_prev and month_due <= Decimal("0.00") and prev_due > Decimal("0.00"):
        max_due = prev_due
        include_prev = True

    settings = get_mess_settings(cid)
    if not settings["partial_payments_enabled"] and max_due > Decimal("0.00") and amt < max_due:
        raise ValueError(f"Partial payments are disabled. Please pay the full pending amount of ₹{max_due:.2f}")

    proof_img = _validate_data_image(payload.get("proof_image"))
    when = now_iso()
    pdoc = {
        "_id": new_id("MPAY"),
        "college_id": cid,
        "student_id": stu["_id"],
        "roll": stu.get("student_id") or "",
        "student_name": stu.get("name") or "",
        "department": stu.get("branch") or "",
        "hostel": stu.get("hostel") or "",
        "block": stu.get("block") or "",
        "room": stu.get("room") or "",
        "billing_month": m,
        "include_previous_dues": include_prev,
        "submitted_amount": float(amt),
        "amount": float(amt),
        "transaction_id": tx_id,
        "payment_method": (payload.get("payment_method") or "UPI QR").strip()[:40],
        "notes": (payload.get("notes") or "").strip()[:240],
        "proof_image": proof_img,
        "payment_date": when,
        "verification_status": "PENDING",
        "allocations": [],
        "verified_by": "",
        "verified_at": "",
        "rejection_reason": "",
    }
    db.mess_payments.insert_one(pdoc)
    notify_mess_managers(
        cid,
        "New Mess Fee Payment Submitted",
        f"{stu.get('name')} ({stu.get('student_id')}) submitted ₹{amt:.2f} (TXN: {tx_id}) for {m} — awaiting verification.",
        "info",
    )
    return pdoc


def verify_or_reject_payment(cid: str, pid: str, actor: dict, approve: bool, reason: str = "", verified_amount: float | None = None) -> dict:
    p = db.mess_payments.find_one({"_id": pid})
    if not p:
        raise ValueError("Payment record not found")
    if p.get("college_id") != cid:
        raise PermissionError("Access denied: payment belongs to another college")
    cur_st = (p.get("verification_status") or "PENDING").upper()
    if cur_st != "PENDING":
        raise ValueError(f"Payment is already {cur_st} and cannot be processed again")

    stu = db.users.find_one({"_id": p.get("student_id"), "college_id": cid, "role": "student"})
    if not stu:
        raise ValueError("Student record not found for this payment")

    when = now_iso()
    if approve:
        tx_id = (p.get("transaction_id") or "").strip().upper()
        for other in db.mess_payments.find({"college_id": cid, "transaction_id": tx_id}):
            if other["_id"] != pid and (other.get("verification_status") or "").upper() == "VERIFIED":
                raise ValueError(f"Duplicate transaction ID {tx_id} was already verified on another record")

        claimed_amt = _dec(p.get("submitted_amount", p.get("amount")))
        actual_amt = _dec(verified_amount) if verified_amount is not None else claimed_amt
        if actual_amt <= Decimal("0.00") or actual_amt > Decimal("100000.00"):
            raise ValueError("Verified bank amount must be between ₹1 and ₹1,00,000")
        amt_left = actual_amt
        target_m = p.get("billing_month") or current_month()
        allocations: list[dict] = []

        # Build ordered candidate months to settle oldest unpaid dues up to target_m if include_previous_dues,
        # always applying remaining verified amount cleanly to target_m if needed.
        known = sorted(set(_student_known_months(cid, stu["_id"])) | {target_m})
        candidate_months = [pm for pm in known if pm < target_m] if p.get("include_previous_dues", True) else []
        candidate_months.append(target_m)

        paid_map, pending_verif_map = _verified_paid_by_month(cid, stu["_id"])
        for cm in candidate_months:
            if amt_left <= Decimal("0.00"):
                break
            core = _compute_single_month_core(cid, stu, cm, paid_map=paid_map, pending_verif_map=pending_verif_map)
            cm_due = _dec(core["month_pending"])
            if cm_due <= Decimal("0.00"):
                continue
            apply_amt = min(amt_left, cm_due).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            if apply_amt > Decimal("0.00"):
                allocations.append({"month": cm, "amount": float(apply_amt)})
                amt_left = (amt_left - apply_amt).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)

        if amt_left > Decimal("0.00"):
            # Any leftover (e.g. if bill was adjusted downwards while payment was pending) stays credited to target_m
            merged = False
            for a in allocations:
                if a["month"] == target_m:
                    a["amount"] = float((_dec(a["amount"]) + amt_left).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
                    merged = True
                    break
            if not merged:
                allocations.append({"month": target_m, "amount": float(amt_left)})

        db.mess_payments.update_one(
            {"_id": pid},
            {"$set": {
                "verification_status": "VERIFIED",
                "submitted_amount": float(claimed_amt),
                "amount": float(actual_amt),
                "amount_adjusted": actual_amt != claimed_amt,
                "allocations": allocations,
                "verified_by": actor.get("name", ""),
                "verified_by_id": actor.get("_id", ""),
                "verified_at": when,
                "rejection_reason": "",
            }},
        )

        # Recalculate affected months + current month
        affected = sorted({a["month"] for a in allocations} | {target_m, current_month()})
        for am in affected:
            recalculate_student_month_bill(cid, stu, am, persist=True)

        adj_note = f" (adjusted from claimed ₹{claimed_amt:.2f})" if actual_amt != claimed_amt else ""
        db.mess_audit.insert_one({
            "_id": new_id("MAUD"),
            "college_id": cid,
            "student_id": stu["_id"],
            "roll": stu.get("student_id") or "",
            "student_name": stu.get("name") or "",
            "month": target_m,
            "date": current_day(),
            "action": "PAYMENT_VERIFIED",
            "detail": f"Verified ₹{actual_amt:.2f}{adj_note} (TXN: {tx_id})",
            "old_status": "PENDING",
            "new_status": "VERIFIED",
            "by_id": actor.get("_id", ""),
            "by_name": actor.get("name", ""),
            "created_at": when,
        })
        notify(
            stu["_id"],
            "Mess Fee Payment Verified",
            f"Your payment of ₹{float(actual_amt):.2f}{adj_note} (TXN: {tx_id}) has been verified.",
            "success",
            college_id=cid,
        )
    else:
        rej = (reason or "Transaction could not be verified").strip()[:240]
        db.mess_payments.update_one(
            {"_id": pid},
            {"$set": {
                "verification_status": "REJECTED",
                "verified_by": actor.get("name", ""),
                "verified_by_id": actor.get("_id", ""),
                "verified_at": when,
                "rejection_reason": rej,
            }},
        )
        db.mess_audit.insert_one({
            "_id": new_id("MAUD"),
            "college_id": cid,
            "student_id": stu["_id"],
            "roll": stu.get("student_id") or "",
            "student_name": stu.get("name") or "",
            "month": p.get("billing_month") or current_month(),
            "date": current_day(),
            "action": "PAYMENT_REJECTED",
            "detail": f"Rejected ₹{p.get('amount')} (TXN: {p.get('transaction_id')}): {rej}",
            "old_status": "PENDING",
            "new_status": "REJECTED",
            "by_id": actor.get("_id", ""),
            "by_name": actor.get("name", ""),
            "created_at": when,
        })
        notify(
            stu["_id"],
            "Mess Fee Payment Rejected",
            f"Payment ₹{float(p.get('amount', 0)):.2f} (TXN: {p.get('transaction_id')}) was rejected: {rej}",
            "alert",
            college_id=cid,
        )

    return db.mess_payments.find_one({"_id": pid})


# ---------------- Mess Incharge / Admin Dashboard & Reports ----------------
def get_college_billing_dashboard(cid: str, month: str | None = None) -> dict:
    m = validate_month(month)
    bills = recalculate_college_month_bills(cid, m)
    today = current_day()

    today_present_students = len({
        r.get("student_id")
        for r in db.mess_attendance.find({"college_id": cid, "date": today})
        if _att_status(r) == "PRESENT"
    })

    total_present_days = sum(b["present_days"] for b in bills)
    total_revenue = sum((_dec(b["total_mess_fee"]) for b in bills), Decimal("0.00"))
    total_collected = sum((_dec(b["amount_paid"]) for b in bills), Decimal("0.00"))
    month_pending_dues = sum((_dec(b["month_pending"]) for b in bills), Decimal("0.00"))
    total_pending_dues = sum((_dec(b["pending_amount"]) for b in bills), Decimal("0.00"))

    paid_count = sum(1 for b in bills if b["status"] == "PAID")
    partial_count = sum(1 for b in bills if b["status"] == "PARTIAL")
    pending_count = sum(1 for b in bills if b["status"] == "PENDING")

    all_pays = sorted(
        list(db.mess_payments.find({"college_id": cid})),
        key=lambda x: x.get("payment_date") or "",
        reverse=True,
    )
    pending_verif_count = sum(
        1 for p in all_pays
        if (p.get("verification_status") or "PENDING").upper() == "PENDING"
    )
    pays_by_stu: dict[str, list[dict]] = {}
    for p in all_pays:
        pays_by_stu.setdefault(p.get("student_id") or "", []).append(p)

    for b in bills:
        spays = pays_by_stu.get(b["student_id"], [])
        month_pays = [
            p for p in spays
            if p.get("billing_month") == m or any(a.get("month") == m for a in (p.get("allocations") or []))
        ]
        cand = month_pays or spays
        verified_cand = [p for p in cand if (p.get("verification_status") or "").upper() == "VERIFIED"]
        latest = verified_cand[0] if verified_cand else (cand[0] if cand else None)
        b["latest_transaction_id"] = latest.get("transaction_id", "") if latest else ""
        b["latest_payment_date"] = latest.get("payment_date", "") if latest else ""
        b["latest_payment_status"] = (latest.get("verification_status") or "").upper() if latest else ""
        b["latest_payment_amount"] = float(latest.get("amount", 0)) if latest else 0.0
        b["payment_count"] = len(month_pays)
        b["pending_verif_count"] = sum(
            1 for p in spays if (p.get("verification_status") or "PENDING").upper() == "PENDING"
        )

    months_set = {current_month(), m}
    for b in db.mess_bills.find({"college_id": cid}):
        if b.get("month"):
            months_set.add(b["month"])
    for r in db.mess_attendance.find({"college_id": cid}):
        d = r.get("date") or ""
        if len(d) >= 7:
            months_set.add(d[:7])

    hostels = sorted({b["hostel"] for b in bills if b.get("hostel")})
    blocks = sorted({b["block"] for b in bills if b.get("block")})
    rooms = sorted({b["room"] for b in bills if b.get("room")})
    departments = sorted({b["department"] for b in bills if b.get("department")})

    settings = get_mess_settings(cid)
    return {
        "month": m,
        "available_months": sorted(months_set, reverse=True),
        "daily_fee": settings["daily_fee"],
        "summary": {
            "total_students": len(bills),
            "present_today": today_present_students,
            "total_present_days": total_present_days,
            "total_revenue": float(total_revenue.quantize(Decimal("0.01"))),
            "total_collected": float(total_collected.quantize(Decimal("0.01"))),
            "month_pending_dues": float(month_pending_dues.quantize(Decimal("0.01"))),
            "total_pending_dues": float(total_pending_dues.quantize(Decimal("0.01"))),
            "paid_students": paid_count,
            "partial_students": partial_count,
            "pending_students": pending_count,
            "pending_verifications": pending_verif_count,
        },
        "filters": {
            "hostels": hostels,
            "blocks": blocks,
            "rooms": rooms,
            "departments": departments,
        },
        "bills": sorted(bills, key=lambda x: (x.get("roll") or "", x.get("student_name") or "")),
    }


def get_student_detail_for_staff(cid: str, student_id: str, month: str | None = None) -> dict:
    stu = db.users.find_one({"_id": student_id, "college_id": cid, "role": "student"})
    if not stu:
        raise ValueError("Student not found in your college")
    overview = student_mess_overview(cid, stu, month)
    audit = sorted(
        list(db.mess_audit.find({"college_id": cid, "student_id": stu["_id"]})),
        key=lambda x: x.get("created_at") or "",
        reverse=True,
    )[:30]
    return {
        "student": {k: v for k, v in stu.items() if k != "password_hash"},
        **overview,
        "audit": audit,
    }


def list_college_payments(cid: str, status: str = "", month: str = "") -> list[dict]:
    items = list(db.mess_payments.find({"college_id": cid}))
    st = (status or "").strip().upper()
    m = (month or "").strip()
    out = []
    for p in items:
        if st and (p.get("verification_status") or "PENDING").upper() != st:
            continue
        if m and p.get("billing_month") != m:
            continue
        out.append(p)
    return sorted(out, key=lambda x: x.get("payment_date") or "", reverse=True)


def list_monthly_reports(cid: str) -> list[dict]:
    months_set = {current_month()}
    for b in db.mess_bills.find({"college_id": cid}):
        if b.get("month"):
            months_set.add(b["month"])
    for r in db.mess_attendance.find({"college_id": cid}):
        d = r.get("date") or ""
        if len(d) >= 7:
            months_set.add(d[:7])

    rows = []
    for m in sorted(months_set, reverse=True):
        dash = get_college_billing_dashboard(cid, m)
        rows.append({"month": m, "daily_fee": dash["daily_fee"], **dash["summary"]})
    return rows


def build_monthly_csv(cid: str, month: str | None = None) -> tuple[str, str]:
    dash = get_college_billing_dashboard(cid, month)
    m = dash["month"]
    buf = io.StringIO()
    import csv
    w = csv.writer(buf)
    w.writerow([
        "Month", "Roll Number", "Student Name", "Department", "Hostel", "Block", "Room",
        "Present Days", "Absent Days", "Meals Attended", "Daily Fee (INR)",
        "Monthly Bill (INR)", "Previous Dues (INR)", "Amount Paid (INR)",
        "Month Pending (INR)", "Total Pending Due (INR)", "Payment Status",
    ])
    for b in dash["bills"]:
        w.writerow([
            m, b["roll"], b["student_name"], b["department"], b["hostel"], b["block"], b["room"],
            b["present_days"], b["absent_days"], b["meals_attended"], f"{b['daily_fee']:.2f}",
            f"{b['total_mess_fee']:.2f}", f"{b['previous_dues']:.2f}", f"{b['amount_paid']:.2f}",
            f"{b['month_pending']:.2f}", f"{b['pending_amount']:.2f}", b["status"],
        ])
    return f"mess_fee_report_{m}.csv", buf.getvalue()
