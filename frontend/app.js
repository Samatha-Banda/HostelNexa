/* HostelNexa Multi-College SaaS - frontend (vanilla JS, no build step) */
const API = location.protocol === 'file:' ? 'http://localhost:8000/api' : '/api';
const S = { token: localStorage.getItem('hn_token'), user: null, college: null, view: null, unread: 0, authTab: 'student_login', staffJoin: false, staffRole: 'College Admin' };
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const v = id => ($('#' + id) || {}).value || '';
const fmt = d => d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '-';
const chip = s => `<span class="chip c-${esc(String(s).replace(/ /g, '_'))}">${esc(String(s).replace(/_/g, ' '))}</span>`;
const empty = t => `<div class="empty">${t}</div>`;

async function api(path, opt = {}) {
  const res = await fetch(API + path, {
    method: opt.method || 'GET',
    headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) },
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  }).catch(() => { throw new Error('Cannot reach the server. Is the backend running on port 8000?'); });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && S.user) logout();
    throw new Error(typeof data.detail === 'string' ? data.detail : 'Something went wrong. Check the entered details');
  }
  return data;
}
function toast(msg, type = 'ok') { const t = document.createElement('div'); t.className = 'toast ' + type; t.textContent = msg; $('#toasts').append(t); setTimeout(() => t.remove(), 3800); }
async function act(fn, okMsg) { try { const r = await fn(); if (okMsg) toast(okMsg); return r; } catch (e) { toast(e.message, 'err'); } }
function modal(html) { $('#modal-root').innerHTML = `<div class="overlay" onclick="if(event.target===this)closeModal()"><div class="modal">${html}</div></div>`; }
function closeModal() {
  const wasQr = Boolean($('#qrSvgWrap'));
  if (typeof stopQrModalTimer === 'function') stopQrModalTimer();
  if (typeof stopQrScanner === 'function') stopQrScanner();
  $('#modal-root').innerHTML = '';
  if (wasQr && S.view === 'profile' && S.user && S.user.role === 'student' && typeof refreshProfileAttendance === 'function') {
    refreshProfileAttendance();
  }
}
function digits(el) { if (el) el.value = el.value.replace(/\D/g, '').slice(0, 10); }
const RX = {
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  gmail: /^[a-z0-9](?:[a-z0-9._%+-]*[a-z0-9])?@gmail\.com$/i,
  phone: /^[6-9]\d{9}$/,
  sid: /^[A-Z0-9]{4,16}$/,
  name: /^[A-Za-z][A-Za-z .'-]{1,59}$/,
};

function pwRuleError(pw) {
  const s = pw || '';
  const miss = [];
  if (s.length < 8) miss.push('at least 8 characters');
  if (!/[A-Z]/.test(s)) miss.push('an uppercase letter');
  if (!/[a-z]/.test(s)) miss.push('a lowercase letter');
  if (!/\d/.test(s)) miss.push('a number');
  if (!/[^A-Za-z0-9\s]/.test(s)) miss.push('a special character (! @ # $)');
  if (/\s/.test(s)) miss.push('no spaces');
  return miss.length ? 'Password needs: ' + miss.join(', ') : '';
}

function isGmailOrDemo(em) {
  const s = (em || '').trim().toLowerCase();
  return RX.gmail.test(s) || s.endsWith('@hostel.com');
}

/* ---------- auth screen (matching reference screenshots 1, 4, 5) ---------- */
const EYE_OPEN = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-7 0-11-7-11-7a21.77 21.77 0 0 1 5.06-5.94"/><path d="M9.9 4.24A10.94 10.94 0 0 1 12 4c7 0 11 7 11 7a21.8 21.8 0 0 1-3.17 4.36"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
function togglePw(id, btn) {
  const inp = $('#' + id);
  if (!inp) return;
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  if (btn) {
    btn.innerHTML = show ? EYE_OFF : EYE_OPEN;
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    btn.title = show ? 'Hide password' : 'Show password';
  }
}
const pillField = (ic, id, ph, type = 'text', extra = '') =>
  `<div class="field-pill"><span class="field-ic">${ic}</span><span class="field-div"></span><input id="${id}" type="${type}" placeholder="${ph}" ${extra}>${type === 'password' ? `<button type="button" class="pw-eye" onclick="togglePw('${id}', this)" aria-label="Show password" title="Show password">${EYE_OPEN}</button>` : ''}</div>`;

function setAuthTab(tab) {
  S.authTab = tab;
  S.forgotPw = false;
  if (tab !== 'staff_login') S.staffJoin = false;
  const labels = {
    student_login: 'Student login',
    staff_login: 'Staff / Admin login',
    student_join: 'Student join',
    register_college: 'Register college',
  };
  document.querySelectorAll('#authPills .pill').forEach(b => {
    const t = b.dataset.tab;
    const on = t === tab;
    b.classList.toggle('on', on);
    b.textContent = (on ? '✓ ' : '') + labels[t];
  });
  renderAuthForm();
}

function toggleStaffJoin(on) {
  S.staffJoin = on;
  S.forgotPw = false;
  renderAuthForm();
}

function toggleForgotPw(on) {
  S.forgotPw = on;
  renderAuthForm();
}

function setStaffRole(role) {
  S.staffRole = role;
  renderAuthForm();
}

function renderAuthForm() {
  const el = $('#authForm');
  if (!el) return;
  if (S.forgotPw) {
    el.innerHTML = `
      <div class="auth-note" style="margin-top:0;margin-bottom:12px">Enter the <b>@gmail.com</b> address linked to your account. If an account exists, we will email a password reset link.</div>
      ${pillField('✉️', 'fp_email', 'Registered Gmail (name@gmail.com)', 'email', 'onkeydown="if(event.key===\'Enter\')doForgotPassword()"')}
      <button type="button" class="btn-continue" onclick="doForgotPassword()">Send Reset Link &nbsp;›</button>
      <div class="auth-sublink"><button type="button" onclick="toggleForgotPw(false)">Back to login</button></div>`;
    return;
  }
  if (S.authTab === 'student_login') {
    el.innerHTML = `
      ${pillField('🎓', 'sl_code', 'College code', 'text', 'style="text-transform:uppercase"')}
      ${pillField('#', 'sl_roll', 'Roll number', 'text', 'style="text-transform:uppercase"')}
      ${pillField('🔒', 'sl_pw', 'Password (min 8 chars)', 'password', 'onkeydown="if(event.key===\'Enter\')doStudentLogin()"')}
      <button type="button" class="btn-continue" onclick="doStudentLogin()">Continue &nbsp;›</button>
      <div class="auth-sublink"><button type="button" onclick="toggleForgotPw(true)">Forgot password?</button></div>
      <div class="auth-note">First time? Tap <b>Student join</b> with your College Code and Roll Number.</div>`;
    return;
  }
  if (S.authTab === 'staff_login') {
    if (!S.staffJoin) {
      const roles = [
        ['College Admin', '🏛️'],
        ['Warden', '🛡️'],
        ['Watchman', '🚪'],
        ['Mess Incharge', '🍛'],
      ];
      el.innerHTML = `
        <div class="role-pills">${roles.map(([r, ic]) => `<button type="button" class="role-pill ${S.staffRole === r ? 'on' : ''}" onclick="setStaffRole('${r}')">${ic} ${r}</button>`).join('')}</div>
        ${pillField('✉️', 'st_email', 'Gmail (name@gmail.com)', 'email')}
        ${pillField('🔒', 'st_pw', 'Password (min 8 chars)', 'password', 'onkeydown="if(event.key===\'Enter\')doStaffLogin()"')}
        <button type="button" class="btn-continue" onclick="doStaffLogin()">Continue as ${esc(S.staffRole)} &nbsp;›</button>
        <div class="auth-sublink"><button type="button" onclick="toggleForgotPw(true)">Forgot password?</button> · <button type="button" onclick="toggleStaffJoin(true)">Join with College Code</button></div>`;
    } else {
      el.innerHTML = `
        ${pillField('🎓', 'wj_code', 'College code', 'text', 'style="text-transform:uppercase"')}
        ${pillField('👤', 'wj_name', 'Your name')}
        ${pillField('✉️', 'wj_email', 'Gmail (name@gmail.com)', 'email')}
        ${pillField('📱', 'wj_phone', 'Contact number (optional)', 'text', 'inputmode="numeric" maxlength="10" oninput="digits(this)"')}
        <div class="field-pill"><span class="field-ic">💼</span><span class="field-div"></span><select id="wj_type"><option>Warden</option><option>Watchman</option><option>Mess Incharge</option></select></div>
        ${pillField('🔒', 'wj_pw', 'Strong password (8+ chars, A-z, 0-9, !@#)', 'password', 'onkeydown="if(event.key===\'Enter\')doWardenJoin()"')}
        <button type="button" class="btn-continue" onclick="doWardenJoin()">Continue &nbsp;›</button>
        <div class="auth-note">Use a <b>@gmail.com</b> address and password with 8+ chars, uppercase, lowercase, number &amp; special char.</div>
        <div class="auth-sublink"><button type="button" onclick="toggleStaffJoin(false)">Back to Staff / Admin login</button></div>`;
    }
    return;
  }
  if (S.authTab === 'student_join') {
    el.innerHTML = `
      ${pillField('🎓', 'sj_code', 'College code', 'text', 'style="text-transform:uppercase"')}
      ${pillField('#', 'sj_roll', 'Roll number', 'text', 'style="text-transform:uppercase"')}
      ${pillField('✉️', 'sj_email', 'Gmail (name@gmail.com, optional)', 'email')}
      ${pillField('🔒', 'sj_pw', 'Strong password (8+ chars, A-z, 0-9, !@#)', 'password', 'onkeydown="if(event.key===\'Enter\')doStudentJoin()"')}
      <button type="button" class="btn-continue" onclick="doStudentJoin()">Continue &nbsp;›</button>
      <div class="auth-note">Password must have 8+ characters with uppercase, lowercase, number &amp; special character (no spaces).</div>`;
    return;
  }
  // register_college (matching Screenshot 1 + full college fields)
  el.innerHTML = `
    ${pillField('🏢', 'rc_cname', 'College name')}
    ${pillField('👤', 'rc_aname', 'Your name')}
    ${pillField('✉️', 'rc_email', 'Admin Gmail (name@gmail.com)', 'email')}
    ${pillField('🔒', 'rc_pw', 'Strong password (8+ chars, A-z, 0-9, !@#)', 'password')}
    <div class="field-row">
      ${pillField('📍', 'rc_loc', 'College location (optional)')}
      ${pillField('📱', 'rc_phone', 'Contact number (optional)', 'text', 'inputmode="numeric" maxlength="10" oninput="digits(this)"')}
    </div>
    ${pillField('🏫', 'rc_cemail', 'College Gmail (optional)', 'email')}
    <button type="button" class="btn-continue" onclick="doRegisterCollege()">Continue &nbsp;›</button>
    <div class="auth-note">Emails must be <b>@gmail.com</b>. Password requires uppercase, lowercase, number, and special character.</div>`;
}

async function doStudentLogin() {
  const pw = v('sl_pw');
  if (pw.length < 8 || /\s/.test(pw)) return toast('Password must be at least 8 characters with no spaces', 'err');
  const r = await act(() => api('/auth/student-login', {
    method: 'POST',
    body: { college_code: v('sl_code').trim(), roll_no: v('sl_roll').trim(), password: pw },
  }));
  if (r) start(r);
}
async function doStaffLogin() {
  const em = v('st_email').trim().toLowerCase(), pw = v('st_pw');
  if (!isGmailOrDemo(em)) return toast('Email must be in @gmail.com format (e.g. name@gmail.com)', 'err');
  if (pw.length < 8 || /\s/.test(pw)) return toast('Password must be at least 8 characters with no spaces', 'err');
  const r = await act(() => api('/auth/login', {
    method: 'POST',
    body: { email: em, password: pw, staff_role: S.staffRole },
  }));
  if (r) start(r);
}
async function doWardenJoin() {
  const em = v('wj_email').trim().toLowerCase(), pw = v('wj_pw');
  if (!RX.gmail.test(em)) return toast('Email must be a valid @gmail.com address', 'err');
  const err = pwRuleError(pw);
  if (err) return toast(err, 'err');
  const r = await act(() => api('/auth/warden-join', {
    method: 'POST',
    body: { college_code: v('wj_code').trim(), name: v('wj_name').trim(), email: em, phone: v('wj_phone').trim(), staff_type: v('wj_type'), password: pw },
  }), 'Joined college successfully');
  if (r) start(r);
}
async function doStudentJoin() {
  const em = v('sj_email').trim().toLowerCase(), pw = v('sj_pw');
  if (em && !RX.gmail.test(em)) return toast('Email must be a valid @gmail.com address', 'err');
  const err = pwRuleError(pw);
  if (err) return toast(err, 'err');
  const r = await act(() => api('/auth/student-join', {
    method: 'POST',
    body: { college_code: v('sj_code').trim(), roll_no: v('sj_roll').trim(), email: em, password: pw },
  }), 'Student account activated');
  if (r) start(r);
}
async function doRegisterCollege() {
  const em = v('rc_email').trim().toLowerCase(), cem = v('rc_cemail').trim().toLowerCase(), pw = v('rc_pw');
  if (!RX.gmail.test(em)) return toast('Admin email must be a valid @gmail.com address', 'err');
  if (cem && !RX.gmail.test(cem)) return toast('College email must be a valid @gmail.com address', 'err');
  const err = pwRuleError(pw);
  if (err) return toast(err, 'err');
  const r = await act(() => api('/auth/register-college', {
    method: 'POST',
    body: { college_name: v('rc_cname').trim(), admin_name: v('rc_aname').trim(), email: em, password: pw, location: v('rc_loc').trim(), contact: v('rc_phone').trim(), college_email: cem },
  }), 'College registered! Your unique join code is ready');
  if (r) start(r);
}
async function doForgotPassword() {
  const em = v('fp_email').trim().toLowerCase();
  if (!RX.gmail.test(em)) return toast('Please enter a valid @gmail.com address', 'err');
  const r = await act(() => api('/auth/forgot-password', { method: 'POST', body: { email: em } }));
  if (r) {
    toast(r.message || 'Reset link sent to your Gmail');
    toggleForgotPw(false);
  }
}

function start(r) {
  S.token = r.token; S.user = r.user; S.college = r.college || null;
  localStorage.setItem('hn_token', r.token);
  closeModal();
  showApp();
}
function logout() {
  if (S.user && S.user._id) sessionStorage.removeItem('hn_chat_' + S.user._id);
  localStorage.removeItem('hn_token');
  S.token = S.user = S.college = S.assistant = null;
  location.reload();
}

/* ---------- shell ---------- */
const NAV = {
  admin: [
    ['a_dash', '🏛️', 'Admin Panel'],
    ['a_students', '🎓', 'Students'],
    ['a_staff', '🛡️', 'Wardens & Staff'],
    ['a_hostels', '🏨', 'Hostels'],
    ['w_leaves', '🛂', 'Leave Requests'],
    ['g_gate', '🚪', 'Gate Register'],
    ['w_comp', '🛠️', 'Complaints'],
    ['notices', '📣', 'Announcements'],
    ['w_mess', '🍛', 'Mess & Feedback'],
    ['sos_list', '🚨', 'SOS Alerts'],
    ['settings', '⚙️', 'Rules'],
    ['info', 'ℹ️', 'Hostel Info'],
  ],
  warden: [
    ['w_dash', '🏠', 'Dashboard'],
    ['w_leaves', '🛂', 'Leave Requests'],
    ['g_gate', '🚪', 'Gate Register'],
    ['outside', '🧍', 'Outside / Overdue'],
    ['w_comp', '🛠️', 'Complaints'],
    ['notices', '📣', 'Announcements'],
    ['w_mess', '🍛', 'Mess & Feedback'],
    ['m_att', '🧾', 'Mess Attendance'],
    ['sos_list', '🚨', 'SOS Alerts'],
    ['users', '👥', 'Students'],
    ['settings', '⚙️', 'Rules'],
    ['info', 'ℹ️', 'Hostel Info'],
  ],
  watchman: [
    ['g_gate', '🚪', 'Gate Register'],
    ['outside', '🧍', 'Outside / Overdue'],
    ['sos_list', '🚨', 'SOS Alerts'],
    ['notices', '📣', 'Announcements'],
    ['info', 'ℹ️', 'Hostel Info'],
  ],
  mess: [
    ['m_att', '🧾', 'Mess Attendance'],
    ['w_mess', '🍛', 'Mess & Feedback'],
    ['notices', '📣', 'Announcements'],
    ['info', 'ℹ️', 'Hostel Info'],
  ],
  student: [
    ['s_dash', '🏠', 'Dashboard'],
    ['s_leave', '🛂', 'Leave / Outpass'],
    ['s_comp', '🛠️', 'Complaints'],
    ['s_mess', '🍛', 'Mess'],
    ['notices', '📣', 'Announcements'],
    ['info', 'ℹ️', 'Hostel Info'],
    ['s_sos', '🚨', 'Emergency SOS'],
    ['profile', '👤', 'Profile'],
  ],
};

async function boot() {
  renderAuthForm();
  initPublicChat();
  if (S.token) {
    try {
      const me = await api('/me');
      S.user = me;
      S.college = me.college || null;
      showApp();
    } catch {
      localStorage.removeItem('hn_token');
    }
  }
}

function getNav(u) {
  if (u.role === 'admin') return NAV.admin;
  if (u.role === 'student') return NAV.student;
  const st = (u.staff_type || '').toLowerCase();
  if (st === 'watchman') return NAV.watchman;
  if (st === 'mess incharge') return NAV.mess;
  return NAV.warden;
}

function showApp() {
  $('#landing').classList.add('hidden');
  $('#app').classList.remove('hidden');
  const u = S.user, col = S.college || { name: u.college_name || 'HostelNexa', code: u.college_code || '' };
  const nav = getNav(u);
  const roleLabel = u.role === 'admin' ? 'COLLEGE ADMIN' : (u.staff_type || u.role).toUpperCase();
  $('#side').innerHTML = `<div class="brand"><span class="logo">N</span>HostelNexa</div>` +
    `<div class="side-college"><b>${esc(col.name)}</b><span>Code: ${esc(col.code || '-')}</span></div>` +
    nav.map(n => `<button class="nav" data-v="${n[0]}" onclick="go('${n[0]}')"><span class="ic">${n[1]}</span>${n[2]}</button>`).join('') +
    `<div class="side-foot"><b>${esc(u.name)}</b><small>${esc(roleLabel)}</small><button class="btn ghost light sm" style="margin-top:10px;width:100%" onclick="logout()">Log out</button></div>`;
  $('#topCollege').textContent = col.name + (col.code ? ` · Code: ${col.code}` : '');
  $('#avatar').textContent = u.name.trim()[0].toUpperCase();
  $('#aiFab').classList.remove('hidden');
  chatHello();
  go(nav[0][0]);
  refreshBell();
  setInterval(refreshBell, 20000);
}

async function go(view, arg) {
  S.view = view; S.arg = arg; clearInterval(S.timer); $('#side').classList.remove('open');
  document.querySelectorAll('.nav').forEach(b => b.classList.toggle('active', b.dataset.v === view));
  const nav = getNav(S.user).find(n => n[0] === view);
  $('#pageTitle').textContent = nav ? nav[2] : '';
  $('#main').innerHTML = '<div class="empty">Loading...</div>';
  try {
    const html = await VIEWS[view]();
    $('#main').innerHTML = html;
    const m = $('#main'); m.style.animation = 'none'; void m.offsetWidth; m.style.animation = '';
    if (AFTER[view]) AFTER[view]();
  } catch (e) {
    $('#main').innerHTML = empty(esc(e.message));
  }
}

const stat = (cls, n, label, target) =>
  `<div class="stat ${cls} ${target ? 'click' : ''}" ${target ? `onclick="${target}" role="button" tabindex="0"` : ''}><b>${n}</b><span>${label}</span>${target ? '<i class="arrow">→</i>' : ''}</div>`;

async function refreshBell() {
  try {
    const n = (await api('/stats')).unread, b = $('#bellN');
    b.textContent = n; b.classList.toggle('hidden', !n);
    if (n > S.unread) { $('#bell').classList.add('shake'); setTimeout(() => $('#bell').classList.remove('shake'), 700); }
    S.unread = n;
  } catch { }
}
async function toggleNotifs() {
  const p = $('#notifPanel');
  if (!p.classList.contains('hidden')) return p.classList.add('hidden');
  const list = await api('/notifications');
  p.innerHTML = `<div class="item-h"><b>Notifications</b><button class="btn ghost sm" onclick="readAll()">Mark all read</button></div>` +
    (list.map(n => `<div class="notif ${n.type} ${n.read ? '' : 'unread'}"><b>${esc(n.title)}</b><div>${esc(n.message)}</div><small>${fmt(n.created_at)}</small></div>`).join('') || empty('You are all caught up'));
  p.classList.remove('hidden');
}
async function readAll() { await api('/notifications/read-all', { method: 'POST' }); $('#notifPanel').classList.add('hidden'); refreshBell(); }

/* ---------- shared renderers ---------- */
function tracker(l) {
  const p = l.parent_status, w = l.warden_status;
  const st = [['Submitted', 'done'], ['Parent', p === 'REJECTED' ? 'bad' : (p === 'PENDING' ? '' : 'done')], ['Warden', w === 'REJECTED' ? 'bad' : (w === 'APPROVED' ? 'done' : '')], ['Exit', l.exit_time ? 'done' : ''], ['Return', l.return_time ? 'done' : '']];
  return `<div class="tracker">${st.map(s => `<div class="tk ${s[1]}">${s[0]}</div>`).join('')}</div>`;
}
const agentLog = l => `<details><summary>AI agent activity (${(l.agent_log || []).length} steps)</summary><div class="log">${(l.agent_log || []).map(a => `<div><code>${esc(a.tool)}</code> ${esc(a.detail)} <small class="meta">${fmt(a.time)}</small></div>`).join('')}</div></details>`;
const ntLine = l => { const n = l.parent_notify; if (!n) return ''; const s = x => x === 'sent' ? '<b style="color:#0E9F84">sent ✓</b>' : x === 'not_configured' ? 'not set up on server' : esc(x); return `<div class="meta" style="margin-top:4px">Parent notified → Email: ${s(n.email)} · SMS: ${s(n.sms)}</div>`; };
const insight = i => i ? `<div class="insight ${i.level}"><b>🤖 AI insight:</b> ${esc(i.summary)}<div class="meta"><b>${esc(i.recommendation)}</b>${i.flags.length ? ' · ' + i.flags.map(esc).join(' · ') : ''}</div></div>` : '';

function leaveCard(l, role) {
  let acts = '', extra = '';
  const moves = l.exit_time ? `<div class="meta">🚪 Left hostel: ${fmt(l.exit_time)}${l.return_time ? ' · ✅ Returned: ' + fmt(l.return_time) : ''}</div>` : '';
  if (role === 'student') {
    if (l.pass_code) acts += `<button class="btn mint sm" onclick='showPass(${JSON.stringify(l)})'>View / download pass</button>`;
    if (['APPROVED', 'OUT', 'OVERDUE'].includes(l.status)) acts += `<button class="btn sun sm" onclick="extModal('${l._id}','${l.to_dt}')">Request extension</button>`;
    if (l.parent_link) {
      acts += `<button class="btn blue sm" onclick="copyText('${l.parent_link}')">Copy parent link</button><button class="btn coral sm" onclick="whatsapp('${l.parent_phone}','${l.parent_link}','${esc(l.student_name)}')">Send on WhatsApp</button><button class="btn ghost sm" onclick="remind('${l._id}')">Resend to parent</button>`;
      extra = `<div class="meta" style="margin-top:8px">⏳ Waiting for ${esc(l.parent_name)} (${esc(l.parent_phone)}, ${esc(l.parent_email)})</div>` + ntLine(l) + (l.parent_notify && l.parent_notify.email === 'not_configured' ? `<div class="meta">Email is not set up on this server, so use Copy link or WhatsApp.</div>` : '');
    }
  }
  if (role === 'warden') {
    extra = `<div class="meta" style="margin-top:6px">Parent: ${esc(l.parent_name)} · ${esc(l.parent_phone)} · ${esc(l.parent_email)} → <b>${esc(String(l.parent_status).replace('_', ' '))}</b>${l.parent_responded_at ? ' at ' + fmt(l.parent_responded_at) : ''}${l.parent_note ? ' · "' + esc(l.parent_note) + '"' : ''}</div>` + ntLine(l) + insight(l.ai_insight);
    if (l.status === 'PENDING_PARENT') acts += `<button class="btn coral sm" onclick="remind('${l._id}')">Remind parent</button>`;
    if (l.status === 'PENDING_WARDEN') acts += `<button class="btn mint sm" onclick="decide('${l._id}','warden',true)">Approve</button><button class="btn red sm" onclick="decide('${l._id}','warden',false)">Reject</button>`;
  }
  return `<div class="item"><div class="item-h"><div><b>${esc(l.destination)}</b><div class="meta">${role !== 'student' ? esc(l.student_name) + ' (' + esc(l.roll) + ') · ' : ''}${fmt(l.from_dt)} to ${fmt(l.to_dt)}</div></div>${chip(l.status)}</div>
  <div class="meta">Reason: ${esc(l.reason)}${l.pass_code ? ' · Pass ' + esc(l.pass_code) : ''}${l.late_minutes ? ' · returned ' + l.late_minutes + ' min late' : ''}</div>${moves}${tracker(l)}${extra}${acts ? `<div class="actions">${acts}</div>` : ''}${agentLog(l)}</div>`;
}
async function remind(id) { if (await act(() => api(`/leaves/${id}/remind`, { method: 'POST' }), 'Reminder sent to parent')) go(S.view, S.arg); }
function copyText(t, msg = 'Link copied') { navigator.clipboard.writeText(t).then(() => toast(msg)).catch(() => prompt('Copy', t)); }
function whatsapp(phone, link, name) {
  let n = String(phone || '').replace(/\D/g, ''); if (n.length === 10) n = '91' + n;
  window.open('https://wa.me/' + n + '?text=' + encodeURIComponent(`Hello, ${name} has requested hostel leave. Please tap to Approve or Reject: ${link}`), '_blank');
}
async function decide(id, who, approve) {
  const note = approve ? '' : (prompt('Reason for rejection (optional)') || '');
  if (await act(() => api(`/leaves/${id}/${who}-decision`, { method: 'POST', body: { approve, note } }), approve ? 'Approved' : 'Rejected')) go(S.view);
}
function showPass(l) {
  modal(`<div class="print-pass"><h2>HostelNexa Digital Outpass</h2><b>${esc(l.student_name)}</b> (${esc(l.roll)})<div class="code">${esc(l.pass_code)}</div>
  <p>${esc(l.destination)}</p><p class="meta">${fmt(l.from_dt)} to ${fmt(l.to_dt)}<br>Approved by ${esc(l.approved_by || 'Warden')}</p></div>
  <div class="actions"><button class="btn blue" onclick="window.print()">Download / Print</button><button class="btn ghost" onclick="closeModal()">Close</button></div>`);
}
function extModal(id, cur) {
  modal(`<h3>Request extension</h3><p class="meta">Current return time: ${fmt(cur)}</p><label>New return time</label><input id="e_t" type="datetime-local"><label>Reason</label><textarea id="e_r"></textarea>
  <div class="actions"><button class="btn blue" onclick="sendExt('${id}')">Send to warden</button><button class="btn ghost" onclick="closeModal()">Cancel</button></div>`);
}
async function sendExt(id) { if (await act(() => api(`/leaves/${id}/extension`, { method: 'POST', body: { new_return: v('e_t'), reason: v('e_r') } }), 'Extension request sent')) { closeModal(); go(S.view); } }
const menuCards = m => `<div class="menu-grid">${[['breakfast', 'm1', '🌅 Breakfast'], ['lunch', 'm2', '🍛 Lunch'], ['snacks', 'm3', '☕ Snacks'], ['dinner', 'm4', '🌙 Dinner']].map(x => `<div class="meal ${x[1]}"><b>${x[2]}</b>${esc(m[x[0]])}</div>`).join('')}</div>`;
async function annList(canAck) {
  const a = await api('/announcements');
  const staff = ['warden', 'admin'].includes(S.user.role);
  window._anns = a;
  return a.map(x => `<div class="item ann-card"><div class="item-h"><b>${x.kind === 'meeting' ? '📅 ' : '📣 '}${esc(x.title)}</b>${chip(x.kind === 'meeting' ? 'Meeting' : 'Notice')}</div><div class="ann-body">${esc(x.content)}</div>
  <div class="meta">${x.kind === 'meeting' ? esc(x.date) + ' ' + esc(x.time) + (x.venue ? ' · ' + esc(x.venue) : '') + ' · ' : ''}By ${esc(x.created_by)} · ${fmt(x.created_at)} · Audience: ${esc(x.audience)}${x.updated_at ? ' · Edited ' + fmt(x.updated_at) : ''}</div>
  ${canAck ? `<div class="actions"><button class="btn blue sm" onclick="ack('${x._id}')">${x.acks.includes(S.user.name) ? 'Acknowledged ✓' : 'Acknowledge'}</button></div>`
    : `<div class="item-h" style="margin-top:8px;margin-bottom:0;align-items:center"><div class="meta">Acknowledged by ${x.acks.length}: ${esc(x.acks.join(', ') || 'nobody yet')}</div>${staff ? `<div class="actions" style="margin-top:0"><button class="btn ghost sm" onclick="openEditAnnModal('${x._id}')">✏️ Edit</button><button class="btn red sm" onclick="delAnn('${x._id}')">🗑️ Delete</button></div>` : ''}</div>`}</div>`).join('') || empty('No announcements yet');
}
async function ack(id) { await api(`/announcements/${id}/ack`, { method: 'POST' }); go(S.view); }
async function menuEditor() {
  const m = await api('/mess/menu'); window._menu = m.week;
  return `<div class="card"><h3>Edit weekly menu</h3><label>Day</label><select id="mn_day" onchange="fillMenu()">${m.week.map(d => `<option ${d._id === m.today ? 'selected' : ''}>${d._id}</option>`).join('')}</select>
  ${['breakfast', 'lunch', 'snacks', 'dinner'].map(k => `<label>${k[0].toUpperCase() + k.slice(1)}</label><input id="mn_${k}">`).join('')}<div class="actions"><button class="btn blue" onclick="saveMenu()">Save menu</button></div></div>`;
}
function fillMenu() { const d = window._menu.find(x => x._id === v('mn_day')); if (d) ['breakfast', 'lunch', 'snacks', 'dinner'].forEach(k => $('#mn_' + k).value = d[k]); }
async function saveMenu() { await act(() => api('/mess/menu', { method: 'POST', body: { day: v('mn_day'), breakfast: v('mn_breakfast'), lunch: v('mn_lunch'), snacks: v('mn_snacks'), dinner: v('mn_dinner') } }), 'Menu saved'); }
const weekTable = m => `<table><tr><th>Day</th><th>Breakfast</th><th>Lunch</th><th>Snacks</th><th>Dinner</th></tr>${m.week.map(d => `<tr class="${d._id === m.today ? 'today' : ''}"><td>${d._id}</td><td>${esc(d.breakfast)}</td><td>${esc(d.lunch)}</td><td>${esc(d.snacks)}</td><td>${esc(d.dinner)}</td></tr>`).join('')}</table>`;
const AFTER = { s_mess: () => fillStars(), g_gate: () => gateLoad(), w_dash: () => { loadFeed(); S.timer = setInterval(loadFeed, 8000); }, w_mess: () => fillMenu(), m_menu: () => fillMenu() };

/* ---------- admin modals & actions ---------- */
function openAddStudentModal(existing = null) {
  const s = existing || {};
  modal(`<h3>${existing ? 'Edit student' : 'Add student'}</h3>
    <p class="meta">Student will join using your College Code and their Roll Number.</p>
    <div class="row">
      <div><label>Roll number *</label><input id="as_roll" placeholder="23281A1222" value="${esc(s.student_id || '')}"></div>
      <div><label>Student name *</label><input id="as_name" placeholder="B. Samatha" value="${esc(s.name || '')}"></div>
    </div>
    <div class="row">
      <div><label>Gender</label><select id="as_gender"><option value="">Select</option><option ${s.gender === 'Female' ? 'selected' : ''}>Female</option><option ${s.gender === 'Male' ? 'selected' : ''}>Male</option><option ${s.gender === 'Other' ? 'selected' : ''}>Other</option></select></div>
      <div><label>Branch / Department</label><input id="as_branch" placeholder="CSE / IT" value="${esc(s.branch || '')}"></div>
    </div>
    <div class="row">
      <div><label>Year (1-4) *</label><input id="as_year" type="number" min="1" max="5" value="${esc(s.year || '1')}"></div>
      <div><label>DOB (YYYY-MM-DD)</label><input id="as_dob" type="date" value="${esc(s.dob || '')}"></div>
    </div>
    <div class="row">
      <div><label>Student phone (10 digits) *</label><input id="as_phone" inputmode="numeric" maxlength="10" oninput="digits(this)" value="${esc(s.phone || '')}"></div>
      <div><label>Student email (optional)</label><input id="as_email" type="email" placeholder="name@gmail.com" value="${esc(s.email && !s.email.endsWith('.hostelnexa.local') ? s.email : '')}"></div>
    </div>
    <div class="row">
      <div><label>Parent name *</label><input id="as_pn" value="${esc(s.parent_name || '')}"></div>
      <div><label>Parent phone (10 digits) *</label><input id="as_pp" inputmode="numeric" maxlength="10" oninput="digits(this)" value="${esc(s.parent_phone || '')}"></div>
    </div>
    <label>Parent email *</label><input id="as_pe" type="email" placeholder="parent@gmail.com" value="${esc(s.parent_email || '')}">
    <div class="row">
      <div><label>Hostel</label><input id="as_hostel" placeholder="Main Hostel" value="${esc(s.hostel || '')}"></div>
      <div><label>Block</label><input id="as_block" placeholder="Block B" value="${esc(s.block || '')}"></div>
    </div>
    <label>Room number</label><input id="as_room" placeholder="204" value="${esc(s.room || '')}">
    <div class="actions" style="justify-content:flex-end">
      <button class="btn ghost" onclick="closeModal()">Done</button>
      <button class="btn blue" onclick="saveAdminStudent('${esc(s._id || '')}')">Save student</button>
    </div>`);
}

async function saveAdminStudent(uid) {
  const body = {
    roll_no: v('as_roll').trim(), name: v('as_name').trim(), gender: v('as_gender'), branch: v('as_branch').trim(),
    year: v('as_year'), phone: v('as_phone').trim(), dob: v('as_dob'), email: v('as_email').trim(),
    parent_name: v('as_pn').trim(), parent_phone: v('as_pp').trim(), parent_email: v('as_pe').trim(),
    hostel: v('as_hostel').trim(), block: v('as_block').trim(), room: v('as_room').trim(),
  };
  const r = await act(() => api(uid ? `/admin/students/${uid}` : '/admin/students', { method: uid ? 'PUT' : 'POST', body }), uid ? 'Student updated' : 'Student added');
  if (r) { closeModal(); go(S.view === 'a_dash' ? 'a_dash' : 'a_students'); }
}

function openCsvUploadModal() {
  modal(`<h3>Upload Students CSV</h3>
    <p class="meta">Required columns: <b>roll_no, name, phone, parent_name, parent_phone, parent_email</b>.<br>Optional: gender, branch, year, dob (YYYY-MM-DD), hostel, block, room, email.</p>
    <div class="actions"><button class="btn ghost sm" onclick="downloadSampleCsv()">⬇ Download sample CSV</button></div>
    <label>Choose CSV file</label>
    <input id="csvFile" type="file" accept=".csv,text/csv">
    <div id="csvReport" style="margin-top:12px"></div>
    <div class="actions" style="justify-content:flex-end">
      <button class="btn ghost" onclick="closeModal()">Close</button>
      <button class="btn blue" onclick="uploadCsvFile()">Import CSV</button>
    </div>`);
}

function downloadSampleCsv() {
  const sample = 'roll_no,name,gender,branch,year,phone,dob,parent_name,parent_phone,parent_email,hostel,block,room\n23281A1201,Aarav Sharma,Male,CSE,2,9876543210,2005-06-15,Ramesh Sharma,9876543211,ramesh.parent@gmail.com,Boys Hostel,Block A,101\n';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([sample], { type: 'text/csv' }));
  a.download = 'students_template.csv';
  a.click();
}

