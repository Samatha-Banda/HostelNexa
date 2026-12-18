"""GenAI layer: RAG over approved hostel knowledge + authorised personal data.
Uses the Claude API when ANTHROPIC_API_KEY is set; otherwise a built-in retrieval/rule engine."""
import os, re, json, requests
from datetime import datetime, timedelta, time as dtime
from db import db
from time_sync import now_ist

KEY = os.getenv("ANTHROPIC_API_KEY")
GEMINI_KEY = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")
MODEL = os.getenv("AI_MODEL", "claude-sonnet-4-6")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
CATEGORIES = {
    "Plumbing": ["tap", "leak", "water", "bathroom", "toilet", "flush", "pipe", "drain", "shower", "geyser"],
    "Electrical": ["fan", "light", "bulb", "switch", "power", "socket", "wiring", "tube", "ac ", "current"],
    "Mess/Food": ["food", "mess", "rice", "dinner", "lunch", "breakfast", "stale", "taste", "curry"],
    "Cleanliness": ["dirty", "clean", "garbage", "dust", "smell", "mosquito", "pest", "cockroach", "sweep"],
    "Internet/Wi-Fi": ["wifi", "wi-fi", "internet", "network", "router", "slow net"],
    "Furniture": ["bed", "cot", "table", "chair", "cupboard", "door", "window", "lock", "mattress"],
    "Security": ["theft", "stolen", "unknown person", "gate", "ragging", "fight", "harass"],
}
ROUTING = {"Plumbing": "Maintenance Team", "Electrical": "Maintenance Team", "Furniture": "Maintenance Team",
           "Mess/Food": "Mess Committee", "Cleanliness": "Housekeeping", "Internet/Wi-Fi": "IT Support",
           "Security": "Warden", "Other": "Warden"}
STOP = set("the a an is are of to in on at for and or my me i what when how do does can it this that there".split())

def engine_name():
    return "Gemini" if (GEMINI_KEY and not KEY) else "Claude"

def llm(system, prompt, max_tokens=500, history=None):
    """Uses Claude if ANTHROPIC_API_KEY is set, else Gemini if GEMINI_API_KEY is set, else None (rule fallback)."""
    hist = []
    for m in (history or [])[-6:]:
        if isinstance(m, dict) and m.get("role") in ("user", "assistant") and isinstance(m.get("content"), str):
            txt = m["content"].strip()[:600]
            if txt:
                hist.append({"role": m["role"], "content": txt})
    if KEY:
        try:
            msgs = hist + [{"role": "user", "content": prompt}]
            r = requests.post("https://api.anthropic.com/v1/messages", timeout=30,
                              headers={"x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json"},
                              json={"model": MODEL, "max_tokens": max_tokens, "system": system, "messages": msgs})
            r.raise_for_status()
            return "".join(b.get("text", "") for b in r.json()["content"])
        except Exception as e:
            print("[AI] Claude call failed, using fallback:", e)
            return None
    if GEMINI_KEY:
        try:
            cfg = {"maxOutputTokens": max_tokens + 800}
            if "2.5" in GEMINI_MODEL and "pro" not in GEMINI_MODEL:
                cfg["thinkingConfig"] = {"thinkingBudget": 0}
            contents = [{"role": ("model" if m["role"] == "assistant" else "user"), "parts": [{"text": m["content"]}]} for m in hist]
            contents.append({"role": "user", "parts": [{"text": prompt}]})
            r = requests.post(f"https://generativelanguage.googleapis.com/v1beta/models/{GEMINI_MODEL}:generateContent", timeout=30,
                              headers={"x-goog-api-key": GEMINI_KEY, "content-type": "application/json"},
                              json={"systemInstruction": {"parts": [{"text": system}]},
                                    "contents": contents,
                                    "generationConfig": cfg})
            r.raise_for_status()
            parts = r.json()["candidates"][0]["content"]["parts"]
            return "".join(p.get("text", "") for p in parts) or None
        except Exception as e:
            print("[AI] Gemini call failed, using fallback:", e)
            try: print("[AI] response:", r.text[:300])
            except Exception: pass
            return None
    return None

def classify_complaint(text):
    t = " " + text.lower() + " "
    out = llm("Classify a hostel complaint. Reply ONLY JSON: {\"category\": one of " + str(list(ROUTING)) +
              ", \"priority\": \"Low|Medium|High\", \"location\": string, \"summary\": short string}", text, 200)
    if out:
        try:
            d = json.loads(re.search(r"\{.*\}", out, re.S).group(0))
            if d.get("category") in ROUTING:
                d["routed_to"] = ROUTING[d["category"]]; d["engine"] = "LLM"; return d
        except Exception:
            pass
    scores = {c: sum(k in t for k in kw) for c, kw in CATEGORIES.items()}
    cat = max(scores, key=scores.get) if max(scores.values()) > 0 else "Other"
    loc = re.search(r"(block\s*[a-z0-9]+|room\s*\d+|floor\s*\d+|mess|corridor|washroom|bathroom)", t)
    high = any(w in t for w in ["urgent", "fire", "spark", "shock", "flood", "theft", "emergency", "no water", "no power"])
    return {"category": cat, "priority": "High" if high else "Medium", "location": loc.group(1).title() if loc else "Not specified",
            "summary": text.strip()[:90], "routed_to": ROUTING[cat], "engine": "Rules"}

def retrieve(q, k=3, college_id=None):
    qt = {w for w in re.findall(r"[a-z0-9]+", q.lower()) if w not in STOP}
    scored = []
    flt = {"college_id": college_id} if college_id else {}
    for d in db.knowledge.find(flt):
        title = set(re.findall(r"[a-z0-9]+", d["title"].lower())); body = set(re.findall(r"[a-z0-9]+", d["text"].lower()))
        s = 2 * len(qt & title) + len(qt & body)
        if s: scored.append((s, d))
    return [d for _, d in sorted(scored, key=lambda x: -x[0])[:k]]

def today_menu(college_id=None):
    day = now_ist().strftime("%A")
    if college_id:
        m = db.menus.find_one({"college_id": college_id, "day": day})
        if m: return m
    return db.menus.find_one({"_id": day})

def attendance_pct(uid):
    now = now_ist(); month = now.strftime("%Y-%m")
    n = db.mess_attendance.count_documents({"student_id": uid, "date": {"$regex": "^" + month}})
    return min(100, round(n * 100 / max(1, now.day * 3)))

# ---------------- Six Role-Based AI Assistants ----------------
ASSISTANTS = {
    "campusadmin": {
        "id": "campusadmin",
        "name": "CampusAdmin AI",
        "role_label": "College Administrator Assistant",
        "avatar": "🏛️",
        "theme": "admin",
        "welcome": "Hello {name}! I'm CampusAdmin AI. Ask me about your college code, student & staff registrations, hostels, complaint trends, or administrative stats.",
        "suggestions": [
            "Show college stats & join code",
            "How many students haven't joined yet?",
            "Summary of open complaints",
            "List hostels & capacity",
        ],
        "prompt": (
            "You are CampusAdmin AI, the dedicated AI assistant for the College Administrator of HostelNexa. "
            "Help with college info, join code, student and staff registrations, hostel capacity/blocks, leave/complaint statistics, "
            "and administrative summaries using ONLY the authorized college context provided. "
            "Never invent numbers or data not in context, never reveal passwords/hashes/tokens/API keys, and never claim to approve leaves, delete records, or modify data directly. "
            "Understand and reply in the user's language (English, Telugu, or Tanglish). Keep answers clear, structured, and concise."
        ),
    },
    "wardenmate": {
        "id": "wardenmate",
        "name": "WardenMate AI",
        "role_label": "Warden Operations Assistant",
        "avatar": "🛡️",
        "theme": "warden",
        "welcome": "Hi {name}! I'm WardenMate AI. Ask me about pending leave requests, parent approvals, overdue students, extension requests, complaints, announcements, or SOS alerts.",
        "suggestions": [
            "Pending warden leave approvals",
            "Any overdue students or SOS alerts?",
            "Pending extension requests",
            "Open complaints summary",
        ],
        "prompt": (
            "You are WardenMate AI, the dedicated operations assistant for the Hostel Warden in HostelNexa. "
            "Help with student leave requests, parent & warden approval status, outpasses, return extensions, student complaints, "
            "announcements, outside/overdue students, hostel rules, and emergency SOS alerts using ONLY the authorized college context provided. "
            "Never approve or reject leaves/extensions yourself—instruct the warden to use the portal buttons. Never expose passwords, parent tokens, or unauthorized cross-college data. "
            "Understand and reply in the user's language (English, Telugu, or Tanglish). Be concise and actionable."
        ),
    },
    "securegate": {
        "id": "securegate",
        "name": "SecureGate AI",
        "role_label": "Gate & Security Assistant",
        "avatar": "🚪",
        "theme": "watchman",
        "welcome": "Hello {name}! I'm SecureGate AI. Ask me about approved outpasses ready for exit, students currently outside or overdue, recent gate logs, or gate curfew rules.",
        "suggestions": [
            "Approved passes ready to exit",
            "Who is currently outside or overdue?",
            "Recent gate exit & return logs",
            "Gate timings & visiting hours",
        ],
        "prompt": (
            "You are SecureGate AI, the gate security assistant for the Hostel Watchman in HostelNexa. "
            "Answer ONLY security and gate-related questions: approved digital outpasses ready for exit, pass code verification, "
            "students currently outside or overdue, recent gate exit/return logs, open security/SOS alerts, and gate curfew/visiting rules from the context. "
            "If asked about non-security data (mess ratings, student complaints, admin settings, parent private emails, or unrelated records), politely explain you only have access to gate and security information. "
            "Never mark exits/returns directly or invent pass codes. Understand and reply in the user's language (English, Telugu, or Tanglish)."
        ),
    },
    "messmate": {
        "id": "messmate",
        "name": "MessMate AI",
        "role_label": "Mess Operations Assistant",
        "avatar": "🍛",
        "theme": "mess",
        "welcome": "Hi {name}! I'm MessMate AI. Ask me about today's or weekly mess menus, today's meal attendance counts, meal ratings, or student food feedback.",
        "suggestions": [
            "Today's full mess menu",
            "Today's mess attendance count",
            "Mess feedback ratings & issues",
            "Weekly menu overview",
        ],
        "prompt": (
            "You are MessMate AI, the mess operations assistant for the Mess Incharge in HostelNexa. "
            "Answer ONLY mess-related questions: today's and weekly meal menus (breakfast, lunch, snacks, dinner), "
            "today's mess attendance counts, meal feedback ratings, repeated food issues, and mess timings/rules from the context. "
            "If asked about student leaves, outpasses, gate logs, SOS alerts, complaints, or unrelated admin/student private records, politely explain you only have access to mess operations data. "
            "Never invent menu items or attendance numbers. Understand and reply in the user's language (English, Telugu, or Tanglish)."
        ),
    },
    "joinmate": {
        "id": "joinmate",
        "name": "JoinMate AI",
        "role_label": "Registration & Onboarding Guide",
        "avatar": "🎓",
        "theme": "join",
        "welcome": "Welcome to HostelNexa! I'm JoinMate AI. Ask me about Student Join, College Code, Roll Number rules, password requirements, College Registration, or login errors.",
        "suggestions": [
            "How do I activate my student account?",
            "Password & Roll Number rules",
            "Roll number not found — what to do?",
            "How to register a new college?",
        ],
        "prompt": (
            "You are JoinMate AI, the public onboarding and registration guide on the HostelNexa homepage. "
            "You help new students, staff, and college admins understand how to join and log in using ONLY the public registration rules provided in context. "
            "You have NO access to any college database, student records, leave records, or private user data—never pretend to look up a roll number, college code, or account status. "
            "Explain clearly how to fix common errors (e.g., invalid college code, roll number not added by admin yet, account already active, password < 8 chars or containing spaces). "
            "Understand and reply in the user's language (English, Telugu, or Tanglish)."
        ),
    },
    "hostelbuddy": {
        "id": "hostelbuddy",
        "name": "HostelBuddy AI",
        "role_label": "Student Hostel Companion",
        "avatar": "🤖",
        "theme": "student",
        "welcome": "Hi {name}! I'm HostelBuddy AI. Ask me about your hostel & room details, leave/outpass status, complaints, today's mess menu, announcements, notifications, or hostel rules.",
        "suggestions": [
            "My hostel & room details",
            "My latest leave & outpass status",
            "What's today's mess menu?",
            "Latest announcements & hostel rules",
        ],
        "prompt": (
            "You are HostelBuddy AI, a helpful personal hostel assistant for a logged-in student in HostelNexa. "
            "Help the student with their OWN hostel/block/room info, their OWN leave requests and pass codes, parent/warden approval status, "
            "their OWN complaints, their OWN monthly mess attendance, today's/weekly mess menu, announcements for their block, unread notifications, and hostel rules using ONLY the context. "
            "Strictly answer only about THIS student's records—never expose or guess another student's data, admin/warden internal stats, or unauthorized info. "
            "Never claim to submit or approve leaves/complaints directly. Understand and reply in the user's language (English, Telugu, or Tanglish)."
        ),
    },
}

