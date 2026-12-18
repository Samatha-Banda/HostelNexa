import os, re, html as _h, smtplib, requests, traceback
from datetime import datetime
from email.message import EmailMessage
from dotenv import load_dotenv
from db import db, new_id
from time_sync import now_iso

load_dotenv(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env"))


# now_iso is imported from time_sync for real synced IST timestamps


def notify(user_id, title, message, type="info", college_id=None):
    if not user_id:
        return
    doc = {"_id": new_id("N"), "user_id": user_id, "title": title,
           "message": message, "type": type, "read": False, "created_at": now_iso()}
    if college_id:
        doc["college_id"] = college_id
    db.notifications.insert_one(doc)


def notify_role(role, title, message, type="info", college_id=None):
    q = {"role": role}
    if college_id:
        q["college_id"] = college_id
    for u in db.users.find(q):
        notify(u["_id"], title, message, type, college_id=u.get("college_id") or college_id)


def smtp_ready():
    return bool((os.getenv("SMTP_HOST") or "").strip() and (os.getenv("SMTP_USER") or "").strip() and (os.getenv("SMTP_PASS") or "").strip())


def sms_ready():
    return bool((os.getenv("TWILIO_SID") and os.getenv("TWILIO_TOKEN") and os.getenv("TWILIO_FROM")) or os.getenv("FAST2SMS_KEY"))


def send_email(to, subject, body, html=None, college_id=None):
    """Returns 'sent', 'not_configured', 'no_address' or 'failed: reason'."""
    to = (to or "").strip()
    if not to:
        status = "no_address"
    elif not smtp_ready():
        status = "not_configured"
    else:
        host = (os.getenv("SMTP_HOST") or "").strip()
        port = int((os.getenv("SMTP_PORT") or "587").strip() or 587)
        user = (os.getenv("SMTP_USER") or "").strip()
        pw = re.sub(r"\s+", "", os.getenv("SMTP_PASS") or "")
        sender_raw = (os.getenv("SMTP_FROM") or user).strip()
        sender = sender_raw if ("<" in sender_raw and ">" in sender_raw) else f"HostelNexa <{sender_raw}>"
        try:
            m = EmailMessage()
            m["From"] = sender
            m["To"] = to
            m["Subject"] = subject
            m.set_content(body)
            if html:
                m.add_alternative(html, subtype="html")
            if port == 465:
                with smtplib.SMTP_SSL(host, port, timeout=15) as s:
                    s.login(user, pw)
                    s.send_message(m)
            else:
                with smtplib.SMTP(host, port, timeout=15) as s:
                    s.ehlo()
                    s.starttls()
                    s.ehlo()
                    s.login(user, pw)
                    s.send_message(m)
            status = "sent"
        except Exception as e:
            status = "failed: " + str(e)[:140]
            print(f"[EMAIL ERROR] host={host}:{port} user={user} to={to} err={e!r}")
            traceback.print_exc()
    log_doc = {"_id": new_id("E"), "to": to, "subject": subject, "status": status, "created_at": now_iso()}
    if college_id:
        log_doc["college_id"] = college_id
    db.email_log.insert_one(log_doc)
    print(f"[EMAIL {status}] to={to} | {subject}")
    return status


def send_sms(phone, text):
    """Optional SMS through Twilio or Fast2SMS. Returns 'sent', 'not_configured' or 'failed: reason'."""
    if not phone:
        return "no_address"
    num = "".join(c for c in str(phone) if c.isdigit())[-10:]
    try:
        if os.getenv("TWILIO_SID") and os.getenv("TWILIO_TOKEN") and os.getenv("TWILIO_FROM"):
            r = requests.post(f"https://api.twilio.com/2010-04-01/Accounts/{os.getenv('TWILIO_SID')}/Messages.json", timeout=12,
                              auth=(os.getenv("TWILIO_SID"), os.getenv("TWILIO_TOKEN")), data={"To": "+91" + num, "From": os.getenv("TWILIO_FROM"), "Body": text})
            r.raise_for_status(); status = "sent"
        elif os.getenv("FAST2SMS_KEY"):
            r = requests.post("https://www.fast2sms.com/dev/bulkV2", timeout=12, headers={"authorization": os.getenv("FAST2SMS_KEY")},
                              json={"route": "q", "message": text, "numbers": num})
            r.raise_for_status(); status = "sent" if r.json().get("return") else "failed: " + str(r.json().get("message"))
        else:
            status = "not_configured"
    except Exception as e:
        status = "failed: " + str(e)[:110]
    print(f"[SMS {status}] to={num}")
    return status
