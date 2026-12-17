# HostelNexa Smart Agent (v3)

Student + Warden portals. Parents approve leave from a link (no login).

## Run
    cd HostelNexa/backend
    python -m venv venv
    venv\Scripts\activate            (Mac/Linux: source venv/bin/activate)
    pip install -r requirements.txt
    uvicorn main:app --reload --port 8000
Open http://localhost:8000   Logins: student@hostel.com / warden@hostel.com  (password Pass@123)

## Sign-up rules
- Phone numbers: exactly 10 digits, digits only, starting with 6-9 (student and parent numbers must differ)
- Emails (student and parent): must be a Gmail address, name@gmail.com
- Password: 8+ characters with uppercase, lowercase, number and special character

## Automatic parent email (Gmail) - do this once
1. Use a Gmail account for the project. Turn on 2-Step Verification: myaccount.google.com/security
2. Open myaccount.google.com/apppasswords and create an App Password (16 letters).
3. In backend folder copy `.env.example` to `.env`, remove the # from the SMTP lines and fill your Gmail and the App Password.
4. Restart the server. Warden dashboard warning disappears and parents receive the email automatically.

## Parent opens the link on their phone
The link uses the address you opened the app with. For a phone to open it:
- Same Wi-Fi: start with `uvicorn main:app --host 0.0.0.0 --port 8000`, then open the app on the PC as http://<PC-IP>:8000 (find IP with `ipconfig`).
- Anywhere: install ngrok, run `ngrok http 8000`, put the https address in `.env` as PUBLIC_URL, restart.
- Or deploy the backend (Render/Railway) and set PUBLIC_URL.

## Flow
Student applies (or types it to the AI) -> agent emails/SMS parent -> parent taps Approve -> warden sees parent response + AI insight -> Approve -> pass -> Warden Gate Register: Mark exit / Mark return -> overdue alerts.

## AI and automation
- AI leave assistant: type a sentence, form is filled.
- AI insight on each leave request for the warden; AI summary of mess feedback; complaint auto-classification and routing.
- Automation: auto parent reminder, overdue monitor, optional auto-approval of short leaves (Warden > Rules), live agent activity feed.
- Set ANTHROPIC_API_KEY to use a real LLM; otherwise a built-in engine is used.