_PUBLIC_JOIN_GUIDE = [
    "[Student Join (Activate Account)] Open the 'Student join' tab on the top-right login card. Enter your College Code (4-12 uppercase letters/digits shared by your College Admin), your Roll Number (4-16 alphanumeric characters, e.g. 23281A1222), optional Email, and a new Password (minimum 8 characters, no spaces). Your College Admin must add your roll number before you can activate.",
    "[Student Login] Once activated, use the 'Student login' tab with your College Code, Roll Number, and Password. If you get 'Account not activated yet', switch to 'Student join' first.",
    "[Common Student Errors] 'Invalid college code': verify the exact 4-12 character code with your College Admin. 'Roll number not found': ask your College Admin to add your record (manually or via CSV). 'Account already active': use 'Student login' instead of 'Student join'. 'Password rule': must be at least 8 characters with no spaces.",
    "[Register College] College Administrators use 'Register college' with College Name (3-120 chars), Admin Name (letters only), Admin Email, Password (min 8 chars, no spaces), and optional Location, 10-digit Contact (starting with 6-9), and College Email. A unique College Code is generated automatically after registration.",
    "[Staff / Admin Login & Staff Join] Existing College Admins, Wardens, Watchmen, and Mess Incharges select their role card under 'Staff / Admin login' and sign in with email + password. New Wardens, Watchmen, or Mess Incharges tap 'Join with College Code' inside 'Staff / Admin login'.",
]


def resolve_assistant_key(user):
    """Strictly determine the AI assistant from backend user identity (never trust client input)."""
    if not user or not isinstance(user, dict):
        return "joinmate"
    role = (user.get("role") or "").strip().lower()
    if role == "admin":
        return "campusadmin"
    if role == "student":
        return "hostelbuddy"
    if role == "warden":
        st = (user.get("staff_type") or "Warden").strip().lower()
        if st == "watchman":
            return "securegate"
        if st == "mess incharge":
            return "messmate"
        return "wardenmate"
    return "hostelbuddy"


def get_assistant_profile(user=None, key=None):
    k = key or resolve_assistant_key(user)
    meta = ASSISTANTS[k]
    first = ((user or {}).get("name") or "").strip().split(" ")[0] or "there"
    return {
        "id": meta["id"],
        "name": meta["name"],
        "role_label": meta["role_label"],
        "avatar": meta["avatar"],
        "theme": meta["theme"],
        "welcome": meta["welcome"].format(name=first),
        "suggestions": list(meta["suggestions"]),
    }


def _ctx_campusadmin(user, q):
    cid = user.get("college_id")
    col = db.colleges.find_one({"_id": cid}) or {}
    students = list(db.users.find({"college_id": cid, "role": "student"}))
    staff = list(db.users.find({"college_id": cid, "role": "warden"}))
    hostels = list(db.hostels.find({"college_id": cid}))
    complaints = list(db.complaints.find({"college_id": cid}).sort("created_at", -1))
    leaves = list(db.leaves.find({"college_id": cid}))
    anns = list(db.announcements.find({"college_id": cid}).sort("created_at", -1).limit(5))
    sett = db.settings.find_one({"_id": f"main_{cid}"}) or {}

    import mess_billing as MB
    mess_dash = MB.get_college_billing_dashboard(cid, MB.current_month())
    ms = mess_dash.get("summary") or {}

    active_stu = sum(1 for s in students if s.get("claimed"))
    pending_stu = len(students) - active_stu
    staff_roles = {}
    for w in staff:
        rt = w.get("staff_type") or "Warden"
        staff_roles[rt] = staff_roles.get(rt, 0) + 1
    comp_open = [c for c in complaints if c.get("status") != "Resolved"]
    comp_cats = {}
    for c in comp_open:
        cat = c.get("category") or "Other"
        comp_cats[cat] = comp_cats.get(cat, 0) + 1

    ctx = [
        f"College: {col.get('name', user.get('college_name', '-'))} | Short: {col.get('short_name', '-')} | Join Code: {col.get('code', user.get('college_code', '-'))} | Location: {col.get('location') or 'Not set'} | Contact: {col.get('contact') or 'Not set'} | Email: {col.get('email') or 'Not set'}",
        f"Students total: {len(students)} (Activated: {active_stu}, Pending Student Join: {pending_stu})",
        f"Staff total: {len(staff)} | Breakdown: " + (", ".join(f"{k}: {v}" for k, v in staff_roles.items()) or "None"),
    ]
    for w in staff[:12]:
        ctx.append(f"Staff member: {w.get('name')} | Role: {w.get('staff_type', 'Warden')} | Email: {w.get('email')}")
    ctx.append(f"Hostels ({len(hostels)}): " + ("; ".join(f"{h.get('name')} ({h.get('type')}, blocks: {h.get('blocks') or '-'}, capacity: {h.get('capacity') or 0}, warden: {h.get('warden_name') or '-'})" for h in hostels) or "No hostels added yet"))
    ctx.append(
        f"Leaves summary: total {len(leaves)}, awaiting parent {sum(1 for l in leaves if l.get('status')=='PENDING_PARENT')}, "
        f"pending warden {sum(1 for l in leaves if l.get('status')=='PENDING_WARDEN')}, approved {sum(1 for l in leaves if l.get('status')=='APPROVED')}, "
        f"outside {sum(1 for l in leaves if l.get('status')=='OUT')}, overdue {sum(1 for l in leaves if l.get('status')=='OVERDUE')}"
    )
    ctx.append(
        f"Mess Billing ({mess_dash.get('month')}): Revenue ₹{ms.get('total_revenue', 0)}, Collected ₹{ms.get('total_collected', 0)}, "
        f"Pending Dues ₹{ms.get('total_pending_dues', 0)}, Pending Payment Verifications={ms.get('pending_verifications', 0)}"
    )
    ctx.append(f"Complaints: total {len(complaints)}, open {len(comp_open)}, resolved {len(complaints) - len(comp_open)}" + (f" | Open by category: {comp_cats}" if comp_cats else ""))
    for c in comp_open[:5]:
        ctx.append(f"Open complaint {c['_id']}: {c.get('category')} ({c.get('priority')}) by {c.get('student_name')} status {c.get('status')} routed to {c.get('assigned_to')}")
    ctx.append(f"Open SOS alerts: {db.sos.count_documents({'college_id': cid, 'status': 'Open'})}")
    if sett:
        ctx.append(f"Rules: parent_required={sett.get('parent_required')}, grace_minutes={sett.get('grace_minutes')}, max_days={sett.get('max_days')}, reminder_minutes={sett.get('reminder_minutes')}, auto_approve_hours={sett.get('auto_approve_hours')}")
    for a in anns:
        ctx.append(f"Announcement [{a.get('kind', 'notice')}]: {a.get('title')} - {a.get('content', '')[:120]}")
    for d in db.knowledge.find({"college_id": cid}):
        if "mess" not in d["title"].lower() and "menu" not in d["title"].lower():
            ctx.append(f"[Knowledge: {d['title']}] {d['text']}")
    return ctx, {"col": col, "students": students, "active_stu": active_stu, "pending_stu": pending_stu, "staff": staff, "hostels": hostels, "comp_open": comp_open, "leaves": leaves, "mess_summary": ms, "mess_month": mess_dash.get("month")}


def _ctx_wardenmate(user, q):
    cid = user.get("college_id")
    leaves = list(db.leaves.find({"college_id": cid}).sort("created_at", -1))
    exts = list(db.extensions.find({"college_id": cid, "status": "PENDING"}).sort("created_at", -1))
    complaints = list(db.complaints.find({"college_id": cid}).sort("created_at", -1))
    sos_open = list(db.sos.find({"college_id": cid, "status": "Open"}).sort("created_at", -1))
    anns = list(db.announcements.find({"college_id": cid}).sort("created_at", -1).limit(5))
    sett = db.settings.find_one({"_id": f"main_{cid}"}) or {}

    pend_w = [l for l in leaves if l.get("status") == "PENDING_WARDEN"]
    pend_p = [l for l in leaves if l.get("status") == "PENDING_PARENT"]
    outside = [l for l in leaves if l.get("status") == "OUT"]
    overdue = [l for l in leaves if l.get("status") == "OVERDUE"]
    approved = [l for l in leaves if l.get("status") == "APPROVED"]
    comp_open = [c for c in complaints if c.get("status") != "Resolved"]

    ctx = [
        f"College: {user.get('college_name', '-')} (Code: {user.get('college_code', '-')})",
        f"Leave counts: pending warden {len(pend_w)}, awaiting parent {len(pend_p)}, approved {len(approved)}, outside {len(outside)}, overdue {len(overdue)}",
    ]
    for l in (overdue + pend_w + outside + pend_p)[:12]:
        ctx.append(
            f"Leave {l['_id']}: {l.get('student_name')} ({l.get('roll')}, {l.get('block') or '-'}) -> {l.get('destination')} "
            f"[{l.get('from_dt')} to {l.get('to_dt')}] status={l.get('status')} parent_status={l.get('parent_status')}"
            + (f" pass={l.get('pass_code')}" if l.get("pass_code") else "")
        )
    ctx.append(f"Pending extensions ({len(exts)}): " + ("; ".join(f"{e['_id']} {e.get('student_name')} new_return={e.get('requested_time')} reason={e.get('reason')}" for e in exts[:6]) or "None"))
    ctx.append(f"Open complaints ({len(comp_open)} of {len(complaints)}): " + ("; ".join(f"{c['_id']} {c.get('category')} ({c.get('priority')}) {c.get('location')} by {c.get('student_name')} [{c.get('status')}]" for c in comp_open[:8]) or "None"))
    ctx.append(f"Open SOS alerts ({len(sos_open)}): " + ("; ".join(f"{s['_id']} {s.get('type')} by {s.get('student_name')} ({s.get('block')} {s.get('room')}) - {s.get('details')}" for s in sos_open) or "None"))
    if sett:
        ctx.append(f"Hostel leave rules: parent_required={sett.get('parent_required')}, grace_minutes={sett.get('grace_minutes')}, max_days={sett.get('max_days')}, auto_approve_hours={sett.get('auto_approve_hours')}")
    for a in anns:
        ctx.append(f"Announcement: {a.get('title')} ({a.get('audience', 'all')}) - {a.get('content', '')[:120]}")
    for d in db.knowledge.find({"college_id": cid}):
        if "mess" not in d["title"].lower() and "menu" not in d["title"].lower():
            ctx.append(f"[Knowledge: {d['title']}] {d['text']}")
    return ctx, {"pend_w": pend_w, "pend_p": pend_p, "outside": outside, "overdue": overdue, "exts": exts, "comp_open": comp_open, "sos_open": sos_open}


def _ctx_securegate(user, q):
    cid = user.get("college_id")
    gate_leaves = list(db.leaves.find({"college_id": cid, "status": {"$in": ["APPROVED", "OUT", "OVERDUE"]}}).sort("from_dt", 1))
    logs = list(db.gate_logs.find({"college_id": cid}).sort("time", -1).limit(15))
    sos_open = list(db.sos.find({"college_id": cid, "status": "Open"}).sort("created_at", -1))

    ready = [l for l in gate_leaves if l.get("status") == "APPROVED"]
    outside = [l for l in gate_leaves if l.get("status") == "OUT"]
    overdue = [l for l in gate_leaves if l.get("status") == "OVERDUE"]

    ctx = [
        f"Gate summary for {user.get('college_name', '-')}: Approved ready to exit={len(ready)}, Currently outside={len(outside)}, Overdue={len(overdue)}",
    ]
    for l in (overdue + ready + outside)[:18]:
        ctx.append(
            f"Pass {l.get('pass_code') or l['_id']} ({l.get('status')}): {l.get('student_name')} ({l.get('roll')}, {l.get('block') or '-'}) "
            f"dest={l.get('destination')} from={l.get('from_dt')} due={l.get('to_dt')}"
            + (f" exited={l.get('exit_time')}" if l.get("exit_time") else "")
        )
    for g in logs[:12]:
        sname = g.get("student_name")
        if not sname:
            u_ref = db.users.find_one({"_id": g.get("student_id")})
            sname = u_ref.get("name") if u_ref else "Student"
        ctx.append(f"Gate log: {g.get('action')} - {sname} at {g.get('time')} recorded by {g.get('security', 'Gate')}")
    if sos_open:
        ctx.append("Open SOS security alerts: " + "; ".join(f"{s.get('type')} - {s.get('student_name')} ({s.get('block')} {s.get('room')}) {s.get('details')}" for s in sos_open))
    for d in db.knowledge.find({"college_id": cid}):
        tl = d["title"].lower()
        if any(w in tl for w in ("gate", "curfew", "visiting", "emergency", "extension", "leave", "outpass", "rules")):
            ctx.append(f"[Rule: {d['title']}] {d['text']}")
    return ctx, {"ready": ready, "outside": outside, "overdue": overdue, "logs": logs, "sos_open": sos_open}


