/* HostelNexa Multi-College SaaS - frontend (vanilla JS, no build step) */
const API = location.protocol === 'file:' ? 'http://localhost:8000/api' : '/api';
const S = { token: localStorage.getItem('hn_token'), user: null, college: null, view: null, unread: 0, authTab: 'student_login', staffJoin: false, staffRole: 'College Admin' };
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const v = id => ($('#' + id) || {}).value || '';
const CLOCK = { offsetMs: 0, synced: false, started: false };
const serverNow = () => new Date(Date.now() + CLOCK.offsetMs);
function todayIstDate() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(serverNow());
  const get = t => (parts.find(p => p.type === t) || {}).value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
function formatIstClock(dt = serverNow()) {
  const d = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric',
  }).format(dt);
  const t = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true,
  }).format(dt);
  return `${d} · ${t.toUpperCase()} IST`;
}
function renderLiveClocks() {
  const txt = formatIstClock();
  document.querySelectorAll('[data-live-clock]').forEach(el => { el.textContent = txt; });
}
async function syncServerClock() {
  try {
    const t0 = Date.now();
    const res = await fetch(API + '/time');
    if (!res.ok) return;
    const data = await res.json();
    if (data && typeof data.epoch_ms === 'number') {
      CLOCK.offsetMs = data.epoch_ms - Math.round((t0 + Date.now()) / 2);
      CLOCK.synced = Boolean(data.synced);
      renderLiveClocks();
    }
  } catch { }
}
function startLiveClock() {
  renderLiveClocks();
  if (CLOCK.started) return;
  CLOCK.started = true;
  setInterval(renderLiveClocks, 1000);
  setInterval(syncServerClock, 300000);
}
function fmt(d) {
  if (!d) return '-';
  const s = String(d).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, mo, da] = s.split('-').map(Number);
    return new Date(Date.UTC(y, mo - 1, da)).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
  }
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s) ? s + '+05:30' : s;
  const dt = new Date(iso);
  if (isNaN(dt.getTime())) return s;
  return dt.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
}
const chip = s => `<span class="chip c-${esc(String(s).replace(/ /g, '_'))}">${esc(String(s).replace(/_/g, ' '))}</span>`;
function payStatusChip(status) {
  const st = String(status || 'PENDING').toUpperCase();
  if (st === 'VERIFIED') return '<span class="chip c-VERIFIED">VERIFIED</span>';
  if (st === 'REJECTED') return '<span class="chip c-REJECTED">REJECTED</span>';
  return '<span class="chip c-PENDING">PAYMENT VERIFICATION PENDING</span>';
}
const empty = t => `<div class="empty">${t}</div>`;
const inr = n => {
  const num = Number(n || 0);
  return '₹' + num.toLocaleString('en-IN', { minimumFractionDigits: num % 1 ? 2 : 0, maximumFractionDigits: 2 });
};
function fmtMonth(m) {
  if (!m || !/^\d{4}-\d{2}$/.test(m)) return m || '-';
  const [y, mo] = m.split('-').map(Number);
  return new Date(y, mo - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
}
function readImageDataUrl(file, maxBytes = 1500000) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve('');
    if (!file.type || !file.type.startsWith('image/')) return reject(new Error('Please choose a PNG, JPG, or WEBP image'));
    if (file.size > maxBytes) return reject(new Error('Image size must be under 1.5 MB'));
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result || ''));
    fr.onerror = () => reject(new Error('Could not read image file'));
    fr.readAsDataURL(file);
  });
}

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
  `<div class="field-pill"><input id="${id}" type="${type}" placeholder="${ph}" ${extra}>${type === 'password' ? `<button type="button" class="pw-eye" onclick="togglePw('${id}', this)" aria-label="Show password" title="Show password">${EYE_OPEN}</button>` : ''}</div>`;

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
      const roles = ['College Admin', 'Warden', 'Watchman', 'Mess Incharge'];
      el.innerHTML = `
        <div class="role-pills">${roles.map(r => `<button type="button" class="role-pill ${S.staffRole === r ? 'on' : ''}" onclick="setStaffRole('${r}')">${r}</button>`).join('')}</div>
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
        <div class="field-pill"><select id="wj_type"><option>Warden</option><option>Watchman</option><option>Mess Incharge</option></select></div>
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
    ['m_fee', '💳', 'Mess Fee Management'],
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
    ['m_fee', '💳', 'Mess Fee Management'],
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
  await syncServerClock();
  startLiveClock();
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
  renderLiveClocks();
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
  const typeTag = l.leave_type ? `<div class="meta" style="margin-bottom:4px"><span class="chip" style="margin-right:4px">${esc(l.leave_type)}</span>${l.leave_category ? `<span>${esc(l.leave_category)}</span>` : ''}${l.duration_text ? ` · <b>${esc(l.duration_text)}</b>` : ''}</div>` : '';
  const detailLine = l.detailed_explanation ? `<div class="meta">${esc(l.detailed_explanation)}</div>` : '';
  const docLine = l.supporting_doc ? `<div class="meta" style="margin-top:4px"><a href="${l.supporting_doc}" download="${esc(l.supporting_doc_name || 'supporting-document')}" style="color:var(--blue);font-weight:700">📎 ${esc(l.supporting_doc_name || 'View Supporting Document')}</a></div>` : '';
  return `<div class="item"><div class="item-h"><div><b>${esc(l.destination)}</b><div class="meta">${role !== 'student' ? esc(l.student_name) + ' (' + esc(l.roll) + ') · ' : ''}${fmt(l.from_dt)} to ${fmt(l.to_dt)}</div></div>${chip(l.status)}</div>
  ${typeTag}<div class="meta">Reason: ${esc(l.reason)}${l.pass_code ? ' · Pass ' + esc(l.pass_code) : ''}${l.late_minutes ? ' · returned ' + l.late_minutes + ' min late' : ''}</div>${detailLine}${docLine}${moves}${tracker(l)}${extra}${acts ? `<div class="actions">${acts}</div>` : ''}${agentLog(l)}</div>`;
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
const AFTER = {
  s_leave: () => initLeaveForm(),
  s_mess: () => { fillStars(); S.timer = setInterval(pollStudentMessUpdates, 8000); },
  a_dash: () => { S.timer = setInterval(pollStaffMessUpdates, 10000); },
  m_fee: () => { S.timer = setInterval(pollStaffMessUpdates, 10000); },
  g_gate: () => gateLoad(),
  w_dash: () => { loadFeed(); S.timer = setInterval(loadFeed, 8000); },
  w_mess: () => fillMenu(),
  m_menu: () => fillMenu(),
};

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
    const [info, dash, pays, reports] = await Promise.all([
      api('/admin/college'),
      api('/mess/billing/dashboard'),
      api('/mess/payments'),
      api('/mess/reports'),
    ]);
    const col = info.college || S.college || {}, st = info.stats || {};
    const msm = dash.summary || {};
    const bills = dash.bills || [];
    window._admMess = { dash, pays, reports, tab: window._admMessTab || 'summary' };
    window._mfState = { month: dash.month, dash, pays, reports, tab: 'billing' };
    const tab = window._admMess.tab;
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

      <div class="card" style="background:linear-gradient(135deg,#FFFFFF 55%,#EFF6FF 100%)">
        <div class="item-h" style="align-items:center;margin-bottom:14px">
          <div>
            <h3 style="margin:0">💳 College-Wide Mess Fee Summary (${esc(fmtMonth(dash.month))})</h3>
            <div class="meta">Synchronized with Mess Incharge &amp; verified student payments${msm.pending_verifications ? ` · <b style="color:#B45309">${msm.pending_verifications} payment(s) awaiting verification</b>` : ''}</div>
          </div>
          <button type="button" class="btn blue sm" onclick="go('m_fee')">Open Mess Fee Management ›</button>
        </div>

        <div class="mess-kpi-grid" style="margin-bottom:14px">
          <div class="mess-kpi pri"><div class="mess-kpi-top"><small>Total Mess Fee Generated</small></div><b>${inr(msm.total_revenue || 0)}</b><span>${msm.total_present_days || 0} present days billed</span></div>
          <div class="mess-kpi ok"><div class="mess-kpi-top"><small>Total Amount Collected</small></div><b>${inr(msm.total_collected || 0)}</b><span>Verified UPI payments</span></div>
          <div class="mess-kpi bad"><div class="mess-kpi-top"><small>Total Outstanding Dues</small></div><b>${inr(msm.total_pending_dues || 0)}</b><span>Remaining college balance</span></div>
          <div class="mess-kpi ok"><div class="mess-kpi-top"><small>Fully Paid Students</small></div><b>${msm.paid_students || 0}</b><span>Status: PAID</span></div>
          <div class="mess-kpi warn"><div class="mess-kpi-top"><small>Partially Paid Students</small></div><b>${msm.partial_students || 0}</b><span>Status: PARTIAL</span></div>
          <div class="mess-kpi slate"><div class="mess-kpi-top"><small>Pending Payments</small></div><b>${msm.pending_students || 0}</b><span>${msm.pending_verifications || 0} verification pending</span></div>
        </div>

        <div class="tabs" id="admMessTabs" style="margin-bottom:12px">
          <button type="button" data-t="summary" class="${tab === 'summary' ? 'on' : ''}" onclick="switchAdminMessTab('summary')">Overview</button>
          <button type="button" data-t="students" class="${tab === 'students' ? 'on' : ''}" onclick="switchAdminMessTab('students')">Student Payment Records (${bills.length})</button>
          <button type="button" data-t="txns" class="${tab === 'txns' ? 'on' : ''}" onclick="switchAdminMessTab('txns')">Transactions (${pays.length})${msm.pending_verifications ? ` · ${msm.pending_verifications} Pending` : ''}</button>
          <button type="button" data-t="reports" class="${tab === 'reports' ? 'on' : ''}" onclick="switchAdminMessTab('reports')">Month-wise Reports (${reports.length})</button>
        </div>

        <div id="admTabSummary" class="${tab === 'summary' ? '' : 'hidden'}">
          ${msm.pending_verifications > 0 ? `<div class="insight warn" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
            <span><b>${msm.pending_verifications}</b> student UPI transaction(s) are <b>PAYMENT VERIFICATION PENDING</b>. Verify to credit student balances immediately.</span>
            <button type="button" class="btn sun sm" onclick="switchAdminMessTab('txns')">Review Transactions</button>
          </div>` : `<div class="meta">All submitted payments are up to date. Switch tabs above to inspect student-wise payment records or month-wise reports.</div>`}
        </div>

        <div id="admTabStudents" class="${tab === 'students' ? '' : 'hidden'}">
          <div style="overflow:auto">${renderMessBillingTable(bills)}</div>
        </div>

        <div id="admTabTxns" class="${tab === 'txns' ? '' : 'hidden'}">
          <div style="overflow:auto">${renderMessPaymentTable(pays)}</div>
        </div>

        <div id="admTabReports" class="${tab === 'reports' ? '' : 'hidden'}">
          <div style="overflow:auto">
            <table>
              <tr><th>Month</th><th>Students</th><th>Present Days</th><th>Mess Fee Generated</th><th>Amount Collected</th><th>Outstanding Dues</th><th>Paid / Partial / Pending</th><th>CSV</th></tr>
              ${(reports || []).map(r => `<tr>
                <td><b>${esc(fmtMonth(r.month))}</b><div class="meta">${esc(r.month)}</div></td>
                <td>${r.total_students}</td>
                <td>${r.total_present_days}</td>
                <td><b>${inr(r.total_revenue)}</b></td>
                <td style="color:#065F46"><b>${inr(r.total_collected)}</b></td>
                <td style="color:${r.total_pending_dues > 0 ? '#B91C1C' : '#065F46'}"><b>${inr(r.total_pending_dues)}</b></td>
                <td><span class="chip c-APPROVED">${r.paid_students}</span> <span class="chip c-PARTIAL">${r.partial_students}</span> <span class="chip c-PENDING">${r.pending_students}</span></td>
                <td><button type="button" class="btn ghost sm" onclick="downloadMessCsv('${esc(r.month)}')">⬇ CSV</button></td>
              </tr>`).join('') || '<tr><td colspan=8>No monthly reports yet</td></tr>'}
            </table>
          </div>
        </div>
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
    window._myLeaves = leaves;
    const u = S.user || {}, col = S.college || {};
    const defDate = todayIstDate();
    return `<div class="lv-shell">
      <div class="card">
        <div class="lv-student-strip">
          <div class="lv-student-strip-top">
            <div>
              <h4>${esc(u.name || 'Student')} · ${esc(u.student_id || '-')}</h4>
              <div class="lv-student-meta">${esc(col.name || u.college_name || 'Hostel')} · ${esc(u.branch || 'Student')}${u.year ? ' Year ' + esc(u.year) : ''}<br>${esc(u.hostel || 'Hostel')} · ${esc(u.block || '-')} · Room ${esc(u.room || '-')}</div>
            </div>
            <span class="chip" style="background:rgba(255,255,255,.18);color:#fff">Auto-filled Profile</span>
          </div>
        </div>

        <div class="lv-parent-strip">
          <div>
            <b>Parent Approval Contact</b>
            <div class="meta">${esc(u.parent_name || 'No parent added')} · ${esc(u.parent_phone || '-')} · ${esc(u.parent_email || '-')}</div>
          </div>
          <a href="#" onclick="go('profile');return false" style="color:var(--blue);font-weight:700;font-size:.82rem">Update in Profile</a>
        </div>

        <div class="lv-steps">
          <div class="lv-step on" id="lvStep1">1. Leave Application Form</div>
          <div class="lv-step" id="lvStep2">2. AI Review &amp; Summary</div>
        </div>

        <div id="leaveFormWrap">
          <div class="lv-sec">
            <div class="lv-sec-head"><b>Leave Information</b><span class="lv-sec-tag">Section A</span></div>
            <div class="row">
              <div>
                <label style="margin-top:2px">Leave Type *</label>
                <select id="l_type" onchange="onLeaveFieldChange()">
                  <option>Home Leave</option>
                  <option>Personal Leave</option>
                  <option>Medical Leave</option>
                  <option>Emergency Leave</option>
                  <option>Other</option>
                </select>
              </div>
              <div>
                <label style="margin-top:2px">Leave Category *</label>
                <select id="l_cat" onchange="onLeaveCategoryChange()">
                  <option>Overnight Leave</option>
                  <option>Day Out / Short Outing</option>
                  <option>Multiple-Day Leave</option>
                </select>
              </div>
            </div>
            <div class="row">
              <div><label>From Date *</label><input id="l_fdate" type="date" value="${defDate}" min="${defDate}" onchange="updateLeaveDuration()"></div>
              <div><label>From Time *</label><input id="l_ftime" type="time" value="09:00" onchange="updateLeaveDuration()"></div>
            </div>
            <div class="row">
              <div><label>To Date *</label><input id="l_tdate" type="date" value="${defDate}" min="${defDate}" onchange="updateLeaveDuration()"></div>
              <div><label>Expected Return Time *</label><input id="l_ttime" type="time" value="18:00" onchange="updateLeaveDuration()"></div>
            </div>
            <div class="lv-dur-bar" id="l_durBox"><span>Total Leave Duration</span><b>Calculating...</b></div>
          </div>

          <div class="lv-sec">
            <div class="lv-sec-head">
              <b>Reason for Leave</b>
              <button type="button" class="btn ghost sm" onclick="aiPolishLeaveReason()">✨ Improve with AI</button>
            </div>
            <label style="margin-top:2px">Reason for Leave *</label>
            <input id="l_reason" placeholder="e.g. Attending cousin's wedding / routine medical checkup" oninput="onLeaveFieldChange()">
            <label>Detailed Explanation (optional)</label>
            <textarea id="l_detail" placeholder="Share helpful context for your parent and warden (never invented by AI)..." style="min-height:76px"></textarea>
            <div id="l_aiPolishBox"></div>
          </div>

          <div class="lv-sec">
            <div class="lv-sec-head"><b>Additional Information</b><span class="lv-sec-tag">Section C</span></div>
            <label style="margin-top:2px">Destination / Place Visiting *</label>
            <input id="l_dest" placeholder="e.g. Hyderabad / Karimnagar" oninput="onLeaveFieldChange()">
            <div class="row">
              <div><label>Contact Number During Leave</label><input id="l_contact" inputmode="numeric" maxlength="10" oninput="digits(this)" value="${esc(u.phone || '')}" placeholder="10-digit mobile"></div>
              <div><label id="l_emgLbl">Emergency Contact (optional)</label><input id="l_emg" inputmode="numeric" maxlength="10" oninput="digits(this)" value="${esc(u.emergency_contact || u.parent_phone || '')}" placeholder="10-digit mobile"></div>
            </div>
            <label id="l_docLbl">Supporting Document (optional — PDF / Image, max 1.5 MB)</label>
            <input id="l_doc" type="file" accept="image/*,.pdf,application/pdf" onchange="onLeaveDocSelected(this)">
            <div id="l_docMeta" class="meta" style="margin-top:4px"></div>
          </div>

          <div class="lv-ai-guide" id="l_aiGuide"></div>
          <div id="l_reviewBox"></div>

          <div class="actions" style="justify-content:flex-end">
            <button type="button" class="btn blue" id="lvReviewBtn" onclick="reviewLeaveApplication()">🤖 Review with AI &amp; Preview</button>
          </div>
          <p class="meta" style="margin-top:10px">AI assists only with validation, clearer phrasing, and summary preview. Parent approval, parent email, warden approval, digital pass, and gate workflows remain unchanged.</p>
        </div>

        <div id="leaveSummaryWrap" class="hidden"></div>
      </div>

      <div>
        <h3 style="margin-bottom:12px">My requests (${leaves.length})</h3>
        ${leaves.map(l => leaveCard(l, 'student')).join('') || empty('No requests yet')}
      </div>
    </div>`;
  },

  async s_comp() {
    const c = await api('/complaints/my');
    return `<div class="cols"><div class="card"><h3>Report a problem</h3><label>Describe it naturally</label><textarea id="c_text" placeholder="The bathroom tap in Block B is leaking"></textarea>
    <div class="actions"><button class="btn ghost" onclick="analyze()">Preview AI classification</button><button class="btn blue" onclick="submitComplaint()">Submit complaint</button></div><div id="c_prev" style="margin-top:14px"></div></div>
    <div><h3 style="margin-bottom:12px">My complaints</h3>${c.map(x => complaintCard(x, false)).join('') || empty('No complaints raised')}</div></div>`;
  },

  async s_mess() {
    const mQuery = S.arg ? '?month=' + encodeURIComponent(S.arg) : '';
    const [m, ov] = await Promise.all([api('/mess/menu'), api('/mess/student/overview' + mQuery)]);
    window._stuMessData = ov;
    const t = m.week.find(d => d._id === m.today);
    const sm = ov.summary || {}, bill = ov.bill || {}, att = ov.attendance || {};
    const hist = ov.billing_history || [], pays = ov.payments || [];
    const prevList = bill.previous_dues_breakdown || [];
    const ic = {
      cal: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>',
      chk: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
      off: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
      meal: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2v0a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/></svg>',
      rate: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h12"/><path d="M6 8h12"/><path d="m6 13 8.5 8"/><path d="M6 13h3"/><path d="M9 13c6.667 0 6.667-10 0-10"/></svg>',
      bill: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>',
    };
    return `
      <div class="card"><h3>Today's menu · ${m.today}</h3>${t ? menuCards(t) : ''}</div>
      <div class="cols-menu">
        <div class="card">
          <h3>Rate a meal</h3>
          <label>Meal</label><select id="f_meal"><option>breakfast</option><option>lunch</option><option>snacks</option><option>dinner</option></select>
          <label>Rating</label><div class="stars" id="stars">${[1, 2, 3, 4, 5].map(i => `<span data-i="${i}" onclick="setStar(${i})">★</span>`).join('')}</div><input type="hidden" id="f_rate" value="0">
          <label>Remarks</label><textarea id="f_rem" placeholder="Taste, quantity, service..." style="flex:1;min-height:110px"></textarea>
          <div class="actions"><button class="btn blue" onclick="sendFeedback()">Submit feedback</button></div>
        </div>
        <div class="card">
          <h3>Weekly menu</h3>
          <div style="overflow:auto" class="mess-week-table">${weekTable(m)}</div>
        </div>
      </div>

      <div class="mess-hero">
        <div>
          <span class="mess-hero-badge">Mess Billing &amp; Attendance</span><span class="mess-live-pill" data-live-clock>${esc(formatIstClock())}</span>
          <h3>Smart Mess Attendance &amp; Billing</h3>
          <p>Daily charge of <b>${inr(sm.daily_mess_charge || 110)}</b> is billed automatically once per present day across all meals.</p>
        </div>
        <div class="mess-head-actions">
          <select id="stuMessMonth" class="mess-month-sel" onchange="go('s_mess', this.value)" aria-label="Select billing month">
            ${(ov.available_months || [ov.month]).map(mo => `<option value="${esc(mo)}" ${mo === ov.month ? 'selected' : ''}>${esc(fmtMonth(mo))} (${esc(mo)})</option>`).join('')}
          </select>
          <button type="button" class="mess-cta-light" onclick="openPayMessModal()">${ic.bill}<span>Pay Mess Fee</span></button>
        </div>
      </div>

      <div class="mess-kpi-grid">
        <div class="mess-kpi"><div class="mess-kpi-top"><small>Billing Month</small><div class="mess-kpi-ic">${ic.cal}</div></div><b>${esc(fmtMonth(sm.current_month || ov.month))}</b><span>Period ${esc(sm.current_month || ov.month)}</span></div>
        <div class="mess-kpi ok"><div class="mess-kpi-top"><small>Present Days</small><div class="mess-kpi-ic">${ic.chk}</div></div><b>${sm.present_days || 0}</b><span>Unique dates marked present</span></div>
        <div class="mess-kpi slate"><div class="mess-kpi-top"><small>Absent Days</small><div class="mess-kpi-ic">${ic.off}</div></div><b>${sm.absent_days || 0}</b><span>No charge on absent days</span></div>
        <div class="mess-kpi"><div class="mess-kpi-top"><small>Meals Attended</small><div class="mess-kpi-ic">${ic.meal}</div></div><b>${sm.total_meals_attended || 0}</b><span>Multiple meals = 1 day fee</span></div>
        <div class="mess-kpi warn"><div class="mess-kpi-top"><small>Daily Mess Rate</small><div class="mess-kpi-ic">${ic.rate}</div></div><b>${inr(sm.daily_mess_charge || 110)}</b><span>Configured daily charge</span></div>
        <div class="mess-kpi pri"><div class="mess-kpi-top"><small>Monthly Mess Fee</small><div class="mess-kpi-ic">${ic.bill}</div></div><b>${inr(sm.total_monthly_mess_fee || 0)}</b><span>${sm.present_days || 0} days × ${inr(sm.daily_mess_charge || 110)}</span></div>
      </div>

      <div class="cols cols-stretch">
        <div class="card">
          <div class="item-h" style="align-items:center;margin-bottom:10px">
            <div><h3 style="margin:0">Monthly Mess Statement</h3><div class="meta">${esc(fmtMonth(bill.month))}</div></div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">${chip(bill.status || 'PAID')}${bill.pending_verification > 0 ? payStatusChip('PENDING') : ''}</div>
          </div>
          <div class="bill-ledger">
            <div class="bill-row"><span>Total Present Days</span><b>${bill.present_days || 0} days</b></div>
            <div class="bill-row"><span>Daily Mess Fee</span><b>${inr(bill.daily_fee || 110)}</b></div>
            <div class="bill-row"><span>Total Monthly Bill</span><b>${inr(bill.total_mess_fee || 0)}</b></div>
            <div class="bill-row"><span>Amount Paid (Verified)</span><b style="color:#059669">${inr(bill.amount_paid || 0)}</b></div>
            ${bill.advance_credit > 0 ? `<div class="bill-row"><span>Advance / Credit Balance</span><b style="color:#059669">+${inr(bill.advance_credit)}</b></div>` : ''}
            ${bill.pending_verification > 0 ? `<div class="bill-row"><span>Submitted (Awaiting Verification)</span><b style="color:#D97706">${inr(bill.pending_verification)}</b></div>` : ''}
            ${bill.previous_dues > 0 ? `<div class="bill-row"><span>Previous Unpaid Dues <small class="meta">(${prevList.map(x => `${esc(fmtMonth(x.month))}: ${inr(x.pending)}`).join(', ')})</small></span><b style="color:#D97706">${inr(bill.previous_dues)}</b></div>` : ''}
            <div class="bill-total-bar">
              <span>Pending Balance</span>
              <b style="color:${bill.pending_amount > 0 ? '#DC2626' : '#059669'}">${inr(bill.pending_amount || 0)}</b>
            </div>
          </div>
          ${bill.pending_verification > 0 ? `<div class="insight warn" style="margin-top:12px"><b>${inr(bill.pending_verification)}</b> submitted — status: <b>PAYMENT VERIFICATION PENDING</b>. Once Mess Incharge verifies your Transaction ID, your paid amount and balance update automatically.</div>` : ''}
          <div class="actions" style="justify-content:space-between;align-items:center;padding-top:6px">
            <span class="meta">${bill.pending_amount > 0 ? 'Use Pay Mess Fee to scan Mess UPI QR.' : 'You can also pay an advance/custom amount via Pay Mess Fee.'}</span>
            <button type="button" class="btn ${bill.pending_amount > 0 ? 'blue' : 'ghost'} sm" onclick="openPayMessModal()">${bill.pending_amount > 0 ? 'Pay Now' : 'Pay Custom / Advance'}</button>
          </div>
        </div>

        <div class="card">
          <div class="item-h" style="align-items:center;margin-bottom:10px">
            <div><h3 style="margin:0">Daily Attendance Log</h3><div class="meta">${esc(fmtMonth(bill.month))}</div></div>
            <span class="chip">${(att.daily_breakdown || []).length} entries</span>
          </div>
          ${(att.daily_breakdown || []).length ? `
            <div class="mess-day-list">
              ${att.daily_breakdown.map(d => `
                <div class="mess-day-row">
                  <div>
                    <b>${esc(d.date)}</b>
                    <div class="meta">${d.meals && d.meals.length ? d.meals.map(x => esc(x.toUpperCase())).join(', ') : (d.status === 'ABSENT' ? 'Marked Absent' : 'Daily Attendance')}</div>
                  </div>
                  <div style="text-align:right">
                    ${chip(d.status === 'PRESENT' ? 'Active' : 'REJECTED')}
                    <div class="meta">${d.status === 'PRESENT' ? inr(bill.daily_fee || 110) : '₹0'}</div>
                  </div>
                </div>`).join('')}
            </div>` : `
            <div class="mess-empty-state">
              <div class="mess-empty-ic">${ic.cal}</div>
              <b>No Attendance Recorded Yet</b>
              <span>Your daily mess check-ins and meal logs for ${esc(fmtMonth(bill.month))} will appear here once marked.</span>
            </div>`}
        </div>
      </div>

      <div class="cols cols-stretch">
        <div class="card">
          <h3>Month-wise Billing History</h3>
          <div style="overflow:auto;flex:1" class="mess-hist-table">
            <table>
              <tr><th>Month</th><th>Days</th><th>Bill</th><th>Paid</th><th>Due</th><th>Status</th><th></th></tr>
              ${hist.map(h => `<tr class="${h.month === ov.month ? 'today' : ''}">
                <td><b>${esc(fmtMonth(h.month))}</b><div class="meta">${esc(h.month)}</div></td>
                <td>${h.present_days}d</td>
                <td>${inr(h.total_mess_fee)}</td>
                <td>${inr(h.amount_paid)}</td>
                <td><b>${inr(h.month_pending)}</b></td>
                <td>${chip(h.status)}</td>
                <td><button type="button" class="btn ghost sm" onclick="go('s_mess','${esc(h.month)}')">View</button></td>
              </tr>`).join('') || '<tr><td colspan=7>No billing history yet</td></tr>'}
            </table>
          </div>
        </div>

        <div class="card">
          <h3>My Payment History (${pays.length})</h3>
          <div style="overflow:auto;flex:1" class="mess-hist-table">
            <table>
              <tr><th>Date</th><th>Month</th><th>Amount</th><th>Transaction ID</th><th>Status</th></tr>
              ${pays.map(p => `<tr>
                <td>${fmt(p.payment_date)}${p.verified_at ? `<div class="meta">Verified ${fmt(p.verified_at)}</div>` : ''}</td>
                <td>${esc(p.billing_month)}</td>
                <td><b>${inr(p.amount)}</b></td>
                <td><code>${esc(p.transaction_id)}</code>${p.rejection_reason ? `<div class="meta" style="color:#B91C1C">${esc(p.rejection_reason)}</div>` : ''}</td>
                <td>${payStatusChip(p.verification_status || 'PENDING')}</td>
              </tr>`).join('') || '<tr><td colspan=5>No payments submitted yet</td></tr>'}
            </table>
          </div>
        </div>
      </div>`;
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
    const [t, pendPays] = await Promise.all([
      api('/mess/attendance/today'),
      api('/mess/payments?status=PENDING').catch(() => []),
    ]);
    const todayIso = todayIstDate();
    return `
    <div class="card" style="background:linear-gradient(135deg,#FFFFFF 55%,#EFF6FF 100%)">
      <div class="item-h" style="align-items:center">
        <div>
          <h3 style="margin:0">🧾 Mess Attendance &amp; Automatic Billing</h3>
          <div class="meta">Marking a student <b>PRESENT</b> automatically adds the daily mess fee (once per date, even across multiple meals).</div>
        </div>
        <button type="button" class="btn blue sm" onclick="go('m_fee')">💳 Open Mess Fee Management ›</button>
      </div>
    </div>
    ${(pendPays && pendPays.length) ? `<div class="insight warn" style="margin-bottom:16px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <span><b>${pendPays.length}</b> student UPI payment(s) are <b>PAYMENT VERIFICATION PENDING</b>. Review &amp; verify to update student bills.</span>
      <button type="button" class="btn sun sm" onclick="window._mfTab='verify';go('m_fee')">Verify Payments (${pendPays.length}) ›</button>
    </div>` : ''}
    <div class="cols">
      <div class="card"><h3>Mark attendance (Manual)</h3>
        <div class="row">
          <div><label>Roll Number *</label><input id="a_roll" placeholder="23281A1222" onkeydown="if(event.key==='Enter')markAtt()"></div>
          <div><label>Meal</label><select id="a_meal"><option>breakfast</option><option>lunch</option><option>snacks</option><option>dinner</option></select></div>
        </div>
        <div class="row">
          <div><label>Date</label><input id="a_date" type="date" value="${todayIso}" max="${todayIso}"></div>
          <div><label>Status</label><select id="a_status"><option value="PRESENT">PRESENT (+Daily Fee)</option><option value="ABSENT">ABSENT (₹0)</option></select></div>
        </div>
        <div class="actions"><button class="btn mint" onclick="markAtt()">Save Attendance</button></div>
      </div>
      <div class="card" style="display:flex;flex-direction:column;justify-content:space-between"><div><h3>📷 Mess QR Scanner</h3><div class="meta">Select a meal, start the camera, and scan the student's live 60-second QR code to mark attendance and update their monthly bill automatically.</div></div><div class="actions"><button type="button" class="btn blue" onclick="openQrScannerModal('mess')">Open Mess Scanner</button></div></div>
    </div><div id="m_att_table">${attTable(t)}</div>`;
  },

  async m_fee() {
    const mQuery = S.arg ? '?month=' + encodeURIComponent(S.arg) : '';
    const [dash, pays, settings, reports] = await Promise.all([
      api('/mess/billing/dashboard' + mQuery),
      api('/mess/payments' + mQuery),
      api('/mess/settings'),
      api('/mess/reports'),
    ]);
    window._mfState = {
      month: dash.month,
      dash,
      pays,
      settings,
      reports,
      tab: window._mfTab || 'billing',
    };
    const sm = dash.summary || {};
    const flt = dash.filters || {};
    const pendVerify = pays.filter(p => (p.verification_status || 'PENDING') === 'PENDING').length;

    return `
      <div class="mess-hero">
        <div>
          <span class="mess-hero-badge">Mess Billing &amp; Revenue</span><span class="mess-live-pill" data-live-clock>${esc(formatIstClock())}</span>
          <h3>Mess Fee Management</h3>
          <p>Attendance-linked monthly billing · Daily Charge: <b>${inr(dash.daily_fee)}/day</b> · ${esc((S.college || {}).name || S.user.college_name || '')}</p>
        </div>
        <div class="mess-head-actions">
          <select id="mfMonthSel" class="mess-month-sel" onchange="go('m_fee', this.value)" aria-label="Select billing month">
            ${(dash.available_months || [dash.month]).map(mo => `<option value="${esc(mo)}" ${mo === dash.month ? 'selected' : ''}>${esc(fmtMonth(mo))} (${esc(mo)})</option>`).join('')}
          </select>
          <button type="button" class="mess-cta-ghost" onclick="downloadMessCsv('${esc(dash.month)}')">Download CSV Report</button>
        </div>
      </div>

      ${sm.pending_verifications > 0 ? `<div class="insight warn" style="margin-bottom:16px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
        <span><b>${sm.pending_verifications}</b> student UPI payment(s) awaiting verification.</span>
        <button type="button" class="btn sun sm" onclick="switchMessFeeTab('verify')">Review Payments</button>
      </div>` : ''}

      <div class="mess-kpi-grid mf-stats">
        <div class="mess-kpi"><div class="mess-kpi-top"><small>Registered Students</small></div><b>${sm.total_students || 0}</b><span>Active college total</span></div>
        <div class="mess-kpi ok"><div class="mess-kpi-top"><small>Present Today</small></div><b>${sm.present_today || 0}</b><span>Students marked today</span></div>
        <div class="mess-kpi slate"><div class="mess-kpi-top"><small>Present Days (${esc(dash.month)})</small></div><b>${sm.total_present_days || 0}</b><span>Billable student-days</span></div>
        <div class="mess-kpi pri"><div class="mess-kpi-top"><small>Monthly Mess Revenue</small></div><b>${inr(sm.total_revenue || 0)}</b><span>Calculated from attendance</span></div>
        <div class="mess-kpi ok"><div class="mess-kpi-top"><small>Amount Collected</small></div><b>${inr(sm.total_collected || 0)}</b><span>Verified payments</span></div>
        <div class="mess-kpi bad"><div class="mess-kpi-top"><small>Total Pending Dues</small></div><b>${inr(sm.total_pending_dues || 0)}</b><span>Incl. previous dues</span></div>
        <div class="mess-kpi ok"><div class="mess-kpi-top"><small>Fully Paid Students</small></div><b>${sm.paid_students || 0}</b><span>Zero pending dues</span></div>
        <div class="mess-kpi warn"><div class="mess-kpi-top"><small>Partially Paid</small></div><b>${sm.partial_students || 0}</b><span>Balance remaining</span></div>
        <div class="mess-kpi bad"><div class="mess-kpi-top"><small>Pending Payment</small></div><b>${sm.pending_students || 0}</b><span>No payment verified yet</span></div>
      </div>

      <div class="tabs" id="mfTabs">
        <button type="button" data-t="billing" class="${window._mfState.tab === 'billing' ? 'on' : ''}" onclick="switchMessFeeTab('billing')">Student Billing (${(dash.bills || []).length})</button>
        <button type="button" data-t="verify" class="${window._mfState.tab === 'verify' ? 'on' : ''}" onclick="switchMessFeeTab('verify')">Payment Verification${pendVerify ? ` (${pendVerify})` : ''}</button>
        <button type="button" data-t="settings" class="${window._mfState.tab === 'settings' ? 'on' : ''}" onclick="switchMessFeeTab('settings')">Mess Payment Settings</button>
        <button type="button" data-t="reports" class="${window._mfState.tab === 'reports' ? 'on' : ''}" onclick="switchMessFeeTab('reports')">Monthly Reports</button>
      </div>

      <div id="mfTabBilling" class="${window._mfState.tab === 'billing' ? '' : 'hidden'}">
        <div class="card">
          <h3>Student Billing &amp; Attendance (${esc(fmtMonth(dash.month))})</h3>
          <div class="mf-filters">
            <input id="mfSearch" placeholder="Search Student Name or Roll Number..." oninput="filterMessBilling()">
            <select id="mfHostel" onchange="filterMessBilling()"><option value="">All Hostels</option>${(flt.hostels || []).map(x => `<option>${esc(x)}</option>`).join('')}</select>
            <select id="mfBlock" onchange="filterMessBilling()"><option value="">All Blocks</option>${(flt.blocks || []).map(x => `<option>${esc(x)}</option>`).join('')}</select>
            <select id="mfRoom" onchange="filterMessBilling()"><option value="">All Rooms</option>${(flt.rooms || []).map(x => `<option>${esc(x)}</option>`).join('')}</select>
            <select id="mfDept" onchange="filterMessBilling()"><option value="">All Departments</option>${(flt.departments || []).map(x => `<option>${esc(x)}</option>`).join('')}</select>
            <select id="mfStatus" onchange="filterMessBilling()"><option value="">All Statuses</option><option value="PAID">Paid</option><option value="PARTIAL">Partial</option><option value="PENDING">Pending</option><option value="AWAITING_VERIF">Payment Verification Pending</option></select>
          </div>
          <div style="overflow:auto" id="mfBillingTableWrap">${renderMessBillingTable(dash.bills || [])}</div>
        </div>
      </div>

      <div id="mfTabVerify" class="${window._mfState.tab === 'verify' ? '' : 'hidden'}">
        <div class="card">
          <div class="item-h" style="align-items:center">
            <h3 style="margin:0">Payment Verification (${pays.length})</h3>
            <div class="mf-verif-filters">
              <input id="mfPaySearch" placeholder="Search name, roll or TXN ID..." oninput="filterMessPayments()" style="max-width:230px">
              <select id="mfPayStatus" onchange="filterMessPayments()" style="max-width:160px">
                <option value="">All Statuses</option>
                <option value="PENDING">Pending</option>
                <option value="VERIFIED">Verified</option>
                <option value="REJECTED">Rejected</option>
              </select>
            </div>
          </div>
          <div style="overflow:auto;margin-top:12px" id="mfVerifyTableWrap">${renderMessPaymentTable(pays)}</div>
        </div>
      </div>

      <div id="mfTabSettings" class="${window._mfState.tab === 'settings' ? '' : 'hidden'}">
        <div class="cols">
          <div class="card">
            <h3>Mess Payment Settings</h3>
            <div class="row">
              <div><label>Daily Mess Fee (₹) *</label><input id="ms_fee" type="number" min="1" max="10000" step="1" value="${esc(settings.daily_fee ?? 110)}"></div>
              <div><label>Allow Partial Payments</label><select id="ms_partial"><option value="true" ${settings.partial_payments_enabled ? 'selected' : ''}>Yes (Full or Partial)</option><option value="false" ${!settings.partial_payments_enabled ? 'selected' : ''}>No (Full Due Only)</option></select></div>
            </div>
            <div class="row">
              <div><label>Mess UPI ID</label><input id="ms_upi" placeholder="mess.college@okaxis" value="${esc(settings.upi_id || '')}"></div>
              <div><label>Mess Account / Payee Name</label><input id="ms_payee" placeholder="College Hostel Mess Account" value="${esc(settings.payee_name || '')}"></div>
            </div>
            <label>Payment Instructions</label>
            <textarea id="ms_instr" placeholder="Scan QR with any UPI app and submit the 12-digit UTR...">${esc(settings.payment_instructions || '')}</textarea>
            <label>Upload Payment QR Code (PNG / JPG / WEBP)</label>
            <input id="ms_qr_file" type="file" accept="image/*" onchange="previewMessQrUpload(this)">
            <div class="actions">
              <button type="button" class="btn blue" onclick="saveMessSettingsForm()">Save Payment Settings</button>
              ${settings.qr_image ? `<button type="button" class="btn ghost sm" onclick="clearMessQrImage()">Remove Uploaded QR</button>` : ''}
            </div>
          </div>
          <div class="card" style="text-align:center">
            <h3 style="justify-content:center">Student Payment QR Preview</h3>
            <div class="meta" style="margin-bottom:12px">This QR code and UPI ID appear automatically when students click <b>Pay Mess Fee</b>.</div>
            <div class="mess-qr-preview" id="msQrPreview">
              <img src="${settings.qr_image || settings.default_qr_url || '/mess-payment-qr.jpg'}" alt="Mess Payment QR Code">
            </div>
            ${settings.upi_id ? `<div class="meta" style="margin-top:10px">UPI ID: <b>${esc(settings.upi_id)}</b> · Payee: <b>${esc(settings.payee_name || 'Hostel Mess')}</b></div>` : ''}
          </div>
        </div>
      </div>

      <div id="mfTabReports" class="${window._mfState.tab === 'reports' ? '' : 'hidden'}">
        <div class="card">
          <div class="item-h" style="align-items:center">
            <h3 style="margin:0">Month-wise Mess Fee Reports</h3>
            <button type="button" class="btn blue sm" onclick="downloadMessCsv('${esc(dash.month)}')">⬇ Download ${esc(dash.month)} CSV</button>
          </div>
          <div style="overflow:auto;margin-top:10px">
            <table>
              <tr><th>Month</th><th>Students</th><th>Present Days</th><th>Daily Fee</th><th>Mess Revenue</th><th>Collected</th><th>Pending Dues</th><th>Paid / Partial / Pending</th><th>Export</th></tr>
              ${(reports || []).map(r => `<tr>
                <td><b>${esc(fmtMonth(r.month))}</b><div class="meta">${esc(r.month)}</div></td>
                <td>${r.total_students}</td>
                <td>${r.total_present_days}</td>
                <td>${inr(r.daily_fee)}</td>
                <td><b>${inr(r.total_revenue)}</b></td>
                <td style="color:#065F46"><b>${inr(r.total_collected)}</b></td>
                <td style="color:${r.total_pending_dues > 0 ? '#B91C1C' : '#065F46'}"><b>${inr(r.total_pending_dues)}</b></td>
                <td><span class="chip c-APPROVED">${r.paid_students}</span> <span class="chip c-OUT">${r.partial_students}</span> <span class="chip c-PENDING">${r.pending_students}</span></td>
                <td><button type="button" class="btn ghost sm" onclick="downloadMessCsv('${esc(r.month)}')">⬇ CSV</button></td>
              </tr>`).join('') || '<tr><td colspan=9>No reports available</td></tr>'}
            </table>
          </div>
        </div>
      </div>`;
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
const attTable = t => `<div class="card"><h3>Today's attendance (${t.length})</h3><div style="overflow:auto"><table><tr><th>Student</th><th>Meal</th><th>Status</th><th>Via</th><th>Time</th></tr>${t.map(r => `<tr><td>${esc(r.name)} (${esc(r.roll)})</td><td>${esc(r.meal)}</td><td>${chip((r.status || 'PRESENT') === 'ABSENT' ? 'REJECTED' : 'Active')}</td><td>${esc(r.via || 'Manual')}</td><td>${fmt(r.time)}</td></tr>`).join('') || '<tr><td colspan=5>No entries yet</td></tr>'}</table></div></div>`;
function complaintCard(c, staff) {
  return `<div class="item"><div class="item-h"><div><b>${esc(c.category)}</b> · ${esc(c.location)} <span class="meta">(${c._id})</span><div class="meta">${staff ? esc(c.student_name) + ' · ' : ''}Priority ${c.priority} · assigned to ${esc(c.assigned_to)} · ${c.engine}</div></div>${chip(c.status)}</div><div>${esc(c.text)}</div>
  ${staff ? `<div class="actions"><button class="btn sun sm" onclick="setComp('${c._id}','In Progress')">In Progress</button><button class="btn mint sm" onclick="setComp('${c._id}','Resolved')">Resolved</button><button class="btn ghost sm" onclick="assignComp('${c._id}')">Assign</button></div>` : ''}
  <details><summary>Status history</summary><div class="log">${c.history.map(h => `<div><b>${esc(h.status)}</b> · ${esc(h.note)} <small class="meta">${fmt(h.time)} by ${esc(h.by)}</small></div>`).join('')}</div></details></div>`;
}