async function uploadCsvFile() {
  const f = $('#csvFile').files[0];
  if (!f) return toast('Please choose a CSV file first', 'err');
  const csv_text = await f.text();
  const r = await act(() => api('/admin/students/csv', { method: 'POST', body: { csv_text } }));
  if (!r) return;
  const errs = r.errors.length
    ? `<div style="margin-top:8px;max-height:180px;overflow:auto"><table><tr><th>Row</th><th>Roll</th><th>Error</th></tr>${r.errors.map(e => `<tr><td>${e.row}</td><td>${esc(e.roll_no)}</td><td style="color:#B91C1C">${esc(e.error)}</td></tr>`).join('')}</table></div>`
    : '';
  $('#csvReport').innerHTML = `<div class="insight ${r.failed ? 'warn' : 'good'}"><b>Imported: ${r.imported}</b> · Failed: ${r.failed}${errs}</div>`;
  toast(`Imported ${r.imported} student(s)` + (r.failed ? `, ${r.failed} failed` : ''));
  if (S.view === 'a_students' || S.view === 'a_dash') go(S.view);
}

function openAddStaffModal() {
  modal(`<h3>Add Warden / Watchman / Mess Incharge</h3>
    <label>Staff role</label><select id="sf_type"><option>Warden</option><option>Watchman</option><option>Mess Incharge</option></select>
    <label>Full name *</label><input id="sf_name" placeholder="Mr. Ramesh">
    <label>Gmail *</label><input id="sf_email" type="email" placeholder="warden@gmail.com">
    <label>Phone (10 digits)</label><input id="sf_phone" inputmode="numeric" maxlength="10" oninput="digits(this)">
    <label>Strong password (8+ chars, A-z, 0-9, !@#) *</label>
    <div class="pw-wrap"><input id="sf_pw" type="password" value="Pass@123"><button type="button" class="pw-eye" onclick="togglePw('sf_pw', this)" aria-label="Show password" title="Show password">${EYE_OPEN}</button></div>
    <div class="actions" style="justify-content:flex-end">
      <button class="btn ghost" onclick="closeModal()">Cancel</button>
      <button class="btn blue" onclick="saveAdminStaff()">Save staff</button>
    </div>`);
}