def _ctx_messmate(user, q):
    cid = user.get("college_id")
    m = today_menu(cid)
    week = list(db.menus.find({"college_id": cid}))
    day_str = now_ist().strftime("%Y-%m-%d")
    att = list(db.mess_attendance.find({"college_id": cid, "date": day_str}).sort("time", -1))
    fb = list(db.feedback.find({"college_id": cid}).sort("created_at", -1))

    import mess_billing as MB
    mess_dash = MB.get_college_billing_dashboard(cid, MB.current_month())
    ms = mess_dash.get("summary") or {}

    meal_counts = {"breakfast": 0, "lunch": 0, "snacks": 0, "dinner": 0}
    for a in att:
        ml = a.get("meal")
        if ml in meal_counts:
            meal_counts[ml] += 1

    per = {}
    for f in fb:
        per.setdefault(f.get("meal", "other"), []).append(f.get("rating", 0))
    avgs = {k: round(sum(v) / len(v), 1) for k, v in per.items() if v}
    words = ["cold", "oil", "oily", "salt", "raw", "late", "dirty", "spicy", "tasteless", "less", "hair", "stale", "bad"]
    issues = [(w, sum(w in (f.get("remarks") or "").lower() for f in fb)) for w in words]
    issues = sorted([(w, n) for w, n in issues if n], key=lambda x: -x[1])[:5]

    ctx = []
    if m:
        ctx.append(f"Today's menu ({m.get('day') or m['_id']}): Breakfast={m.get('breakfast')}; Lunch={m.get('lunch')}; Snacks={m.get('snacks')}; Dinner={m.get('dinner')}")
    for d in week:
        ctx.append(f"Weekly menu [{d.get('day') or d['_id']}]: B={d.get('breakfast')} | L={d.get('lunch')} | S={d.get('snacks')} | D={d.get('dinner')}")
    ctx.append(f"Today's ({day_str}) mess attendance total: {len(att)} | Breakdown: {meal_counts}")
    ctx.append(
        f"Mess Fee Summary ({mess_dash.get('month')}): Daily Fee=₹{mess_dash.get('daily_fee', 110)}, Present Today={ms.get('present_today', 0)}, "
        f"Total Revenue=₹{ms.get('total_revenue', 0)}, Collected=₹{ms.get('total_collected', 0)}, Pending Dues=₹{ms.get('total_pending_dues', 0)}, "
        f"Pending Verifications={ms.get('pending_verifications', 0)}"
    )
    ctx.append(f"Feedback total: {len(fb)} | Average ratings: {avgs or 'No ratings yet'} | Repeated issues: {issues or 'None'}")
    for f in fb[:8]:
        ctx.append(f"Feedback {f['_id']}: {f.get('meal')} {f.get('rating')}★ by {f.get('student_name')} on {f.get('date')} - \"{f.get('remarks', '')}\"" + (f" [Reply: {f.get('response')}]" if f.get("response") else ""))
    for d in db.knowledge.find({"college_id": cid}):
        if any(w in d["title"].lower() for w in ("mess", "food", "timing", "attendance", "feedback")):
            ctx.append(f"[Mess Info: {d['title']}] {d['text']}")
    return ctx, {"menu_today": m, "week": week, "att_total": len(att), "meal_counts": meal_counts, "avgs": avgs, "issues": issues, "fb_count": len(fb), "mess_summary": ms, "daily_fee": mess_dash.get("daily_fee", 110), "mess_month": mess_dash.get("month")}


def _ctx_joinmate(tab="student_join"):
    ctx = list(_PUBLIC_JOIN_GUIDE) + [f"User is currently viewing the '{tab}' auth tab on the landing page."]
    return ctx, {"tab": tab}


def _ctx_hostelbuddy(user, q):
    cid = user.get("college_id")
    uid = user["_id"]
    m = today_menu(cid)
    week = list(db.menus.find({"college_id": cid}))
    leaves = list(db.leaves.find({"student_id": uid}).sort("created_at", -1).limit(5))
    complaints = list(db.complaints.find({"student_id": uid}).sort("created_at", -1).limit(5))
    att_pct = attendance_pct(uid)
    att_recs = list(db.mess_attendance.find({"student_id": uid}).sort("time", -1).limit(5))
    block = user.get("block") or "all"
    anns = list(db.announcements.find({"college_id": cid, "audience": {"$in": ["all", block]}}).sort("created_at", -1).limit(5))
    unread_n = db.notifications.count_documents({"user_id": uid, "read": False})
    notifs = list(db.notifications.find({"user_id": uid}).sort("created_at", -1).limit(5))

    import mess_billing as MB
    bill = MB.recalculate_student_month_bill(cid, user, MB.current_month(), persist=False)

    ctx = [
        f"Student Profile: Name={user.get('name')}, Roll={user.get('student_id')}, College={user.get('college_name')} ({user.get('college_code')}), "
        f"Branch={user.get('branch') or '-'}, Year={user.get('year') or '-'}, Hostel={user.get('hostel') or '-'}, Block={user.get('block') or '-'}, Room={user.get('room') or '-'}, Parent={user.get('parent_name') or '-'}",
        f"Own monthly mess attendance: {att_pct}% | Month {bill.get('month')}: Present Days={bill.get('present_days', 0)}, Daily Fee=₹{bill.get('daily_fee', 110)}, Total Bill=₹{bill.get('total_mess_fee', 0)}, Paid=₹{bill.get('amount_paid', 0)}, Pending Due=₹{bill.get('pending_amount', 0)}, Status={bill.get('status')} (recent: {', '.join(r.get('date','') + ' ' + r.get('meal','') for r in att_recs) or 'none'})",
        f"Unread notifications: {unread_n}",
    ]
    if m:
        ctx.append(f"Today's menu ({m.get('day') or m['_id']}): Breakfast={m.get('breakfast')}; Lunch={m.get('lunch')}; Snacks={m.get('snacks')}; Dinner={m.get('dinner')}")
    for d in week:
        ctx.append(f"Week [{d.get('day') or d['_id']}]: B={d.get('breakfast')} | L={d.get('lunch')} | S={d.get('snacks')} | D={d.get('dinner')}")
    for l in leaves:
        ctx.append(
            f"Own leave {l['_id']}: to {l.get('destination')} ({l.get('from_dt')} to {l.get('to_dt')}) "
            f"status={l.get('status')} parent={l.get('parent_status')} warden={l.get('warden_status')}"
            + (f" pass_code={l.get('pass_code')}" if l.get("pass_code") else "")
        )
    for c in complaints:
        ctx.append(f"Own complaint {c['_id']}: {c.get('category')} ({c.get('location')}) status={c.get('status')} assigned_to={c.get('assigned_to')}")
    for a in anns:
        ctx.append(f"Announcement: {a.get('title')} - {a.get('content', '')[:140]}")
    for n in notifs:
        ctx.append(f"Notification ({'unread' if not n.get('read') else 'read'}): {n.get('title')} - {n.get('message')}")
    for d in db.knowledge.find({"college_id": cid}):
        ctx.append(f"[{d['title']}] {d['text']}")
    return ctx, {"menu_today": m, "leaves": leaves, "complaints": complaints, "att_pct": att_pct, "bill": bill, "anns": anns, "unread_n": unread_n}


_ROLE_FOCUS = {
    "campusadmin": "college stats, join code, student & staff registrations, hostels, mess revenue summary, and complaint reports",
    "wardenmate": "pending leave requests, parent approvals, extensions, overdue students, complaints, and SOS alerts",
    "securegate": "approved outpasses, exit/return gate logs, overdue students, and gate security rules",
    "messmate": "today's and weekly mess menus, meal attendance counts, mess bills/payments, and student food feedback",
    "joinmate": "Student Join activation, College Code, Roll Number, password rules, and registration help",
    "hostelbuddy": "your hostel & room details, leave/outpass status, mess bill & dues, complaints, mess menu, and announcements",
}

_ROLE_FOCUS_TE = {
    "campusadmin": "కాలేజ్ వివరాలు, జాయిన్ కోడ్, విద్యార్థులు & సిబ్బంది నమోదులు, హాస్టళ్లు, మెస్ బిల్లు సారాంశం మరియు ఫిర్యాదులు",
    "wardenmate": "పెండింగ్ సెలవు అభ్యర్థనలు, తల్లిదండ్రుల అనుమతులు, ఓవర్‌డ్యూ విద్యార్థులు, ఎక్స్‌టెన్షన్లు, ఫిర్యాదులు మరియు SOS అలర్టులు",
    "securegate": "ఆమోదించబడిన అవుట్‌పాస్‌లు, గేట్ ఎగ్జిట్/రిటర్న్ లాగ్‌లు, బయట ఉన్న విద్యార్థులు మరియు గేట్ నియమాలు",
    "messmate": "ఈరోజు & వారపు మెస్ మెనూ, మెస్ హాజరు సంఖ్య, మెస్ బిల్లులు/పేమెంట్లు మరియు ఫుడ్ ఫీడ్‌బ్యాక్",
    "joinmate": "స్టూడెంట్ జాయిన్, కాలేజ్ కోడ్, రోల్ నంబర్, పాస్‌వర్డ్ నియమాలు మరియు రిజిస్ట్రేషన్ సహాయం",
    "hostelbuddy": "మీ హాస్టల్ & రూమ్ వివరాలు, సెలవు/అవుట్‌పాస్ స్థితి, మెస్ బిల్లు, ఫిర్యాదులు, మెస్ మెనూ మరియు ప్రకటనలు",
}

_TANGLISH_HINTS = {
    "enti", "emiti", "em", "ela", "unnav", "unnaru", "unnaaru", "entha", "mandi", "mandhi",
    "eroju", "ivala", "repu", "cheppu", "cheppandi", "chudu", "chudali", "naku", "naa", "nenu",
    "chesthunnav", "chestunnav", "chesthunnaru", "bhojanam", "selavu", "ekkada", "kavali",
    "ledu", "undi", "ayindi", "cheyali", "pampali", "velthunna", "evvaru", "evaru",
    "bagunnava", "dhanyavadalu", "namaskaram", "avunu", "sare",
}

_TELUGU_INTENT_MAP = [
    (("మెనూ", "భోజనం", "వంట", "ఆహారం", "తినడానికి", "bhojanam"), "menu food"),
    (("అల్పాహారం", "టిఫిన్", "బ్రేక్", "tiffin"), "breakfast"),
    (("మధ్యాహ్న", "లంచ్"), "lunch"),
    (("స్నాక్స్", "టీ"), "snacks"),
    (("రాత్రి", "డిన్నర్"), "dinner"),
    (("వారం", "వారపు", "వీక్లీ"), "weekly timetable"),
    (("హాజరు", "వచ్చారు", "ఎంతమంది", "ఎంత మంది", "సభ్యులు", "entha mandi", "entha mandhi"), "attendance count members"),
    (("బిల్లు", "బిల్", "ఫీజు", "డబ్బులు", "బాకీ", "పెండింగ్", "పేమెంట్"), "mess bill fee pending payment"),
    (("సెలవు", "లీవ్", "అవుట్‌పాస్", "అవుట్ పాస్", "పాస్", "selavu"), "leave outpass pass"),
    (("అనుమతి", "ఆమోదం"), "approval pending"),
    (("గేట్", "బయట", "లోపల", "వాచ్‌మ్యాన్", "వాచ్ మాన్", "ఓవర్‌డ్యూ"), "gate outside overdue"),
    (("రూమ్", "గది", "బ్లాక్", "ప్రొఫైల్", "వివరాలు", "ekkada"), "room block hostel profile"),
    (("హాస్టల్", "హాస్టళ్లు"), "hostel"),
    (("ఫిర్యాదు", "కంప్లైంట్", "సమస్య"), "complaint"),
    (("ప్రకటన", "నోటీసు", "నోటీస్", "సమాచారం"), "announcement notice"),
    (("నోటిఫికేషన్",), "notification"),
    (("కాలేజ్ కోడ్", "కోడ్"), "college code"),
    (("కాలేజ్", "కళాశాల"), "college"),
    (("రోల్ నంబర్", "రోల్"), "roll number"),
    (("పాస్‌వర్డ్", "పాస్వర్డ్"), "password"),
    (("రిజిస్టర్", "నమోదు", "జాయిన్"), "join register activate"),
    (("సిబ్బంది", "వార్డెన్", "మెస్ ఇన్‌చార్జ్"), "staff warden"),
    (("విద్యార్థులు", "స్టూడెంట్లు", "మంది"), "students"),
    (("ఫీడ్‌బ్యాక్", "రేటింగ్", "రివ్యూ"), "feedback rating"),
    (("అత్యవసర", "ఎస్‌ఓఎస్"), "sos emergency"),
    (("నియమాలు", "రూల్స్", "సమయాలు", "టైమింగ్స్"), "rules timings"),
    (("ఈరోజు", "నేడు", "eroju", "ivala"), "today"),
]