/* ---------- actions ---------- */
async function submitLeave() {
  const p = window._leaveDraft;
  if (!p) return toast('Please review your leave application first', 'err');
  const btn = $('#lvSubmitBtn');
  if (btn) btn.disabled = true;
  try {
    const r = await act(() => api('/leaves', { method: 'POST', body: p }));
    if (!r) return;
    window._leaveDraft = null;
    window._leaveDoc = null;
    const pn = r.parent_notify || {};
    if (pn.email === 'sent') toast('Outpass submitted & parent notified via email');
    else if (pn.email === 'not_configured') toast('Outpass submitted (SMTP email not configured on server)', 'err');
    else if (pn.email === 'no_address') toast('Outpass submitted (no parent email found in profile)', 'err');
    else if (pn.email) toast('Outpass submitted, but parent email failed: ' + pn.email, 'err');
    else toast('Outpass submitted successfully');
    go('s_leave');
  } finally {
    if (btn) btn.disabled = false;
  }
}

function readLeaveDoc(file, maxBytes = 1500000) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve({ data: '', name: '' });
    const okType = (file.type && (file.type.startsWith('image/') || file.type === 'application/pdf')) || /\.(png|jpe?g|webp|pdf)$/i.test(file.name || '');
    if (!okType) return reject(new Error('Upload an image (PNG/JPG/WEBP) or PDF document'));
    if (file.size > maxBytes) return reject(new Error('Supporting document must be under 1.5 MB'));
    const fr = new FileReader();
    fr.onload = () => resolve({ data: String(fr.result || ''), name: file.name || 'document' });
    fr.onerror = () => reject(new Error('Could not read uploaded document'));
    fr.readAsDataURL(file);
  });
}