async function saveAdminStaff() {
  const em = v('sf_email').trim().toLowerCase(), pw = v('sf_pw');
  if (!RX.gmail.test(em)) return toast('Email must be a valid @gmail.com address', 'err');
  const err = pwRuleError(pw);
  if (err) return toast(err, 'err');
  const r = await act(() => api('/admin/staff', {
    method: 'POST',
    body: { staff_type: v('sf_type'), name: v('sf_name').trim(), email: em, phone: v('sf_phone').trim(), password: pw },
  }), 'Staff member added');
  if (r) { closeModal(); go(S.view === 'a_dash' ? 'a_dash' : 'a_staff'); }
}

async function delStudent(id, name) {
  if (!confirm(`Remove student ${name}?`)) return;
  if (await act(() => api('/admin/students/' + id, { method: 'DELETE' }), 'Student removed')) go('a_students');
}
async function delStaff(id, name) {
  if (!confirm(`Remove staff member ${name}?`)) return;
  if (await act(() => api('/admin/staff/' + id, { method: 'DELETE' }), 'Staff removed')) go('a_staff');
}
async function addHostel() {
  const r = await act(() => api('/admin/hostels', {
    method: 'POST',
    body: { name: v('h_name').trim(), type: v('h_type'), blocks: v('h_blocks').trim(), capacity: +v('h_cap') || 0, warden_name: v('h_warden').trim() },
  }), 'Hostel added');
  if (r) go('a_hostels');
}
async function delHostel(id) {
  if (await act(() => api('/admin/hostels/' + id, { method: 'DELETE' }), 'Hostel deleted')) go('a_hostels');
}

