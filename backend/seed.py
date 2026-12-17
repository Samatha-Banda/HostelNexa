import re
import secrets
from db import db, new_id
from auth import hash_pw
from notify import now_iso

PW = "Pass@123"
DEFAULT_COLLEGE_ID = "COL-DEFAULT"

MENU = {
    "Monday": ("Idli, Sambar, Chutney", "Rice, Dal, Aloo Fry, Curd", "Tea, Samosa", "Chapati, Paneer Curry, Rice"),
    "Tuesday": ("Dosa, Peanut Chutney", "Rice, Sambar, Cabbage Fry, Buttermilk", "Tea, Mirchi Bajji", "Rice, Egg Curry / Veg Curry, Chapati"),
    "Wednesday": ("Poori, Aloo Kurma", "Veg Biryani, Raita", "Coffee, Biscuits", "Chapati, Dal Tadka, Rice"),
    "Thursday": ("Upma, Banana", "Rice, Rasam, Beans Fry, Curd", "Tea, Sprouts Chaat", "Fried Rice, Manchurian"),
    "Friday": ("Pongal, Vada", "Rice, Dal, Brinjal Curry, Papad", "Tea, Puffs", "Chicken Curry / Paneer, Rice, Chapati"),
    "Saturday": ("Bonda, Chutney", "Rice, Sambar, Mixed Veg, Curd", "Coffee, Cake", "Pulao, Raita, Gulab Jamun"),
    "Sunday": ("Chole Bhature", "Special Biryani, Raita", "Tea, Snacks", "Chapati, Dal, Rice, Ice Cream"),
}

KNOW = [
    ("Mess timings", "Breakfast 7:30-9:00 AM, Lunch 12:30-2:00 PM, Snacks 5:00-6:00 PM, Dinner 7:30-9:00 PM. Mess is closed 30 minutes after each slot ends."),
    ("How to apply for leave outpass", "Go to Leave / Outpass, fill destination, dates and reason. The AI agent sends a request to your parent, then the warden. After approval a digital pass is generated; show it to security at the gate."),
    ("Gate timings and curfew", "Hostel gate closes at 9:00 PM on weekdays and 9:30 PM on weekends. Late entry needs prior approval from the warden through an extension request."),
    ("Emergency contacts", "Warden office: 9876500001. Security gate: 9876500002. Ambulance: 108. Police: 100. Use the SOS button in the app for instant alerts."),
    ("Hostel rules", "No outside guests in rooms. Quiet hours 10:00 PM to 6:00 AM. Ragging is strictly prohibited. Electrical heaters and induction stoves are not allowed."),
    ("Complaint process", "Raise a complaint under Complaints. It is classified automatically and tracked as Submitted, In Progress, then Resolved. Most issues are fixed within 48 hours."),
    ("Visiting hours", "Parents may visit on Sundays 10:00 AM to 5:00 PM with an entry at the security gate. Visitors are not allowed inside rooms."),
    ("Laundry and Wi-Fi", "Laundry service runs Monday, Wednesday and Friday. Wi-Fi is available 24x7 in all blocks; report issues under Complaints > Internet/Wi-Fi."),
    ("Extension of return time", "If you will be late, open your active pass and tap Request extension. The warden approves or rejects it and the new return time is visible to security."),
    ("Mess attendance and feedback", "Mess staff mark attendance for every meal. You can see monthly attendance in Mess. Rate each meal daily; the warden reviews repeated issues."),
]


def short_name(cname):
    words = [w for w in re.findall(r"[A-Za-z0-9]+", cname) if w.lower() not in ("of", "and", "the", "for", "in")]
    if len(words) >= 2:
        return "".join(w[0].upper() for w in words[:4])
    return (words[0][:4].upper() if words else "CLG")


def generate_college_code(cname):
    """Generate a unique readable college code dynamically (e.g., ABC4K9)."""
    prefix = re.sub(r"[^A-Z]", "", short_name(cname))[:3] or "CLG"
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    for _ in range(50):
        suffix = "".join(secrets.choice(alphabet) for _ in range(4))
        code = f"{prefix}{suffix}"
        if not db.colleges.find_one({"code": code}):
            return code
    return "COL" + secrets.token_hex(3).upper()


def seed_college_defaults(college_id, created_by="System"):
    """Ensure a college has its own isolated weekly menu, knowledge base, and settings."""
    for day, (b, l, s, d) in MENU.items():
        mid = f"{college_id}_{day}"
        if not db.menus.find_one({"_id": mid}):
            db.menus.insert_one({
                "_id": mid, "college_id": college_id, "day": day,
                "breakfast": b, "lunch": l, "snacks": s, "dinner": d, "updated_by": created_by,
            })
    if db.knowledge.count_documents({"college_id": college_id}) == 0:
        for t, x in KNOW:
            db.knowledge.insert_one({"_id": new_id("K"), "college_id": college_id, "title": t, "text": x})
    if db.announcements.count_documents({"college_id": college_id}) == 0:
        db.announcements.insert_one({
            "_id": new_id("A"), "college_id": college_id, "kind": "meeting",
            "title": "Hostel Residents Meeting",
            "content": "Monthly meeting to discuss mess and maintenance. Attendance is encouraged.",
            "date": "", "time": "6:30 PM", "venue": "Common Hall", "audience": "all",
            "created_by": created_by, "created_at": now_iso(), "acks": [],
        })
    sid = f"main_{college_id}"
    if not db.settings.find_one({"_id": sid}):
        db.settings.insert_one({
            "_id": sid, "college_id": college_id,
            "parent_required": True, "grace_minutes": 15, "max_days": 7,
            "reminder_minutes": 30, "auto_approve_hours": 0,
        })


