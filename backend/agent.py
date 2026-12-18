"""Agentic workflows. Every step is a named tool call written to the audit log."""
import ipaddress, os, time, threading, secrets, socket, html as _h
from urllib.parse import urlparse
from datetime import datetime, timedelta
from db import db, new_id, lookup_student_csv
from notify import notify, notify_role, send_email, send_sms, now_iso
from time_sync import now_ist

DEFAULTS = {"parent_required": True, "grace_minutes": 15, "max_days": 7, "reminder_minutes": 30, "auto_approve_hours": 0}
ACTIVE = ["PENDING_PARENT", "PENDING_WARDEN", "APPROVED", "OUT", "OVERDUE"]


def _local_ips():
    ips = {"127.0.0.1", "localhost"}
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None):
            ips.add(info[4][0])
    except Exception:
        pass
    return ips


def _is_stale_private_url(url: str) -> bool:
    try:
        host = urlparse(url).hostname or ""
        if not host or host in _local_ips():
            return False
        ip = ipaddress.ip_address(host)
        return ip.is_private and not ip.is_loopback
    except ValueError:
        return False


def public_base(base_url=None):
    pub = (os.getenv("PUBLIC_URL") or "").strip().rstrip("/")
    if pub and not _is_stale_private_url(pub):
        return pub
    req_base = (base_url or "").strip().rstrip("/")
    if req_base:
        return req_base
    return "http://localhost:8000"


def settings(college_id=None):
    s = (db.settings.find_one({"_id": f"main_{college_id}"}) if college_id else None) or db.settings.find_one({"_id": "main"}) or {}
    return {**DEFAULTS, **{k: v for k, v in s.items() if k not in ("_id", "college_id")}}


def log(leave, tool, detail):
    leave.setdefault("agent_log", []).append({"time": now_iso(), "tool": tool, "detail": detail})


def save(leave):
    db.leaves.replace_one({"_id": leave["_id"]}, leave)


def _st(v):
    return {"sent": "sent", "not_configured": "not set up on server", "no_address": "no address"}.get(v, v)


def _resolve_parent_contact(student):
    """Resolve parent contact, prioritizing live DB user record with student_profiles.csv fallback."""
    uid = student.get("student_id") if "destination" in student else student.get("_id")
    db_user = db.users.find_one({"_id": uid}) if uid else None
    ref = db_user or student
    csv_row = lookup_student_csv({
        "_id": uid,
        "college_id": ref.get("college_id") or student.get("college_id"),
        "student_id": ref.get("student_id") or student.get("roll"),
        "email": ref.get("email"),
    })
    return {
        "parent_name": ref.get("parent_name") or student.get("parent_name") or csv_row.get("parent_name"),
        "parent_email": (ref.get("parent_email") or student.get("parent_email") or csv_row.get("parent_email") or "").strip(),
        "parent_phone": (ref.get("parent_phone") or student.get("parent_phone") or csv_row.get("parent_phone") or "").strip(),
    }