async function onLeaveDocSelected(input) {
  const f = input && input.files && input.files[0];
  if (!f) { window._leaveDoc = null; if ($('#l_docMeta')) $('#l_docMeta').textContent = ''; onLeaveFieldChange(); return; }
  try {
    window._leaveDoc = await readLeaveDoc(f);
    if ($('#l_docMeta')) $('#l_docMeta').innerHTML = `📎 Attached: <b>${esc(window._leaveDoc.name)}</b> <a href="#" onclick="clearLeaveDoc();return false" style="color:#B91C1C;margin-left:8px">Remove</a>`;
    onLeaveFieldChange();
  } catch (e) {
    toast(e.message, 'err');
    input.value = '';
    window._leaveDoc = null;
  }
}

function clearLeaveDoc() {
  window._leaveDoc = null;
  if ($('#l_doc')) $('#l_doc').value = '';
  if ($('#l_docMeta')) $('#l_docMeta').textContent = '';
  onLeaveFieldChange();
}

function initLeaveForm() {
  window._leaveDoc = null;
  window._leaveDraft = null;
  onLeaveCategoryChange();
}

function _leaveIsoRange() {
  const fd = v('l_fdate'), ft = v('l_ftime'), td = v('l_tdate'), tt = v('l_ttime');
  return {
    from_dt: fd && ft ? `${fd}T${ft}` : '',
    to_dt: td && tt ? `${td}T${tt}` : '',
  };
}