def _detect_lang(q: str) -> str:
    if re.search(r"[\u0C00-\u0C7F]", q or ""):
        return "te"
    words = set(re.findall(r"[a-z]+", (q or "").lower()))
    if words & _TANGLISH_HINTS:
        return "tanglish"
    return "en"


def _expand_telugu_intents(q: str) -> str:
    ql = (q or "").lower()
    extra = []
    for kws, tags in _TELUGU_INTENT_MAP:
        if any(k in ql for k in kws):
            extra.append(tags)
    return (ql + " " + " ".join(extra)).strip()


def _L(lang: str, en: str, te: str, tanglish: str | None = None) -> str:
    if lang == "te":
        return te
    if lang == "tanglish":
        return tanglish or en
    return en


_DOMAIN_WORDS = (
    "menu", "breakfast", "lunch", "snacks", "snack", "dinner", "mess", "attendance", "present", "members",
    "leave", "outpass", "pass", "extension", "complaint", "hostel", "room", "block", "college",
    "code", "roll", "password", "register", "join", "login", "student", "staff", "warden",
    "watchman", "gate", "log", "outside", "overdue", "sos", "alert", "announcement", "notice",
    "feedback", "rating", "rule", "timing", "visiting", "wifi", "laundry", "emergency", "fee", "bill",
    "weekly", "timetable", "time table", "schedule", "food", "bhojanam", "tiffin", "selavu",
    "మెనూ", "భోజనం", "టిఫిన్", "హాజరు", "బిల్లు", "ఫీజు", "లీవ్", "సెలవు", "అవుట్", "గేట్",
    "రూమ్", "హాస్టల్", "ఫిర్యాదు", "కంప్లైంట్", "ప్రకటన", "కోడ్", "కాలేజ్", "రోల్", "పాస్",
)


def _match_chitchat(key, user, q, lang="en"):
    """Handle greetings, casual check-ins ('what are you doing'), thanks, and farewells naturally in EN/TE/Tanglish."""
    ql_orig = (q or "").strip()
    ql = re.sub(r"[^\w\s\u0C00-\u0C7F]+", " ", ql_orig.lower()).strip()
    if not ql:
        return None
    words = ql.split()
    meta = ASSISTANTS[key]
    who = ((user or {}).get("name") or "").strip().split(" ")[0]
    who_en = f", {who}" if who else ""
    who_te = f" {who} గారు" if who else ""
    focus = _ROLE_FOCUS[key]
    focus_te = _ROLE_FOCUS_TE[key]

    # Casual chitchat checks BEFORE domain-word exclusion for pure chitchat phrases
    if re.search(r"\b(bye+|byee+|goodbye|good bye|see ya|see you|cya|tata|good night|gn)\b", ql) or any(w in ql_orig for w in ("బై", "వెళ్తున్నా", "మళ్ళీ కలుద్దాం")):
        return _L(
            lang,
            f"Goodbye{who_en}! Have a great day. Come back anytime if you need help with {focus}.",
            f"వెళ్ళొస్తాను{who_te}! మీకు ఎప్పుడైనా {focus_te} గురించి సహాయం కావాలంటే నన్ను అడగండి.",
            f"Bye{who_en}! Meeku eppudaina {focus} gurinchi help kavalante adagandi.",
        )

    if re.search(r"\b(thanks|thank you|thank u|thx|tq|ty|dhanyavadalu)\b", ql) or any(w in ql_orig for w in ("ధన్యవాదాలు", "థాంక్స్")):
        return _L(
            lang,
            f"You're welcome{who_en}! Let me know if you need anything else regarding {focus}.",
            f"మీకు ధన్యవాదాలు{who_te}! {focus_te} గురించి ఇంకేమైనా తెలుసుకోవాలా?",
            f"You're welcome{who_en}! {focus} gurinchi inkemaina kavala?",
        )

    if (
        re.search(r"\b(how are you|how r u|how are u|hru|how do you do|how is it going|whats up|what s up|wassup|sup)\b", ql)
        or re.search(r"\b(what|wht|wt)\s+(are|r)?\s*(you|u)\s+(doing|doin|upto|up to)\b", ql)
        or ql in ("wyd", "what doing", "wht doing", "doing what")
        or re.search(r"\b(ela unnav|ela unnaru|bagunnava|bagunnara|em chesthunnav|em chestunnav|emchesthunnav|em chesthunnaru)\b", ql)
        or any(w in ql_orig for w in ("ఏం చేస్తున్నావ్", "ఏం చేస్తున్నారు", "ఏమి చేస్తున్నారు", "ఎలా ఉన్నావ్", "ఎలా ఉన్నారు", "బాగున్నావా", "బాగున్నారా"))
    ):
        return _L(
            lang,
            f"I'm doing great{who_en}, thanks for asking! I'm {meta['name']}, ready to help you with {focus}. What would you like to check?",
            f"నేను చాలా బాగున్నాను{who_te}! నేను {meta['name']} — ప్రస్తుతం మీ {focus_te} వివరాలు సహాయం చేయడానికి సిద్ధంగా ఉన్నాను. మీకు ఏ సమాచారం కావాలి?",
            f"Nenu chala bagunnanu{who_en}! Nenu {meta['name']}, mee {focus} gurinchi help cheyadaniki ready ga unnanu. Em check cheyali?",
        )

    if re.search(r"\b(who are you|who r u|what is your name|whats your name|what can you do|what do you do|introduce yourself)\b", ql) or any(w in ql_orig for w in ("మీరు ఎవరు", "నువ్వు ఎవరు", "నీ పేరు ఏంటి", "మీ పేరు ఏమిటి")) or ql in ("help", "help me", "సహాయం"):
        if lang == "te":
            return f"నేను {meta['name']}{who_te}! నేను మీ {focus_te} విషయాల్లో సహాయం చేస్తాను. దయచేసి మీ ప్రశ్న అడగండి."
        return meta["welcome"].format(name=who or "there")

    if any(w in ql for w in _DOMAIN_WORDS):
        return None

    if re.fullmatch(r"(hi+|hii+|hello+|helo+|hey+|hai+|namaste|namaskaram|good\s*(morning|afternoon|evening)|yo+|hola)(\s+(there|ai|bot|mate|buddy|friend|sir|madam))?", ql) or any(w in ql_orig for w in ("హాయ్", "హలో", "నమస్కారం", "నమస్తే")):
        if lang == "te":
            return f"నమస్కారం{who_te}! నేను {meta['name']}. {focus_te} గురించి ఏదైనా అడగండి."
        return meta["welcome"].format(name=who or "there")

    if re.fullmatch(r"(ok|okay|kk|k|fine|good|nice|cool|great|super|awesome|alright|sare|avunu)", ql) or ql_orig in ("సరే", "అవును", "ఓకే"):
        return _L(
            lang,
            f"Got it{who_en}! Feel free to ask a question or tap any of the suggested options below.",
            f"సరే{who_te}! కింది ప్రశ్నలలో ఒకదాన్ని ఎంచుకోండి లేదా మీ ప్రశ్న టైప్ చేయండి.",
            f"Sare{who_en}! Kindha unna suggestions tap cheyandi leda mee question type cheyandi.",
        )

    if len(words) <= 4 and any(w in words for w in ("hi", "hii", "hiii", "hello", "hey", "hai", "namaste")):
        if lang == "te":
            return f"నమస్కారం{who_te}! నేను {meta['name']}. {focus_te} గురించి ఏదైనా అడగండి."
        return meta["welcome"].format(name=who or "there")

    return None


def _menu_reply(m, week, ql, lang="en"):
    if any(w in ql for w in ("week", "weekly", "time table", "timetable", "schedule")):
        if not week:
            return _L(lang, "Weekly mess menu is not configured yet.", "వారపు మెస్ మెనూ ఇంకా సెట్ చేయబడలేదు.", "Weekly mess menu inka set cheyaledu."), ["Mess Menu"]
        order = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
        by_day = {(d.get("day") or d.get("_id")): d for d in week}
        lines = []
        for day in order:
            d = by_day.get(day)
            if d:
                lines.append(f"{day}: B={d.get('breakfast')} | L={d.get('lunch')} | S={d.get('snacks')} | D={d.get('dinner')}")
        hdr = _L(lang, "Weekly Mess Menu:\n", "వారపు మెస్ మెనూ:\n", "Weekly Mess Menu:\n")
        return hdr + "\n".join(lines), ["Mess Menu"]
    if m:
        meals = [x for x in ("breakfast", "lunch", "snacks", "dinner") if x in ql or (x == "snacks" and "snack" in ql)]
        lines = [f"{x.title()}: {m.get(x)}" for x in (meals or ["breakfast", "lunch", "snacks", "dinner"])]
        day_name = m.get("day") or m["_id"]
        hdr = _L(lang, f"Today's ({day_name}) menu: ", f"ఈరోజు ({day_name}) మెస్ మెనూ: ", f"Eroju ({day_name}) mess menu: ")
        return hdr + " | ".join(lines), ["Mess Menu"]
    return _L(lang, "Today's menu is not set yet.", "ఈరోజు మెనూ ఇంకా సెట్ చేయబడలేదు.", "Eroju menu inka set cheyaledu."), []


