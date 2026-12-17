"""Agentic workflows. Every step is a named tool call written to the audit log."""
import os, time, threading, secrets, html as _h
from datetime import datetime, timedelta
from db import db, new_id, lookup_student_csv
from notify import notify, notify_role, send_email, send_sms, now_iso

DEFAULTS = {"parent_required": True, "grace_minutes": 15, "max_days": 7, "reminder_minutes": 30, "auto_approve_hours": 0}
ACTIVE = ["PENDING_PARENT", "PENDING_WARDEN", "APPROVED", "OUT", "OVERDUE"]


def public_base(base_url=None):
    return (os.getenv("PUBLIC_URL") or "").rstrip("/") or (base_url or "").rstrip("/") or "http://localhost:8000"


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
    """Resolve parent contact from student_profiles.csv and the users collection."""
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
        "parent_name": csv_row.get("parent_name") or ref.get("parent_name") or student.get("parent_name"),
        "parent_email": (csv_row.get("parent_email") or ref.get("parent_email") or student.get("parent_email") or "").strip(),
        "parent_phone": (csv_row.get("parent_phone") or ref.get("parent_phone") or student.get("parent_phone") or "").strip(),
    }


def _notify_parent(leave, reminder=False):
    """Tool: send the approval link to the parent by email (and SMS if a gateway is configured)."""
    contact = _resolve_parent_contact(leave)
    if contact["parent_email"]:
        leave["parent_email"] = contact["parent_email"]
    if contact["parent_phone"]:
        leave["parent_phone"] = contact["parent_phone"]
    if contact["parent_name"]:
        leave["parent_name"] = contact["parent_name"]
    name, link, e = leave["student_name"], leave["parent_link"], _h.escape
    frm, to = leave["from_dt"].replace("T", " "), leave["to_dt"].replace("T", " ")
    subject = ("Reminder: " if reminder else "") + f"Leave approval needed for {name}"
    text = (f"Dear {leave.get('parent_name') or 'Parent'},\n\n{name} ({leave.get('roll')}) has requested hostel leave.\n\n"
            f"Going to: {leave['destination']}\nLeaves: {frm}\nReturns: {to}\nReason: {leave['reason']}\n\n"
            f"Open this link and tap Approve or Reject (no login needed):\n{link}\n\n- HostelNexa")
    body = (f'<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;border:1px solid #e6e4f7;border-radius:16px;overflow:hidden">'
            f'<div style="background:#08479E;color:#fff;padding:18px"><h2 style="margin:0">Leave approval needed</h2></div><div style="padding:18px">'
            f'<p>Dear {e(leave.get("parent_name") or "Parent")},</p><p><b>{e(name)}</b> ({e(str(leave.get("roll")))}) has requested hostel leave.</p>'
            f'<p>Going to: <b>{e(leave["destination"])}</b><br>Leaves: {e(frm)}<br>Returns: {e(to)}<br>Reason: {e(leave["reason"])}</p>'
            f'<p style="text-align:center;margin:26px 0"><a href="{link}" style="background:#0e9f84;color:#fff;padding:14px 28px;border-radius:10px;text-decoration:none;font-weight:bold">Open request: Approve / Reject</a></p>'
            f'<p style="color:#777;font-size:12px">No login needed. If the button does not work, open: {link}</p></div></div>')
    em = send_email(leave.get("parent_email"), subject, text, body, college_id=leave.get("college_id"))
    sm = send_sms(leave.get("parent_phone"), f"HostelNexa: {name} requests hostel leave to {leave['destination']} ({frm} to {to}). Approve or reject: {link}")
    leave["parent_notify"] = {"email": em, "sms": sm, "time": now_iso()}
    print(f"[PARENT LINK] {name}: {link}")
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
    if f < datetime.now() - timedelta(minutes=30):
        raise ValueError("Leave start time cannot be in the past")
    if (t - f).days > s["max_days"]:
        raise ValueError(f"Leave cannot be longer than {s['max_days']} days. Contact the warden")
    for l in db.leaves.find({"student_id": student["_id"], "status": {"$in": ACTIVE}}):
        if f < datetime.fromisoformat(l["to_dt"]) and t > datetime.fromisoformat(l["from_dt"]):
            raise ValueError(f"You already have an active request ({l['_id']}) for these dates")
    contact = _resolve_parent_contact(student)
    pname, pemail, pphone = contact["parent_name"], contact["parent_email"], contact["parent_phone"]
    leave = {"_id": new_id("LV"), "college_id": cid, "student_id": student["_id"], "student_name": student["name"],
             "roll": student.get("student_id"), "block": student.get("block"), "room": student.get("room"),
             "from_dt": d["from_dt"], "to_dt": d["to_dt"], "destination": d["destination"].strip(),
             "reason": d["reason"].strip(), "status": "", "parent_status": "NOT_REQUIRED", "warden_status": "PENDING",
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
        log(leave, "read_parent_contact", f"Parent contact (DB + student_profiles.csv): {pname} | {pemail} | {pphone}")
        em, sm = _notify_parent(leave)
        log(leave, "send_parent_request", f"Approval link -> email: {_st(em)}; SMS: {_st(sm)}. Student can also share it on WhatsApp")
        log(leave, "wait_for_parent", f"Paused until parent taps Approve/Reject. Auto-reminder after {s['reminder_minutes']} min")
    else:
        leave["status"] = "PENDING_WARDEN"
        log(leave, "check_policy", "Parent approval skipped (not required or no parent contact)")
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


def remind_parent(leave, auto=False):
    if leave["status"] != "PENDING_PARENT":
        raise ValueError("This request is not waiting for the parent")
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
    now = datetime.now()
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
    late = max(0, int((datetime.now() - datetime.fromisoformat(leave["to_dt"])).total_seconds() // 60))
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
        if leave["status"] == "OVERDUE" and datetime.fromisoformat(leave["to_dt"]) > datetime.now():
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
        if datetime.now() > datetime.fromisoformat(l["to_dt"]) + grace:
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
        if not l.get("reminder_sent") and datetime.now() - datetime.fromisoformat(l["created_at"]) >= timedelta(minutes=mins):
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