def _migrate_legacy_data(col):
    """Attach existing single-college records to DEFAULT_COLLEGE_ID without losing data."""
    cid, code, cname = col["_id"], col["code"], col["name"]
    for u in list(db.users.find({"college_id": {"$exists": False}})):
        upd = {"college_id": cid, "college_code": code, "college_name": cname}
        if u.get("role") == "student" and "claimed" not in u:
            upd["claimed"] = True
        db.users.update_one({"_id": u["_id"]}, {"$set": upd})
    for cname_col in ("leaves", "extensions", "gate_logs", "complaints", "feedback",
                      "mess_attendance", "announcements", "notifications", "sos", "knowledge", "email_log"):
        db[cname_col].update_many({"college_id": {"$exists": False}}, {"$set": {"college_id": cid}})

    # Migrate legacy day-keyed menus -> college-scoped menus
    for m in list(db.menus.find({"college_id": {"$exists": False}})):
        day = m["_id"]
        new_mid = f"{cid}_{day}"
        if not db.menus.find_one({"_id": new_mid}):
            db.menus.insert_one({
                "_id": new_mid, "college_id": cid, "day": day,
                "breakfast": m.get("breakfast", ""), "lunch": m.get("lunch", ""),
                "snacks": m.get("snacks", ""), "dinner": m.get("dinner", ""),
                "updated_by": m.get("updated_by", "System"),
            })
        db.menus.delete_one({"_id": day})

    # Migrate legacy global settings -> college-scoped settings
    legacy_set = db.settings.find_one({"_id": "main"})
    if legacy_set:
        new_sid = f"main_{cid}"
        if not db.settings.find_one({"_id": new_sid}):
            db.settings.insert_one({**{k: v for k, v in legacy_set.items() if k != "_id"}, "_id": new_sid, "college_id": cid})
        db.settings.delete_one({"_id": "main"})


def seed():
    col = db.colleges.find_one({"_id": DEFAULT_COLLEGE_ID})
    if not col:
        col = {
            "_id": DEFAULT_COLLEGE_ID,
            "code": "KITS26",
            "name": "Kamala Institute of Technology and Science",
            "name_lower": "kamala institute of technology and science",
            "short_name": "KITS",
            "email": "info@kits.edu",
            "location": "Karimnagar",
            "contact": "9876500001",
            "created_at": now_iso(),
        }
        db.colleges.insert_one(col)

    _migrate_legacy_data(col)
    seed_college_defaults(col["_id"])

    if db.users.count_documents({}) > 0:
        # Ensure default college also has an admin login for testing if none exists
        if not db.users.find_one({"college_id": col["_id"], "role": "admin"}):
            h = hash_pw(PW)
            admin = {
                "_id": new_id("U"), "role": "admin", "name": "College Admin (KITS)",
                "email": "admin@hostel.com", "password_hash": h, "phone": "9876500000",
                "college_id": col["_id"], "college_code": col["code"], "college_name": col["name"],
                "created_at": now_iso(),
            }
            db.users.insert_one(admin)
            db.colleges.update_one({"_id": col["_id"]}, {"$set": {"admin_id": admin["_id"]}})
        return

    h = hash_pw(PW)

    def user(role, name, email, **kw):
        u = {
            "_id": new_id("U"), "role": role, "name": name, "email": email, "password_hash": h,
            "college_id": col["_id"], "college_code": col["code"], "college_name": col["name"],
            "created_at": now_iso(), **kw,
        }
        db.users.insert_one(u)
        return u

    admin = user("admin", "College Admin (KITS)", "admin@hostel.com", phone="9876500000")
    db.colleges.update_one({"_id": col["_id"]}, {"$set": {"admin_id": admin["_id"]}})
    user("warden", "Mr. Ramesh (Warden)", "warden@hostel.com", phone="9876500001", staff_type="Warden")

    def student(name, email, sid, block, room, phone, pn, pe, pp):
        user("student", name, email, student_id=sid, branch="IT", year="4", gender="Female" if name != "K. Manoj" else "Male",
             hostel="Main Hostel", block=block, room=room, phone=phone,
             parent_name=pn, parent_email=pe, parent_phone=pp, claimed=True)

    student("B. Samatha", "student@hostel.com", "23281A1222", "Block B", "204", "9876522222", "Mr. Srinivas", "samatha.parent01@gmail.com", "9876511111")
    student("K. Manoj", "manoj@hostel.com", "23281A1207", "Block A", "112", "9876533333", "Mr. Kumar", "manoj.samatha.parent01@gmail.com", "9876511112")
    student("N. Ankitha", "ankitha@hostel.com", "23281A1216", "Block B", "210", "9876544444", "Mrs. Lakshmi", "ankitha.samatha.parent01@gmail.com", "9876511113")
    print("[SEED] Multi-college demo data created. College code:", col["code"], "| All demo passwords:", PW)