def _fallback_role(key, user, q, data, lang="en"):
    ql = _expand_telugu_intents(q)
    cid = (user or {}).get("college_id")
    docs = retrieve(ql, college_id=cid) if cid else []

    if key == "joinmate":
        if any(w in ql for w in ("password", "pass", "pwd")):
            return _L(
                lang,
                "Password must be at least 8 characters with uppercase, lowercase, a number, a special character (!@#$), and no spaces.",
                "పాస్‌వర్డ్ కనీసం 8 అక్షరాలు ఉండాలి (పెద్ద అక్షరం, చిన్న అక్షరం, అంకె, ప్రత్యేక చిహ్నం !@#$ తప్పనిసరి; ఖాళీలు ఉండకూడదు).",
                "Password minimum 8 chars undali (uppercase, lowercase, number, special char !@#$, spaces undakudadhu).",
            ), ["Registration Rules"]
        if any(w in ql for w in ("roll", "not found", "student id")):
            return _L(
                lang,
                "Roll numbers must be 4-16 uppercase letters/digits (e.g. 23281A1222). If it says 'not found', ask your College Admin to add your student record first before using 'Student join'.",
                "రోల్ నంబర్ 4-16 అక్షరాలు/అంకెలు ఉండాలి (ఉదా: 23281A1222). 'Roll number not found' అని వస్తే ముందుగా మీ కాలేజ్ అడ్మిన్‌ను మీ రికార్డు యాడ్ చేయమని చెప్పండి.",
                "Roll number 4-16 chars undali. 'Not found' ani vasthe mee College Admin ni mundu add cheyamani cheppandi.",
            ), ["Student Join Guide"]
        if any(w in ql for w in ("code", "college code")):
            return _L(
                lang,
                "Your College Code is a 4-12 character uppercase code provided by your College Admin. Enter it in 'Student join' (first time) or 'Student login' (after activation).",
                "కాలేజ్ కోడ్ అనేది మీ కాలేజ్ అడ్మిన్ ఇచ్చే 4-12 అక్షరాల కోడ్. మొదటిసారి 'Student join' లో, ఆ తర్వాత 'Student login' లో ఉపయోగించండి.",
                "College Code mee College Admin icche 4-12 character code. First time 'Student join' lo, tarvata 'Student login' lo use cheyandi.",
            ), ["College Code Guide"]
        if any(w in ql for w in ("register college", "new college", "register")):
            return _L(
                lang,
                "To register a new college, click 'Register college' on the top-right card, enter College Name, Admin Name, @gmail.com Email, and a strong Password. A unique College Code is generated automatically.",
                "కొత్త కాలేజ్ రిజిస్టర్ చేయడానికి కుడివైపు 'Register college' క్లిక్ చేసి కాలేజ్ పేరు, అడ్మిన్ పేరు, @gmail.com మెయిల్ మరియు బలమైన పాస్‌వర్డ్ నమోదు చేయండి. కాలేజ్ కోడ్ ఆటోమేటిక్‌గా వస్తుంది.",
                "New college register cheyataniki 'Register college' click chesi details enter cheyandi. Unique College Code automatic ga vastundi.",
            ), ["College Registration"]
        if any(w in ql for w in ("activate", "join", "how", "login", "already active")):
            return _L(
                lang,
                "First-time students: open 'Student join', enter your College Code, Roll Number, optional @gmail.com Email, and Password, then click Continue. Once activated, use 'Student login'.",
                "కొత్త విద్యార్థులు 'Student join' ట్యాబ్ ఓపెన్ చేసి కాలేజ్ కోడ్, రోల్ నంబర్, జిమెయిల్ మరియు కొత్త పాస్‌వర్డ్ ఇచ్చి Continue నొక్కండి. యాక్టివేట్ అయిన తర్వాత 'Student login' వాడండి.",
                "First-time students 'Student join' open chesi College Code, Roll Number, Password icchi Continue click cheyandi. Activate ayyaka 'Student login' vadandi.",
            ), ["Student Join Guide"]
        return _L(
            lang,
            "I'm JoinMate AI! Ask me about Student Join activation, College Code, Roll Number format, Password rules, Register College, or troubleshooting login errors.",
            "నేను JoinMate AI! స్టూడెంట్ జాయిన్, కాలేజ్ కోడ్, రోల్ నంబర్, పాస్‌వర్డ్ నియమాలు లేదా లాగిన్ సమస్యల గురించి అడగండి.",
            "Nenu JoinMate AI! Student Join, College Code, Roll Number, Password rules gurinchi adagandi.",
        ), ["Onboarding Guide"]

    if key == "campusadmin":
        col, st, act_s, pen_s = data["col"], data["students"], data["active_stu"], data["pending_stu"]
        ms = data.get("mess_summary") or {}
        if any(w in ql for w in ("mess fee", "mess bill", "revenue", "pending dues", "collected")):
            return _L(
                lang,
                f"College Mess Fee Summary ({data.get('mess_month')}): Revenue ₹{ms.get('total_revenue', 0)}, Collected ₹{ms.get('total_collected', 0)}, Pending Dues ₹{ms.get('total_pending_dues', 0)}, Pending Verifications: {ms.get('pending_verifications', 0)}.",
                f"కాలేజ్ మెస్ ఫీజు సారాంశం ({data.get('mess_month')}): మొత్తం బిల్లు ₹{ms.get('total_revenue', 0)}, వసూలు ₹{ms.get('total_collected', 0)}, పెండింగ్ బకాయి ₹{ms.get('total_pending_dues', 0)}, వెరిఫికేషన్ పెండింగ్: {ms.get('pending_verifications', 0)}.",
            ), ["Mess Fee Management"]
        if any(w in ql for w in ("code", "college", "stat", "overview", "summary", "report")):
            return _L(
                lang,
                f"{col.get('name', 'Your college')} (Code: {col.get('code', '-')}) has {len(st)} students ({act_s} active, {pen_s} pending join), {len(data['staff'])} staff, {len(data['hostels'])} hostels, {len(data['comp_open'])} open complaints, and {len(data['leaves'])} leave requests.",
                f"{col.get('name', 'మీ కాలేజ్')} (కోడ్: {col.get('code', '-')}) లో మొత్తం {len(st)} మంది విద్యార్థులు ({act_s} యాక్టివ్, {pen_s} జాయిన్ పెండింగ్), {len(data['staff'])} సిబ్బంది, {len(data['hostels'])} హాస్టళ్లు, {len(data['comp_open'])} ఓపెన్ ఫిర్యాదులు మరియు {len(data['leaves'])} సెలవు అభ్యర్థనలు ఉన్నాయి.",
            ), ["College Stats"]
        if any(w in ql for w in ("pending", "join", "activated", "student", "how many")):
            return _L(
                lang,
                f"Out of {len(st)} students, {act_s} have activated their accounts and {pen_s} have not completed Student Join yet.",
                f"మొత్తం {len(st)} మంది విద్యార్థుల్లో {act_s} మంది ఖాతా యాక్టివేట్ చేసుకున్నారు, {pen_s} మంది ఇంకా Student Join పూర్తి చేయలేదు.",
            ), ["Users Collection"]
        if "hostel" in ql:
            if not data["hostels"]:
                return _L(lang, "No hostels have been added yet. Use the Hostels section to create one.", "ఇంకా హాస్టళ్లు యాడ్ చేయలేదు. Hostels విభాగంలో యాడ్ చేయండి."), ["Hostels Collection"]
            h_txt = "; ".join(f"{h.get('name')} ({h.get('type')}, capacity {h.get('capacity') or 0}, warden {h.get('warden_name') or '-'})" for h in data["hostels"])
            return _L(lang, "Hostels: " + h_txt, "హాస్టళ్లు: " + h_txt), ["Hostels Collection"]
        if "complaint" in ql:
            return _L(
                lang,
                f"There are {len(data['comp_open'])} open complaint(s)." + (" Latest: " + "; ".join(f"{c['_id']} ({c.get('category')}, {c.get('status')})" for c in data["comp_open"][:4]) if data["comp_open"] else ""),
                f"ప్రస్తుతం {len(data['comp_open'])} ఓపెన్ ఫిర్యాదు(లు) ఉన్నాయి." + (" ఇటీవలి: " + "; ".join(f"{c['_id']} ({c.get('category')}, {c.get('status')})" for c in data["comp_open"][:4]) if data["comp_open"] else ""),
            ), ["Complaints Collection"]
        if "staff" in ql or "warden" in ql:
            s_txt = ", ".join(f"{w.get('name')} ({w.get('staff_type', 'Warden')})" for w in data["staff"][:8]) or ("ఇంకా సిబ్బంది లేరు" if lang == "te" else "none added yet.")
            return _L(lang, f"Total staff: {len(data['staff'])} — {s_txt}", f"మొత్తం సిబ్బంది: {len(data['staff'])} — {s_txt}"), ["Staff Records"]

    if key == "wardenmate":
        if any(w in ql for w in ("overdue", "sos", "alert", "emergency", "outside")):
            return _L(
                lang,
                f"Overdue students: {len(data['overdue'])}, currently outside: {len(data['outside'])}, open SOS alerts: {len(data['sos_open'])}." + (f" Overdue: {', '.join(l.get('student_name') for l in data['overdue'][:4])}." if data["overdue"] else ""),
                f"ఓవర్‌డ్యూ విద్యార్థులు: {len(data['overdue'])}, ప్రస్తుతం బయట ఉన్నవారు: {len(data['outside'])}, ఓపెన్ SOS అలర్టులు: {len(data['sos_open'])}." + (f" ఓవర్‌డ్యూ: {', '.join(l.get('student_name') for l in data['overdue'][:4])}." if data["overdue"] else ""),
            ), ["Leaves & SOS"]
        if "extension" in ql:
            return _L(
                lang,
                f"Pending extension requests: {len(data['exts'])}." + (" " + "; ".join(f"{e.get('student_name')} -> {e.get('requested_time')}" for e in data["exts"][:4]) if data["exts"] else ""),
                f"పెండింగ్ ఎక్స్‌టెన్షన్ అభ్యర్థనలు: {len(data['exts'])}." + (" " + "; ".join(f"{e.get('student_name')} -> {e.get('requested_time')}" for e in data["exts"][:4]) if data["exts"] else ""),
            ), ["Extensions"]
        if any(w in ql for w in ("leave", "approval", "pending", "parent")):
            return _L(
                lang,
                f"Leaves pending warden approval: {len(data['pend_w'])}; awaiting parent approval: {len(data['pend_p'])}." + (" Pending warden: " + "; ".join(f"{l.get('student_name')} to {l.get('destination')}" for l in data["pend_w"][:4]) if data["pend_w"] else ""),
                f"వార్డెన్ ఆమోదం కోసం పెండింగ్ సెలవులు: {len(data['pend_w'])}; తల్లిదండ్రుల అనుమతి కోసం: {len(data['pend_p'])}." + (" పెండింగ్: " + "; ".join(f"{l.get('student_name')} -> {l.get('destination')}" for l in data["pend_w"][:4]) if data["pend_w"] else ""),
            ), ["Leave Requests"]
        if "complaint" in ql:
            return _L(
                lang,
                f"Open complaints: {len(data['comp_open'])}." + (" Latest: " + "; ".join(f"{c['_id']} {c.get('category')} ({c.get('status')})" for c in data["comp_open"][:4]) if data["comp_open"] else ""),
                f"ఓపెన్ ఫిర్యాదులు: {len(data['comp_open'])}." + (" ఇటీవలి: " + "; ".join(f"{c['_id']} {c.get('category')} ({c.get('status')})" for c in data["comp_open"][:4]) if data["comp_open"] else ""),
            ), ["Complaints"]

    if key == "securegate":
        if any(w in ql for w in ("ready", "approved", "exit", "pass")):
            return _L(
                lang,
                f"Approved passes ready for exit: {len(data['ready'])}." + (" " + "; ".join(f"{l.get('student_name')}{(' (' + l['roll'] + ')') if l.get('roll') else ''} pass {l.get('pass_code')}" for l in data["ready"][:5]) if data["ready"] else ""),
                f"ఎగ్జిట్ కోసం సిద్ధంగా ఉన్న ఆమోదిత పాస్‌లు: {len(data['ready'])}." + (" " + "; ".join(f"{l.get('student_name')}{(' (' + l['roll'] + ')') if l.get('roll') else ''} పాస్ {l.get('pass_code')}" for l in data["ready"][:5]) if data["ready"] else ""),
            ), ["Gate Search"]
        if any(w in ql for w in ("outside", "overdue", "out", "return", "how many")):
            return _L(
                lang,
                f"Currently outside: {len(data['outside'])}, Overdue: {len(data['overdue'])}." + (" Overdue: " + ", ".join(f"{l.get('student_name')}{(' (' + l['roll'] + ')') if l.get('roll') else ''}" for l in data["overdue"][:5]) if data["overdue"] else ""),
                f"ప్రస్తుతం బయట ఉన్నవారు: {len(data['outside'])}, ఓవర్‌డ్యూ: {len(data['overdue'])}." + (" ఓవర్‌డ్యూ: " + ", ".join(f"{l.get('student_name')}{(' (' + l['roll'] + ')') if l.get('roll') else ''}" for l in data["overdue"][:5]) if data["overdue"] else ""),
            ), ["Outside / Overdue"]
        if "log" in ql or "activity" in ql or "recent" in ql:
            if not data["logs"]:
                return _L(lang, "No gate logs recorded yet.", "ఇంకా గేట్ లాగ్‌లు నమోదు కాలేదు."), ["Gate Logs"]
            lg_txt = "; ".join(f"{g.get('action')} {g.get('student_name', 'Student')} at {g.get('time')}" for g in data["logs"][:5])
            return _L(lang, "Recent gate logs: " + lg_txt, "ఇటీవలి గేట్ లాగ్‌లు: " + lg_txt), ["Gate Logs"]

    if key == "messmate":
        ms = data.get("mess_summary") or {}
        if any(w in ql for w in ("bill", "fee", "revenue", "due", "pending payment", "collected", "verification", "rate")):
            return _L(
                lang,
                f"Mess Billing ({data.get('mess_month')}): Daily Fee ₹{data.get('daily_fee', 110)} | Revenue ₹{ms.get('total_revenue', 0)} | Collected ₹{ms.get('total_collected', 0)} | Pending Dues ₹{ms.get('total_pending_dues', 0)} | Pending Verifications: {ms.get('pending_verifications', 0)}.",
                f"మెస్ బిల్లింగ్ ({data.get('mess_month')}): రోజువారీ ఫీజు ₹{data.get('daily_fee', 110)} | మొత్తం రెవెన్యూ ₹{ms.get('total_revenue', 0)} | వసూలు ₹{ms.get('total_collected', 0)} | పెండింగ్ బకాయి ₹{ms.get('total_pending_dues', 0)} | వెరిఫికేషన్ పెండింగ్: {ms.get('pending_verifications', 0)}.",
            ), ["Mess Fee Management"]
        if any(w in ql for w in ("attendance", "count", "present", "members", "how many", "students", "headcount", "ate", "eating")):
            return _L(
                lang,
                f"Today's mess attendance entries: {data['att_total']} (Breakfast: {data['meal_counts']['breakfast']}, Lunch: {data['meal_counts']['lunch']}, Snacks: {data['meal_counts']['snacks']}, Dinner: {data['meal_counts']['dinner']}).",
                f"ఈరోజు మెస్ హాజరు సంఖ్య: {data['att_total']} (అల్పాహారం: {data['meal_counts']['breakfast']}, లంచ్: {data['meal_counts']['lunch']}, స్నాక్స్: {data['meal_counts']['snacks']}, డిన్నర్: {data['meal_counts']['dinner']}).",
            ), ["Mess Attendance"]
        if any(w in ql for w in ("week", "weekly", "time table", "timetable", "schedule", "menu", "breakfast", "lunch", "snacks", "snack", "dinner", "eat", "food", "items")):
            return _menu_reply(data.get("menu_today"), data.get("week", []), ql, lang=lang)
        if any(w in ql for w in ("feedback", "rating", "issue", "review")):
            return _L(
                lang,
                f"Total feedback: {data['fb_count']}. Meal averages: {data['avgs'] or 'None yet'}. Repeated issues: {data['issues'] or 'None'}.",
                f"మొత్తం ఫీడ్‌బ్యాక్: {data['fb_count']}. భోజన రేటింగ్‌లు: {data['avgs'] or 'ఇంకా లేవు'}. సమస్యలు: {data['issues'] or 'లేవు'}.",
            ), ["Mess Feedback"]

    if key == "hostelbuddy":
        if any(w in ql for w in ("bill", "fee", "due", "paid", "payment", "pending amount")):
            b = data.get("bill") or {}
            return _L(
                lang,
                f"Your Mess Bill ({b.get('month')}): Present Days={b.get('present_days', 0)}, Daily Rate=₹{b.get('daily_fee', 110)}, Monthly Bill=₹{b.get('total_mess_fee', 0)}, Paid=₹{b.get('amount_paid', 0)}, Pending Due=₹{b.get('pending_amount', 0)} ({b.get('status')}).",
                f"మీ మెస్ బిల్లు ({b.get('month')}): హాజరు రోజులు={b.get('present_days', 0)}, రోజువారీ చార్జీ=₹{b.get('daily_fee', 110)}, మొత్తం బిల్లు=₹{b.get('total_mess_fee', 0)}, చెల్లించినది=₹{b.get('amount_paid', 0)}, పెండింగ్ బకాయి=₹{b.get('pending_amount', 0)} ({b.get('status')}).",
            ), ["Your Mess Bill"]
        if any(w in ql for w in ("room", "block", "hostel detail", "my hostel", "my profile", "roll", "profile")):
            return _L(
                lang,
                f"Your hostel profile: {user.get('name')} (Roll: {user.get('student_id')}), Hostel: {user.get('hostel') or 'Not set'}, Block: {user.get('block') or 'Not set'}, Room: {user.get('room') or 'Not set'}, College: {user.get('college_name')} ({user.get('college_code')}).",
                f"మీ హాస్టల్ వివరాలు: {user.get('name')} (రోల్: {user.get('student_id')}), హాస్టల్: {user.get('hostel') or 'సెట్ కాలేదు'}, బ్లాక్: {user.get('block') or '-'}, రూమ్: {user.get('room') or '-'}, కాలేజ్: {user.get('college_name')} ({user.get('college_code')}).",
            ), ["Your Profile"]
        if any(w in ql for w in ("leave", "outpass", "pass", "status")):
            if not data["leaves"]:
                return _L(lang, "You have no leave requests yet.", "మీకు ఇంకా సెలవు అభ్యర్థనలు లేవు."), ["Your Leave Records"]
            l = data["leaves"][0]
            return _L(
                lang,
                f"Your latest leave {l['_id']} to {l.get('destination')} is {str(l.get('status')).replace('_', ' ')} (Parent: {l.get('parent_status')}, Warden: {l.get('warden_status')})." + (f" Pass code: {l['pass_code']}." if l.get("pass_code") else ""),
                f"మీ తాజా సెలవు అభ్యర్థన {l['_id']} ({l.get('destination')}) స్థితి: {str(l.get('status')).replace('_', ' ')} (తల్లిదండ్రులు: {l.get('parent_status')}, వార్డెన్: {l.get('warden_status')})." + (f" పాస్ కోడ్: {l['pass_code']}." if l.get("pass_code") else ""),
            ), ["Your Leave Records"]
        if "complaint" in ql:
            if not data["complaints"]:
                return _L(lang, "You have not raised any complaints yet.", "మీరు ఇంకా ఎలాంటి ఫిర్యాదు నమోదు చేయలేదు."), ["Your Complaints"]
            c = data["complaints"][0]
            return _L(
                lang,
                f"Your latest complaint {c['_id']} ({c.get('category')}) is {c.get('status')} (assigned to {c.get('assigned_to')}).",
                f"మీ తాజా ఫిర్యాదు {c['_id']} ({c.get('category')}) స్థితి: {c.get('status')} ({c.get('assigned_to')} కు కేటాయించబడింది).",
            ), ["Your Complaints"]
        if "attendance" in ql:
            b = data.get("bill") or {}
            return _L(
                lang,
                f"Your mess attendance this month is {data['att_pct']}% ({b.get('present_days', 0)} present days, monthly bill ₹{b.get('total_mess_fee', 0)}).",
                f"ఈ నెల మీ మెస్ హాజరు {data['att_pct']}% ({b.get('present_days', 0)} హాజరు రోజులు, నెలవారీ బిల్లు ₹{b.get('total_mess_fee', 0)}).",
            ), ["Your Mess Attendance"]
        if any(w in ql for w in ("announcement", "notice", "notification", "alert")):
            ans = "; ".join(a.get("title", "") for a in data["anns"][:3]) or ("ప్రకటనలు లేవు" if lang == "te" else "No announcements yet")
            return _L(
                lang,
                f"You have {data['unread_n']} unread notification(s). Latest announcements: {ans}.",
                f"మీకు {data['unread_n']} చదవని నోటిఫికేషన్(లు) ఉన్నాయి. తాజా ప్రకటనలు: {ans}.",
            ), ["Announcements & Notifications"]
        if any(w in ql for w in ("week", "weekly", "time table", "timetable", "menu", "breakfast", "lunch", "snacks", "snack", "dinner", "eat", "food")):
            return _menu_reply(data.get("menu_today"), data.get("week", []), ql, lang=lang)

    if docs:
        return docs[0]["text"], [docs[0]["title"]]
    return _L(
        lang,
        f"I couldn't find an exact match in your authorized {ASSISTANTS[key]['name']} context. Try one of the suggested questions above, or ask specifically about {_ROLE_FOCUS[key]}.",
        f"మీ అధికారిక {ASSISTANTS[key]['name']} పరిధిలో దీనికి సరిపోయే సమాచారం కనపడలేదు. దయచేసి {_ROLE_FOCUS_TE[key]} గురించి అడగండి.",
        f"Mee authorized {ASSISTANTS[key]['name']} context lo exact match dorkaledu. Please {_ROLE_FOCUS[key]} gurinchi adagandi.",
    ), []