/* ---------- views ---------- */
const VIEWS = {
  /* College Admin Panel (matching Screenshots 2 & 3) */
  async a_dash() {
    const info = await api('/admin/college');
    const col = info.college || S.college || {}, st = info.stats || {};
    return `
      <div class="admin-hero">
        <div>
          <h1>Welcome!</h1>
          <div class="admin-sub">Student Admin Panel</div>
          <div class="admin-line"></div>
          <div class="code-pill">Join Code: <b id="jcVal">${esc(col.code || '-')}</b>
            <button class="btn ghost sm" onclick="copyText('${esc(col.code || '')}','College Code copied')">Copy</button>
          </div>
          <div class="meta" style="margin-top:8px">${esc(col.name || '')}${col.location ? ' · ' + esc(col.location) : ''}</div>
        </div>
        <svg class="hero-cap" width="96" height="96" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true">
          <path d="M32 10L4 23L32 36L54 25.8V41H59V23L32 10Z"/>
          <path d="M14 31.5V44C14 49 22.1 53 32 53C41.9 53 50 49 50 44V31.5L32 39.8L14 31.5Z"/>
        </svg>
      </div>

      <div class="stats">
        ${stat('s1', st.students || 0, 'Total Students', `go('a_students')`)}
        ${stat('s5', st.wardens || 0, 'Wardens & Staff', `go('a_staff')`)}
        ${stat('s3', st.hostels || 0, 'Hostels', `go('a_hostels')`)}
        ${stat('s4', st.pending_leaves || 0, 'Pending Leaves', `go('w_leaves','PENDING_WARDEN')`)}
        ${stat('s2', st.open_complaints || 0, 'Open Complaints', `go('w_comp')`)}
      </div>

      <div class="action-list">
        <button class="action-card" onclick="openCsvUploadModal()">
          <div class="action-left"><div class="action-ic">📄</div><div><h4>Upload Students CSV</h4><p>Import student data using CSV file</p></div></div>
          <span class="action-go">›</span>
        </button>
        <button class="action-card" onclick="openAddStudentModal()">
          <div class="action-left"><div class="action-ic">👤+</div><div><h4>Add Student Manually</h4><p>Add a single student record</p></div></div>
          <span class="action-go">›</span>
        </button>
        <button class="action-card" onclick="openAddStaffModal()">
          <div class="action-left"><div class="action-ic">💼</div><div><h4>Add Warden / Watchman / Mess Incharge</h4><p>Manage staff details</p></div></div>
          <span class="action-go">›</span>
        </button>
      </div>

      <div class="csv-info">
        <div class="info-dot">i</div>
        <div>
          <b>CSV Columns Format:</b>
          <code>roll_no, name, gender, branch, year, phone, dob (YYYY-MM-DD), parent_name, parent_phone, parent_email, hostel, block, room</code>
        </div>
      </div>

      <div class="portal-foot">${esc(col.short_name || col.code || 'HostelNexa')} · Student Management Portal</div>`;
  },

  async a_students() {
    const list = await api('/admin/students');
    window._admStudents = list;
    return `
      <div class="card">
        <div class="item-h">
          <div><h3>College Students (${list.length})</h3><div class="meta">Only students listed here can activate accounts using your College Code (${esc((S.college || {}).code || '')}).</div></div>
          <div class="actions" style="margin:0">
            <button class="btn ghost sm" onclick="openCsvUploadModal()">📄 Upload CSV</button>
            <button class="btn blue sm" onclick="openAddStudentModal()">+ Add Student</button>
          </div>
        </div>
        <input id="stuSearch" placeholder="Search by roll number, name, branch, room..." oninput="filterStudents()" style="margin:12px 0">
        <div style="overflow:auto" id="stuTableWrap">${renderStudentTable(list)}</div>
      </div>`;
  },

  async a_staff() {
    const list = await api('/admin/staff');
    return `
      <div class="card">
        <div class="item-h">
          <div><h3>Wardens & Staff (${list.length})</h3><div class="meta">Share College Code <b>${esc((S.college || {}).code || '')}</b> with wardens so they can join, or add them directly below.</div></div>
          <button class="btn blue sm" onclick="openAddStaffModal()">+ Add Staff</button>
        </div>
        <div style="overflow:auto;margin-top:12px">
          <table>
            <tr><th>Name</th><th>Role</th><th>Email</th><th>Phone</th><th>Action</th></tr>
            ${list.map(w => `<tr><td><b>${esc(w.name)}</b></td><td>${chip(w.staff_type || 'Warden')}</td><td>${esc(w.email)}</td><td>${esc(w.phone || '-')}</td><td><button class="btn red sm" onclick="delStaff('${w._id}','${esc(w.name)}')">Remove</button></td></tr>`).join('') || '<tr><td colspan=5>No staff added yet</td></tr>'}
          </table>
        </div>
      </div>`;
  },

  async a_hostels() {
    const list = await api('/admin/hostels');
    return `
      <div class="cols">
        <div class="card">
          <h3>Add Hostel</h3>
          <label>Hostel Name *</label><input id="h_name" placeholder="e.g. Vivekananda Boys Hostel">
          <div class="row">
            <div><label>Type</label><select id="h_type"><option>Boys</option><option>Girls</option><option>Boys / Girls</option></select></div>
            <div><label>Capacity</label><input id="h_cap" type="number" placeholder="200"></div>
          </div>
          <label>Blocks</label><input id="h_blocks" placeholder="Block A, Block B">
          <label>Assigned Warden</label><input id="h_warden" placeholder="Mr. Ramesh">
          <div class="actions"><button class="btn blue" onclick="addHostel()">Add Hostel</button></div>
        </div>
        <div class="card">
          <h3>College Hostels (${list.length})</h3>
          ${list.map(h => `<div class="item"><div class="item-h"><div><b>${esc(h.name)}</b> <span class="chip">${esc(h.type)}</span><div class="meta">Blocks: ${esc(h.blocks || '-')} · Capacity: ${h.capacity || '-'} · Warden: ${esc(h.warden_name || '-')}</div></div><button class="btn red sm" onclick="delHostel('${h._id}')">Delete</button></div></div>`).join('') || empty('No hostels added yet')}
        </div>
      </div>`;
  },

  /* Student views */
  async s_dash() {
    const [s, m, leaves, ann] = await Promise.all([api('/stats'), api('/mess/menu'), api('/leaves/my'), api('/announcements')]);
    const today = m.week.find(d => d._id === m.today), active = leaves.find(l => ['PENDING_PARENT', 'PENDING_WARDEN', 'APPROVED', 'OUT', 'OVERDUE'].includes(l.status));
    const u = S.user, col = S.college || {};
    return `
      <div class="card" style="background:linear-gradient(135deg,#FFFFFF 60%,#EBF2FC 100%)">
        <div class="item-h">
          <div><b>${esc(col.name || u.college_name || 'Hostel')}</b><div class="meta">Roll: ${esc(u.student_id || '-')} · ${esc(u.branch || '')} ${u.year ? 'Year ' + esc(u.year) : ''} · ${esc(u.block || '')} ${esc(u.room || '')}</div></div>
          <span class="chip">Code: ${esc(col.code || u.college_code || '-')}</span>
        </div>
      </div>
      <div class="stats">${stat('s1', s.active_leaves, 'Active outpasses', `go('s_leave')`)}${stat('s2', s.open_complaints, 'Open complaints', `go('s_comp')`)}${stat('s3', s.attendance + '%', 'Mess attendance (month)', `go('s_mess')`)}${stat('s4', s.unread, 'Unread alerts', `toggleNotifs()`)}</div>
      <div class="card"><h3>Today's menu · ${m.today}</h3>${today ? menuCards(today) : empty('Menu not set')}</div>
      <div class="cols"><div class="card"><h3>Current outpass</h3>${active ? leaveCard(active, 'student') : empty('No active request. <br><button class="btn blue sm" style="margin-top:10px" onclick="go(\'s_leave\')">Apply for leave</button>')}</div>
      <div class="card"><h3>Latest announcements</h3>${ann.slice(0, 3).map(x => `<div class="item"><b>${esc(x.title)}</b><div class="meta">${esc(x.content)}</div></div>`).join('') || empty('Nothing new')}</div></div>`;
  },

  async s_leave() {
    const leaves = await api('/leaves/my');
    return `<div class="cols"><div class="card"><h3>New leave / outpass request</h3>
    <div class="ai-box"><b>✨ Tell the AI agent what you need</b><textarea id="l_ai" placeholder="e.g. I need to go to Karimnagar tomorrow 5pm to Thursday 6pm for a marriage"></textarea><button class="btn coral sm" onclick="aiLeave()">Fill the form with AI</button></div>
    <div class="item" style="background:var(--blue-soft);margin-top:12px"><b>Approval goes to your parent first</b><div class="meta">${esc(S.user.parent_name || 'No parent added')} · ${esc(S.user.parent_phone || '')} · ${esc(S.user.parent_email || '')}<br>Wrong details? <a href="#" onclick="go('profile');return false" style="color:var(--blue);font-weight:700">Update in Profile</a></div></div>
    <label>Destination</label><input id="l_dest" placeholder="e.g. Karimnagar">
    <div class="row"><div><label>Leave from</label><input id="l_from" type="datetime-local"></div><div><label>Expected return</label><input id="l_to" type="datetime-local"></div></div>
    <label>Reason</label><textarea id="l_reason"></textarea><div class="actions"><button class="btn blue" onclick="submitLeave()">Submit to AI agent</button></div>
    <p class="meta" style="margin-top:12px">The agent validates your request, emails your parent an approval link, reminds them automatically, routes it to the warden and generates the pass.</p></div>
    <div><h3 style="margin-bottom:12px">My requests</h3>${leaves.map(l => leaveCard(l, 'student')).join('') || empty('No requests yet')}</div></div>`;
  },

  async s_comp() {
    const c = await api('/complaints/my');
    return `<div class="cols"><div class="card"><h3>Report a problem</h3><label>Describe it naturally</label><textarea id="c_text" placeholder="The bathroom tap in Block B is leaking"></textarea>
    <div class="actions"><button class="btn ghost" onclick="analyze()">Preview AI classification</button><button class="btn blue" onclick="submitComplaint()">Submit complaint</button></div><div id="c_prev" style="margin-top:14px"></div></div>
    <div><h3 style="margin-bottom:12px">My complaints</h3>${c.map(x => complaintCard(x, false)).join('') || empty('No complaints raised')}</div></div>`;
  },

  async s_mess() {
    const [m, a] = await Promise.all([api('/mess/menu'), api('/mess/attendance/me')]); const t = m.week.find(d => d._id === m.today);
    return `<div class="card"><h3>Today's menu · ${m.today}</h3>${t ? menuCards(t) : ''}</div>
    <div class="cols"><div class="card"><h3>Rate a meal</h3><label>Meal</label><select id="f_meal"><option>breakfast</option><option>lunch</option><option>snacks</option><option>dinner</option></select>
    <label>Rating</label><div class="stars" id="stars">${[1, 2, 3, 4, 5].map(i => `<span data-i="${i}" onclick="setStar(${i})">★</span>`).join('')}</div><input type="hidden" id="f_rate" value="0">
    <label>Remarks</label><textarea id="f_rem" placeholder="Taste, quantity, service..."></textarea><div class="actions"><button class="btn blue" onclick="sendFeedback()">Submit feedback</button></div></div>
    <div class="card"><h3>My attendance</h3><div class="ring" style="--p:${a.percent}"><div>${a.percent}%</div></div><div style="margin-top:14px">${a.records.slice(0, 8).map(r => `<div class="meta">${r.date} · ${r.meal} · ${fmt(r.time)}</div>`).join('') || empty('No attendance yet')}</div></div></div>
    <div class="card"><h3>Weekly menu</h3><div style="overflow:auto">${weekTable(m)}</div></div>`;
  },

  async notices() {
    const staff = ['warden', 'admin'].includes(S.user.role);
    const form = staff ? `<div class="card"><h3>Create announcement / meeting</h3><div class="row"><div><label>Type</label><select id="n_kind"><option value="announcement">Announcement</option><option value="meeting">Meeting</option></select></div><div><label>Audience</label><select id="n_aud"><option value="all">All students</option><option>Block A</option><option>Block B</option><option>Block C</option></select></div></div>
    <label>Title</label><input id="n_title"><label>Short notes (AI can write the message)</label><textarea id="n_content" placeholder="water supply off tomorrow 10 to 2 for tank cleaning"></textarea>
    <div class="row"><div><label>Date</label><input id="n_date" type="date"></div><div><label>Time</label><input id="n_time" type="time"></div></div><label>Venue (meetings)</label><input id="n_venue">
    <div class="actions"><button class="btn ghost" onclick="aiDraft()">✨ Draft with AI</button><button class="btn blue" onclick="postAnn()">Publish and notify</button></div></div>` : '';
    return form + `<h3 style="margin:6px 0 12px">Latest</h3>` + await annList(S.user.role === 'student');
  },

  async info() {
    const i = await api('/info'), staff = ['warden', 'admin'].includes(S.user.role);
    window._infoList = i;
    window._infoCat = 'All';
    const cats = ['All', 'Dining & Mess', 'Leave & Gate', 'Rules & Safety', 'Facilities & Support'];
    return `
      <div class="info-hero">
        <div class="info-hero-top">
          <div>
            <span class="info-hero-badge">Campus Handbook</span>
            <h2>Hostel Guidelines &amp; Facilities</h2>
            <p>Verified timings, leave procedures, campus rules, and emergency contacts for residents and staff.</p>
          </div>
          ${staff ? `<button type="button" class="btn ghost light sm" onclick="$('#addInfoCard').classList.toggle('hidden')">+ Add Hostel Info</button>` : ''}
        </div>
        <div class="info-controls">
          <input id="infoSearch" class="info-search" placeholder="Search rules, mess timings, gate curfew, Wi-Fi, contacts..." oninput="renderInfoGrid()">
        </div>
        <div class="info-cats" id="infoCats">
          ${cats.map(c => `<button type="button" class="info-cat-btn ${c === 'All' ? 'on' : ''}" onclick="setInfoCat('${c}', this)">${c}</button>`).join('')}
        </div>
      </div>
      ${staff ? `<div id="addInfoCard" class="card hidden"><h3>Add hostel information (used by the AI assistant)</h3><label>Title</label><input id="i_t" placeholder="e.g. Library & Study Hall Hours"><label>Details</label><textarea id="i_x" placeholder="Write clear timings, rules, or contact numbers..."></textarea><div class="actions"><button class="btn blue" onclick="addInfo()">Save Information</button><button class="btn ghost" onclick="$('#addInfoCard').classList.add('hidden')">Cancel</button></div></div>` : ''}
      <div id="infoGridWrap">${buildInfoGrid(i)}</div>`;
  },

  async s_sos() {
    return `<div class="card" style="text-align:center"><h3 style="justify-content:center">Emergency SOS</h3><p class="meta">Alerts your college warden and admin with your block and room.</p><button class="sos-btn" onclick="sosModal()">SOS</button></div>`;
  },

  async profile() {
    const u = await api('/me'), col = u.college || S.college || {};
    const att = u.role === 'student' ? await api('/mess/attendance/me').catch(() => null) : null;
    return `<div class="card" style="max-width:640px"><h3>${esc(u.name)} <span class="chip">${esc(u.role)}</span></h3>
    <div class="meta">${esc(col.name || u.college_name || '')} (Code: ${esc(col.code || u.college_code || '-')}) · ${esc(u.email)}${u.student_id ? ' · Roll ' + esc(u.student_id) : ''}</div>
    <div class="row"><div><label>Phone</label><input id="p_phone" inputmode="numeric" maxlength="10" oninput="digits(this)" value="${esc(u.phone || '')}"></div><div><label>Emergency contact</label><input id="p_em" inputmode="numeric" maxlength="10" oninput="digits(this)" value="${esc(u.emergency_contact || '')}"></div></div>
    ${u.role === 'student' ? `<div class="row"><div><label>Block</label><input id="p_block" value="${esc(u.block || '')}"></div><div><label>Room</label><input id="p_room" value="${esc(u.room || '')}"></div></div>
    <div class="row"><div><label>Parent name</label><input id="p_pn" value="${esc(u.parent_name || '')}"></div><div><label>Parent phone</label><input id="p_pp" inputmode="numeric" maxlength="10" oninput="digits(this)" value="${esc(u.parent_phone || '')}"></div></div><label>Parent email</label><input id="p_pe" placeholder="parent@gmail.com" value="${esc(u.parent_email || '')}">` : ''}
    <div class="actions"><button class="btn blue" onclick="saveProfile()">Save profile</button></div>
    ${u.role === 'student' ? `<div class="qr-profile-bar"><div><b>Student Digital QR Pass</b><div class="meta">Temporary 60-second QR code for Gate Security &amp; Mess Attendance</div></div><button type="button" class="btn blue" onclick="openMyQrModal()">📱 My QR Code</button></div>
    <div id="profileAttWrap">${renderProfileAttHtml(att)}</div>` : ''}
    </div>`;
  },

  /* Warden views */
  async w_dash() {
    const [s, l, ex, h] = await Promise.all([api('/stats'), api('/warden/leaves'), api('/extensions'), api('/health')]);
    const over = l.filter(x => x.status === 'OVERDUE'), pend = l.filter(x => x.status === 'PENDING_WARDEN');
    const col = S.college || {};
    const warn = h.email ? '' : `<div class="banner">⚠️ Email is not set up yet, so parents are not receiving automatic emails.</div>`;
    return warn + `
      <div class="card" style="background:linear-gradient(135deg,#FFFFFF 60%,#EBF2FC 100%)">
        <div class="item-h"><div><b>${esc(col.name || S.user.college_name || 'Assigned College')}</b><div class="meta">Warden Dashboard · Isolated college view</div></div><span class="chip">Code: ${esc(col.code || S.user.college_code || '-')}</span></div>
      </div>
      <div class="stats">${stat('s1', s.pending_leaves, 'Leaves to approve', `go('w_leaves','PENDING_WARDEN')`)}${stat('s4', s.awaiting_parent, 'Waiting for parent', `go('w_leaves','PENDING_PARENT')`)}${stat('s5', s.outside, 'Students outside', `go('outside')`)}${stat('s2', s.overdue, 'Overdue', `go('w_leaves','OVERDUE')`)}${stat('s4', s.open_complaints, 'Open complaints', `go('w_comp')`)}${stat('s3', s.open_sos, 'Open SOS', `go('sos_list')`)}${stat('s1', s.students, 'Students', `go('users')`)}</div>
      <div class="cols"><div class="card"><h3>Overdue students</h3>${over.map(x => leaveCard(x, 'warden')).join('') || empty('Nobody is overdue 🎉')}</div><div class="card"><h3>Waiting for warden</h3>${pend.map(x => leaveCard(x, 'warden')).join('') || empty('No pending approvals')}</div></div>${extBlock(ex)}
      <div class="card"><h3>🤖 AI agent live activity <span class="live">● LIVE</span></h3><div id="feed"></div></div>`;
  },

  async w_leaves() {
    const f = S.arg || '';
    const [l, ex] = await Promise.all([api('/warden/leaves' + (f ? '?status=' + f : '')), api('/extensions')]);
    const tabs = [['', 'All'], ['PENDING_PARENT', 'Waiting for parent'], ['PENDING_WARDEN', 'Waiting for warden'], ['APPROVED', 'Approved'], ['OUT', 'Outside'], ['OVERDUE', 'Overdue'], ['RETURNED', 'Returned'], ['REJECTED', 'Rejected']];
    return `<div class="tabs">${tabs.map(x => `<button class="${f === x[0] ? 'on' : ''}" onclick="go('w_leaves','${x[0]}')">${x[1]}</button>`).join('')}</div>` + (f ? '' : extBlock(ex)) + (l.map(x => leaveCard(x, 'warden')).join('') || empty('No requests in this list'));
  },

  async outside() {
    const l = await api('/gate/outside');
    return l.map(x => `<div class="item"><div class="item-h"><div><b>${esc(x.student_name)}</b> (${esc(x.roll)})<div class="meta">${esc(x.destination)} · left ${fmt(x.exit_time)} · due ${fmt(x.to_dt)}</div></div>${chip(x.status)}</div><div class="actions"><button class="btn blue sm" onclick="gateAct('${x._id}','return')">Mark return</button></div></div>`).join('') || empty('Everyone is inside the hostel');
  },

  async w_comp() {
    const c = await api('/warden/complaints'); const staff = ['warden', 'admin'].includes(S.user.role);
    return c.map(x => complaintCard(x, staff)).join('') || empty('No complaints');
  },

  async w_mess() {
    const [f, e] = await Promise.all([api('/mess/feedback/summary'), menuEditor()]);
    return `<div class="insight good" style="margin-bottom:18px"><b>🤖 AI summary:</b> ${esc(f.ai_summary)}</div><div class="stats">${Object.entries(f.averages).map(([k, a], i) => stat('s' + (i % 5 + 1), a + ' ★', k + ' average')).join('') || stat('s1', '-', 'No ratings yet')}</div>
    <div class="cols"><div class="card"><h3>Repeated issues</h3>${f.issues.map(([k, n]) => `<div>${esc(k)} <b>${n}</b><div class="bar"><i style="width:${Math.min(100, n * 25)}%"></i></div></div>`).join('') || empty('No repeated issues')}</div>
    <div class="card"><h3>Recent feedback</h3>${f.recent.map(x => `<div class="item"><b>${x.rating}★ ${x.meal}</b> <span class="meta">${esc(x.student_name)} · ${x.date}</span><div>${esc(x.remarks)}</div>${x.response ? `<div class="meta">Reply: ${esc(x.response)}</div>` : `<button class="btn ghost sm" onclick="replyFb('${x._id}')">Reply</button>`}</div>`).join('') || empty('No feedback yet')}</div></div>${e}`;
  },

  async g_gate() {
    return `<div class="stats" id="g_stats"></div>
    <div class="card" style="display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap">
      <div><h3>📷 Gate QR Scanner</h3><div class="meta">Scan a student's dynamic 60-second QR code to record EXIT / RETURN and update INSIDE / OUTSIDE status.</div></div>
      <button type="button" class="btn blue" onclick="openQrScannerModal('gate')">Open Gate Scanner</button>
    </div>
    <div class="card"><h3>Search student / pass</h3><input id="g_q" placeholder="Name, student ID or pass code" oninput="gateDebounce()"></div>
    <div class="cols"><div><h3 style="margin-bottom:12px">✅ Ready to exit (approved)</h3><div id="g_ready">${empty('Loading...')}</div></div><div><h3 style="margin-bottom:12px">🚶 Currently outside</h3><div id="g_out">${empty('Loading...')}</div></div></div>
    <div class="card"><h3>Recent gate activity</h3><div id="g_log"></div></div>`;
  },

  async m_att() {
    const t = await api('/mess/attendance/today');
    return `<div class="cols">
      <div class="card"><h3>Mark attendance (Manual)</h3><div class="row"><div><label>Roll Number</label><input id="a_roll" placeholder="23281A1222" onkeydown="if(event.key==='Enter')markAtt()"></div><div><label>Meal</label><select id="a_meal"><option>breakfast</option><option>lunch</option><option>snacks</option><option>dinner</option></select></div></div><div class="actions"><button class="btn mint" onclick="markAtt()">Mark present</button></div></div>
      <div class="card" style="display:flex;flex-direction:column;justify-content:space-between"><div><h3>📷 Mess QR Scanner</h3><div class="meta">Select a meal, start the camera, and scan the student's live 60-second QR code to mark attendance automatically.</div></div><div class="actions"><button type="button" class="btn blue" onclick="openQrScannerModal('mess')">Open Mess Scanner</button></div></div>
    </div><div id="m_att_table">${attTable(t)}</div>`;
  },

  async sos_list() {
    const s = await api('/sos');
    return s.map(x => `<div class="item"><div class="item-h"><div><b>🚨 ${esc(x.type)}</b> ${chip(x.status)}<div class="meta">${esc(x.student_name)} (${esc(x.roll)}) · ${esc(x.block)} ${esc(x.room)} · ${esc(x.phone)} · ${fmt(x.created_at)}</div></div></div><div>${esc(x.details)}</div>${x.status === 'Open' ? `<div class="actions"><button class="btn mint sm" onclick="resolveSos('${x._id}')">Mark resolved</button></div>` : ''}</div>`).join('') || empty('No SOS alerts');
  },

  async users() {
    const u = await api('/admin/users');
    const st = u.filter(x => x.role === 'student');
    return `<div class="card"><h3>College Students (${st.length})</h3><div style="overflow:auto"><table><tr><th>Name</th><th>Roll No</th><th>Branch / Year</th><th>Block / Room</th><th>Parent contact</th></tr>${st.map(x => `<tr><td>${esc(x.name)}</td><td>${esc(x.student_id)}</td><td>${esc(x.branch || '-')} ${x.year ? '· Y' + esc(x.year) : ''}</td><td>${esc(x.block || '')} ${esc(x.room || '')}</td><td>${esc(x.parent_name)}<br><span class="meta">${esc(x.parent_phone)} · ${esc(x.parent_email)}</span></td></tr>`).join('') || '<tr><td colspan=5>No students yet</td></tr>'}</table></div></div>`;
  },

  async settings() {
    const s = await api('/admin/settings'), h = await api('/health');
    const isAdmin = S.user && S.user.role === 'admin';
    return `<div class="card" style="max-width:560px"><h3>Hostel rules used by the AI agent</h3><label>Parent approval required</label><select id="st_p"><option value="true" ${s.parent_required ? 'selected' : ''}>Yes</option><option value="false" ${!s.parent_required ? 'selected' : ''}>No</option></select>
    <label>Late-return grace period (minutes)</label><input id="st_g" type="number" value="${s.grace_minutes}"><label>Maximum leave length (days)</label><input id="st_m" type="number" value="${s.max_days}">
    <label>Auto-remind parent after (minutes, 0 = off)</label><input id="st_r" type="number" value="${s.reminder_minutes}">
    <label>Auto-approve short leaves after parent approves (hours, 0 = off)</label><input id="st_a" type="number" value="${s.auto_approve_hours}"><div class="actions"><button class="btn blue" onclick="saveSettings()">Save rules</button>${isAdmin ? '<button class="btn ghost" onclick="resetSettings()">Reset to defaults</button>' : ''}</div></div>
    <div class="card" style="max-width:560px"><h3>Automation status</h3><div>📧 Parent email: <b>${h.email ? 'ON (Gmail/SMTP connected)' : 'OFF (not configured)'}</b></div><div>📱 Parent SMS: <b>${h.sms ? 'ON' : 'OFF (optional)'}</b></div><div>🤖 LLM AI: <b>${h.llm ? 'ON' : 'Built-in AI engine'}</b></div><div>🗄️ Database: <b>${esc(h.database)}</b></div></div>`;
  },
};