def _notify_parent(leave, reminder=False):
    """Tool: send the outpass notification / approval link to the parent by email (and SMS if configured)."""
    contact = _resolve_parent_contact(leave)
    if contact["parent_email"]:
        leave["parent_email"] = contact["parent_email"]
    if contact["parent_phone"]:
        leave["parent_phone"] = contact["parent_phone"]
    if contact["parent_name"]:
        leave["parent_name"] = contact["parent_name"]
    name, link, e = leave["student_name"], leave.get("parent_link"), _h.escape
    frm, to = leave["from_dt"].replace("T", " "), leave["to_dt"].replace("T", " ")
    req_dt = (leave.get("created_at") or now_iso()).replace("T", " ")
    status_lbl = str(leave.get("status") or "PENDING_PARENT").replace("_", " ").title()
    roll_txt = f" ({leave.get('roll')})" if leave.get("roll") else ""
    subject = ("Reminder: " if reminder else "") + f"Hostel Outpass Application for {name}"
    text = (
        f"Dear {leave.get('parent_name') or 'Parent'},\n\n"
        f"{name}{roll_txt} has submitted a hostel outpass application.\n\n"
        f"Outpass ID: {leave['_id']}\n"
        f"Requested Date: {req_dt}\n"
        f"Destination: {leave['destination']}\n"
        f"Reason: {leave['reason']}\n"
        f"Leaves: {frm}\n"
        f"Expected Return: {to}\n"
        f"Application Status: {status_lbl}\n"
        + (f"\nOpen this link and tap Approve or Reject (no login needed):\n{link}\n" if link else "")
        + "\n- HostelNexa"
    )
    btn_html = (
        f'<p style="text-align:center;margin:26px 0"><a href="{link}" style="background:#0e9f84;color:#fff;padding:14px 28px;border-radius:10px;text-decoration:none;font-weight:bold">Open request: Approve / Reject</a></p>'
        f'<p style="color:#777;font-size:12px">No login needed. If the button does not work, open: {link}</p>'
        if link else ""
    )
    body = (
        f'<div style="font-family:Arial,sans-serif;max-width:500px;margin:auto;border:1px solid #dbeafe;border-radius:16px;overflow:hidden">'
        f'<div style="background:#08479E;color:#fff;padding:18px"><h2 style="margin:0">Hostel Outpass Application</h2></div><div style="padding:18px">'
        f'<p>Dear {e(leave.get("parent_name") or "Parent")},</p>'
        f'<p><b>{e(name)}</b>{e(roll_txt)} has submitted a hostel outpass application.</p>'
        f'<p><b>Outpass ID:</b> {e(leave["_id"])}<br>'
        f'<b>Requested Date:</b> {e(req_dt)}<br>'
        f'<b>Destination:</b> {e(leave["destination"])}<br>'
        f'<b>Reason:</b> {e(leave["reason"])}<br>'
        f'<b>Leaves:</b> {e(frm)}<br>'
        f'<b>Expected Return:</b> {e(to)}<br>'
        f'<b>Application Status:</b> {e(status_lbl)}</p>'
        f'{btn_html}</div></div>'
    )
    em = send_email(leave.get("parent_email"), subject, text, body, college_id=leave.get("college_id"))
    sms_msg = f"HostelNexa: {name} applied for outpass to {leave['destination']} ({frm} to {to}). Status: {status_lbl}." + (f" Approve/Reject: {link}" if link else "")
    sm = send_sms(leave.get("parent_phone"), sms_msg)
    leave["parent_notify"] = {"email": em, "sms": sm, "time": now_iso()}
    print(f"[PARENT NOTIFY] {name} -> email={em}, link={link}")
    return em, sm