_MESS_KW = ("mess", "menu", "breakfast", "lunch", "snacks", "snack", "dinner", "tiffin", "bhojanam", "food", "meal", "meals", "feedback", "rating", "timetable", "time table", "mess fee", "mess bill")
_LEAVE_KW = ("leave", "outpass", "extension", "overdue", "approve leave", "parent approval", "selavu")
_COMP_KW = ("complaint", "complaints", "plumbing", "electrical", "wifi", "wi-fi")
_ADMIN_KW = ("register college", "college code", "add student", "delete student", "csv upload", "add staff", "remove staff", "hostel capacity", "create hostel", "add hostel", "verify payment", "mess payment settings")


def _has_kw(ql, kws):
    return any(re.search(r"\b" + re.escape(k) + r"\b", ql) for k in kws)


def _check_scope_redirect(key, q, lang="en"):
    """Enforce strict role boundaries and direct out-of-scope questions to the responsible module/role in EN/TE/Tanglish."""
    ql = _expand_telugu_intents(q)

    if key == "wardenmate":
        if _has_kw(ql, _MESS_KW) and not _has_kw(ql, ("complaint", "rules", "hostel rules")):
            return _L(
                lang,
                "That question belongs to the Mess module (menus, meal attendance, mess fees, and food feedback). Please go to Mess or ask the Mess Incharge (MessMate AI).",
                "ఈ ప్రశ్న మెస్ విభాగానికి సంబంధించినది (మెనూ, మెస్ హాజరు, మెస్ బిల్లు & ఫీడ్‌బ్యాక్). దయచేసి మెస్ ఇన్‌చార్జ్ (MessMate AI) ను అడగండి.",
                "Ee question Mess module ki sambandinchindi. Please Mess Incharge (MessMate AI) ni adagandi.",
            )
        if _has_kw(ql, _ADMIN_KW):
            return _L(
                lang,
                "College setup, student/staff onboarding, CSV upload, and hostel capacity management belong to the College Admin. Please go to Admin Panel or ask the College Admin.",
                "కాలేజ్ సెటప్, విద్యార్థులు/సిబ్బంది యాడ్ చేయడం మరియు హాస్టల్ నిర్వహణ కాలేజ్ అడ్మిన్ విభాగానికి సంబంధించినవి. దయచేసి College Admin ను అడగండి.",
                "College setup, student/staff management College Admin module lo untundi. Please College Admin ni adagandi.",
            )
        if _has_kw(ql, ("gate log", "mark exit", "mark return")):
            return _L(
                lang,
                "Live gate exit/return scanning and gate logs are handled by the Watchman at Gate Register.",
                "గేట్ ఎగ్జిట్/రిటర్న్ స్కానింగ్ మరియు గేట్ లాగ్‌లు వాచ్‌మ్యాన్ (Gate Register) విభాగంలో ఉంటాయి. దయచేసి వాచ్‌మ్యాన్‌ను అడగండి.",
            )

    elif key == "campusadmin":
        if _has_kw(ql, _MESS_KW) and not _has_kw(ql, ("mess fee", "mess bill", "revenue", "pending dues", "collected", "verification")):
            return _L(
                lang,
                "Daily mess menus, meal attendance, and food feedback belong to the Mess Incharge. Please check Mess & Feedback or ask the Mess Incharge (MessMate AI).",
                "రోజువారీ మెస్ మెనూ, భోజన హాజరు మరియు ఫుడ్ ఫీడ్‌బ్యాక్ మెస్ ఇన్‌చార్జ్ విభాగంలో ఉంటాయి. దయచేసి Mess Incharge ను అడగండి.",
                "Daily mess menu, attendance, feedback Mess Incharge chustharu. Please Mess Incharge (MessMate AI) ni adagandi.",
            )
        if _has_kw(ql, ("gate log", "mark exit", "mark return", "ready to exit", "approved passes")):
            return _L(
                lang,
                "Live gate pass verification and student exit/return logs are handled by the Watchman (SecureGate AI).",
                "గేట్ పాస్ వెరిఫికేషన్ మరియు విద్యార్థుల ఎగ్జిట్/రిటర్న్ లాగ్‌లు వాచ్‌మ్యాన్ (SecureGate AI) చూస్తారు.",
            )

    elif key == "securegate":
        if _has_kw(ql, _MESS_KW):
            return _L(
                lang,
                "That question belongs to the Mess module. Please go to Mess or ask the Mess Incharge (MessMate AI).",
                "ఈ ప్రశ్న మెస్ విభాగానికి సంబంధించినది. దయచేసి మెస్ ఇన్‌చార్జ్ (MessMate AI) ను అడగండి.",
                "Ee question Mess module ki sambandinchindi. Please Mess Incharge ni adagandi.",
            )
        if _has_kw(ql, _COMP_KW) or _has_kw(ql, ("approve leave", "parent approval", "extension", "pending warden", "announcement")):
            return _L(
                lang,
                "Leave approvals, extension decisions, and hostel complaints belong to the Hostel Warden. Please ask the Warden (WardenMate AI).",
                "సెలవు ఆమోదాలు, ఎక్స్‌టెన్షన్లు మరియు హాస్టల్ ఫిర్యాదులు వార్డెన్ విభాగంలో ఉంటాయి. దయచేసి వార్డెన్ (WardenMate AI) ను అడగండి.",
            )
        if _has_kw(ql, _ADMIN_KW) or _has_kw(ql, ("staff list", "student list", "hostel capacity", "college code")):
            return _L(
                lang,
                "Student/staff management and college administration belong to the College Admin (CampusAdmin AI).",
                "విద్యార్థులు/సిబ్బంది మరియు కాలేజ్ అడ్మిన్ వివరాలు కాలేజ్ అడ్మిన్ (CampusAdmin AI) చూస్తారు.",
            )

    elif key == "messmate":
        if _has_kw(ql, _LEAVE_KW) or _has_kw(ql, _COMP_KW) or _has_kw(ql, ("sos", "announcement", "curfew", "visiting")):
            return _L(
                lang,
                "Leave requests, outpasses, complaints, and SOS/hostel rules belong to the Hostel Warden. Please ask the Hostel Warden (WardenMate AI).",
                "సెలవు అభ్యర్థనలు, అవుట్‌పాస్‌లు, ఫిర్యాదులు మరియు హాస్టల్ నియమాలు వార్డెన్ విభాగానికి సంబంధించినవి. దయచేసి వార్డెన్ (WardenMate AI) ను అడగండి.",
                "Leave requests, outpasses, complaints Warden module lo untayi. Please Warden ni adagandi.",
            )
        if _has_kw(ql, ("gate", "exit", "return", "watchman", "pass code")):
            return _L(
                lang,
                "Gate pass verification and student exit/return tracking belong to the Watchman (SecureGate AI).",
                "గేట్ పాస్ వెరిఫికేషన్ మరియు ఎగ్జిట్/రిటర్న్ వివరాలు వాచ్‌మ్యాన్ (SecureGate AI) విభాగంలో ఉంటాయి.",
            )
        if _has_kw(ql, ("register college", "college code", "add student", "delete student", "csv upload", "add staff", "remove staff", "hostel capacity", "create hostel", "add hostel", "staff")):
            return _L(
                lang,
                "College, student, staff, and hostel administration belong to the College Admin. Please ask the College Admin (CampusAdmin AI).",
                "కాలేజ్, విద్యార్థులు, సిబ్బంది మరియు హాస్టళ్ల నిర్వహణ కాలేజ్ అడ్మిన్ విభాగంలో ఉంటుంది. దయచేసి College Admin ను అడగండి.",
            )

    elif key == "hostelbuddy":
        if _has_kw(ql, ("other student", "all students", "everyone", "another student", "classmate", "friend leave", "friend room", "all complaints", "staff list", "add student", "add staff", "verify payment", "mess revenue", "total collected")):
            return _L(
                lang,
                "For privacy, I only access your own hostel profile, leaves, mess bill, and complaints. Please ask your Hostel Warden or College Admin for college-wide or other students' queries.",
                "గోప్యత కారణంగా నేను మీ వ్యక్తిగత హాస్టల్, సెలవు, మెస్ బిల్లు మరియు ఫిర్యాదు వివరాలు మాత్రమే చూపించగలను. ఇతర వివరాలు కోసం వార్డెన్ లేదా కాలేజ్ అడ్మిన్‌ను సంప్రదించండి.",
            )
        if _has_kw(ql, ("gate log", "mark exit", "mark return", "who is outside")):
            return _L(
                lang,
                "Live gate logs and tracking who is outside belong to the Watchman and Hostel Warden.",
                "గేట్ లాగ్‌లు మరియు బయట ఉన్నవారి వివరాలు వాచ్‌మ్యాన్ మరియు వార్డెన్ చూస్తారు.",
            )

    elif key == "joinmate":
        if _has_kw(ql, ("today menu", "mess menu", "attendance", "my leave", "my room", "my complaint", "gate log", "overdue", "sos", "open complaints", "pending leave", "how many students", "how many members", "mess bill")):
            return _L(
                lang,
                "I help with public registration and login guidance (Student Join, College Code, Roll Number, Password rules, and College Registration). Please log in to your Student or Staff/Admin account to ask about live hostel/mess data.",
                "నేను కొత్త రిజిస్ట్రేషన్ మరియు లాగిన్ సహాయం కోసం మాత్రమే అందుబాటులో ఉన్నాను. లైవ్ హాస్టల్/మెస్ వివరాలు కోసం దయచేసి మీ Student లేదా Staff/Admin ఖాతాలో లాగిన్ అవ్వండి.",
            )

    return None


