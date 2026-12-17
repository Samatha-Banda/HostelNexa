import os, html as _h, smtplib, requests
from datetime import datetime
from email.message import EmailMessage
from db import db, new_id


def now_iso():
    return datetime.now().isoformat(timespec="seconds")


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
    return bool(os.getenv("SMTP_HOST") and os.getenv("SMTP_USER") and os.getenv("SMTP_PASS"))


def sms_ready():
    return bool((os.getenv("TWILIO_SID") and os.getenv("TWILIO_TOKEN") and os.getenv("TWILIO_FROM")) or os.getenv("FAST2SMS_KEY"))


def send_email(to, subject, body, html=None, college_id=None):
    """Returns 'sent', 'not_configured', 'no_address' or 'failed: reason'."""
    if not to:
        status = "no_address"
    elif not smtp_ready():
        status = "not_configured"
    else:
        try:
            m = EmailMessage()
            m["From"] = f"HostelNexa <{os.getenv('SMTP_FROM') or os.getenv('SMTP_USER')}>"; m["To"] = to; m["Subject"] = subject
            m.set_content(body)
            if html: m.add_alternative(html, subtype="html")
            with smtplib.SMTP(os.getenv("SMTP_HOST"), int(os.getenv("SMTP_PORT") or 587), timeout=12) as s:
                s.starttls(); s.login(os.getenv("SMTP_USER"), os.getenv("SMTP_PASS").replace(" ", "")); s.send_message(m)
            status = "sent"
        except Exception as e:
            status = "failed: " + str(e)[:110]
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