function renderStudentTable(list) {
  return `<table><tr><th>Roll No</th><th>Name</th><th>Branch / Year</th><th>Hostel / Room</th><th>Phone</th><th>Parent</th><th>Status</th><th>Actions</th></tr>` +
    (list.map(x => `<tr>
      <td><b>${esc(x.student_id)}</b></td>
      <td>${esc(x.name)}<div class="meta">${esc(x.gender || '')}</div></td>
      <td>${esc(x.branch || '-')} ${x.year ? '· Y' + esc(x.year) : ''}</td>
      <td>${esc(x.hostel || '')} ${esc(x.block || '')} ${esc(x.room || '')}</td>
      <td>${esc(x.phone)}</td>
      <td>${esc(x.parent_name)}<div class="meta">${esc(x.parent_phone)} · ${esc(x.parent_email)}</div></td>
      <td>${chip(x.claimed ? 'Active' : 'Pending Join')}</td>
      <td style="white-space:nowrap"><button class="btn ghost sm" onclick='openAddStudentModal(${JSON.stringify(x)})'>Edit</button> <button class="btn red sm" onclick="delStudent('${x._id}','${esc(x.name)}')">Del</button></td>
    </tr>`).join('') || '<tr><td colspan=8>No students yet. Add manually or upload a CSV file.</td></tr>') + `</table>`;
}
function filterStudents() {
  const q = v('stuSearch').toLowerCase().trim();
  const res = (window._admStudents || []).filter(x => !q || `${x.student_id} ${x.name} ${x.branch} ${x.room} ${x.block}`.toLowerCase().includes(q));
  $('#stuTableWrap').innerHTML = renderStudentTable(res);
}