def answer(user, q, history=None):
    key = resolve_assistant_key(user)
    meta = ASSISTANTS[key]
    lang = _detect_lang(q)

    chat_reply = _match_chitchat(key, user, q, lang=lang)
    if chat_reply:
        return {
            "answer": chat_reply,
            "sources": [],
            "engine": "Rules",
            "assistant": get_assistant_profile(user, key),
        }

    redirect_msg = _check_scope_redirect(key, q, lang=lang)
    if redirect_msg:
        return {
            "answer": redirect_msg,
            "sources": ["Role Scope Policy"],
            "engine": "RBAC Guard",
            "assistant": get_assistant_profile(user, key),
        }

    builders = {
        "campusadmin": _ctx_campusadmin,
        "wardenmate": _ctx_wardenmate,
        "securegate": _ctx_securegate,
        "messmate": _ctx_messmate,
        "hostelbuddy": _ctx_hostelbuddy,
    }
    ctx, data = builders[key](user, q)
    cid = user.get("college_id")
    docs = retrieve(_expand_telugu_intents(q), college_id=cid)
    sources = [d["title"] for d in docs]

    lang_rule = (
        "\nIMPORTANT: The user wrote in Telugu script. Reply naturally and clearly in Telugu script (తెలుగు) using ONLY the authorized context."
        if lang == "te" else
        "\nIMPORTANT: The user wrote in Tanglish (Romanized Telugu). Reply in clear Tanglish or Telugu."
        if lang == "tanglish" else ""
    )
    system = meta["prompt"] + lang_rule + "\n\nAuthorized Live HostelNexa Context:\n" + "\n".join(ctx)
    out = llm(system, q, 600, history=history)
    if out:
        return {
            "answer": out.strip(),
            "sources": sources,
            "engine": engine_name() + " + RAG",
            "assistant": get_assistant_profile(user, key),
        }

    ans, fb_sources = _fallback_role(key, user, q, data, lang=lang)
    return {
        "answer": ans,
        "sources": fb_sources or sources,
        "engine": "Rules + RAG",
        "assistant": get_assistant_profile(user, key),
    }


def answer_public(q, history=None, tab="student_join"):
    meta = ASSISTANTS["joinmate"]
    lang = _detect_lang(q)
    chat_reply = _match_chitchat("joinmate", None, q, lang=lang)
    if chat_reply:
        return {
            "answer": chat_reply,
            "sources": [],
            "engine": "Rules",
            "assistant": get_assistant_profile(None, "joinmate"),
        }
    redirect_msg = _check_scope_redirect("joinmate", q, lang=lang)
    if redirect_msg:
        return {
            "answer": redirect_msg,
            "sources": ["Onboarding Scope"],
            "engine": "RBAC Guard",
            "assistant": get_assistant_profile(None, "joinmate"),
        }
    ctx, data = _ctx_joinmate(tab)
    lang_rule = (
        "\nIMPORTANT: Reply in Telugu script (తెలుగు)." if lang == "te"
        else "\nIMPORTANT: Reply in clear Tanglish." if lang == "tanglish" else ""
    )
    system = meta["prompt"] + lang_rule + "\n\nPublic Onboarding Rules:\n" + "\n".join(ctx)
    out = llm(system, q, 500, history=history)
    if out:
        return {
            "answer": out.strip(),
            "sources": ["HostelNexa Registration Guide"],
            "engine": engine_name(),
            "assistant": get_assistant_profile(None, "joinmate"),
        }
    ans, fb_sources = _fallback_role("joinmate", None, q, data, lang=lang)
    return {
        "answer": ans,
        "sources": fb_sources,
        "engine": "Rules",
        "assistant": get_assistant_profile(None, "joinmate"),
    }

def draft_announcement(notes="", kind="announcement", title="", date="", time="", venue="", audience="all"):
    raw = (notes or "").strip()
    # Strip any prior template wrapper so repeated clicks never stack greetings or signatures
    cleaned = re.sub(r"^\s*dear\s+[^,\n]{1,40}[,:\n]+", "", raw, flags=re.I)
    cleaned = re.sub(r"^\s*(?:this\s+is\s+to\s+inform\s+(?:all\s+students|[\w\s-]{1,30}\s+residents)\s+that\s+|you\s+are\s+invited\s+to\s+attend\s+a\s+meeting\s+regarding:\s*)", "", cleaned, flags=re.I)
    cleaned = re.sub(r"[\s\n]*[-–—]?\s*(?:hostel\s+warden|hostel\s+administration|hostel\s+office)\.?\s*$", "", cleaned, flags=re.I)
    cleaned = re.sub(r"[\s\n]*(?:please\s+take\s+note\s+and\s+cooperate(?:\s+with\s+the\s+hostel\s+staff)?|kindly\s+be\s+punctual\s+and\s+share\s+any\s+concerns\s+during\s+the\s+session)\.?\s*$", "", cleaned, flags=re.I).strip(" .\n")

    t_clean = (title or "").strip()
    if not cleaned and not t_clean:
        if kind == "meeting":
            return (
                "Dear Students,\n\n"
                "A hostel meeting has been scheduled to discuss important campus updates and resident welfare.\n"
                + (f"Date: {date}\n" if date else "Date: [Enter Date]\n")
                + (f"Time: {time}\n" if time else "Time: [Enter Time]\n")
                + (f"Venue: {venue}\n" if venue else "Venue: Common Hall\n")
                + "\nAll students are requested to attend on time.\n\n- Hostel Office"
            )
        return (
            "Dear Students,\n\n"
            "Please take note of this important hostel update. Kindly follow the instructions shared by the hostel administration and cooperate with the staff.\n\n"
            "- Hostel Office"
        )

    prompt_parts = [f"Type: {kind}", f"Audience: {audience}"]
    if t_clean:
        prompt_parts.append(f"Title: {t_clean}")
    if cleaned:
        prompt_parts.append(f"Notes: {cleaned}")
    if date:
        prompt_parts.append(f"Date: {date}")
    if time:
        prompt_parts.append(f"Time: {time}")
    if venue:
        prompt_parts.append(f"Venue: {venue}")

    out = llm(
        "Write a clear, polished, professional hostel " + kind + " for college students (60-110 words) from the details provided. "
        "Include any date, time, venue, and audience clearly. Do not repeat greetings. Return only the final notice text.",
        "\n".join(prompt_parts),
        280,
    )
    if out:
        return out.strip()

    greeting = "Dear Students," if audience == "all" else f"Dear {audience} Residents,"
    target = "all students" if audience == "all" else f"{audience} residents"
    subject_line = cleaned or t_clean
    if subject_line and not subject_line.endswith((".", "!", "?")):
        subject_line += "."

    if kind == "meeting":
        meta_lines = []
        if date:
            meta_lines.append(f"Date: {date}")
        if time:
            meta_lines.append(f"Time: {time}")
        if venue:
            meta_lines.append(f"Venue: {venue}")
        details = ("\n" + "\n".join(meta_lines) + "\n") if meta_lines else "\n"
        return (
            f"{greeting}\n\n"
            f"You are invited to attend a meeting regarding: {subject_line}"
            f"{details}\n"
            "Kindly be punctual and share any concerns during the session.\n\n"
            "- Hostel Administration"
        )

    extra = ""
    if date or time or venue:
        bits = [b for b in (f"Date: {date}" if date else "", f"Time: {time}" if time else "", f"Location: {venue}" if venue else "") if b]
        extra = "\n\n" + " | ".join(bits)
    body_text = subject_line[0].lower() + subject_line[1:] if len(subject_line) > 1 and t_clean and not cleaned else subject_line
    return (
        f"{greeting}\n\n"
        f"This is to inform {target} that {body_text}"
        f"{extra}\n\n"
        "Please take note and cooperate with the hostel staff.\n\n"
        "- Hostel Administration"
    )


# ---------------- AI leave assistant: natural language -> form ----------------
WD = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
MONTHS = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6, "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12}
_MN = r"(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\b"
_DATE = re.compile(r"day after tomorrow|tomorrow|today|tonight|(?:next\s+)?(?:" + "|".join(WD) + r")|\d{1,2}(?:st|nd|rd|th)?\s*" + _MN + r"|" + _MN + r"\s*\d{1,2}(?:st|nd|rd|th)?\b|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?")
_TIME = re.compile(r"(\d{1,2})(?::(\d{2}))?\s*(am|pm)")
_BOUND = {"on", "from", "for", "because", "till", "until", "and", "by", "at", "with", "tomorrow", "today", "tonight", "next", "this", "to"} | set(WD)
_SKIP = {"go", "be", "leave", "visit", "attend", "meet", "see", "take", "get", "reach", "come", "return", "the", "a", "an", "my", "need", "want"}

def _to_date(s, now):
    s = s.strip()
    if s == "day after tomorrow": return (now + timedelta(days=2)).date()
    if s == "tomorrow": return (now + timedelta(days=1)).date()
    if s in ("today", "tonight"): return now.date()
    for i, w in enumerate(WD):
        if s.endswith(w): return (now + timedelta(days=((i - now.weekday()) % 7) or 7)).date()
    m = re.match(r"(\d{1,2})[/-](\d{1,2})", s)
    if m: d, mo = int(m.group(1)), int(m.group(2))
    else:
        dm, mm = re.search(r"\d{1,2}", s), re.search(_MN, s)
        d, mo = int(dm.group(0)), MONTHS[mm.group(0)[:3]]
    try:
        x = datetime(now.year, mo, d).date()
        return x if x >= (now - timedelta(days=1)).date() else datetime(now.year + 1, mo, d).date()
    except ValueError:
        return None