function onLeaveCategoryChange() {
  const cat = v('l_cat');
  const today = todayIstDate();
  const fDateEl = $('#l_fdate'), tDateEl = $('#l_tdate'), fTimeEl = $('#l_ftime'), tTimeEl = $('#l_ttime');
  if (fDateEl && tDateEl && fTimeEl && tTimeEl) {
    if (cat === 'Day Out / Short Outing') {
      if (!fDateEl.value) fDateEl.value = today;
      tDateEl.value = fDateEl.value;
      if (fTimeEl.value === '09:00' && tTimeEl.value === '18:00') { fTimeEl.value = '14:00'; tTimeEl.value = '19:00'; }
    } else if (cat === 'Overnight Leave') {
      if (tDateEl.value <= fDateEl.value) {
        const d = new Date(fDateEl.value + 'T00:00:00');
        d.setDate(d.getDate() + 1);
        tDateEl.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }
    } else if (cat === 'Multiple-Day Leave') {
      const f = new Date(fDateEl.value + 'T00:00:00'), t = new Date(tDateEl.value + 'T00:00:00');
      if ((t - f) < 2 * 86400000) {
        const d = new Date(fDateEl.value + 'T00:00:00');
        d.setDate(d.getDate() + 2);
        tDateEl.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      }
    }
  }
  updateLeaveDuration();
}