const extBlock = ex => ex.length ? `<div class="card"><h3>Extension requests</h3>${ex.map(e => `<div class="item"><div class="item-h"><b>${esc(e.student_name)}</b>${chip('PENDING')}</div><div class="meta">${fmt(e.old_time)} → <b>${fmt(e.requested_time)}</b> · ${esc(e.reason)}</div><div class="actions"><button class="btn mint sm" onclick="extDecide('${e._id}',true)">Approve</button><button class="btn red sm" onclick="extDecide('${e._id}',false)">Reject</button></div></div>`).join('')}</div>` : '';
const attTable = t => `<div class="card"><h3>Today's attendance (${t.length})</h3><div style="overflow:auto"><table><tr><th>Student</th><th>Meal</th><th>Time</th></tr>${t.map(r => `<tr><td>${esc(r.name)} (${esc(r.roll)})</td><td>${r.meal}</td><td>${fmt(r.time)}</td></tr>`).join('') || '<tr><td colspan=3>No entries yet</td></tr>'}</table></div></div>`;
function complaintCard(c, staff) {
  return `<div class="item"><div class="item-h"><div><b>${esc(c.category)}</b> · ${esc(c.location)} <span class="meta">(${c._id})</span><div class="meta">${staff ? esc(c.student_name) + ' · ' : ''}Priority ${c.priority} · assigned to ${esc(c.assigned_to)} · ${c.engine}</div></div>${chip(c.status)}</div><div>${esc(c.text)}</div>
  ${staff ? `<div class="actions"><button class="btn sun sm" onclick="setComp('${c._id}','In Progress')">In Progress</button><button class="btn mint sm" onclick="setComp('${c._id}','Resolved')">Resolved</button><button class="btn ghost sm" onclick="assignComp('${c._id}')">Assign</button></div>` : ''}
  <details><summary>Status history</summary><div class="log">${c.history.map(h => `<div><b>${esc(h.status)}</b> · ${esc(h.note)} <small class="meta">${fmt(h.time)} by ${esc(h.by)}</small></div>`).join('')}</div></details></div>`;
}

/* ---------- actions ---------- */
async function submitLeave() {
  const r = await act(() => api('/leaves', { method: 'POST', body: { destination: v('l_dest'), from_dt: v('l_from'), to_dt: v('l_to'), reason: v('l_reason') } }));
  if (!r) return;
  const pn = r.parent_notify || {};
  if (pn.email === 'sent') toast('Outpass submitted & parent notified via email');
  else if (pn.email === 'not_configured') toast('Outpass submitted (SMTP email not configured on server)', 'err');
  else if (pn.email === 'no_address') toast('Outpass submitted (no parent email found in profile)', 'err');
  else if (pn.email) toast('Outpass submitted, but parent email failed: ' + pn.email, 'err');
  else toast('Outpass submitted successfully');
  go('s_leave');
}
async function extDecide(id, approve) { if (await act(() => api(`/extensions/${id}/decision`, { method: 'POST', body: { approve } }), approve ? 'Extension approved' : 'Extension rejected')) go(S.view); }
async function analyze() { const r = await act(() => api('/ai/complaint-analyze', { method: 'POST', body: { text: v('c_text') } })); if (r) $('#c_prev').innerHTML = `<div class="item"><b>AI understood:</b> ${chip(r.category)} priority <b>${r.priority}</b> · ${esc(r.location)}<div class="meta">Will be routed to ${esc(r.routed_to)} (${r.engine})</div></div>`; }
async function submitComplaint() { if (await act(() => api('/complaints', { method: 'POST', body: { text: v('c_text') } }), 'Complaint submitted')) go('s_comp'); }
async function setComp(id, status) { if (await act(() => api('/complaints/' + id, { method: 'PATCH', body: { status } }), 'Status updated')) go(S.view); }
async function assignComp(id) { const a = prompt('Assign to (e.g. Maintenance Team)'); if (a && await act(() => api('/complaints/' + id, { method: 'PATCH', body: { assigned_to: a } }), 'Assigned')) go(S.view); }
function setStar(i) { $('#f_rate').value = i; fillStars(); }
function fillStars() { const r = +(($('#f_rate') || {}).value || 0); document.querySelectorAll('#stars span').forEach(s => s.classList.toggle('on', +s.dataset.i <= r)); }
async function sendFeedback() { if (await act(() => api('/mess/feedback', { method: 'POST', body: { meal: v('f_meal'), rating: +v('f_rate'), remarks: v('f_rem') } }), 'Thanks for the feedback')) go('s_mess'); }
async function replyFb(id) { const t = prompt('Your reply or instruction'); if (t && await act(() => api(`/mess/feedback/${id}/respond`, { method: 'POST', body: { text: t } }), 'Reply sent')) go('w_mess'); }
async function aiDraft(prefix = 'n_') {
  const title = v(prefix + 'title').trim(), text = v(prefix + 'content').trim();
  if (!title && !text) return toast('Enter a title or short notes first so AI can draft the announcement', 'err');
  const r = await act(() => api('/ai/draft', {
    method: 'POST',
    body: {
      text,
      title,
      kind: v(prefix + 'kind') || 'announcement',
      date: v(prefix + 'date'),
      time: v(prefix + 'time'),
      venue: v(prefix + 'venue'),
      audience: v(prefix + 'aud') || 'all',
    },
  }));
  if (r) { $('#' + prefix + 'content').value = r.text; toast('AI draft ready. Review and edit if needed'); }
}
async function postAnn() { if (await act(() => api('/announcements', { method: 'POST', body: { kind: v('n_kind'), title: v('n_title'), content: v('n_content'), date: v('n_date'), time: v('n_time'), venue: v('n_venue'), audience: v('n_aud') } }), 'Published and students notified')) go('notices'); }
function openEditAnnModal(aid) {
  const x = (window._anns || []).find(a => a._id === aid);
  if (!x) return;
  modal(`<h3>Edit Announcement</h3>
    <div class="row">
      <div><label>Type</label><select id="ea_kind"><option value="announcement" ${x.kind === 'announcement' ? 'selected' : ''}>Announcement</option><option value="meeting" ${x.kind === 'meeting' ? 'selected' : ''}>Meeting</option></select></div>
      <div><label>Audience</label><select id="ea_aud"><option value="all" ${x.audience === 'all' ? 'selected' : ''}>All students</option><option ${x.audience === 'Block A' ? 'selected' : ''}>Block A</option><option ${x.audience === 'Block B' ? 'selected' : ''}>Block B</option><option ${x.audience === 'Block C' ? 'selected' : ''}>Block C</option></select></div>
    </div>
    <label>Title *</label><input id="ea_title" value="${esc(x.title || '')}">
    <label>Content *</label><textarea id="ea_content" style="min-height:110px">${esc(x.content || '')}</textarea>
    <div class="row"><div><label>Date</label><input id="ea_date" type="date" value="${esc(x.date || '')}"></div><div><label>Time</label><input id="ea_time" type="time" value="${esc(x.time || '')}"></div></div>
    <label>Venue (meetings)</label><input id="ea_venue" value="${esc(x.venue || '')}">
    <div class="actions" style="justify-content:space-between">
      <button type="button" class="btn ghost sm" onclick="aiDraft('ea_')">✨ Draft with AI</button>
      <div class="actions" style="margin:0"><button type="button" class="btn ghost" onclick="closeModal()">Cancel</button><button type="button" class="btn blue" onclick="saveEditAnn('${esc(x._id)}')">Save changes</button></div>
    </div>`);
}
async function saveEditAnn(aid) {
  const r = await act(() => api('/announcements/' + aid, {
    method: 'PUT',
    body: { kind: v('ea_kind'), title: v('ea_title'), content: v('ea_content'), date: v('ea_date'), time: v('ea_time'), venue: v('ea_venue'), audience: v('ea_aud') },
  }), 'Announcement updated');
  if (r) { closeModal(); go('notices'); }
}
async function delAnn(aid) {
  if (!confirm('Delete this announcement?')) return;
  if (await act(() => api('/announcements/' + aid, { method: 'DELETE' }), 'Announcement deleted')) go('notices');
}
function infoMeta(title) {
  const t = (title || '').toLowerCase();
  if (t.includes('mess') || t.includes('food') || t.includes('dining')) return { ic: '🍽️', cat: 'Dining & Mess' };
  if (t.includes('outpass') || t.includes('leave') || t.includes('extension')) return { ic: '🛂', cat: 'Leave & Gate' };
  if (t.includes('gate') || t.includes('curfew') || t.includes('visiting')) return { ic: '🚪', cat: 'Leave & Gate' };
  if (t.includes('emergency') || t.includes('sos') || t.includes('rule')) return { ic: '🛡️', cat: 'Rules & Safety' };
  if (t.includes('complaint') || t.includes('maintenance')) return { ic: '🛠️', cat: 'Facilities & Support' };
  if (t.includes('wi-fi') || t.includes('wifi') || t.includes('laundry')) return { ic: '📶', cat: 'Facilities & Support' };
  return { ic: '📘', cat: 'Facilities & Support' };
}
function buildInfoGrid(list) {
  if (!list.length) return empty('No matching hostel information found.');
  const isAdmin = S.user && S.user.role === 'admin';
  return `<div class="info-grid">${list.map(x => {
    const m = infoMeta(x.title);
    const pts = String(x.text || '').split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean);
    return `<article class="info-card">
      <div class="info-card-head"><div class="info-ic">${m.ic}</div><span class="info-cat-tag">${esc(m.cat)}</span></div>
      <h3 class="info-title">${esc(x.title)}</h3>
      <ul class="info-points" style="flex:1">${(pts.length ? pts : [x.text]).map(p => `<li>${esc(p)}</li>`).join('')}</ul>
      ${isAdmin ? `<div class="actions" style="margin-top:14px;padding-top:10px;border-top:1px solid #F1F5F9"><button type="button" class="btn ghost sm" onclick="openEditInfoModal('${esc(x._id)}')">✏️ Edit</button><button type="button" class="btn red sm" onclick="delInfo('${esc(x._id)}')">🗑️ Delete</button></div>` : ''}
    </article>`;
  }).join('')}</div>`;
}
function openEditInfoModal(kid) {
  const x = (window._infoList || []).find(i => i._id === kid);
  if (!x) return;
  modal(`<h3>Edit Hostel Rule / Info</h3>
    <label>Title *</label><input id="ei_t" value="${esc(x.title || '')}">
    <label>Details *</label><textarea id="ei_x" style="min-height:120px">${esc(x.text || '')}</textarea>
    <div class="actions" style="justify-content:flex-end">
      <button type="button" class="btn ghost" onclick="closeModal()">Cancel</button>
      <button type="button" class="btn blue" onclick="saveEditInfo('${esc(x._id)}')">Save changes</button>
    </div>`);
}
async function saveEditInfo(kid) {
  const r = await act(() => api('/info/' + kid, { method: 'PUT', body: { title: v('ei_t'), text: v('ei_x') } }), 'Hostel info updated');
  if (r) { closeModal(); go('info'); }
}
async function delInfo(kid) {
  if (!confirm('Delete this hostel rule / info card?')) return;
  if (await act(() => api('/info/' + kid, { method: 'DELETE' }), 'Hostel info deleted')) go('info');
}
function setInfoCat(cat, btn) {
  window._infoCat = cat;
  document.querySelectorAll('#infoCats .info-cat-btn').forEach(b => b.classList.toggle('on', b === btn));
  renderInfoGrid();
}
function renderInfoGrid() {
  const q = v('infoSearch').toLowerCase().trim(), cat = window._infoCat || 'All';
  const filtered = (window._infoList || []).filter(x => {
    const m = infoMeta(x.title);
    const matchCat = cat === 'All' || m.cat === cat;
    const matchQ = !q || (x.title + ' ' + x.text).toLowerCase().includes(q);
    return matchCat && matchQ;
  });
  const wrap = $('#infoGridWrap');
  if (wrap) wrap.innerHTML = buildInfoGrid(filtered);
}
async function addInfo() { if (await act(() => api('/info', { method: 'POST', body: { title: v('i_t'), text: v('i_x') } }), 'Added to knowledge base')) go('info'); }
function sosModal() { modal(`<h3>🚨 Raise an emergency alert</h3><label>Type</label><select id="s_type"><option>Medical</option><option>Fire</option><option>Harassment / Safety</option><option>Other</option></select><label>Details</label><textarea id="s_det"></textarea><div class="actions"><button class="btn red" onclick="sendSos()">Send SOS now</button><button class="btn ghost" onclick="closeModal()">Cancel</button></div>`); }
async function sendSos() { if (await act(() => api('/sos', { method: 'POST', body: { type: v('s_type'), details: v('s_det') } }), 'SOS sent to warden and admin')) closeModal(); }
async function resolveSos(id) { await api(`/sos/${id}/resolve`, { method: 'POST' }); go(S.view); }
async function saveProfile() {
  const ph = v('p_phone'), pp = v('p_pp'), pe = v('p_pe').trim().toLowerCase();
  if (ph && !RX.phone.test(ph)) return toast('Your phone must be 10 digits starting with 6-9', 'err');
  if (S.user.role === 'student') {
    if (!RX.name.test(v('p_pn').trim())) return toast('Enter the parent name (letters only)', 'err');
    if (!RX.phone.test(pp)) return toast('Parent phone must be 10 digits starting with 6-9', 'err');
    if (!RX.email.test(pe)) return toast('Parent email must be a valid email address', 'err');
  }
  const r = await act(() => api('/me', { method: 'PUT', body: { phone: ph, emergency_contact: v('p_em'), block: v('p_block'), room: v('p_room'), parent_name: v('p_pn').trim(), parent_phone: pp, parent_email: pe } }), 'Profile saved');
  if (r) S.user = r;
}
let gT; function gateDebounce() { clearTimeout(gT); gT = setTimeout(gateLoad, 250); }
async function gateLoad() {
  if (!$('#g_ready')) return;
  const [r, s, lg] = await Promise.all([api('/gate/search?q=' + encodeURIComponent(v('g_q'))), api('/stats'), api('/gate/logs')]);
  $('#g_stats').innerHTML = stat('s5', s.approved, 'Approved passes') + stat('s1', s.outside, 'Students outside') + stat('s2', s.overdue, 'Overdue');
  const card = (x, btn) => `<div class="item"><div class="item-h"><div><b>${esc(x.student_name)}</b> (${esc(x.roll)}) · ${esc(x.block)}<div class="meta">${esc(x.destination)}<br>${fmt(x.from_dt)} → ${fmt(x.to_dt)} · ${esc(x.pass_code)}${x.exit_time ? '<br>Left at ' + fmt(x.exit_time) : ''}</div></div>${chip(x.status)}</div><div class="actions">${btn}</div></div>`;
  $('#g_ready').innerHTML = r.filter(x => x.status === 'APPROVED').map(x => card(x, `<button class="btn mint sm" onclick="gateExit('${x._id}','${x.from_dt}')">Mark exit</button>`)).join('') || empty('No approved passes waiting');
  $('#g_out').innerHTML = r.filter(x => x.status !== 'APPROVED').map(x => card(x, `<button class="btn blue sm" onclick="gateAct('${x._id}','return')">Mark return</button>`)).join('') || empty('Nobody is outside');
  $('#g_log').innerHTML = lg.map(g => `<div class="feed-i">${g.action === 'EXIT' ? '🚪 Exit' : '✅ Return'} · <b>${esc(g.student_name)}</b> <small class="meta">${fmt(g.time)} by ${esc(g.security)}</small></div>`).join('') || empty('No gate activity yet');
}
async function gateExit(id, from) {
  const early = new Date(from) - Date.now() > 3600000;
  if (early && !confirm('This pass starts at ' + fmt(from) + '. Mark the exit early?')) return;
  if (await act(() => api(`/gate/${id}/exit?force=${early}`, { method: 'POST' }), 'Exit recorded')) refreshGate();
}
async function gateAct(id, what) { if (await act(() => api(`/gate/${id}/${what}`, { method: 'POST' }), 'Return recorded')) refreshGate(); }
function refreshGate() { S.view === 'g_gate' ? gateLoad() : go(S.view, S.arg); }
async function loadFeed() {
  try { const f = await api('/agent/activity'); if (!$('#feed')) return; $('#feed').innerHTML = f.map(a => `<div class="feed-i"><code>${esc(a.tool)}</code> <b>${esc(a.student_name)}</b> · ${esc(a.detail)} <small class="meta">${fmt(a.time)}</small></div>`).join('') || empty('No agent activity yet. Submit a leave request to see the agent work.'); } catch { }
}
async function aiLeave() {
  const r = await act(() => api('/ai/parse-leave', { method: 'POST', body: { text: v('l_ai') } })); if (!r) return;
  $('#l_dest').value = r.destination || ''; $('#l_reason').value = r.reason || ''; $('#l_from').value = r.from_dt; $('#l_to').value = r.to_dt;
  toast('AI filled the form (' + r.engine + '). Please check the details before submitting');
}
function renderProfileAttHtml(a) {
  if (!a) return '<div class="att-profile-box"><div class="meta">Mess attendance unavailable right now.</div></div>';
  const todayList = a.today_records || [];
  const latestToday = todayList[0];
  const present = todayList.length > 0;
  const recs = a.records || [];
  return `<div class="att-profile-box">
    <div class="item-h" style="align-items:center;margin-bottom:10px">
      <h3 style="margin:0">🍽️ Mess Attendance</h3>
      <button type="button" class="btn ghost sm" onclick="refreshProfileAttendance()">↻ Sync</button>
    </div>
    <div class="att-status-banner ${present ? 'present' : ''}">
      <div>
        <b>Today (${esc(a.today || 'Today')}): ${present ? 'Present ✅' : 'Not recorded yet'}</b>
        <div class="meta">${present ? `${esc((latestToday.meal || '').toUpperCase())} · ${fmt(latestToday.time)}${latestToday.via ? ' · via ' + esc(latestToday.via) : ''}` : 'Show My QR Code to Mess Incharge to record today\'s attendance'}</div>
      </div>
      <span class="chip ${present ? 'c-Active' : 'c-PENDING'}">Month: ${esc(a.percent)}%</span>
    </div>
    <div class="meta" style="font-weight:700;margin-bottom:6px">Recent Attendance History</div>
    <div class="att-hist-list">
      ${recs.slice(0, 6).map(r => `<div class="att-hist-row"><span><b>${esc(r.date)}</b> · ${esc((r.meal || '').toUpperCase())}</span><span class="meta">${fmt(r.time)}${r.via ? ' · ' + esc(r.via) : ''}</span></div>`).join('') || '<div class="meta">No attendance records yet.</div>'}
    </div>
  </div>`;
}
async function refreshProfileAttendance() {
  const wrap = $('#profileAttWrap');
  if (!wrap) return;
  try {
    const a = await api('/mess/attendance/me');
    wrap.innerHTML = renderProfileAttHtml(a);
  } catch { }
}
async function markAtt() { const r = await act(() => api('/mess/attendance', { method: 'POST', body: { roll: v('a_roll'), meal: v('a_meal') } })); if (r) { toast(r.name + ' marked present'); go('m_att'); } }
async function refreshMessAttTable() {
  const wrap = $('#m_att_table');
  if (!wrap) return;
  try {
    const t = await api('/mess/attendance/today');
    wrap.innerHTML = attTable(t);
  } catch { }
}
async function saveSettings() { await act(() => api('/admin/settings', { method: 'PUT', body: { parent_required: v('st_p') === 'true', grace_minutes: +v('st_g'), max_days: +v('st_m'), reminder_minutes: +v('st_r'), auto_approve_hours: +v('st_a') } }), 'Rules saved'); }
async function resetSettings() { if (confirm('Reset leave rules to defaults?') && await act(() => api('/admin/settings', { method: 'DELETE' }), 'Rules reset to defaults')) go('settings'); }