def start_leave_workflow(student, d, base_url=None):
    cid = student.get("college_id")
    s = settings(cid)
    try:
        f, t = datetime.fromisoformat(d["from_dt"]), datetime.fromisoformat(d["to_dt"])
    except Exception:
        raise ValueError("Enter a valid leave start and return date/time")
    if not d.get("destination", "").strip() or not d.get("reason", "").strip():
        raise ValueError("Destination and reason are required")
    if t <= f:
        raise ValueError("Return time must be after the leave start time")
    if f < now_ist() - timedelta(minutes=30):
        raise ValueError("Leave start time cannot be in the past")
    if (t - f).days > s["max_days"]:
        raise ValueError(f"Leave cannot be longer than {s['max_days']} days. Contact the warden")
    for l in db.leaves.find({"student_id": student["_id"], "status": {"$in": ACTIVE}}):
        if f < datetime.fromisoformat(l["to_dt"]) and t > datetime.fromisoformat(l["from_dt"]):
            raise ValueError(f"You already have an active request ({l['_id']}) for these dates")
    doc_data = (d.get("supporting_doc") or "").strip()
    if doc_data and len(doc_data) > 2_200_000:
        raise ValueError("Supporting document must be under 1.5 MB")
    total_mins = max(0, int((t - f).total_seconds() // 60))
    d_days, rem_m = divmod(total_mins, 1440)
    d_hrs, d_mins = divmod(rem_m, 60)
    dur_parts = []
    if d_days:
        dur_parts.append(f"{d_days} Day{'s' if d_days != 1 else ''}")
    if d_hrs:
        dur_parts.append(f"{d_hrs} Hour{'s' if d_hrs != 1 else ''}")
    if d_mins and not d_days:
        dur_parts.append(f"{d_mins} Min{'s' if d_mins != 1 else ''}")
    duration_text = " ".join(dur_parts) if dur_parts else "0 Mins"

    contact = _resolve_parent_contact(student)
    pname, pemail, pphone = contact["parent_name"], contact["parent_email"], contact["parent_phone"]
    leave = {"_id": new_id("LV"), "college_id": cid, "student_id": student["_id"], "student_name": student["name"],
             "roll": student.get("student_id"), "block": student.get("block"), "room": student.get("room"),
             "department": student.get("branch") or "", "hostel": student.get("hostel") or "",
             "from_dt": d["from_dt"], "to_dt": d["to_dt"], "destination": d["destination"].strip(),
             "reason": d["reason"].strip(),
             "leave_type": (d.get("leave_type") or "Home Leave").strip(),
             "leave_category": (d.get("leave_category") or "Overnight Leave").strip(),
             "detailed_explanation": (d.get("detailed_explanation") or "").strip(),
             "contact_number": (d.get("contact_number") or student.get("phone") or "").strip(),
             "emergency_contact": (d.get("emergency_contact") or student.get("emergency_contact") or pphone or "").strip(),
             "supporting_doc": doc_data,
             "supporting_doc_name": (d.get("supporting_doc_name") or "").strip(),
             "duration_text": duration_text,
             "status": "", "parent_status": "NOT_REQUIRED", "warden_status": "PENDING",
             "pass_code": None, "parent_name": pname, "parent_email": pemail,
             "parent_phone": pphone, "parent_token": None, "parent_link": None,
             "exit_time": None, "return_time": None, "created_at": now_iso(), "agent_log": []}
    log(leave, "create_request", f"Request {leave['_id']} stored for {student['name']}")
    log(leave, "validate_rules", f"Dates valid, no overlap, within {s['max_days']} day limit")
    if s["parent_required"] and (pemail or pphone):
        leave["status"], leave["parent_status"] = "PENDING_PARENT", "PENDING"
        leave["parent_token"] = secrets.token_urlsafe(16)
        leave["parent_link"] = f"{public_base(base_url)}/parent.html?t={leave['parent_token']}"
        log(leave, "check_policy", "Parent approval required by hostel policy")
        log(leave, "read_parent_contact", f"Parent contact: {pname} | {pemail} | {pphone}")
        em, sm = _notify_parent(leave)
        log(leave, "send_parent_request", f"Approval link -> email: {_st(em)}; SMS: {_st(sm)}. Student can also share it on WhatsApp")
        log(leave, "wait_for_parent", f"Paused until parent taps Approve/Reject. Auto-reminder after {s['reminder_minutes']} min")
    else:
        leave["status"] = "PENDING_WARDEN"
        log(leave, "check_policy", "Parent approval skipped (not required or no parent contact)")
        if pemail:
            em, _ = _notify_parent(leave)
            log(leave, "notify_parent_email", f"Parent notified of outpass application -> email: {_st(em)}")
        _to_warden(leave)
    db.leaves.insert_one(leave)
    return leave


def _to_warden(leave):
    cid = leave.get("college_id")
    log(leave, "route_to_warden", "Request routed to warden for approval")
    notify_role("warden", "Leave request", f"{leave['student_name']} -> {leave['destination']}", "approval", college_id=cid)
    notify_role("admin", "Leave request", f"{leave['student_name']} -> {leave['destination']}", "approval", college_id=cid)


def _clean_record(uid, college_id=None):
    g = settings(college_id)["grace_minutes"]
    return not any(l.get("status") == "OVERDUE" or l.get("late_minutes", 0) > g for l in db.leaves.find({"student_id": uid}))


def parent_decision(leave, approve, note=""):
    if leave["status"] != "PENDING_PARENT":
        raise ValueError("This request is no longer waiting for parent approval")
    cid = leave.get("college_id")
    who = leave.get("parent_name") or "Parent"
    leave["parent_status"] = "APPROVED" if approve else "REJECTED"
    leave["parent_responded_at"] = now_iso(); leave["parent_note"] = note
    log(leave, "read_parent_response", f"{who} {'approved' if approve else 'rejected'} via link. {note}".strip())
    if not approve:
        leave["status"] = "REJECTED"
        notify(leave["student_id"], "Parent rejected", f"Request {leave['_id']} was rejected by your parent", "alert", college_id=cid)
        save(leave); return
    leave["status"] = "PENDING_WARDEN"; _to_warden(leave)
    notify(leave["student_id"], "Parent approved", "Your request is now with the warden", "success", college_id=cid)
    hrs = settings(cid)["auto_approve_hours"]
    short = (datetime.fromisoformat(leave["to_dt"]) - datetime.fromisoformat(leave["from_dt"])).total_seconds() <= hrs * 3600
    if hrs and short and _clean_record(leave["student_id"], cid):
        log(leave, "auto_approve_check", f"Leave is {hrs}h or shorter and student has a clean record: policy allows auto-approval")
        save(leave); warden_decision(leave, {"name": "AI Agent (auto)"}, True, "Auto-approved by hostel policy"); return
    save(leave)


def remind_parent(leave, auto=False, base_url=None):
    if leave["status"] != "PENDING_PARENT":
        raise ValueError("This request is not waiting for the parent")
    if leave.get("parent_token"):
        cur_link = leave.get("parent_link") or ""
        if not cur_link or _is_stale_private_url(cur_link) or base_url:
            leave["parent_link"] = f"{public_base(base_url)}/parent.html?t={leave['parent_token']}"
    cid = leave.get("college_id")
    em, sm = _notify_parent(leave, reminder=True); leave["reminder_sent"] = True
    log(leave, "send_reminder", f"{'Automatic' if auto else 'Manual'} reminder -> email: {_st(em)}; SMS: {_st(sm)}")
    notify(leave["student_id"], "Reminder sent to parent", f"Request {leave['_id']} is still waiting for your parent", "info", college_id=cid)
    if auto:
        notify_role("warden", "Parent has not responded", f"{leave['student_name']}: reminder sent to parent", "info", college_id=cid)
    save(leave)


def warden_decision(leave, warden, approve, note=""):
    if leave["status"] != "PENDING_WARDEN":
        raise ValueError("This request is not waiting for warden approval")
    cid = leave.get("college_id")
    leave["warden_status"] = "APPROVED" if approve else "REJECTED"
    leave["approved_by"] = warden["name"]; leave["decided_at"] = now_iso(); leave["warden_note"] = note
    if approve:
        leave["status"] = "APPROVED"; leave["pass_code"] = "PASS-" + secrets.token_hex(3).upper()
        log(leave, "generate_pass", f"Digital pass {leave['pass_code']} generated by {warden['name']}; ready at the gate register")
        notify(leave["student_id"], "Outpass approved", f"Pass {leave['pass_code']} is ready to download", "success", college_id=cid)
    else:
        leave["status"] = "REJECTED"
        log(leave, "reject_request", f"Warden rejected. {note}".strip())
        notify(leave["student_id"], "Outpass rejected", note or "Rejected by warden", "alert", college_id=cid)
    save(leave)


def _gate_log(leave, action, when, guard):
    db.gate_logs.insert_one({
        "_id": new_id("G"), "college_id": leave.get("college_id"), "leave_id": leave["_id"],
        "student_id": leave["student_id"], "student_name": leave["student_name"],
        "roll": leave.get("roll"), "action": action, "time": when, "security": guard["name"],
    })


def mark_exit(leave, guard, force=False):
    if leave["status"] != "APPROVED":
        raise ValueError(f"Cannot mark exit: status is {leave['status']}")
    now = now_ist()
    early = now < datetime.fromisoformat(leave["from_dt"]) - timedelta(minutes=60)
    if early and not force:
        raise ValueError("This pass starts later. Confirm to mark an early exit")
    if now > datetime.fromisoformat(leave["to_dt"]):
        raise ValueError("This pass has expired (return time already passed)")
    leave["status"], leave["exit_time"] = "OUT", now_iso()
    log(leave, "gate_exit", f"Exit marked by {guard['name']}{' (early exit confirmed)' if early else ''}; monitoring return by {leave['to_dt']}")
    _gate_log(leave, "EXIT", leave["exit_time"], guard)
    notify(leave["student_id"], "Exit recorded", "You have left the hostel", "info", college_id=leave.get("college_id"))
    save(leave)


def mark_return(leave, guard):
    if leave["status"] not in ("OUT", "OVERDUE"):
        raise ValueError(f"Student is not marked outside (status {leave['status']})")
    cid = leave.get("college_id")
    leave["return_time"] = now_iso()
    late = max(0, int((now_ist() - datetime.fromisoformat(leave["to_dt"])).total_seconds() // 60))
    leave["late_minutes"] = late; leave["status"] = "RETURNED"
    log(leave, "gate_return", f"Return marked by {guard['name']} ({late} min late)" if late else f"Return marked by {guard['name']} on time")
    _gate_log(leave, "RETURN", leave["return_time"], guard)
    notify(leave["student_id"], "Return recorded", "Welcome back to the hostel", "success", college_id=cid)
    if late > settings(cid)["grace_minutes"]:
        notify_role("warden", "Late return", f"{leave['student_name']} returned {late} min late", "alert", college_id=cid)
    save(leave)


def request_extension(leave, student, new_return, reason):
    if leave["status"] not in ("APPROVED", "OUT", "OVERDUE"):
        raise ValueError("Extension is possible only for an active pass")
    try: nr = datetime.fromisoformat(new_return)
    except Exception: raise ValueError("Enter a valid new return time")
    if nr <= datetime.fromisoformat(leave["to_dt"]):
        raise ValueError("New return time must be later than the current return time")
    if db.extensions.find_one({"leave_id": leave["_id"], "status": "PENDING"}):
        raise ValueError("An extension request is already pending")
    cid = leave.get("college_id") or student.get("college_id")
    ext = {"_id": new_id("EX"), "college_id": cid, "leave_id": leave["_id"], "student_id": student["_id"], "student_name": student["name"],
           "old_time": leave["to_dt"], "requested_time": new_return, "reason": reason, "status": "PENDING", "created_at": now_iso()}
    db.extensions.insert_one(ext)
    log(leave, "request_extension", f"Extension to {new_return} requested: {reason}"); save(leave)
    notify_role("warden", "Extension request", f"{student['name']} wants to return by {new_return}", "approval", college_id=cid)
    return ext


def extension_decision(ext, warden, approve):
    leave = db.leaves.find_one({"_id": ext["leave_id"]})
    cid = leave.get("college_id") or ext.get("college_id")
    ext["status"] = "APPROVED" if approve else "REJECTED"; ext["decided_by"] = warden["name"]
    db.extensions.replace_one({"_id": ext["_id"]}, ext)
    if approve:
        leave["to_dt"] = ext["requested_time"]
        if leave["status"] == "OVERDUE" and datetime.fromisoformat(leave["to_dt"]) > now_ist():
            leave["status"] = "OUT"
        log(leave, "update_return_time", f"Return time updated to {leave['to_dt']} by {warden['name']}")
    else:
        log(leave, "extension_rejected", f"Rejected by {warden['name']}")
    save(leave)
    notify(leave["student_id"], "Extension " + ext["status"].lower(), f"Return time: {leave['to_dt']}", "success" if approve else "alert", college_id=cid)


def check_overdue():
    for l in list(db.leaves.find({"status": "OUT"})):
        cid = l.get("college_id")
        s = settings(cid)
        grace = timedelta(minutes=s["grace_minutes"])
        if now_ist() > datetime.fromisoformat(l["to_dt"]) + grace:
            l["status"] = "OVERDUE"
            log(l, "mark_overdue", f"Not back by {l['to_dt']} (+{int(grace.total_seconds()//60)} min grace)")
            save(l)
            notify_role("warden", "Student overdue", f"{l['student_name']} ({l['roll']}) has not returned", "alert", college_id=cid)
            notify(l["student_id"], "You are overdue", "Request an extension or return to the hostel", "alert", college_id=cid)
            if s["parent_required"] and l.get("parent_email"):
                send_email(l["parent_email"], "Overdue return alert", f"{l['student_name']} has not returned to the hostel by {l['to_dt']}.", college_id=cid)
                send_sms(l.get("parent_phone"), f"HostelNexa: {l['student_name']} has not returned to the hostel by {l['to_dt']}.")


def check_reminders():
    for l in list(db.leaves.find({"status": "PENDING_PARENT"})):
        mins = settings(l.get("college_id"))["reminder_minutes"]
        if not mins:
            continue
        if not l.get("reminder_sent") and now_ist() - datetime.fromisoformat(l["created_at"]) >= timedelta(minutes=mins):
            remind_parent(l, auto=True)


def start_scheduler():
    def loop():
        while True:
            time.sleep(30)
            for job in (check_overdue, check_reminders):
                try: job()
                except Exception as e: print("[SCHEDULER]", job.__name__, e)
    threading.Thread(target=loop, daemon=True).start()
    print("[AGENT] Monitors running: overdue returns + parent reminders (every 30s)")