function updateLeaveDuration() {
  const box = $('#l_durBox');
  if (!box) return;
  const { from_dt, to_dt } = _leaveIsoRange();
  if (!from_dt || !to_dt) {
    box.className = 'lv-dur-bar bad';
    box.innerHTML = '<span>Total Leave Duration</span><b>Select departure and return dates/times</b>';
    onLeaveFieldChange();
    return;
  }
  const f = new Date(from_dt + '+05:30'), t = new Date(to_dt + '+05:30');
  const diffMs = t - f;
  if (isNaN(diffMs) || diffMs <= 0) {
    box.className = 'lv-dur-bar bad';
    box.innerHTML = '<span>Invalid Dates</span><b>Expected return must be after departure</b>';
    onLeaveFieldChange();
    return;
  }
  const mins = Math.floor(diffMs / 60000);
  const days = Math.floor(mins / 1440), rem = mins % 1440;
  const hrs = Math.floor(rem / 60), m = rem % 60;
  const parts = [];
  if (days) parts.push(`${days} Day${days === 1 ? '' : 's'}`);
  if (hrs) parts.push(`${hrs} Hour${hrs === 1 ? '' : 's'}`);
  if (m && !days) parts.push(`${m} Min${m === 1 ? '' : 's'}`);
  const durTxt = parts.join(' ') || '0 Mins';

  let overlap = null;
  for (const lv of (window._myLeaves || [])) {
    if (!['PENDING_PARENT', 'PENDING_WARDEN', 'APPROVED', 'OUT', 'OVERDUE'].includes(lv.status)) continue;
    const lf = new Date(lv.from_dt + '+05:30'), lt = new Date(lv.to_dt + '+05:30');
    if (f < lt && t > lf) { overlap = lv; break; }
  }
  if (overlap) {
    box.className = 'lv-dur-bar bad';
    box.innerHTML = `<span>Duration: <b>${esc(durTxt)}</b></span><b>⚠ Overlaps with active request ${esc(overlap._id)}</b>`;
  } else {
    box.className = 'lv-dur-bar ok';
    box.innerHTML = `<span>Total Leave Duration</span><b>${esc(durTxt)}</b>`;
  }
  onLeaveFieldChange(durTxt, diffMs / 3600000);
}

function onLeaveFieldChange(durTxt = '', hours = null) {
  const lt = v('l_type'), cat = v('l_cat'), dest = v('l_dest').trim(), emg = v('l_emg').trim();
  const hasDoc = Boolean(window._leaveDoc && window._leaveDoc.data);
  const emgLbl = $('#l_emgLbl'), docLbl = $('#l_docLbl'), guide = $('#l_aiGuide');
  if (emgLbl) emgLbl.textContent = lt === 'Emergency Leave' ? 'Emergency Contact *' : 'Emergency Contact (optional)';
  if (docLbl) docLbl.textContent = lt === 'Medical Leave'
    ? 'Supporting Medical Document (Recommended — PDF / Image, max 1.5 MB)'
    : 'Supporting Document (optional — PDF / Image, max 1.5 MB)';
  if (!guide) return;

  const tips = [];
  if (lt === 'Medical Leave') tips.push(hasDoc ? 'Medical document attached — ready for parent & warden review.' : 'Medical Leave: Upload a clinic slip or doctor prescription if available.');
  else if (lt === 'Emergency Leave') tips.push(emg ? 'Emergency contact noted. Mention brief emergency details in Explanation.' : 'Emergency Leave: Add an emergency contact number and clear urgency details.');
  else if (lt === 'Home Leave') tips.push(dest ? 'Home Leave: Ensure expected return date & time match your travel plan.' : 'Home Leave: Enter your hometown destination and expected return date/time.');
  else tips.push(`${lt}: Keep reason clear and concise for quick parent & warden approval.`);

  if (cat === 'Day Out / Short Outing') tips.push('Day Out: Double-check departure and same-day return times.');
  else if (cat === 'Overnight Leave') tips.push('Overnight Leave: Confirm complete departure and next-day return details.');
  else tips.push('Multiple-Day Leave: Verify total days do not exceed hostel leave policy.');

  if (hours !== null && hours > 0) {
    if (cat === 'Day Out / Short Outing' && hours > 18) tips.push(`Note: Duration (${durTxt}) exceeds a day outing — consider Overnight or Multiple-Day Leave.`);
    if (cat === 'Multiple-Day Leave' && hours < 20) tips.push(`Note: Duration (${durTxt}) is under 1 day — Day Out / Short Outing may fit better.`);
  }
  guide.innerHTML = `<b>🤖 Smart Leave Assistant</b>${tips.map(t => `<div>• ${esc(t)}</div>`).join('')}`;
}

function _collectLeaveAssistPayload(polishOnly = false) {
  const { from_dt, to_dt } = _leaveIsoRange();
  return {
    leave_type: v('l_type'),
    leave_category: v('l_cat'),
    from_dt,
    to_dt,
    destination: v('l_dest').trim(),
    reason: v('l_reason').trim(),
    detailed_explanation: v('l_detail').trim(),
    contact_number: v('l_contact').trim(),
    emergency_contact: v('l_emg').trim(),
    supporting_doc_name: window._leaveDoc ? window._leaveDoc.name : '',
    has_supporting_doc: Boolean(window._leaveDoc && window._leaveDoc.data),
    polish_only: polishOnly,
  };
}

async function aiPolishLeaveReason() {
  if (!v('l_reason').trim() && !v('l_detail').trim()) {
    return toast('Enter a brief Reason for Leave first so AI can suggest clearer wording', 'err');
  }
  const r = await act(() => api('/ai/leave-assist', { method: 'POST', body: _collectLeaveAssistPayload(true) }));
  if (!r) return;
  window._lastPolish = r;
  const box = $('#l_aiPolishBox');
  if (!box) return;
  box.innerHTML = `<div class="lv-polish-box">
    <b>✨ AI Suggested Wording (${esc(r.engine)})</b>
    <div style="margin-top:6px"><small class="meta">Reason:</small> <b>${esc(r.suggested_reason)}</b></div>
    <div style="margin-top:4px"><small class="meta">Explanation:</small> ${esc(r.suggested_explanation)}</div>
    <div class="actions" style="margin-top:8px">
      <button type="button" class="btn blue sm" onclick="applyLeaveAiWording()">Apply Suggested Wording</button>
      <button type="button" class="btn ghost sm" onclick="$('#l_aiPolishBox').innerHTML=''">Dismiss</button>
    </div>
  </div>`;
}

function applyLeaveAiWording() {
  const r = window._lastPolish;
  if (!r) return;
  if (r.suggested_reason && $('#l_reason')) $('#l_reason').value = r.suggested_reason;
  if (r.suggested_explanation && $('#l_detail')) $('#l_detail').value = r.suggested_explanation;
  if ($('#l_aiPolishBox')) $('#l_aiPolishBox').innerHTML = '';
  toast('AI wording applied. You can edit any field before submitting');
}

async function reviewLeaveApplication() {
  const btn = $('#lvReviewBtn');
  if (btn) btn.disabled = true;
  try {
    const payload = _collectLeaveAssistPayload(false);
    const r = await act(() => api('/ai/leave-assist', { method: 'POST', body: payload }));
    if (!r) return;
    const revBox = $('#l_reviewBox');
    if (!r.ready) {
      revBox.innerHTML = `<div class="insight risk" style="margin-bottom:12px"><b>Please fix the following before submitting:</b>${r.issues.map(i => `<div>• ${esc(i)}</div>`).join('')}${r.suggestions.length ? `<div style="margin-top:6px"><b>AI Suggestions:</b>${r.suggestions.map(s => `<div>• ${esc(s)}</div>`).join('')}</div>` : ''}</div>`;
      return toast(r.issues[0], 'err');
    }
    revBox.innerHTML = '';

    const u = S.user || {}, col = S.college || {};
    window._leaveDraft = {
      from_dt: payload.from_dt,
      to_dt: payload.to_dt,
      destination: payload.destination,
      reason: payload.reason,
      leave_type: payload.leave_type,
      leave_category: payload.leave_category,
      detailed_explanation: payload.detailed_explanation,
      contact_number: payload.contact_number,
      emergency_contact: payload.emergency_contact,
      supporting_doc: window._leaveDoc ? window._leaveDoc.data : '',
      supporting_doc_name: window._leaveDoc ? window._leaveDoc.name : '',
    };

    const tipsHtml = r.suggestions.length
      ? `<div class="insight warn" style="margin-top:10px"><b>AI Recommendations:</b>${r.suggestions.map(s => `<div>• ${esc(s)}</div>`).join('')}</div>`
      : `<div class="insight good" style="margin-top:10px"><b>✓ Verified by Smart Leave Assistant:</b> All required details, dates, and policy checks look good.</div>`;

    const sumEl = $('#leaveSummaryWrap');
    sumEl.innerHTML = `<div class="lv-summary-card">
      <div class="item-h" style="align-items:center">
        <div><h3 style="margin:0">Leave Application Summary</h3><div class="meta">Review your details carefully before sending to parent &amp; warden</div></div>
        <span class="chip c-Active">${esc(r.duration_text)}</span>
      </div>
      <div class="lv-summary-grid">
        <div class="lv-sum-item"><small>Student Name</small><b>${esc(u.name || '-')}</b></div>
        <div class="lv-sum-item"><small>Roll Number</small><b>${esc(u.student_id || '-')}</b></div>
        <div class="lv-sum-item"><small>College &amp; Hostel</small><span>${esc(col.name || u.college_name || '-')} · ${esc(u.block || '')} ${esc(u.room || '')}</span></div>
        <div class="lv-sum-item"><small>Leave Type &amp; Category</small><b>${esc(payload.leave_type)} · ${esc(payload.leave_category)}</b></div>
        <div class="lv-sum-item"><small>Departure</small><b>${fmt(payload.from_dt)}</b></div>
        <div class="lv-sum-item"><small>Expected Return</small><b>${fmt(payload.to_dt)}</b></div>
        <div class="lv-sum-item"><small>Duration</small><b>${esc(r.duration_text)}</b></div>
        <div class="lv-sum-item"><small>Destination</small><b>${esc(payload.destination)}</b></div>
        <div class="lv-sum-item"><small>Contact During Leave</small><span>${esc(payload.contact_number || u.phone || '-')}</span></div>
        <div class="lv-sum-item"><small>Emergency Contact</small><span>${esc(payload.emergency_contact || '-')}</span></div>
        <div class="lv-sum-item" style="grid-column:1/-1"><small>Reason for Leave</small><b>${esc(payload.reason)}</b></div>
        ${payload.detailed_explanation ? `<div class="lv-sum-item" style="grid-column:1/-1"><small>Detailed Explanation</small><span>${esc(payload.detailed_explanation)}</span></div>` : ''}
        ${payload.supporting_doc_name ? `<div class="lv-sum-item" style="grid-column:1/-1"><small>Supporting Document</small><span>📎 ${esc(payload.supporting_doc_name)}</span></div>` : ''}
      </div>
      ${tipsHtml}
      <div class="actions" style="justify-content:space-between;margin-top:16px">
        <button type="button" class="btn ghost" onclick="editLeaveApplication()">Edit Application</button>
        <button type="button" class="btn blue" id="lvSubmitBtn" onclick="submitLeave()">Submit Leave Application</button>
      </div>
    </div>`;

    $('#leaveFormWrap').classList.add('hidden');
    sumEl.classList.remove('hidden');
    $('#lvStep1')?.classList.remove('on');
    $('#lvStep2')?.classList.add('on');
  } finally {
    if (btn) btn.disabled = false;
  }
}