/* ---------- Student Dynamic 60s QR Modal & Staff Scanners ---------- */
const QR_STATE = { timer: null, rem: 60, fetching: false, stream: null, raf: null, mode: 'gate', busy: false, lastTok: '', lastTs: 0, detector: null };

function stopQrModalTimer() {
  if (QR_STATE.timer) { clearInterval(QR_STATE.timer); QR_STATE.timer = null; }
  QR_STATE.fetching = false;
}

async function openMyQrModal() {
  stopQrModalTimer();
  const u = S.user || {};
  modal(`<div class="qr-modal-box">
    <div class="qr-modal-head">
      <h3>📱 My Digital QR Code</h3>
      <div class="qr-stu">${esc(u.name || '')}${u.student_id ? ' · Roll: ' + esc(u.student_id) : ''}</div>
    </div>
    <div class="qr-frame" id="qrSvgWrap"><span class="meta">Generating QR...</span></div>
    <div class="qr-timer-wrap">
      <div class="qr-timer-row"><span>Auto-refreshes every 60s</span><b id="qrSecLabel">60s</b></div>
      <div class="qr-timer-bar" id="qrBar"><i id="qrBarFill" style="width:100%"></i></div>
    </div>
    <div style="margin-bottom:10px"><span class="qr-status-pill" id="qrStatusPill">● Active · Valid for Gate &amp; Mess</span></div>
    <div class="meta" id="qrCampusMeta">Show this QR to the Watchman (Gate) or Mess Incharge (Meals).</div>
    <div class="actions" style="justify-content:center;margin-top:16px">
      <button type="button" class="btn ghost sm" onclick="refreshMyQr()">↻ Refresh Now</button>
      <button type="button" class="btn ghost sm" onclick="copyQrToken()">📋 Copy Code</button>
      <button type="button" class="btn blue" onclick="closeModal()">Close</button>
    </div>
  </div>`);
  await refreshMyQr();
}

function copyQrToken() {
  if (!QR_STATE.currentToken) return toast('QR Code is still loading', 'err');
  copyText(QR_STATE.currentToken, 'QR code copied');
}

async function refreshMyQr() {
  if (QR_STATE.fetching || !$('#qrSvgWrap')) return;
  QR_STATE.fetching = true;
  const pill = $('#qrStatusPill');
  if (pill) { pill.className = 'qr-status-pill'; pill.textContent = '↻ Generating fresh QR Code...'; }
  try {
    const r = await api('/qr/token', { method: 'POST' });
    if (!$('#qrSvgWrap')) return;
    QR_STATE.currentToken = r.token;
    $('#qrSvgWrap').innerHTML = r.qr_svg;
    QR_STATE.rem = Number(r.expires_in) || 60;
    if ($('#qrCampusMeta')) {
      $('#qrCampusMeta').innerHTML = `Campus Status: <b>${esc(r.campus_status || 'INSIDE')}</b> · Valid for Gate Security &amp; Mess Attendance`;
    }
    updateQrCountdownUI();
    if (QR_STATE.timer) clearInterval(QR_STATE.timer);
    QR_STATE.timer = setInterval(tickMyQr, 1000);
  } catch (e) {
    if (pill) { pill.className = 'qr-status-pill expired'; pill.textContent = '⚠ ' + e.message; }
    toast(e.message, 'err');
  } finally {
    QR_STATE.fetching = false;
  }
}

function updateQrCountdownUI() {
  const sec = Math.max(0, QR_STATE.rem);
  const lbl = $('#qrSecLabel'), fill = $('#qrBarFill'), bar = $('#qrBar'), pill = $('#qrStatusPill');
  if (!lbl) return;
  lbl.textContent = sec + 's';
  if (fill) fill.style.width = Math.round((sec / 60) * 100) + '%';
  if (bar) bar.classList.toggle('low', sec <= 12);
  if (pill) {
    if (sec <= 0) {
      pill.className = 'qr-status-pill expired';
      pill.textContent = 'QR Code Expired · Refreshing...';
    } else {
      pill.className = 'qr-status-pill';
      pill.textContent = `● Active · Expires in ${sec}s`;
    }
  }
}

function tickMyQr() {
  if (!$('#qrSvgWrap')) { stopQrModalTimer(); return; }
  QR_STATE.rem -= 1;
  updateQrCountdownUI();
  if (QR_STATE.rem <= 0) {
    clearInterval(QR_STATE.timer);
    QR_STATE.timer = null;
    refreshMyQr();
  }
}

function stopQrScanner() {
  if (QR_STATE.raf) { cancelAnimationFrame(QR_STATE.raf); QR_STATE.raf = null; }
  if (QR_STATE.loopTimer) { clearTimeout(QR_STATE.loopTimer); QR_STATE.loopTimer = null; }
  if (QR_STATE.stream) {
    QR_STATE.stream.getTracks().forEach(t => t.stop());
    QR_STATE.stream = null;
  }
  QR_STATE.busy = false;
  const vid = $('#scanVideo');
  if (vid) vid.srcObject = null;
  const st = $('#scanCamStatus');
  if (st) st.textContent = 'Camera stopped. Tap Start Camera to scan.';
}

function openQrScannerModal(mode) {
  stopQrScanner();
  QR_STATE.mode = mode;
  QR_STATE.lastTok = '';
  QR_STATE.lastTs = 0;
  const isMess = mode === 'mess';
  const curMeal = v('a_meal') || 'lunch';
  modal(`<div>
    <div class="qr-modal-head" style="text-align:left">
      <h3>${isMess ? '🍛 Mess QR Scanner' : '🚪 Gate Security QR Scanner'}</h3>
      <div class="qr-stu">${isMess ? 'Select meal & scan student QR to mark attendance' : 'Scan student QR to record EXIT / RETURN'}</div>
    </div>
    ${isMess ? `<label style="margin-top:0">Select Meal *</label>
      <select id="scanMeal">
        <option value="breakfast" ${curMeal === 'breakfast' ? 'selected' : ''}>Breakfast</option>
        <option value="lunch" ${curMeal === 'lunch' ? 'selected' : ''}>Lunch</option>
        <option value="snacks" ${curMeal === 'snacks' ? 'selected' : ''}>Snacks</option>
        <option value="dinner" ${curMeal === 'dinner' ? 'selected' : ''}>Dinner</option>
      </select>` : ''}
    <div class="actions" style="margin-top:12px">
      <button type="button" class="btn blue" id="btnStartCam" onclick="startQrCamera()">📷 Start Camera</button>
      <button type="button" class="btn ghost" onclick="stopQrScanner()">Stop Camera</button>
      <label class="btn ghost sm" style="margin:0;cursor:pointer">🖼️ Scan Image<input type="file" accept="image/*" style="display:none" onchange="scanQrImageFile(this)"></label>
    </div>
    <div class="scan-stage">
      <video id="scanVideo" playsinline muted></video>
      <div class="scan-reticle" aria-hidden="true"></div>
      <div id="scanCamStatus" style="position:absolute;bottom:10px;left:12px;right:12px;text-align:center;font-size:.8rem;color:#EFF6FF;background:rgba(15,23,42,.72);padding:5px 10px;border-radius:999px">Tap Start Camera to begin scanning</div>
    </div>
    <div style="display:flex;gap:8px;align-items:center;margin-top:8px">
      <input id="scanManualTok" placeholder="Or paste/scan QR code here..." onkeydown="if(event.key==='Enter')submitManualQr()">
      <button type="button" class="btn ghost sm" style="flex:none" onclick="submitManualQr()">Verify</button>
    </div>
    <canvas id="scanCanvas" class="hidden"></canvas>
    <div id="scanResultBox"></div>
    <div class="actions" style="justify-content:flex-end;margin-top:14px">
      <button type="button" class="btn ghost" onclick="closeModal()">Close</button>
    </div>
  </div>`);
}

function submitManualQr() {
  const val = v('scanManualTok').trim();
  if (!val) return toast('Paste or enter a QR code first', 'err');
  $('#scanManualTok').value = '';
  submitScannedToken(val);
}

async function startQrCamera() {
  stopQrScanner();
  const vid = $('#scanVideo'), st = $('#scanCamStatus');
  if (!vid) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    if (st) st.textContent = 'Camera API unavailable on this connection. Use Scan Image instead.';
    return toast('Camera unavailable. Use HTTPS/localhost or Scan Image.', 'err');
  }
  try {
    if (st) st.textContent = 'Starting camera...';
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    if (!$('#scanVideo')) { stream.getTracks().forEach(t => t.stop()); return; }
    QR_STATE.stream = stream;
    vid.srcObject = stream;
    await vid.play();
    if ('BarcodeDetector' in window && !QR_STATE.detector) {
      try { QR_STATE.detector = new BarcodeDetector({ formats: ['qr_code'] }); } catch { }
    }
    if (st) st.textContent = '● Camera active — point at Student QR Code';
    scanCameraLoop();
  } catch (e) {
    if (st) st.textContent = 'Camera permission denied or no camera found.';
    toast('Could not open camera: ' + (e.message || 'Permission denied'), 'err');
  }
}