def parse_leave_text(text):
    now = now_ist()
    out = llm("Extract hostel leave details. Today is " + now.strftime("%A %Y-%m-%d %H:%M") + ". Reply ONLY JSON: {\"destination\": string, \"reason\": string, \"from_dt\": \"YYYY-MM-DDTHH:MM\", \"to_dt\": \"YYYY-MM-DDTHH:MM\"}", text, 200)
    if out:
        try:
            d = json.loads(re.search(r"\{.*\}", out, re.S).group(0)); datetime.fromisoformat(d["from_dt"]); datetime.fromisoformat(d["to_dt"])
            d["engine"] = "LLM"; return d
        except Exception:
            pass
    t = text.lower()
    dates = [x for x in (_to_date(m.group(0), now) for m in _DATE.finditer(t)) if x]
    times = []
    for h, mi, ap in _TIME.findall(t):
        h = int(h) % 12 + (12 if ap == "pm" else 0); times.append(dtime(h, int(mi or 0)))
    d1 = dates[0] if dates else now.date()
    n = re.search(r"for\s+(\d+)\s+days?", t)
    d2 = dates[1] if len(dates) > 1 else (d1 + timedelta(days=int(n.group(1)))) if n else d1
    t1 = times[0] if times else (now + timedelta(hours=1)).replace(minute=0).time()
    t2 = times[1] if len(times) > 1 else (dtime(20, 0) if d2 != d1 else (datetime.combine(d1, t1) + timedelta(hours=5)).time())
    f, to = datetime.combine(d1, t1), datetime.combine(d2, t2)
    if to <= f: to = f + timedelta(hours=5)
    dest = ""
    for m in re.finditer(r"\b(?:to|at|in|towards)\s+(?=([A-Za-z]+(?:\s+[A-Za-z]+){0,3}))", text):
        w = m.group(1).split()
        while w and (w[0].lower() in _SKIP or w[0].lower() == "to"): w.pop(0)
        keep = []
        for x in w:
            if x.lower() in _BOUND: break
            keep.append(x)
        if keep: dest = " ".join(keep).title(); break
    reason = ""
    for m in re.finditer(r"\b(?:for|because of|because)\s+(?!\d)(.+?)(?:[.,]|$)", text):
        reason = m.group(1).strip()
    kw = next((k for k in ["marriage", "wedding", "function", "hospital", "sick", "exam", "interview", "festival", "family"] if k in t), "")
    return {"destination": dest, "reason": (reason or kw or "Personal work").capitalize(), "from_dt": f.strftime("%Y-%m-%dT%H:%M"), "to_dt": to.strftime("%Y-%m-%dT%H:%M"), "engine": "Rules"}

# ---------------- AI insight for the warden ----------------
def leave_insight(l):
    uid, now = l["student_id"], now_ist()
    mine = [x for x in db.leaves.find({"student_id": uid}) if x["_id"] != l["_id"]]
    recent = [x for x in mine if x["created_at"] >= (now - timedelta(days=30)).isoformat()]
    late = sum(1 for x in mine if x.get("status") == "OVERDUE" or x.get("late_minutes", 0) > 15)
    hours = (datetime.fromisoformat(l["to_dt"]) - datetime.fromisoformat(l["from_dt"])).total_seconds() / 3600
    flags, score = [], 0
    if len(recent) >= 3: flags.append(f"{len(recent)} requests in last 30 days"); score += 1
    if late: flags.append(f"{late} late/overdue return(s) before"); score += 2
    if hours > 72: flags.append(f"long leave ({int(hours // 24)} days)"); score += 1
    pct = attendance_pct(uid)
    if pct < 50: flags.append(f"low mess attendance ({pct}%)"); score += 0
    level, rec = ("good", "Recommend: approve") if score == 0 else ("warn", "Recommend: review before approving") if score <= 2 else ("risk", "Recommend: talk to the student first")
    summary = f"{l['student_name']} wants to go to {l['destination']} for {int(hours)} hour(s). Parent: {l.get('parent_status', '').lower().replace('_', ' ')}. {len(mine)} earlier request(s)."
    nice = llm("Write one short sentence (max 25 words) summarising this hostel leave request for the warden.", summary + " Flags: " + ", ".join(flags), 80)
    return {"level": level, "recommendation": rec, "flags": flags, "summary": nice.strip() if nice else summary}

def summarize_feedback(items, averages):
    if not items: return "No feedback yet."
    low = sorted(averages.items(), key=lambda x: x[1])[0]
    text = f"{len(items)} ratings so far. Lowest rated meal: {low[0]} ({low[1]} stars)."
    nice = llm("Summarise hostel mess feedback for the warden in 2 short sentences with one action suggestion.", text + " Remarks: " + " | ".join(i["remarks"] for i in items[:20] if i["remarks"]), 150)
    return nice.strip() if nice else text


def _format_duration_text(delta: timedelta) -> tuple[str, float]:
    total_mins = max(0, int(delta.total_seconds() // 60))
    hours_total = round(delta.total_seconds() / 3600.0, 2)
    days, rem_mins = divmod(total_mins, 1440)
    hrs, mins = divmod(rem_mins, 60)
    parts = []
    if days:
        parts.append(f"{days} Day{'s' if days != 1 else ''}")
    if hrs:
        parts.append(f"{hrs} Hour{'s' if hrs != 1 else ''}")
    if mins and not days:
        parts.append(f"{mins} Min{'s' if mins != 1 else ''}")
    return (" ".join(parts) if parts else "0 Mins"), hours_total


def assist_leave_application(student: dict, d: dict, max_days: int = 7) -> dict:
    """Validate structured leave fields, detect conflicts/mismatches, and suggest clearer wording without inventing facts."""
    leave_type = (d.get("leave_type") or "Home Leave").strip()
    leave_category = (d.get("leave_category") or "Overnight Leave").strip()
    dest = (d.get("destination") or "").strip()
    reason = (d.get("reason") or "").strip()
    detail = (d.get("detailed_explanation") or "").strip()
    contact = (d.get("contact_number") or "").strip()
    emg = (d.get("emergency_contact") or "").strip()
    has_doc = bool(d.get("has_supporting_doc") or d.get("supporting_doc_name"))
    from_dt_s = (d.get("from_dt") or "").strip()
    to_dt_s = (d.get("to_dt") or "").strip()
    polish_only = bool(d.get("polish_only", False))

    issues = []
    suggestions = []
    duration_text = "-"
    duration_hours = 0.0
    now = now_ist()

    f = t = None
    if not from_dt_s or not to_dt_s:
        issues.append("Select both Departure (From Date/Time) and Expected Return (To Date/Time).")
    else:
        try:
            f = datetime.fromisoformat(from_dt_s)
            t = datetime.fromisoformat(to_dt_s)
            if t <= f:
                issues.append("Expected Return date/time must be after the Departure date/time.")
            else:
                duration_text, duration_hours = _format_duration_text(t - f)
                if f < now - timedelta(minutes=30):
                    issues.append("Departure date/time cannot be in the past.")
                if (t - f).days > max_days:
                    issues.append(f"Leave duration exceeds your hostel limit of {max_days} days. Please shorten dates or contact the warden.")
                # Check overlapping active leave applications
                active_statuses = ("PENDING_PARENT", "PENDING_WARDEN", "APPROVED", "OUT", "OVERDUE")
                for lv in db.leaves.find({"student_id": student["_id"], "status": {"$in": active_statuses}}):
                    try:
                        lf, lt = datetime.fromisoformat(lv["from_dt"]), datetime.fromisoformat(lv["to_dt"])
                        if f < lt and t > lf:
                            issues.append(f"Overlaps with your active leave request {lv['_id']} ({lv['from_dt'].replace('T', ' ')} to {lv['to_dt'].replace('T', ' ')}).")
                            break
                    except Exception:
                        continue
        except ValueError:
            issues.append("Enter valid departure and expected return dates/times.")

    if not polish_only:
        if len(dest) < 2:
            issues.append("Enter your Destination / Place Visiting.")
        if len(reason) < 4:
            issues.append("Enter a clear Reason for Leave (at least a few words).")
        elif reason.lower() in ("leave", "outpass", "outing", "home", "personal", "emergency", "medical", "work", "na", "none"):
            suggestions.append("Your leave reason is very brief. Add a specific reason (e.g., family function, medical checkup, weekend home visit) so your parent and warden can review quickly.")

    if f and t and t > f:
        if leave_category == "Day Out / Short Outing" and duration_hours > 18:
            suggestions.append(f"Your selected duration is {duration_text}. Consider switching Leave Category to 'Overnight Leave' or 'Multiple-Day Leave'.")
        elif leave_category == "Multiple-Day Leave" and duration_hours < 20:
            suggestions.append(f"Your selected duration is {duration_text}. For same-day or short trips, 'Day Out / Short Outing' or 'Overnight Leave' may fit better.")
        elif leave_category == "Overnight Leave" and duration_hours > 48:
            suggestions.append(f"Your selected duration is {duration_text}. For stays longer than 2 days, consider selecting 'Multiple-Day Leave'.")

    combined_txt = f"{reason} {detail}".lower()
    if any(w in combined_txt for w in ("hospital", "doctor", "fever", "sick", "medical", "clinic", "surgery", "health", "injury")) and leave_type not in ("Medical Leave", "Emergency Leave"):
        suggestions.append("Your reason mentions a health/medical matter. Consider selecting 'Medical Leave' (or 'Emergency Leave') as the Leave Type.")
    if any(w in combined_txt for w in ("urgent", "emergency", "accident", "critical")) and leave_type != "Emergency Leave":
        suggestions.append("If this is urgent, switching Leave Type to 'Emergency Leave' helps prioritize warden review.")

    if leave_type == "Medical Leave" and not has_doc:
        suggestions.append("Medical Leave Tip: Upload a doctor's prescription, clinic slip, or medical document if available to speed up approval.")
    elif leave_type == "Emergency Leave":
        if not emg:
            suggestions.append("Emergency Leave Tip: Provide an Emergency Contact number so the hostel office can reach your guardian immediately if needed.")
        if len(detail) < 10:
            suggestions.append("Emergency Leave Tip: Add brief emergency details in Detailed Explanation so the warden understands the urgency.")
    elif leave_type == "Home Leave" and not dest:
        suggestions.append("Home Leave Tip: Specify your hometown/address destination and expected return time.")

    if contact and not re.fullmatch(r"[6-9]\d{9}", re.sub(r"\D", "", contact)[-10:] if len(re.sub(r"\D", "", contact)) >= 10 else contact):
        suggestions.append("Check your Contact Number During Leave — enter a valid 10-digit mobile number.")

    # Build clearer wording suggestion strictly from entered fields (never invent new facts)
    suggested_reason = reason
    suggested_explanation = detail
    engine = "Rules"

    base_reason = reason or detail
    if base_reason:
        cleaned = re.sub(r"\s+", " ", base_reason).strip().rstrip(".")
        cap_reason = cleaned[0].upper() + cleaned[1:] if cleaned else cleaned
        prompt = (
            "Rewrite the student's leave reason and explanation to be polite, clear, and formal for a college hostel warden. "
            "STRICT RULE: Use ONLY the facts provided below. Never invent dates, times, places, medical symptoms, events, or names. "
            f"Leave Type: {leave_type}. Category: {leave_category}. Destination: {dest or 'not specified'}. "
            f"Reason: {reason}. Detailed Explanation: {detail or 'none'}. "
            "Reply ONLY JSON: {\"reason\": \"concise 1-line reason\", \"explanation\": \"polite 1-2 sentence explanation\"}."
        )
        out = llm("Hostel leave application writing assistant. Never hallucinate facts.", prompt, 180)
        if out:
            try:
                parsed = json.loads(re.search(r"\{.*\}", out, re.S).group(0))
                if isinstance(parsed.get("reason"), str) and parsed["reason"].strip():
                    suggested_reason = parsed["reason"].strip()[:160]
                if isinstance(parsed.get("explanation"), str) and parsed["explanation"].strip():
                    suggested_explanation = parsed["explanation"].strip()[:400]
                engine = "LLM"
            except Exception:
                pass
        if engine == "Rules":
            suggested_reason = cap_reason
            place_part = f" to {dest}" if dest else ""
            dur_part = f" for {duration_text}" if duration_text != "-" else ""
            if detail:
                d_clean = re.sub(r"\s+", " ", detail).strip().rstrip(".")
                suggested_explanation = f"Requesting {leave_type.lower()} ({leave_category.lower()}){place_part}{dur_part}. {d_clean[0].upper() + d_clean[1:]}."
            else:
                suggested_explanation = f"Requesting {leave_type.lower()} ({leave_category.lower()}){place_part}{dur_part} due to: {cap_reason}."

    return {
        "ready": len(issues) == 0,
        "issues": issues,
        "suggestions": suggestions,
        "duration_text": duration_text,
        "duration_hours": duration_hours,
        "suggested_reason": suggested_reason,
        "suggested_explanation": suggested_explanation,
        "engine": engine,
    }
    return nice.strip() if nice else text