function editLeaveApplication() {
  $('#leaveSummaryWrap')?.classList.add('hidden');
  $('#leaveFormWrap')?.classList.remove('hidden');
  $('#lvStep2')?.classList.remove('on');
  $('#lvStep1')?.classList.add('on');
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
  const bill = a.bill || null;
  return `<div class="att-profile-box">
    <div class="item-h" style="align-items:center;margin-bottom:10px">
      <h3 style="margin:0">🍽️ Mess Attendance &amp; Bill</h3>
      <div class="actions" style="margin:0">
        <button type="button" class="btn ghost sm" onclick="refreshProfileAttendance()">↻ Sync</button>
        <button type="button" class="btn blue sm" onclick="go('s_mess')">View Mess Bill ›</button>
      </div>
    </div>
    <div class="att-status-banner ${present ? 'present' : ''}">
      <div>
        <b>Today (${esc(a.today || 'Today')}): ${present ? 'Present ✅' : 'Not recorded yet'}</b>
        <div class="meta">${present ? `${esc((latestToday.meal || '').toUpperCase())} · ${fmt(latestToday.time)}${latestToday.via ? ' · via ' + esc(latestToday.via) : ''}` : 'Show My QR Code to Mess Incharge to record today\'s attendance'}</div>
        ${bill ? `<div class="meta" style="margin-top:4px">This Month: <b>${bill.present_days}</b> Present Day(s) · Bill: <b>${inr(bill.total_mess_fee)}</b> · Pending: <b style="color:${bill.pending_amount > 0 ? '#B91C1C' : '#065F46'}">${inr(bill.pending_amount)}</b></div>` : ''}
      </div>
      <span class="chip ${present ? 'c-Active' : 'c-PENDING'}">Month: ${esc(a.percent)}%</span>
    </div>
    <div class="meta" style="font-weight:700;margin-bottom:6px">Recent Attendance History</div>
    <div class="att-hist-list">
      ${recs.slice(0, 6).map(r => `<div class="att-hist-row"><span><b>${esc(r.date)}</b> · ${esc((r.meal || '').toUpperCase())} · ${esc((r.status || 'PRESENT').toUpperCase())}</span><span class="meta">${fmt(r.time)}${r.via ? ' · ' + esc(r.via) : ''}</span></div>`).join('') || '<div class="meta">No attendance records yet.</div>'}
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
async function markAtt() {
  const r = await act(() => api('/mess/attendance', {
    method: 'POST',
    body: { roll: v('a_roll'), meal: v('a_meal'), date: v('a_date'), status: v('a_status') || 'PRESENT' },
  }));
  if (r) {
    const b = r.bill || {};
    toast(`${r.name} marked ${r.status} · Month Bill: ${inr(b.total_mess_fee || 0)} (${b.present_days || 0}d)`);
    go('m_att');
  }
}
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
    <div class="meta" style="margin-top:4px;font-size:.76rem">Active Site: <b>${esc(location.host)}</b> (Scanner must be on the same site)</div>
    <div class="actions" style="justify-content:center;margin-top:16px">
      <button type="button" class="btn ghost sm" onclick="refreshMyQr()">↻ Refresh Now</button>
      <button type="button" class="btn ghost sm" onclick="copyQrToken()">📋 Copy Code</button>
      <button type="button" class="btn ghost sm" onclick="downloadMyQrPng()">⬇ Download PNG</button>
      <button type="button" class="btn blue" onclick="closeModal()">Close</button>
    </div>
  </div>`);
  await refreshMyQr();
}