async function decodeImageData(canvas, ctx, multiPass = false) {
  const tryJsQr = (c, cx) => {
    if (typeof window.jsQR !== 'function') return null;
    const imgData = cx.getImageData(0, 0, c.width, c.height);
    const code = window.jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'attemptBoth' });
    return (code && code.data) ? code.data : null;
  };
  let found = tryJsQr(canvas, ctx);
  if (found) return found;

  // Retry on center reticle crop for webcam glare or full-screen screenshots
  if (canvas.width >= 320 && canvas.height >= 240) {
    const cw = Math.round(canvas.width * 0.62), ch = Math.round(canvas.height * 0.62);
    const sx = Math.round((canvas.width - cw) / 2), sy = Math.round((canvas.height - ch) / 2);
    const sub = document.createElement('canvas');
    sub.width = cw; sub.height = ch;
    const sctx = sub.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(canvas, sx, sy, cw, ch, 0, 0, cw, ch);
    found = tryJsQr(sub, sctx);
    if (found) return found;
  }

  // Additional scaled-down pass for high-resolution uploaded screenshots/photos
  if (multiPass && Math.max(canvas.width, canvas.height) > 900) {
    const scale = 800 / Math.max(canvas.width, canvas.height);
    const sc = document.createElement('canvas');
    sc.width = Math.round(canvas.width * scale);
    sc.height = Math.round(canvas.height * scale);
    const sctx = sc.getContext('2d', { willReadFrequently: true });
    sctx.fillStyle = '#FFFFFF';
    sctx.fillRect(0, 0, sc.width, sc.height);
    sctx.drawImage(canvas, 0, 0, sc.width, sc.height);
    found = tryJsQr(sc, sctx);
    if (found) return found;
  }

  if (QR_STATE.detector) {
    try {
      const codes = await QR_STATE.detector.detect(canvas);
      if (codes && codes.length && codes[0].rawValue) return codes[0].rawValue;
    } catch { }
  }
  return null;
}

async function scanCameraLoop() {
  const vid = $('#scanVideo'), canvas = $('#scanCanvas');
  if (!vid || !canvas || !QR_STATE.stream) return;
  if (vid.readyState >= 2 && vid.videoWidth > 0 && !QR_STATE.busy) {
    canvas.width = vid.videoWidth;
    canvas.height = vid.videoHeight;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
    const tok = await decodeImageData(canvas, ctx, false);
    if (tok) {
      const now = Date.now();
      if (tok !== QR_STATE.lastTok || now - QR_STATE.lastTs > 3500) {
        QR_STATE.lastTok = tok;
        QR_STATE.lastTs = now;
        await submitScannedToken(tok);
      }
    }
  }
  if (QR_STATE.stream) {
    QR_STATE.loopTimer = setTimeout(() => {
      if (QR_STATE.stream) QR_STATE.raf = requestAnimationFrame(scanCameraLoop);
    }, 120);
  }
}

async function scanQrImageFile(input) {
  const f = input && input.files && input.files[0];
  if (!f) return;
  const img = new Image();
  const url = URL.createObjectURL(f);
  img.onload = async () => {
    URL.revokeObjectURL(url);
    const canvas = $('#scanCanvas') || document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width || 600;
    canvas.height = img.naturalHeight || img.height || 600;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const tok = await decodeImageData(canvas, ctx, true);
    if (!tok) return toast('No QR code detected in this image', 'err');
    await submitScannedToken(tok);
  };
  img.onerror = () => { URL.revokeObjectURL(url); toast('Could not read image file', 'err'); };
  img.src = url;
  input.value = '';
}

async function submitScannedToken(tok) {
  const box = $('#scanResultBox');
  if (!box || QR_STATE.busy) return;
  QR_STATE.busy = true;
  box.innerHTML = `<div class="scan-res">⏳ Validating QR Code...</div>`;
  try {
    if (QR_STATE.mode === 'gate') {
      const r = await api('/gate/qr-scan', { method: 'POST', body: { token: tok } });
      box.innerHTML = `<div class="scan-res ok">
        <b>✅ ${esc(r.action)} Recorded · Outpass ${esc(r.outpass_status || r.action)}</b><br>
        <b>${esc(r.student_name)}</b> (${esc(r.roll || '-')})${r.block || r.room ? ' · ' + esc(r.block) + ' ' + esc(r.room) : ''}<br>
        Status: <b>${esc(r.campus_status)}</b> · ${fmt(r.time)}
      </div>`;
      toast(r.message);
      gateLoad();
    } else {
      const meal = v('scanMeal') || 'lunch';
      const r = await api('/mess/qr-scan', { method: 'POST', body: { token: tok, meal } });
      box.innerHTML = `<div class="scan-res ok">
        <b>✅ Mess Attendance Marked (${esc(r.meal.toUpperCase())})</b><br>
        <b>${esc(r.student_name)}</b> (${esc(r.roll || '-')}) · ${esc(r.date)}
      </div>`;
      toast(r.message);
      refreshMessAttTable();
    }
  } catch (e) {
    const msg = e.message || 'Scan failed';
    const isWarn = /expired|already/i.test(msg);
    box.innerHTML = `<div class="scan-res ${isWarn ? 'warn' : 'err'}"><b>${isWarn ? '⚠️' : '❌'} ${esc(msg)}</b></div>`;
    toast(msg, 'err');
  } finally {
    setTimeout(() => { QR_STATE.busy = false; }, 1200);
  }
}

/* ---------- Role-Based AI Chat ---------- */
const ROLE_PROFILES = {
  joinmate: {
    id: 'joinmate',
    name: 'JoinMate AI',
    role_label: 'Registration & Onboarding Guide',
    avatar: '🎓',
    theme: 'join',
    welcome: "Welcome to HostelNexa! I'm JoinMate AI. Ask me about Student Join, College Code, Roll Number rules, password requirements, College Registration, or login errors.",
    suggestions: [
      'How do I activate my student account?',
      'Password & Roll Number rules',
      'Roll number not found — what to do?',
      'How to register a new college?',
    ],
  },
  campusadmin: {
    id: 'campusadmin',
    name: 'CampusAdmin AI',
    role_label: 'College Administrator Assistant',
    avatar: '🏛️',
    theme: 'admin',
    welcome: "Hello {name}! I'm CampusAdmin AI. Ask me about your college code, student & staff registrations, hostels, complaint trends, or administrative stats.",
    suggestions: [
      'Show college stats & join code',
      "How many students haven't joined yet?",
      'Summary of open complaints',
      'List hostels & capacity',
    ],
  },
  wardenmate: {
    id: 'wardenmate',
    name: 'WardenMate AI',
    role_label: 'Warden Operations Assistant',
    avatar: '🛡️',
    theme: 'warden',
    welcome: "Hi {name}! I'm WardenMate AI. Ask me about pending leave requests, parent approvals, overdue students, extension requests, complaints, announcements, or SOS alerts.",
    suggestions: [
      'Pending warden leave approvals',
      'Any overdue students or SOS alerts?',
      'Pending extension requests',
      'Open complaints summary',
    ],
  },
  securegate: {
    id: 'securegate',
    name: 'SecureGate AI',
    role_label: 'Gate & Security Assistant',
    avatar: '🚪',
    theme: 'watchman',
    welcome: "Hello {name}! I'm SecureGate AI. Ask me about approved outpasses ready for exit, students currently outside or overdue, recent gate logs, or gate curfew rules.",
    suggestions: [
      'Approved passes ready to exit',
      'Who is currently outside or overdue?',
      'Recent gate exit & return logs',
      'Gate timings & visiting hours',
    ],
  },
  messmate: {
    id: 'messmate',
    name: 'MessMate AI',
    role_label: 'Mess Operations Assistant',
    avatar: '🍛',
    theme: 'mess',
    welcome: "Hi {name}! I'm MessMate AI. Ask me about today's or weekly mess menus, today's meal attendance counts, meal ratings, or student food feedback.",
    suggestions: [
      "Today's full mess menu",
      "Today's mess attendance count",
      'Mess feedback ratings & issues',
      'Weekly menu overview',
    ],
  },
  hostelbuddy: {
    id: 'hostelbuddy',
    name: 'HostelBuddy AI',
    role_label: 'Student Hostel Companion',
    avatar: '🤖',
    theme: 'student',
    welcome: "Hi {name}! I'm HostelBuddy AI. Ask me about your hostel & room details, leave/outpass status, complaints, today's mess menu, announcements, notifications, or hostel rules.",
    suggestions: [
      'My hostel & room details',
      'My latest leave & outpass status',
      "What's today's mess menu?",
      'Latest announcements & hostel rules',
    ],
  },
};

function localAssistantProfile(u) {
  if (!u) return ROLE_PROFILES.joinmate;
  const st = (u.staff_type || '').toLowerCase();
  const key = u.role === 'admin' ? 'campusadmin'
    : u.role === 'student' ? 'hostelbuddy'
    : st === 'watchman' ? 'securegate'
    : st === 'mess incharge' ? 'messmate'
    : 'wardenmate';
  const base = ROLE_PROFILES[key];
  const first = (u.name || '').trim().split(' ')[0] || 'there';
  return { ...base, welcome: base.welcome.replace('{name}', first) };
}

function chatStorageKey() {
  return S.user && S.user._id ? 'hn_chat_' + S.user._id : 'hn_chat_public_joinmate';
}

function loadChatHistory() {
  try {
    const raw = sessionStorage.getItem(chatStorageKey());
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveChatHistory(arr) {
  try {
    sessionStorage.setItem(chatStorageKey(), JSON.stringify(arr.slice(-24)));
  } catch { }
}

function applyAssistantTheme(profile) {
  S.assistant = profile;
  const fab = $('#aiFab'), chat = $('#chat');
  if (fab) {
    fab.dataset.theme = 'blue';
    fab.title = 'Ask AI';
    $('#aiFabIcon').textContent = '✨';
    $('#aiFabName').textContent = 'Ask AI';
  }
  if (chat) {
    chat.dataset.theme = 'blue';
    $('#chatAvatar').textContent = '✨';
    $('#chatTitle').textContent = 'Ask AI';
    $('#chatRole').textContent = profile.role_label || profile.name || 'HostelNexa Assistant';
    $('#chatInput').placeholder = 'Ask AI (English, Telugu, Tanglish)...';
  }
  const chips = $('#chatChips');
  if (chips) {
    chips.innerHTML = (profile.suggestions || []).map(q => `<button type="button" onclick="askChip(this.textContent)">${esc(q)}</button>`).join('');
  }
}

function renderChatLog() {
  const log = $('#chatLog');
  if (!log || !S.assistant) return;
  log.innerHTML = '';
  const hist = loadChatHistory();
  if (!hist.length) {
    addMsg(S.assistant.welcome, 'bot');
    return;
  }
  hist.forEach(m => addMsg(m.content, m.role === 'user' ? 'you' : 'bot', m.extra || ''));
}

function initPublicChat() {
  S.chatBusy = false;
  applyAssistantTheme(ROLE_PROFILES.joinmate);
  renderChatLog();
}

async function chatHello() {
  S.chatBusy = false;
  closeChat();
  applyAssistantTheme(localAssistantProfile(S.user));
  renderChatLog();
  try {
    const profile = await api('/ai/assistant');
    applyAssistantTheme(profile);
    if (!loadChatHistory().length) renderChatLog();
  } catch { }
}

function toggleChat() {
  const c = $('#chat');
  if (!c) return;
  if (c.classList.contains('hidden')) {
    c.classList.remove('hidden', 'min');
    setTimeout(() => $('#chatInput')?.focus(), 50);
  } else {
    c.classList.add('hidden');
  }
}
function closeChat() { $('#chat')?.classList.add('hidden'); $('#chat')?.classList.remove('min'); }
function minimizeChat() { $('#chat')?.classList.toggle('min'); }
function clearChat() {
  sessionStorage.removeItem(chatStorageKey());
  renderChatLog();
}

function addMsg(t, who, extra = '') {
  const d = document.createElement('div');
  d.className = 'msg ' + who;
  d.innerHTML = esc(t) + (extra ? `<small>${esc(extra)}</small>` : '');
  $('#chatLog').append(d);
  $('#chatLog').scrollTop = 1e6;
  return d;
}

function addTyping() {
  const d = document.createElement('div');
  d.className = 'msg bot';
  d.innerHTML = '<div class="typing-dots" aria-label="Thinking"><i></i><i></i><i></i></div>';
  $('#chatLog').append(d);
  $('#chatLog').scrollTop = 1e6;
  return d;
}

function askChip(q) {
  const inp = $('#chatInput');
  if (inp) { inp.value = q; sendChat(); }
}

async function sendChat() {
  if (S.chatBusy) return;
  const q = v('chatInput').trim();
  if (!q) return;
  $('#chatInput').value = '';
  const hist = loadChatHistory();
  addMsg(q, 'you');
  const w = addTyping();
  S.chatBusy = true;
  if ($('#chatSendBtn')) $('#chatSendBtn').disabled = true;

  try {
    const cleanHist = hist.slice(-6).map(m => ({ role: m.role, content: m.content }));
    const r = S.token && S.user
      ? await api('/ai/chat', { method: 'POST', body: { message: q, history: cleanHist } })
      : await api('/ai/public-chat', { method: 'POST', body: { message: q, history: cleanHist, tab: S.authTab || 'student_join' } });

    if (r.assistant) applyAssistantTheme(r.assistant);
    const extra = (r.sources && r.sources.length ? 'Source: ' + r.sources.join(', ') + ' · ' : '') + (r.engine || '');
    w.innerHTML = esc(r.answer) + (extra ? `<small>${esc(extra)}</small>` : '');

    hist.push({ role: 'user', content: q });
    hist.push({ role: 'assistant', content: r.answer, extra });
    saveChatHistory(hist);
  } catch (e) {
    w.textContent = e.message;
  } finally {
    S.chatBusy = false;
    if ($('#chatSendBtn')) $('#chatSendBtn').disabled = false;
    $('#chatLog').scrollTop = 1e6;
  }
}
boot();