function downloadMyQrPng() {
  const svgEl = $('#qrSvgWrap svg');
  if (!svgEl) return toast('QR Code is still loading', 'err');
  const xml = new XMLSerializer().serializeToString(svgEl);
  const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    const c = document.createElement('canvas');
    c.width = 480; c.height = 480;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, 480, 480);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, 40, 40, 400, 400);
    const a = document.createElement('a');
    a.href = c.toDataURL('image/png');
    a.download = `hostelnexa_qr_${((S.user && S.user.student_id) || 'student')}.png`;
    a.click();
    toast('QR image downloaded (valid for current 60s window)');
  };
  img.onerror = () => { URL.revokeObjectURL(url); toast('Could not export QR image', 'err'); };
  img.src = url;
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
      <div class="qr-stu">${isMess ? 'Select meal & scan student QR to mark attendance' : 'Scan student QR to record EXIT / RETURN'} · Site: <b>${esc(location.host)}</b></div>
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
      <label class="btn ghost sm" style="margin:0;cursor:pointer">📸 Take Photo<input type="file" accept="image/*" capture="environment" style="display:none" onchange="scanQrImageFile(this)"></label>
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
  const tryScaled = (src, sx, sy, sw, sh, maxDim = 720) => {
    const scale = Math.min(1, maxDim / Math.max(sw, sh));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(sw * scale));
    c.height = Math.max(1, Math.round(sh * scale));
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.fillStyle = '#FFFFFF';
    cx.fillRect(0, 0, c.width, c.height);
    cx.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return tryJsQr(c, cx);
  };

  let found = tryJsQr(canvas, ctx);
  if (found) return found;

  if (QR_STATE.detector) {
    try {
      const codes = await QR_STATE.detector.detect(canvas);
      if (codes && codes.length && codes[0].rawValue) return codes[0].rawValue;
    } catch { }
  }

  // Center reticle crop (62% and tighter 45%) for webcam glare or full-screen screenshots
  for (const frac of (multiPass ? [0.64, 0.46, 0.34] : [0.62])) {
    if (canvas.width >= 260 && canvas.height >= 200) {
      const cw = Math.round(canvas.width * frac), ch = Math.round(canvas.height * frac);
      const sx = Math.round((canvas.width - cw) / 2), sy = Math.round((canvas.height - ch) / 2);
      found = tryScaled(canvas, sx, sy, cw, ch, 720);
      if (found) return found;
    }
  }

  // Scaled-down passes & quadrant scan for high-resolution screenshots/photos
  if (multiPass) {
    for (const maxD of [900, 560]) {
      found = tryScaled(canvas, 0, 0, canvas.width, canvas.height, maxD);
      if (found) return found;
    }
    const hw = Math.round(canvas.width / 2), hh = Math.round(canvas.height / 2);
    for (const [qx, qy] of [[0, 0], [hw, 0], [0, hh], [hw, hh]]) {
      found = tryScaled(canvas, qx, qy, hw, hh, 640);
      if (found) return found;
    }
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
      const b = r.bill || {};
      box.innerHTML = `<div class="scan-res ok">
        <b>✅ Mess Attendance Marked (${esc(r.meal.toUpperCase())})</b><br>
        <b>${esc(r.student_name)}</b> (${esc(r.roll || '-')}) · ${esc(r.date)}<br>
        Updated Monthly Bill: <b>${inr(b.total_mess_fee || 0)}</b> (${b.present_days || 0} Present Day${(b.present_days || 0) === 1 ? '' : 's'})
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

/* ---------- Smart Mess Fee Management Helpers & Modals ---------- */
function switchMessFeeTab(tab) {
  window._mfTab = tab;
  if (window._mfState) window._mfState.tab = tab;
  document.querySelectorAll('#mfTabs button').forEach(b => b.classList.toggle('on', b.dataset.t === tab));
  ['billing', 'verify', 'settings', 'reports'].forEach(t => {
    const el = $('#mfTab' + t[0].toUpperCase() + t.slice(1));
    if (el) el.classList.toggle('hidden', t !== tab);
  });
}

function openPayMessModal() {
  const ov = window._stuMessData;
  if (!ov) return;
  const u = S.user || {}, col = S.college || {};
  const bill = ov.bill || {}, ps = ov.payment_settings || {};
  const monthDue = Number(bill.month_pending || 0);
  const prevDue = Number(bill.previous_dues || 0);
  const totalDue = Number(bill.pending_amount || 0);
  const canPartial = ps.partial_payments_enabled !== false;

  const qrSrc = ps.qr_image || ps.default_qr_url || '/mess-payment-qr.jpg';
  const qrHtml = qrSrc
    ? `<img src="${qrSrc}" alt="Mess Payment QR Code">`
    : (ps.upi_qr_svg ? ps.upi_qr_svg : `<div class="empty" style="padding:14px">Mess Incharge has not configured a payment QR yet.</div>`);

  const presets = totalDue > 0
    ? [
        { label: `Full Due (${inr(totalDue)})`, val: totalDue },
        ...(totalDue >= 100 && canPartial ? [{ label: `Half (${inr(Math.ceil(totalDue / 2))})`, val: Math.ceil(totalDue / 2) }] : []),
        ...(canPartial ? [{ label: '₹500', val: 500 }, { label: '₹1,000', val: 1000 }] : []),
      ]
    : [{ label: '₹500', val: 500 }, { label: '₹1,000', val: 1000 }, { label: '₹2,200', val: 2200 }];

  const initAmt = totalDue > 0 ? totalDue : '';

  modal(`<div class="pay-modal">
    <div class="qr-modal-head" style="text-align:left;margin-bottom:14px">
      <h3 style="justify-content:flex-start">Pay Mess Fee · ${esc(fmtMonth(bill.month))}</h3>
      <div class="qr-stu">${esc(u.name || '')} · Roll: ${esc(u.student_id || '-')} · ${esc(col.name || u.college_name || '')}</div>
    </div>

    <div class="pay-summary-box">
      <div><span>Monthly Bill (${bill.present_days || 0}d × ${inr(bill.daily_fee || 110)})</span><b>${inr(bill.total_mess_fee || 0)}</b></div>
      <div><span>Amount Already Paid</span><b style="color:#065F46">${inr(bill.amount_paid || 0)}</b></div>
      ${bill.advance_credit > 0 ? `<div><span>Advance Credit</span><b style="color:#065F46">+${inr(bill.advance_credit)}</b></div>` : ''}
      ${prevDue > 0 ? `<div><span>Previous Unpaid Dues</span><b style="color:#B45309">${inr(prevDue)}</b></div>` : ''}
      <div class="pay-due-row"><span>Remaining Due</span><b id="pmDueText" style="color:${totalDue > 0 ? '#B91C1C' : '#065F46'}">${inr(totalDue)}</b></div>
    </div>

    <div class="pay-qr-card">
      <div class="pay-qr-img">${qrHtml}</div>
      <div class="pay-qr-info">
        <b>${esc(ps.payee_name || 'Union Bank - 1800 (Mess Account)')}</b>
        ${ps.upi_id ? `<div class="meta">UPI ID: <code>${esc(ps.upi_id)}</code> <button type="button" class="btn ghost sm" onclick="copyText('${esc(ps.upi_id)}','UPI ID copied')">Copy</button></div>` : ''}
        <p class="meta" style="margin-top:6px">${esc(ps.payment_instructions || 'Scan this QR using PhonePe, GPay, or Paytm, enter the amount you want to pay below, and submit your UPI Transaction ID / UTR.')}</p>
      </div>
    </div>

    ${prevDue > 0 && monthDue > 0 ? `
      <label class="pay-check">
        <input type="checkbox" id="pm_inc_prev" checked onchange="togglePayPrevDue()">
        <span>Include Previous Unpaid Dues (${inr(prevDue)}) in this payment</span>
      </label>` : `<input type="hidden" id="pm_inc_prev" value="1">`}

    <div style="margin-top:12px">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <label style="margin:0">Enter Amount You Want to Pay (₹) *</label>
        <div class="pay-presets">
          ${presets.map(p => `<button type="button" class="pay-preset-btn" onclick="setPayPreset(${p.val})">${esc(p.label)}</button>`).join('')}
        </div>
      </div>
    </div>

    <div class="row" style="margin-top:6px">
      <div>
        <input id="pm_amt" type="number" step="0.01" min="1" max="100000" value="${esc(initAmt)}" placeholder="Enter amount (e.g. 500 or 2200)" oninput="updatePayAmountPreview()" ${!canPartial && totalDue > 0 ? 'readonly' : ''}>
        <div class="meta" id="pmPreviewAfter">${canPartial || totalDue <= 0 ? 'Enter any amount you wish to pay.' : 'Partial payments disabled by Mess Incharge'}</div>
      </div>
      <div>
        <input id="pm_tx" placeholder="UPI Transaction ID / UTR *" maxlength="64">
        <div class="meta">12-digit UTR or UPI ref from payment app</div>
      </div>
    </div>
    <div class="row">
      <div>
        <label>Payment Screenshot * (UTR &amp; Paid Amount)</label>
        <input id="pm_proof" type="file" accept="image/*">
      </div>
      <div>
        <label>Payment App / Notes (optional)</label>
        <input id="pm_notes" placeholder="PhonePe / GPay / Paytm">
      </div>
    </div>
    <div class="insight warn" style="margin-top:10px"><b>Important:</b> Submitted payments stay <b>PAYMENT VERIFICATION PENDING</b>. Your Mess Bill updates only after Mess Incharge verifies the UTR and exact bank amount received.</div>
    <div class="actions" style="justify-content:flex-end">
      <button type="button" class="btn ghost" onclick="closeModal()">Cancel</button>
      <button type="button" class="btn blue" id="pmSubmitBtn" onclick="submitStudentMessPayment()">Submit Payment</button>
    </div>
  </div>`);
  updatePayAmountPreview();
}

function setPayPreset(val) {
  const el = $('#pm_amt');
  if (!el) return;
  el.value = val;
  updatePayAmountPreview();
}

function updatePayAmountPreview() {
  const ov = window._stuMessData, el = $('#pmPreviewAfter');
  if (!ov || !el) return;
  const bill = ov.bill || {};
  const cb = $('#pm_inc_prev');
  const inc = cb && cb.type === 'checkbox' ? cb.checked : true;
  const due = inc ? Number(bill.pending_amount || 0) : Number(bill.month_pending || 0);
  const amt = Math.max(0, parseFloat(v('pm_amt')) || 0);
  if (amt <= 0) {
    el.innerHTML = 'Enter how much you want to pay (₹1 or more).';
    return;
  }
  if (amt > due) {
    const adv = amt - due;
    el.innerHTML = due > 0
      ? `Clears full due (<b>${inr(due)}</b>) + <b>${inr(adv)}</b> advance credit in Mess Bill.`
      : `Adds <b>${inr(adv)}</b> advance payment to your Mess Bill once verified.`;
  } else {
    el.innerHTML = `Remaining Due after verification: <b>${inr(due - amt)}</b>`;
  }
}

function togglePayPrevDue() {
  const ov = window._stuMessData;
  if (!ov) return;
  const bill = ov.bill || {};
  const cb = $('#pm_inc_prev');
  const inc = cb && cb.type === 'checkbox' ? cb.checked : true;
  const due = inc ? Number(bill.pending_amount || 0) : Number(bill.month_pending || 0);
  if ($('#pmDueText')) $('#pmDueText').textContent = inr(due);
  if ($('#pm_amt') && due > 0) { $('#pm_amt').value = due; }
  updatePayAmountPreview();
}

async function pollStudentMessUpdates() {
  if (S.view !== 's_mess' || ($('#modal-root') && $('#modal-root').innerHTML.trim())) return;
  const prev = window._stuMessData;
  if (!prev) return;
  try {
    const next = await api('/mess/student/overview?month=' + encodeURIComponent(prev.month || ''));
    const pb = prev.bill || {}, nb = next.bill || {};
    const changed = pb.present_days !== nb.present_days
      || pb.total_mess_fee !== nb.total_mess_fee
      || pb.amount_paid !== nb.amount_paid
      || pb.pending_amount !== nb.pending_amount
      || pb.pending_verification !== nb.pending_verification
      || pb.status !== nb.status
      || (prev.payments || []).map(p => `${p._id}:${p.verification_status}`).join('|') !== (next.payments || []).map(p => `${p._id}:${p.verification_status}`).join('|');
    if (changed && S.view === 's_mess') go('s_mess', next.month);
  } catch { }
}

function switchAdminMessTab(tab) {
  window._admMessTab = tab;
  if (window._admMess) window._admMess.tab = tab;
  document.querySelectorAll('#admMessTabs button').forEach(b => b.classList.toggle('on', b.dataset.t === tab));
  ['summary', 'students', 'txns', 'reports'].forEach(t => {
    const el = $('#admTab' + t[0].toUpperCase() + t.slice(1));
    if (el) el.classList.toggle('hidden', t !== tab);
  });
}

async function pollStaffMessUpdates() {
  if (!['a_dash', 'm_fee'].includes(S.view)) return;
  if ($('#modal-root') && $('#modal-root').innerHTML.trim()) return;
  const ae = document.activeElement;
  if (ae && ae.closest && ae.closest('#main') && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName)) return;
  try {
    const m = (S.view === 'm_fee' && window._mfState && window._mfState.month) ? window._mfState.month : '';
    const mq = m ? '?month=' + encodeURIComponent(m) : '';
    const [dash, pays] = await Promise.all([
      api('/mess/billing/dashboard' + mq),
      api('/mess/payments' + mq),
    ]);
    const prevDash = (S.view === 'a_dash' ? (window._admMess && window._admMess.dash) : (window._mfState && window._mfState.dash)) || {};
    const prevPays = (S.view === 'a_dash' ? (window._admMess && window._admMess.pays) : (window._mfState && window._mfState.pays)) || [];
    const ps = prevDash.summary || {}, ns = dash.summary || {};
    const paySig = arr => (arr || []).map(p => `${p._id}:${p.verification_status}`).join('|');
    const changed = ps.total_revenue !== ns.total_revenue
      || ps.total_collected !== ns.total_collected
      || ps.total_pending_dues !== ns.total_pending_dues
      || ps.paid_students !== ns.paid_students
      || ps.partial_students !== ns.partial_students
      || ps.pending_students !== ns.pending_students
      || ps.pending_verifications !== ns.pending_verifications
      || paySig(prevPays) !== paySig(pays);
    if (changed) {
      if (S.view === 'a_dash') go('a_dash');
      else if (S.view === 'm_fee') go('m_fee', m);
    }
  } catch { }
}

async function submitStudentMessPayment() {
  const ov = window._stuMessData;
  if (!ov) return;
  const btn = $('#pmSubmitBtn');
  const tx = v('pm_tx').replace(/\s+/g, '').toUpperCase();
  const amt = parseFloat(v('pm_amt'));
  if (!amt || amt <= 0) return toast('Enter a valid payment amount', 'err');
  if (!/^(?:\d{12}|T\d{18,26}|(?:UTR|UPI|AXL|YBL|IBL|OK|SBI|HDFC|ICICI)[A-Z0-9]{9,24})$/.test(tx)
      || ['012345678901', '123456789012', '987654321098'].includes(tx)
      || new Set(tx).size < 4) {
    return toast('Enter a valid 12-digit UPI UTR / Ref No. (e.g. 435219876543) from your payment receipt', 'err');
  }

  const cb = $('#pm_inc_prev');
  const includePrev = cb ? (cb.type === 'checkbox' ? cb.checked : true) : true;
  let proof = '';
  const f = ($('#pm_proof') && $('#pm_proof').files) ? $('#pm_proof').files[0] : null;
  if (!f) return toast('Please upload your UPI payment screenshot showing UTR and paid amount', 'err');
  if (f) {
    try { proof = await readImageDataUrl(f); }
    catch (e) { return toast(e.message, 'err'); }
  }
  if (btn) btn.disabled = true;
  try {
    const r = await act(() => api('/mess/payments', {
      method: 'POST',
      body: {
        billing_month: ov.month,
        amount: amt,
        transaction_id: tx,
        include_previous_dues: includePrev,
        notes: v('pm_notes').trim(),
        proof_image: proof,
      },
    }), 'Payment submitted (PENDING verification by Mess Incharge)');
    if (r) { closeModal(); go('s_mess', ov.month); }
  } finally {
    if (btn) btn.disabled = false;
  }
}

function renderMessBillingTable(list) {
  return `<table>
    <tr>
      <th>Student Name</th><th>Roll Number</th><th>Department</th><th>Hostel</th><th>Room</th>
      <th>Present Days</th><th>Daily Fee</th><th>Total Bill</th><th>Amount Paid</th><th>Pending Due</th><th>Transaction ID</th><th>Payment Date</th><th>Payment Status</th><th>Details</th>
    </tr>
    ${(list || []).map(b => `<tr class="mf-row" onclick="openStaffStudentBillModal('${esc(b.student_id)}')">
      <td><b>${esc(b.student_name)}</b></td>
      <td><code>${esc(b.roll || '-')}</code></td>
      <td>${esc(b.department || '-')}</td>
      <td>${esc(b.hostel || '-')}${b.block ? ` <span class="meta">(${esc(b.block)})</span>` : ''}</td>
      <td>${esc(b.room || '-')}</td>
      <td><b>${b.present_days}</b>d</td>
      <td>${inr(b.daily_fee)}</td>
      <td><b>${inr(b.total_mess_fee)}</b></td>
      <td style="color:#065F46">${inr(b.amount_paid)}</td>
      <td style="color:${b.pending_amount > 0 ? '#B91C1C' : '#065F46'}"><b>${inr(b.pending_amount)}</b>${b.previous_dues > 0 ? `<div class="meta">Prev: ${inr(b.previous_dues)}</div>` : ''}</td>
      <td>${b.latest_transaction_id ? `<code>${esc(b.latest_transaction_id)}</code>` : '<span class="meta">-</span>'}</td>
      <td>${b.latest_payment_date ? fmt(b.latest_payment_date) : '<span class="meta">-</span>'}</td>
      <td>${chip(b.status)}${b.pending_verification > 0 ? `<div style="margin-top:4px">${payStatusChip('PENDING')}</div>` : ''}</td>
      <td><button type="button" class="btn ghost sm" onclick="event.stopPropagation();openStaffStudentBillModal('${esc(b.student_id)}')">View</button></td>
    </tr>`).join('') || '<tr><td colspan=14>No matching student billing records</td></tr>'}
  </table>`;
}

function filterMessBilling() {
  const st = window._mfState;
  if (!st || !st.dash) return;
  const q = v('mfSearch').toLowerCase().trim();
  const ho = v('mfHostel'), bl = v('mfBlock'), rm = v('mfRoom'), dp = v('mfDept'), ps = v('mfStatus');
  const rows = (st.dash.bills || []).filter(b => {
    if (q && !`${b.student_name} ${b.roll} ${b.latest_transaction_id || ''}`.toLowerCase().includes(q)) return false;
    if (ho && b.hostel !== ho) return false;
    if (bl && b.block !== bl) return false;
    if (rm && b.room !== rm) return false;
    if (dp && b.department !== dp) return false;
    if (ps === 'AWAITING_VERIF') { if (!(b.pending_verification > 0)) return false; }
    else if (ps && b.status !== ps) return false;
    return true;
  });
  const wrap = $('#mfBillingTableWrap');
  if (wrap) wrap.innerHTML = renderMessBillingTable(rows);
}

function renderMessPaymentTable(list) {
  return `<table>
    <tr><th>Student Name</th><th>Roll Number</th><th>Transaction ID</th><th>Amount</th><th>Payment Date</th><th>Billing Month</th><th>Proof</th><th>Status</th><th>Actions</th></tr>
    ${(list || []).map(p => {
      const vst = (p.verification_status || 'PENDING').toUpperCase();
      return `<tr>
        <td><b>${esc(p.student_name)}</b></td>
        <td><code>${esc(p.roll || '-')}</code></td>
        <td><code>${esc(p.transaction_id)}</code></td>
        <td><b>${inr(p.amount)}</b>${p.amount_adjusted && p.submitted_amount ? `<div class="meta">Claimed: ${inr(p.submitted_amount)}</div>` : ''}</td>
        <td>${fmt(p.payment_date)}</td>
        <td>${esc(fmtMonth(p.billing_month))}</td>
        <td>${p.proof_image ? `<button type="button" class="btn ghost sm" onclick="viewMessPaymentModal('${esc(p._id)}')">🖼 View Proof</button>` : '<span class="meta">None</span>'}</td>
        <td>${payStatusChip(vst)}</td>
        <td style="white-space:nowrap">
          ${vst === 'PENDING' ? `
            <button type="button" class="btn blue sm" onclick="viewMessPaymentModal('${esc(p._id)}')">Review &amp; Verify</button>
            <button type="button" class="btn red sm" onclick="verifyMessPayment('${esc(p._id)}', false)">Reject</button>
          ` : `<button type="button" class="btn ghost sm" onclick="viewMessPaymentModal('${esc(p._id)}')">Details</button>`}
        </td>
      </tr>`;
    }).join('') || '<tr><td colspan=9>No payment transactions found</td></tr>'}
  </table>`;
}

function filterMessPayments() {
  const st = window._mfState;
  if (!st) return;
  const q = v('mfPaySearch').toLowerCase().trim(), ps = v('mfPayStatus');
  const rows = (st.pays || []).filter(p => {
    if (q && !`${p.student_name} ${p.roll} ${p.transaction_id}`.toLowerCase().includes(q)) return false;
    if (ps && (p.verification_status || 'PENDING').toUpperCase() !== ps) return false;
    return true;
  });
  const wrap = $('#mfVerifyTableWrap');
  if (wrap) wrap.innerHTML = renderMessPaymentTable(rows);
}

function viewMessPaymentModal(pid) {
  const p = ((window._mfState && window._mfState.pays) || []).find(x => x._id === pid)
    || ((window._admMess && window._admMess.pays) || []).find(x => x._id === pid);
  if (!p) return;
  const vst = (p.verification_status || 'PENDING').toUpperCase();
  modal(`<h3>Payment Transaction Details</h3>
    <div class="pay-summary-box" style="margin-top:10px">
      <div><span>Student</span><b>${esc(p.student_name)} (${esc(p.roll || '-')})</b></div>
      <div><span>Billing Month</span><b>${esc(fmtMonth(p.billing_month))} (${esc(p.billing_month)})</b></div>
      <div><span>Transaction ID</span><code>${esc(p.transaction_id)}</code></div>
      <div><span>${p.amount_adjusted ? 'Verified Bank Amount' : 'Submitted Amount'}</span><b>${inr(p.amount)}</b></div>
      ${p.amount_adjusted && p.submitted_amount ? `<div><span>Originally Claimed</span><span>${inr(p.submitted_amount)}</span></div>` : ''}
      <div><span>Submitted</span><span>${fmt(p.payment_date)}</span></div>
      <div><span>Verification Status</span>${payStatusChip(vst)}</div>
      ${p.verified_by ? `<div><span>Processed By</span><span>${esc(p.verified_by)} · ${fmt(p.verified_at)}</span></div>` : ''}
      ${p.notes ? `<div><span>Notes</span><span>${esc(p.notes)}</span></div>` : ''}
      ${p.rejection_reason ? `<div><span>Rejection Reason</span><span style="color:#B91C1C">${esc(p.rejection_reason)}</span></div>` : ''}
    </div>
    ${p.proof_image ? `<div style="margin-top:12px;text-align:center"><img src="${p.proof_image}" alt="Payment Proof" style="max-width:100%;max-height:280px;border-radius:12px;border:1px solid var(--line)"></div>` : `<div class="insight warn" style="margin-top:10px">No payment screenshot uploaded. Check your bank/UPI app carefully before approving.</div>`}
    ${vst === 'PENDING' ? `
      <div class="item" style="margin-top:12px;background:#F8FAFC">
        <label style="margin-top:0">Actual Amount Received in PhonePe / Bank (₹) *</label>
        <input id="mv_actual_amt" type="number" step="0.01" min="1" max="100000" value="${esc(p.amount)}">
        <div class="meta">If student paid ₹1 on PhonePe but typed ₹110, enter <b>1</b> here (or click Reject).</div>
        <label class="pay-check" style="margin-top:10px">
          <input type="checkbox" id="mv_confirm">
          <span>I verified UTR <b>${esc(p.transaction_id)}</b> &amp; the actual amount received in PhonePe / Bank.</span>
        </label>
      </div>
    ` : ''}
    <div class="actions" style="justify-content:flex-end">
      ${vst === 'PENDING' ? `
        <button type="button" class="btn red sm" onclick="verifyMessPayment('${esc(p._id)}', false, true)">Reject (Mismatch / Invalid)</button>
        <button type="button" class="btn mint sm" onclick="verifyMessPayment('${esc(p._id)}', true, true)">Approve &amp; Credit Amount</button>
      ` : ''}
      <button type="button" class="btn ghost" onclick="closeModal()">Close</button>
    </div>`);
}

async function verifyMessPayment(pid, approve, fromModal = false) {
  let reason = '';
  let verifiedAmount = null;
  if (approve) {
    if (fromModal) {
      const cb = $('#mv_confirm');
      if (cb && !cb.checked) return toast('Confirm you verified the UTR & actual received amount in your UPI/bank app first', 'err');
      const amtEl = $('#mv_actual_amt');
      if (amtEl) {
        verifiedAmount = parseFloat(amtEl.value);
        if (!verifiedAmount || verifiedAmount <= 0) return toast('Enter the actual received bank amount (> ₹0)', 'err');
      }
    }
  } else {
    const inp = prompt('Reason for rejecting this payment (e.g., Wrong UTR / Amount mismatch):');
    if (inp === null) return;
    reason = inp.trim();
  }
  const body = { approve, reason };
  if (approve && verifiedAmount !== null) body.verified_amount = verifiedAmount;
  const r = await act(() => api(`/mess/payments/${pid}/verify`, { method: 'POST', body }), approve ? 'Payment verified and actual amount credited' : 'Payment rejected');
  if (r) {
    if (fromModal) closeModal();
    if (S.view === 'a_dash') {
      window._admMessTab = 'txns';
      go('a_dash');
    } else {
      window._mfTab = 'verify';
      go('m_fee', (window._mfState && window._mfState.month) || '');
    }
  }
}

async function openStaffStudentBillModal(studentId, monthOverride = '') {
  const m = monthOverride || (window._mfState && window._mfState.month) || '';
  const d = await act(() => api(`/mess/billing/student/${encodeURIComponent(studentId)}` + (m ? '?month=' + encodeURIComponent(m) : '')));
  if (!d) return;
  const stu = d.student || {}, bill = d.bill || {}, att = d.attendance || {};
  const todayIso = todayIstDate();
  modal(`<div class="staff-stu-modal">
    <div class="qr-modal-head" style="text-align:left;margin-bottom:14px">
      <h3 style="justify-content:flex-start">${esc(stu.name || '')} (${esc(stu.student_id || '-')})</h3>
      <div class="qr-stu">${esc(stu.branch || '-')} · ${esc(stu.hostel || '-')} ${esc(stu.block || '')} Room ${esc(stu.room || '-')} · ${esc(stu.phone || '')}</div>
    </div>

    <div class="mess-kpi-grid" style="grid-template-columns:repeat(auto-fit,minmax(120px,1fr));margin-bottom:14px">
      <div class="mess-kpi ok"><small>Present Days</small><b>${bill.present_days || 0}</b></div>
      <div class="mess-kpi"><small>Absent Days</small><b>${bill.absent_days || 0}</b></div>
      <div class="mess-kpi"><small>Daily Charge</small><b>${inr(bill.daily_fee || 110)}</b></div>
      <div class="mess-kpi pri"><small>Total Bill</small><b>${inr(bill.total_mess_fee || 0)}</b></div>
      <div class="mess-kpi ok"><small>Amount Paid</small><b>${inr(bill.amount_paid || 0)}</b></div>
      <div class="mess-kpi bad"><small>Pending Due</small><b>${inr(bill.pending_amount || 0)}</b></div>
    </div>

    <div class="item" style="background:#F8FAFC">
      <b>Mark / Correct Daily Attendance (Recalculates Bill Immediately)</b>
      <div class="row" style="margin-top:6px">
        <div><label style="margin-top:4px">Date</label><input id="sd_date" type="date" value="${todayIso}" max="${todayIso}"></div>
        <div><label style="margin-top:4px">Status</label><select id="sd_status"><option value="PRESENT">PRESENT</option><option value="ABSENT">ABSENT</option></select></div>
      </div>
      <label style="margin-top:6px">Reason (optional)</label><input id="sd_reason" placeholder="Correction note">
      <div class="actions"><button type="button" class="btn blue sm" onclick="staffUpdateDailyAtt('${esc(stu._id)}')">Update Attendance &amp; Recalculate</button></div>
    </div>

    <h4 style="margin:12px 0 6px">Attendance Log (${esc(fmtMonth(bill.month))})</h4>
    <div style="max-height:170px;overflow:auto;border:1px solid var(--line);border-radius:12px;padding:8px">
      ${(att.daily_breakdown || []).map(x => `<div class="att-hist-row" style="margin-bottom:6px">
        <span><b>${esc(x.date)}</b> · ${chip(x.status === 'PRESENT' ? 'Active' : 'REJECTED')} <span class="meta">${x.meals && x.meals.length ? x.meals.join(', ') : ''}</span></span>
        <span>
          <button type="button" class="btn ghost sm" onclick="staffQuickToggleDate('${esc(stu._id)}','${esc(x.date)}','${x.status === 'PRESENT' ? 'ABSENT' : 'PRESENT'}')">${x.status === 'PRESENT' ? 'Set ABSENT' : 'Set PRESENT'}</button>
        </span>
      </div>`).join('') || '<div class="meta">No attendance entries for this month.</div>'}
    </div>

    <h4 style="margin:12px 0 6px">Payment Transactions (${(d.payments || []).length})</h4>
    <div style="max-height:150px;overflow:auto">
      <table>
        <tr><th>Date</th><th>Month</th><th>Amount</th><th>TXN ID</th><th>Status</th></tr>
        ${(d.payments || []).map(p => `<tr><td>${fmt(p.payment_date)}</td><td>${esc(p.billing_month)}</td><td>${inr(p.amount)}</td><td><code>${esc(p.transaction_id)}</code></td><td>${payStatusChip(p.verification_status || 'PENDING')}</td></tr>`).join('') || '<tr><td colspan=5>No payments yet</td></tr>'}
      </table>
    </div>

    <h4 style="margin:12px 0 6px">Month-wise Billing History</h4>
    <div style="max-height:150px;overflow:auto">
      <table>
        <tr><th>Month</th><th>Present</th><th>Bill</th><th>Paid</th><th>Pending</th><th>Status</th></tr>
        ${(d.billing_history || []).map(h => `<tr><td><a href="#" onclick="openStaffStudentBillModal('${esc(stu._id)}','${esc(h.month)}');return false" style="color:var(--blue);font-weight:700">${esc(fmtMonth(h.month))}</a></td><td>${h.present_days}d</td><td>${inr(h.total_mess_fee)}</td><td>${inr(h.amount_paid)}</td><td>${inr(h.month_pending)}</td><td>${chip(h.status)}</td></tr>`).join('')}
      </table>
    </div>

    <div class="actions" style="justify-content:flex-end"><button type="button" class="btn blue" onclick="closeModal()">Close</button></div>
  </div>`);
}

async function staffUpdateDailyAtt(studentId) {
  const r = await act(() => api('/mess/attendance/daily', {
    method: 'POST',
    body: { student_id: studentId, date: v('sd_date'), status: v('sd_status'), reason: v('sd_reason') },
  }), 'Attendance updated & monthly bill recalculated');
  if (r) {
    await openStaffStudentBillModal(studentId, (v('sd_date') || '').slice(0, 7));
    if (S.view === 'm_fee') go('m_fee', (window._mfState && window._mfState.month) || '');
    else if (S.view === 'a_dash') go('a_dash');
  }
}

async function staffQuickToggleDate(studentId, date, newStatus) {
  const r = await act(() => api('/mess/attendance/daily', {
    method: 'POST',
    body: { student_id: studentId, date, status: newStatus, reason: 'Corrected in billing details' },
  }), `Marked ${newStatus} for ${date}`);
  if (r) {
    await openStaffStudentBillModal(studentId, date.slice(0, 7));
    if (S.view === 'm_fee') go('m_fee', (window._mfState && window._mfState.month) || '');
    else if (S.view === 'a_dash') go('a_dash');
  }
}

async function previewMessQrUpload(input) {
  const f = input && input.files && input.files[0];
  if (!f) return;
  try {
    const dataUrl = await readImageDataUrl(f);
    window._pendingMessQr = dataUrl;
    if ($('#msQrPreview')) $('#msQrPreview').innerHTML = `<img src="${dataUrl}" alt="Uploaded Mess Payment QR">`;
  } catch (e) {
    toast(e.message, 'err');
    input.value = '';
  }
}

async function clearMessQrImage() {
  const r = await act(() => api('/mess/settings', {
    method: 'PUT',
    body: {
      upi_id: v('ms_upi').trim(),
      payee_name: v('ms_payee').trim(),
      daily_fee: +v('ms_fee') || 110,
      partial_payments_enabled: v('ms_partial') === 'true',
      payment_instructions: v('ms_instr').trim(),
      qr_image: '',
    },
  }), 'Uploaded QR removed');
  if (r) { window._pendingMessQr = null; window._mfTab = 'settings'; go('m_fee', (window._mfState && window._mfState.month) || ''); }
}

async function saveMessSettingsForm() {
  const body = {
    upi_id: v('ms_upi').trim(),
    payee_name: v('ms_payee').trim(),
    daily_fee: parseFloat(v('ms_fee')) || 110,
    partial_payments_enabled: v('ms_partial') === 'true',
    payment_instructions: v('ms_instr').trim(),
  };
  if (typeof window._pendingMessQr === 'string') body.qr_image = window._pendingMessQr;
  const r = await act(() => api('/mess/settings', { method: 'PUT', body }), 'Mess payment settings saved');
  if (r) { window._pendingMessQr = null; window._mfTab = 'settings'; go('m_fee', (window._mfState && window._mfState.month) || ''); }
}

async function downloadMessCsv(month = '') {
  try {
    const res = await fetch(API + '/mess/reports/csv' + (month ? '?month=' + encodeURIComponent(month) : ''), {
      headers: S.token ? { Authorization: 'Bearer ' + S.token } : {},
    });
    if (!res.ok) throw new Error('Could not download CSV report');
    const txt = await res.text();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' }));
    a.download = `mess_fee_report_${month || 'current'}.csv`;
    a.click();
    toast('CSV report downloaded');
  } catch (e) {
    toast(e.message, 'err');
  }
}
