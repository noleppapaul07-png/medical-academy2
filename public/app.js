/* ═══════════════════════════════════════════════════════════════════════════
   Medical Academy Hub – SPA Application Logic
   ═══════════════════════════════════════════════════════════════════════════ */

'use strict';

// ── State ─────────────────────────────────────────────────────────────────────
const state = {
  user: null,
  route: 'dashboard',
  sseStatus: 'disconnected',
  forceOnboarding: false,
  trackingCompact: localStorage.getItem('tracking_compact_mode') === '1',
  chatUsers: [],
  trackingStats: { offen: 0, teilweise: 0, fertig: 0, kritisch: 0 },
  openTickets: 0,
  openApplications: 0,
  notifs: [],
  notifOpen: false,
};

// ── API ────────────────────────────────────────────────────────────────────────
const api = {
  async _fetch(method, path, body) {
    const opts = {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      credentials: 'same-origin',
    };
    if (body) opts.body = JSON.stringify(body);
    const res = await fetch(path, opts);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status, code: data.code });
    }
    return res.status === 204 ? null : res.json();
  },
  get: (path) => api._fetch('GET', path),
  post: (path, body) => api._fetch('POST', path, body || {}),
  patch: (path, body) => api._fetch('PATCH', path, body),
  del: (path) => api._fetch('DELETE', path),
};

// ── Toast ─────────────────────────────────────────────────────────────────────
function toast(msg, type = 'success', title) {
  const icons = { success: '✓', error: '✕', warning: '⚠' };
  const titles = { success: 'Erfolg', error: 'Fehler', warning: 'Hinweis' };
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.innerHTML = `
    <span class="toast-icon">${icons[type] || '●'}</span>
    <div class="toast-content">
      <div class="toast-title">${title || titles[type] || 'Info'}</div>
      ${msg ? `<div class="toast-msg">${escHtml(msg)}</div>` : ''}
    </div>`;
  const cont = document.getElementById('toast-container');
  cont.appendChild(el);
  setTimeout(() => { el.classList.add('hide'); setTimeout(() => el.remove(), 300); }, 4000);
}

// ── Modal ─────────────────────────────────────────────────────────────────────
function openModal(html, wide = false) {
  const bk = document.getElementById('modal-backdrop');
  const cnt = document.getElementById('modal-container');
  cnt.innerHTML = `<div class="modal${wide ? ' modal-wide' : ''}">${html}</div>`;
  bk.classList.remove('hidden');
  cnt.classList.remove('hidden');
}
function closeModal() {
  if (state.forceOnboarding) return;
  document.getElementById('modal-backdrop').classList.add('hidden');
  document.getElementById('modal-container').classList.add('hidden');
  document.getElementById('modal-container').innerHTML = '';
}
window.closeModal = closeModal;

// ── Confirm dialog ────────────────────────────────────────────────────────────
function confirm(msg, onConfirm) {
  openModal(`
    <div class="modal-header"><h3 class="modal-title">Bestätigung</h3></div>
    <div class="modal-body"><p style="color:var(--text-muted)">${escHtml(msg)}</p></div>
    <div class="modal-footer">
      <button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button>
      <button class="btn btn-danger" id="confirm-ok">Bestätigen</button>
    </div>`);
  document.getElementById('confirm-ok').onclick = () => { closeModal(); onConfirm(); };
}
window.confirm = confirm;

// ── SSE ───────────────────────────────────────────────────────────────────────
let sseSource = null;
let sseRetries = 0;
const SSE_MAX_RETRIES = 10;

function connectSSE() {
  if (sseSource) return;
  setSSEStatus('connecting');
  sseSource = new EventSource('/api/live/stream');

  sseSource.addEventListener('connected', () => {
    setSSEStatus('connected');
    sseRetries = 0;
  });
  sseSource.addEventListener('dashboard:update', () => loadDashboardStats());
  sseSource.addEventListener('tracking:update', () => {
    loadTrackingStats();
    if (state.route === 'tracking') renderRoute('tracking');
  });
  sseSource.addEventListener('calendar:update', () => { if (state.route === 'calendar') renderRoute('calendar'); });
  sseSource.addEventListener('special_events:update', () => { if (state.route === 'special-events') renderRoute('special-events'); });
  sseSource.addEventListener('tickets:new', (e) => {
    const d = JSON.parse(e.data || '{}');
    toast(`Neues Ticket: ${d.title || ''}`, 'warning', 'Neues Ticket');
    if (state.route === 'tickets') renderRoute('tickets');
    loadOpenTickets();
  });
  sseSource.addEventListener('tickets:update', () => {
    loadOpenTickets();
    if (state.route === 'tickets') renderRoute('tickets');
  });
  sseSource.addEventListener('applications:new', (e) => {
    const d = JSON.parse(e.data || '{}');
    toast(`Neuer Antrag von ${d.applicant || ''}`, 'warning', 'Neuer Antrag');
    loadOpenApplications();
  });
  sseSource.addEventListener('applications:update', () => loadOpenApplications());
  sseSource.addEventListener('users:update', () => { if (state.route === 'admin') renderRoute('admin'); });
  sseSource.addEventListener('roles:update', () => { if (state.route === 'admin') renderRoute('admin'); });
  sseSource.addEventListener('admin:audit', () => { if (state.route === 'admin') renderRoute('admin'); });
  sseSource.addEventListener('user:presence', () => {
    if (state.route === 'dashboard') renderRoute('dashboard');
  });
  sseSource.addEventListener('notifications:new', () => loadNotifications());
  sseSource.addEventListener('chat:update', () => {
    if (state.route === 'team-chat') renderRoute('team-chat');
  });

  sseSource.onerror = () => {
    setSSEStatus('disconnected');
    sseSource.close();
    sseSource = null;
    if (sseRetries < SSE_MAX_RETRIES) {
      const delay = Math.min(1000 * Math.pow(2, sseRetries), 30000);
      sseRetries++;
      setSSEStatus('reconnecting');
      setTimeout(connectSSE, delay);
    }
  };
}

function setSSEStatus(status) {
  state.sseStatus = status;
  const badge = document.getElementById('live-badge');
  const label = document.getElementById('live-label');
  if (!badge) return;
  badge.className = 'live-badge';
  if (status === 'connected') { badge.classList.add('connected'); label.textContent = 'Live verbunden'; }
  else if (status === 'disconnected') { badge.classList.add('disconnected'); label.textContent = 'Offline'; }
  else if (status === 'reconnecting') { label.textContent = 'Verbinde…'; }
  else { label.textContent = 'Verbinde…'; }
}

// ── Router ─────────────────────────────────────────────────────────────────────
const ROUTE_TITLES = {
  dashboard: 'Dashboard', search: 'Suche', tracking: 'Tracking',
  calendar: 'Einsatz-Kalender', 'special-events': 'Sondertermine',
  applications: 'Anträge', tickets: 'Tickets', 'team-chat': 'Team-Chat', minigame: 'Minigame',
  admin: 'Admin Panel', settings: 'Einstellungen',
};

function navigate(route) {
  state.route = route;
  document.getElementById('page-title').textContent = ROUTE_TITLES[route] || route;
  document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
  const activeNav = document.querySelector(`[data-route="${route}"]`);
  if (activeNav) activeNav.classList.add('active');
  history.pushState({ route }, '', '/' + route);
  renderRoute(route);
  closeSidebar();
}
window.navigate = navigate;

function renderRoute(route) {
  const main = document.getElementById('main-content');
  main.innerHTML = '<div class="loading-state"><div class="spinner"></div></div>';
  const renderer = views[route] || views.dashboard;
  renderer(main);
}

// ── Nav event delegation ───────────────────────────────────────────────────────
document.getElementById('sidebar-nav').addEventListener('click', (e) => {
  const item = e.target.closest('[data-route]');
  if (item) navigate(item.dataset.route);
});

// ── Sidebar toggle ─────────────────────────────────────────────────────────────
function toggleSidebar() {
  document.getElementById('sidebar').classList.toggle('open');
  document.getElementById('sidebar-overlay').classList.toggle('hidden');
}
function closeSidebar() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('sidebar-overlay').classList.add('hidden');
}
window.toggleSidebar = toggleSidebar;
window.closeSidebar = closeSidebar;

// ── Global search ──────────────────────────────────────────────────────────────
let searchTimer;
function onGlobalSearch(val) {
  clearTimeout(searchTimer);
  const dd = document.getElementById('search-dropdown');
  if (!val.trim() || val.length < 2) { dd.classList.add('hidden'); return; }
  searchTimer = setTimeout(async () => {
    try {
      const res = await api.get(`/api/admin/search?q=${encodeURIComponent(val)}`);
      renderSearchDropdown(res);
    } catch (_) { dd.classList.add('hidden'); }
  }, 280);
}
window.onGlobalSearch = onGlobalSearch;

function renderSearchDropdown(res) {
  const dd = document.getElementById('search-dropdown');
  let html = '';
  if (res.users?.length) {
    html += `<div class="search-group-title">Nutzer</div>`;
    res.users.forEach(u => { html += `<div class="search-result-item" onclick="navigate('admin');closeSearch()"><div><div class="sri-label">${escHtml(u.name||u.discord_username||'-')}</div><div class="sri-sub">${escHtml(u.rang||'')} · ${escHtml(u.dienstnummer||'')}</div></div></div>`; });
  }
  if (res.tracking?.length) {
    html += `<div class="search-group-title">Tracking</div>`;
    res.tracking.forEach(t => { html += `<div class="search-result-item" onclick="navigate('tracking');closeSearch()"><div><div class="sri-label">${escHtml(t.name)}</div><div class="sri-sub">${escHtml(t.rang||'')} ${escHtml(t.dienstnummer||'')}</div></div></div>`; });
  }
  if (res.tickets?.length) {
    html += `<div class="search-group-title">Tickets</div>`;
    res.tickets.forEach(t => { html += `<div class="search-result-item" onclick="navigate('tickets');closeSearch()"><div><div class="sri-label">${escHtml(t.title)}</div><div class="sri-sub">${escHtml(t.status)}</div></div></div>`; });
  }
  if (res.applications?.length) {
    html += `<div class="search-group-title">Anträge</div>`;
    res.applications.forEach(a => { html += `<div class="search-result-item" onclick="navigate('applications');closeSearch()"><div><div class="sri-label">${escHtml(a.type)}</div><div class="sri-sub">${escHtml(a.applicant_name || 'Unbekannt')} · ${escHtml(a.status || '')}</div></div></div>`; });
  }
  if (res.special_events?.length) {
    html += `<div class="search-group-title">Sondertermine</div>`;
    res.special_events.forEach(s => { html += `<div class="search-result-item" onclick="navigate('special-events');closeSearch()"><div><div class="sri-label">${escHtml(s.title)}</div><div class="sri-sub">${escHtml(s.date || '')} ${escHtml(s.time || '')}</div></div></div>`; });
  }
  if (res.audit_logs?.length) {
    html += `<div class="search-group-title">Audit Logs</div>`;
    res.audit_logs.slice(0, 5).forEach(l => { html += `<div class="search-result-item" onclick="navigate('admin');closeSearch()"><div><div class="sri-label">${escHtml(l.action)}</div><div class="sri-sub">${escHtml(l.actor_name || 'System')} · ${timeAgo(l.created_at)}</div></div></div>`; });
  }
  if (!html) html = `<div style="padding:16px;text-align:center;color:var(--text-faint);font-size:13px">Keine Ergebnisse</div>`;
  dd.innerHTML = html;
  dd.classList.remove('hidden');
}
function closeSearch() { document.getElementById('search-dropdown').classList.add('hidden'); document.getElementById('global-search').value = ''; }
window.closeSearch = closeSearch;
document.addEventListener('click', (e) => { if (!e.target.closest('.search-wrap')) closeSearch(); });

// ── Notifications ─────────────────────────────────────────────────────────────
async function loadNotifications() {
  try {
    state.notifs = await api.get('/api/notifications?limit=20');
    const unread = state.notifs.filter(n => !n.read).length;
    const cnt = document.getElementById('notif-count');
    if (unread > 0) { cnt.textContent = unread > 9 ? '9+' : unread; cnt.style.display = ''; }
    else { cnt.style.display = 'none'; }
  } catch (_) {}
}
function toggleNotifications() {
  const panel = document.getElementById('notif-panel');
  state.notifOpen = !state.notifOpen;
  if (state.notifOpen) { renderNotifPanel(); panel.classList.remove('hidden'); }
  else panel.classList.add('hidden');
}
window.toggleNotifications = toggleNotifications;
document.addEventListener('click', (e) => {
  if (!e.target.closest('#notif-btn') && !e.target.closest('#notif-panel')) {
    document.getElementById('notif-panel')?.classList.add('hidden');
    state.notifOpen = false;
  }
});

function renderNotifPanel() {
  const panel = document.getElementById('notif-panel');
  const typeColors = { success: 'var(--success)', error: 'var(--danger)', warning: 'var(--warning)', info: 'var(--info)' };
  let html = `<div class="notif-header"><h3>Benachrichtigungen</h3><button class="btn btn-sm btn-secondary" onclick="markAllRead()">Alle gelesen</button></div>`;
  if (!state.notifs.length) html += `<div style="padding:24px;text-align:center;color:var(--text-faint);font-size:13px">Keine Benachrichtigungen</div>`;
  else state.notifs.slice(0,15).forEach(n => {
    const dot = n.read ? '' : `<span class="notif-dot" style="background:${typeColors[n.type]||'var(--primary-l)'}"></span>`;
    html += `<div class="notif-item${n.read?'':' unread'}" onclick="readNotif('${n.id}')">
      ${dot}
      <div><div class="notif-title">${escHtml(n.title)}</div>${n.message?`<div class="notif-msg">${escHtml(n.message)}</div>`:''}
      <div class="notif-time">${timeAgo(n.created_at)}</div></div></div>`;
  });
  panel.innerHTML = html;
}
async function markAllRead() {
  await api.post('/api/notifications/read-all');
  state.notifs.forEach(n => n.read = 1);
  document.getElementById('notif-count').style.display = 'none';
  renderNotifPanel();
}
async function readNotif(id) {
  const n = state.notifs.find(x => x.id === id);
  if (n) { n.read = 1; await api.patch(`/api/notifications/${id}/read`, {}); }
  renderNotifPanel();
  loadNotifications();
}
window.markAllRead = markAllRead;
window.readNotif = readNotif;

// ── Dashboard Stats ────────────────────────────────────────────────────────────
async function loadDashboardStats() {
  try {
    const stats = await api.get('/api/tracking/stats');
    state.trackingStats = stats;
    const pf = {
      offen: document.getElementById('pf-offen'),
      teil: document.getElementById('pf-teil'),
      fertig: document.getElementById('pf-fertig'),
      kritisch: document.getElementById('pf-kritisch'),
    };
    if (pf.offen) pf.offen.textContent = stats.offen;
    if (pf.teil) pf.teil.textContent = stats.teilweise;
    if (pf.fertig) pf.fertig.textContent = stats.fertig;
    if (pf.kritisch) pf.kritisch.textContent = stats.kritisch;
  } catch (_) {}
}
async function loadTrackingStats() { return loadDashboardStats(); }
async function loadOpenTickets() {
  try {
    const tickets = await api.get('/api/tickets?status=Offen');
    state.openTickets = tickets.length;
    const el = document.getElementById('nav-tickets-badge');
    if (el) { if (tickets.length > 0) { el.textContent = tickets.length > 9 ? '9+' : tickets.length; el.style.display = ''; } else el.style.display = 'none'; }
  } catch (_) {}
}
async function loadOpenApplications() {
  try {
    const apps = await api.get('/api/applications?status=Offen');
    state.openApplications = apps.length;
  } catch (_) {}
}

// ── Sidebar footer ─────────────────────────────────────────────────────────────
function renderSidebar() {
  const u = state.user;
  if (!u) return;
  const topRole = u.roles?.[0];

  // Stats
  document.getElementById('sidebar-stats').innerHTML = `
    <div class="sidebar-stat"><div class="sidebar-stat-val" id="pf-offen">${state.trackingStats.offen}</div><div class="sidebar-stat-lbl">Offen</div></div>
    <div class="sidebar-stat"><div class="sidebar-stat-val" style="color:var(--danger)" id="pf-kritisch">${state.trackingStats.kritisch}</div><div class="sidebar-stat-lbl">Kritisch</div></div>
    <div class="sidebar-stat"><div class="sidebar-stat-val" style="color:var(--success)" id="pf-fertig">${state.trackingStats.fertig}</div><div class="sidebar-stat-lbl">Fertig</div></div>`;

  // User footer
  const avatarHtml = u.discord_avatar_url
    ? `<img src="${escHtml(u.discord_avatar_url)}" class="user-avatar" alt="Avatar">`
    : `<div class="user-avatar" style="display:flex;align-items:center;justify-content:center;font-weight:800;font-size:14px">${(u.name||'?')[0].toUpperCase()}</div>`;
  document.getElementById('sidebar-footer').innerHTML = `
    <div class="user-footer" onclick="navigate('settings')">
      ${avatarHtml}
      <div class="user-info">
        <div class="user-name">${escHtml(u.name || u.discord_username || 'Unbekannt')}</div>
        <div class="user-role">${topRole ? `<span class="role-dot" style="background:${topRole.color}"></span>${escHtml(topRole.name)}` : escHtml(u.rang || 'Mitglied')}</div>
      </div>
    </div>`;

  // Topbar avatar
  document.getElementById('topbar-avatar').innerHTML = u.discord_avatar_url
    ? `<img src="${escHtml(u.discord_avatar_url)}" alt="Avatar" style="width:100%;height:100%;object-fit:cover">`
    : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-weight:800;background:linear-gradient(135deg,var(--primary),var(--secondary));font-size:15px">${(u.name||'?')[0].toUpperCase()}</div>`;

  // Show admin nav
  const hasAdmin = u.permissions?.includes('admin.panel');
  const adminNav = document.getElementById('nav-admin');
  if (adminNav) adminNav.style.display = hasAdmin ? '' : 'none';

  const minigameNav = document.getElementById('nav-minigame');
  if (minigameNav) {
    const featureEnabled = Number(u.features?.minigame_enabled || 0) === 1;
    minigameNav.style.display = featureEnabled ? '' : 'none';
  }

}

// ── logout ────────────────────────────────────────────────────────────────────
async function logout() {
  try { await api.post('/auth/logout'); } catch (_) {}
  window.location.href = '/';
}
window.logout = logout;

// ── Helpers ───────────────────────────────────────────────────────────────────
function escHtml(str) {
  if (str == null) return '';
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}
function fmtDate(d) { if (!d) return '–'; try { return new Date(d).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }); } catch { return d; } }
function fmtDateTime(d) { if (!d) return '–'; try { return new Date(d).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return d; } }
function timeAgo(d) {
  if (!d) return '';
  const diff = Date.now() - new Date(d).getTime();
  const m = Math.floor(diff / 60000), h = Math.floor(m / 60), dy = Math.floor(h / 24);
  if (dy > 0) return `vor ${dy}d`; if (h > 0) return `vor ${h}h`; if (m > 0) return `vor ${m}m`; return 'gerade eben';
}
function statusBadge(status) {
  const map = {
    'Offen': 'warning', 'In Bearbeitung': 'info', 'Bestanden': 'success', 'Mangelhaft': 'danger',
    'Durchgefallen': 'danger', 'Nachprüfung nötig': 'danger', 'Gelöst': 'success', 'Geschlossen': 'muted',
    'Wartet auf Antwort': 'warning', 'Geplant': 'info', 'Läuft': 'success', 'Abgeschlossen': 'muted',
    'Abgesagt': 'danger', 'Verschoben': 'warning', 'Angenommen': 'success', 'Abgelehnt': 'danger',
    'In Prüfung': 'info', 'Zurückgestellt': 'warning',
  };
  return `<span class="badge badge-${map[status]||'muted'}">${escHtml(status)}</span>`;
}
function priorityBadge(p) {
  const map = { 'Niedrig': 'muted', 'Normal': 'info', 'Hoch': 'warning', 'Kritisch': 'danger' };
  return `<span class="badge badge-${map[p]||'muted'}">${escHtml(p)}</span>`;
}
function hasPerm(p) { return state.user?.permissions?.includes(p); }

function emptyState(icon, title, desc = '', actions = []) {
  return `<div class="empty-state"><div class="empty-state-icon">${icon}</div><h3>${escHtml(title)}</h3>${desc ? `<p>${escHtml(desc)}</p>` : ''}${actions.length ? `<div class="empty-state-actions">${actions.join('')}</div>` : ''}</div>`;
}

function extractCalendarEventId(reason) {
  const m = /^\[Kalender:([a-f0-9-]+)\]/i.exec(reason || '');
  return m ? m[1] : null;
}

window.openCalendarEventContext = (eventId) => {
  if (!eventId) return;
  navigate('calendar');
  setTimeout(() => window.openCalSignupOverview(eventId), 350);
};

window.openApplicantContext = (encodedName) => {
  const name = decodeURIComponent(encodedName || '');
  navigate('search');
  setTimeout(() => {
    const input = document.getElementById('main-search');
    if (!input) return;
    input.value = name;
    if (typeof window.mainSearch === 'function') window.mainSearch(name);
  }, 250);
};

window.openQuickActions = () => {
  openModal(`
    <div class="modal-header"><h3 class="modal-title">Schnellaktionen</h3><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body">
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <button class="btn btn-primary" onclick="closeModal();openTicketCreate()">🎫 Neues Ticket</button>
        <button class="btn btn-secondary" onclick="closeModal();openAppCreate()">📋 Neuer Antrag</button>
        <button class="btn btn-secondary" onclick="closeModal();navigate('calendar');setTimeout(() => openCalCreate(), 250)">📅 Einsatz anfragen</button>
        <button class="btn btn-secondary" onclick="closeModal();navigate('team-chat')">💬 Team-Chat</button>
        <button class="btn btn-secondary" onclick="closeModal();openQuickMessage()">✉ Nachricht (als Ticket)</button>
        <button class="btn btn-secondary" onclick="closeModal();openTrackingCreate()">👤 Tracking-Eintrag</button>
      </div>
      <p style="margin-top:12px;font-size:12px;color:var(--text-faint)">Tipp: Mit <b>N</b> öffnest du diese Schnellaktionen jederzeit.</p>
    </div>
    <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Schließen</button></div>
  `);
};

window.openQuickMessage = () => {
  openModal(`
    <div class="modal-header"><h3 class="modal-title">Kurze Nachricht senden</h3><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body"><form id="quick-message-form">
      <div class="form-group"><label class="form-label">Betreff</label><input name="title" class="form-input" placeholder="z. B. Kurze Team-Info" required></div>
      <div class="form-group"><label class="form-label">Nachricht</label><textarea name="message" class="form-input" rows="5" placeholder="Deine Nachricht" required></textarea></div>
    </form></div>
    <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button><button class="btn btn-primary" onclick="submitQuickMessage()">Senden</button></div>
  `);
};

window.submitQuickMessage = async () => {
  const form = document.getElementById('quick-message-form');
  const d = Object.fromEntries(new FormData(form));
  try {
    await api.post('/api/tickets', {
      title: `Nachricht: ${d.title}`,
      category: 'Sonstiges',
      priority: 'Normal',
      description: d.message,
    });
    closeModal();
    toast('Nachricht als Ticket erstellt');
    navigate('tickets');
  } catch (e) { toast(e.message, 'error'); }
};

window.toggleTrackingCompactMode = () => {
  state.trackingCompact = !state.trackingCompact;
  localStorage.setItem('tracking_compact_mode', state.trackingCompact ? '1' : '0');
  if (state.route === 'tracking') renderRoute('tracking');
};

window.openLinkedContext = (type, id, personName) => {
  if (type === 'calendar' && id) return window.openCalendarEventContext(id);
  if (type === 'application' && id) return window.viewApp(id);
  if (type === 'ticket' && id) return window.viewTicket(id);
  if (type === 'tracking' && id) return window.openTrackingEdit(id);
  if (personName) return window.openApplicantContext(encodeURIComponent(personName));
  toast('Kein Kontext verknüpft', 'warning');
};

const ONBOARDING_RANG_OPTIONS = ['Auf Probe', 'Ausbilder', 'Senior', 'Stv. Leitung', 'Leitung', 'Reserve', 'Techniker'];

function openFirstLoginOnboarding() {
  state.forceOnboarding = true;
  const u = state.user || {};
  openModal(`
    <div class="modal-header"><h3 class="modal-title">Erstregistrierung abschließen</h3></div>
    <div class="modal-body">
      <p style="font-size:13px;color:var(--text-muted);margin-bottom:14px">Bitte fülle dein Profil einmalig aus, damit du alle Funktionen nutzen kannst.</p>
      <form id="onboarding-form">
        <div class="form-row">
          <div class="form-group"><label class="form-label">Name *</label><input name="vorname" class="form-input" value="${escHtml(u.vorname || '')}" required></div>
          <div class="form-group"><label class="form-label">Nachname *</label><input name="nachname" class="form-input" value="${escHtml(u.nachname || '')}" required></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label class="form-label">DN *</label><input name="dienstnummer" class="form-input" value="${escHtml(u.dienstnummer || '')}" required></div>
          <div class="form-group"><label class="form-label">Rang (Auswahl) *</label><select name="onboarding_role" class="form-input" required>${ONBOARDING_RANG_OPTIONS.map(r => `<option value="${r}"${u.onboarding_role===r?' selected':''}>${r}</option>`).join('')}</select></div>
        </div>
        <div class="form-row">
          <div class="form-group"><label class="form-label">Telefonnummer *</label><input name="telefon" class="form-input" value="${escHtml(u.telefon || '')}" required></div>
          <div class="form-group"><label class="form-label">Rang (Profiltext) *</label><input name="rang" class="form-input" value="${escHtml(u.rang || '')}" required></div>
        </div>
        <div class="form-group"><label class="form-label">Kurze Beschreibung *</label><textarea name="kurzbeschreibung" class="form-input" rows="4" required>${escHtml(u.kurzbeschreibung || '')}</textarea></div>
      </form>
    </div>
    <div class="modal-footer"><button class="btn btn-primary" onclick="submitFirstLoginOnboarding()">Registrierung speichern</button></div>
  `, true);
}

window.submitFirstLoginOnboarding = async () => {
  const form = document.getElementById('onboarding-form');
  const d = Object.fromEntries(new FormData(form));
  if (!d.vorname || !d.nachname || !d.dienstnummer || !d.telefon || !d.kurzbeschreibung || !d.onboarding_role || !d.rang) {
    return toast('Bitte alle Pflichtfelder ausfüllen', 'warning');
  }
  d.name = `${d.vorname} ${d.nachname}`.trim();
  d.complete_onboarding = true;
  try {
    const r = await api.patch('/api/me', d);
    state.user = { ...state.user, ...(r.user || {}), onboarding_completed: 1, name: d.name, rang: d.rang };
    state.forceOnboarding = false;
    closeModal();
    renderSidebar();
    if (state.route === 'settings') renderRoute('settings');
    toast('Registrierung abgeschlossen');
  } catch (e) { toast(e.message, 'error'); }
};

let gotoPrefix = false;
let gotoTimer = null;
document.addEventListener('keydown', (e) => {
  const t = e.target;
  const isTyping = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  if (isTyping) return;

  if (e.key === '/') {
    e.preventDefault();
    document.getElementById('global-search')?.focus();
    return;
  }
  if (e.key.toLowerCase() === 'n') {
    e.preventDefault();
    window.openQuickActions();
    return;
  }
  if (gotoPrefix) {
    const key = e.key.toLowerCase();
    const map = { d: 'dashboard', s: 'search', r: 'tracking', c: 'calendar', a: 'applications', t: 'tickets', h: 'team-chat' };
    if (map[key]) {
      e.preventDefault();
      navigate(map[key]);
    }
    gotoPrefix = false;
    clearTimeout(gotoTimer);
    return;
  }
  if (e.key.toLowerCase() === 'g') {
    gotoPrefix = true;
    clearTimeout(gotoTimer);
    gotoTimer = setTimeout(() => { gotoPrefix = false; }, 900);
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
// Views
// ═══════════════════════════════════════════════════════════════════════════════
const views = {};

// ── Dashboard ─────────────────────────────────────────────────────────────────
views.dashboard = async (main) => {
  try {
    const [trackStats, upcomingCal, openTickets, openApps] = await Promise.all([
      api.get('/api/tracking/stats').catch(() => ({ offen: 0, teilweise: 0, fertig: 0, kritisch: 0 })),
      api.get('/api/calendar?from=' + new Date().toISOString() + '&status=Geplant').catch(() => []),
      api.get('/api/tickets?status=Offen').catch(() => []),
      api.get('/api/applications?status=Offen').catch(() => []),
    ]);
    state.trackingStats = trackStats;

    const u = state.user;
    const greeting = new Date().getHours() < 12 ? 'Guten Morgen' : new Date().getHours() < 18 ? 'Guten Tag' : 'Guten Abend';
    const roleName = (u.roles && u.roles[0] && u.roles[0].name) || u.rang || 'Mitglied';
    const startHint = hasPerm('admin.panel')
      ? 'Heute im Fokus: Team-Status, offene Anträge und Ticket-Backlog.'
      : 'Heute im Fokus: Einsätze, Anträge und persönliche Aufgaben.';

    main.innerHTML = `
      <div style="margin-bottom:24px;display:flex;align-items:center;gap:14px">
        ${u.discord_avatar_url ? `<img src="${escHtml(u.discord_avatar_url)}" style="width:52px;height:52px;border-radius:50%;border:2px solid var(--border-s)">` : ''}
        <div>
          <h1 style="font-size:1.5rem;font-weight:800">${greeting}, ${escHtml(u.name || u.discord_username || 'Nutzer')} 👋</h1>
          <p style="color:var(--text-muted);font-size:14px">${escHtml(startHint)}</p>
          <p style="color:var(--text-faint);font-size:12px;margin-top:2px">Rolle: ${escHtml(roleName)} · Shortcuts: <b>/</b> Suche, <b>N</b> Schnellaktionen, <b>G</b> + <b>D/S/R/C/A/T/H</b> Navigation</p>
        </div>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px">
        <button class="btn btn-primary btn-sm" onclick="openQuickActions()">+ Schnellaktion</button>
        <button class="btn btn-secondary btn-sm" onclick="navigate('calendar')">Einsatz anfragen</button>
        <button class="btn btn-secondary btn-sm" onclick="openTicketCreate()">Ticket erstellen</button>
        <button class="btn btn-secondary btn-sm" onclick="openAppCreate()">Antrag stellen</button>
        <button class="btn btn-secondary btn-sm" onclick="navigate('team-chat')">Nachricht</button>
      </div>

      <div class="pf-grid" style="margin-bottom:24px">
        <div class="pf-card pf-card-offen" onclick="navigate('tracking')" style="cursor:pointer">
          <div class="pf-card-val" id="pf-offen">${trackStats.offen}</div>
          <div class="pf-card-lbl">PF Offen</div>
        </div>
        <div class="pf-card pf-card-teil" onclick="navigate('tracking')" style="cursor:pointer">
          <div class="pf-card-val" id="pf-teil">${trackStats.teilweise}</div>
          <div class="pf-card-lbl">PF Teilweise</div>
        </div>
        <div class="pf-card pf-card-fertig" onclick="navigate('tracking')" style="cursor:pointer">
          <div class="pf-card-val" id="pf-fertig">${trackStats.fertig}</div>
          <div class="pf-card-lbl">PF Fertig</div>
        </div>
        <div class="pf-card pf-card-kritisch" onclick="navigate('tracking')" style="cursor:pointer">
          <div class="pf-card-val" id="pf-kritisch">${trackStats.kritisch}</div>
          <div class="pf-card-lbl">PF Kritisch</div>
        </div>
      </div>

      <div class="stat-grid">
        <div class="stat-card" style="--card-accent:var(--danger);cursor:pointer" onclick="navigate('tickets')">
          <div class="stat-card-icon">🎫</div>
          <div class="stat-card-val">${openTickets.length}</div>
          <div class="stat-card-lbl">Offene Tickets</div>
        </div>
        <div class="stat-card" style="--card-accent:var(--warning);cursor:pointer" onclick="navigate('applications')">
          <div class="stat-card-icon">📋</div>
          <div class="stat-card-val">${openApps.length}</div>
          <div class="stat-card-lbl">Offene Anträge</div>
        </div>
        <div class="stat-card" style="--card-accent:var(--secondary);cursor:pointer" onclick="navigate('calendar')">
          <div class="stat-card-icon">📅</div>
          <div class="stat-card-val">${upcomingCal.length}</div>
          <div class="stat-card-lbl">Kommende Einsätze</div>
        </div>
        <div class="stat-card" style="--card-accent:var(--success)">
          <div class="stat-card-icon">👥</div>
          <div class="stat-card-val">${trackStats.total || 0}</div>
          <div class="stat-card-lbl">Personen im Tracking</div>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-top:24px">
        <div>
          <div class="section-header"><div class="section-title">Nächste Einsätze</div><button class="btn btn-sm btn-secondary" onclick="navigate('calendar')">Alle</button></div>
          ${upcomingCal.length === 0 ? emptyState('📅', 'Keine Termine', 'Lege deinen ersten Einsatz an oder fordere einen Einsatz an.', [
            hasPerm('calendar.create') ? '<button class="btn btn-sm btn-primary" onclick="openCalCreate()">+ Termin erstellen</button>' : '',
            '<button class="btn btn-sm btn-secondary" onclick="navigate(\'calendar\')">Kalender öffnen</button>'
          ].filter(Boolean)) :
            `<div style="display:flex;flex-direction:column;gap:8px">${upcomingCal.slice(0,5).map(e => `
              <div class="glass" style="padding:12px 14px;border-radius:var(--radius);cursor:pointer" onclick="openCalendarEventContext('${e.id}')">
                <div style="font-weight:600;font-size:13px">${escHtml(e.title)}</div>
                <div style="font-size:12px;color:var(--text-muted);margin-top:3px">${fmtDateTime(e.start_time)} · ${statusBadge(e.status)}</div>
              </div>`).join('')}</div>`}
        </div>
        <div>
          <div class="section-header"><div class="section-title">Offene Tickets</div><button class="btn btn-sm btn-secondary" onclick="navigate('tickets')">Alle</button></div>
          ${openTickets.length === 0 ? emptyState('🎫', 'Keine offenen Tickets', 'Alles erledigt. Du kannst direkt ein neues Ticket erstellen.', [
            '<button class="btn btn-sm btn-primary" onclick="openTicketCreate()">+ Ticket erstellen</button>'
          ]) :
            `<div style="display:flex;flex-direction:column;gap:8px">${openTickets.slice(0,5).map(t => `
              <div class="glass" style="padding:12px 14px;border-radius:var(--radius);cursor:pointer" onclick="viewTicket('${t.id}')">
                <div style="font-weight:600;font-size:13px">${escHtml(t.title)}</div>
                <div style="font-size:12px;color:var(--text-muted);margin-top:3px">${escHtml(t.category)} · ${priorityBadge(t.priority)}</div>
              </div>`).join('')}</div>`}
        </div>
      </div>`;
  } catch (e) {
    main.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⚠</div><h3>Fehler beim Laden</h3><p>${escHtml(e.message)}</p></div>`;
  }
};

// ── Search ────────────────────────────────────────────────────────────────────
views.search = async (main) => {
  main.innerHTML = `
    <div style="max-width:700px;margin:0 auto">
      <div class="form-group" style="margin-bottom:20px">
        <div class="search-wrap">
          <span class="search-icon">⌕</span>
          <input type="text" id="main-search" class="search-input" style="height:48px;font-size:16px;padding-left:44px" placeholder="Namen, Dienstnummer, Discord-ID, Ticket, Termin…" oninput="mainSearch(this.value)">
        </div>
      </div>
      <div id="main-search-results"></div>
    </div>`;
  window.mainSearch = async (q) => {
    const res = document.getElementById('main-search-results');
    if (!q.trim() || q.length < 2) { res.innerHTML = ''; return; }
    try {
      const data = await api.get(`/api/admin/search?q=${encodeURIComponent(q)}`);
      let html = '';
      const renderSection = (title, items, renderFn) => {
        if (!items?.length) return '';
        return `<div class="section-header" style="margin-top:20px"><div class="section-title">${title} <span>${items.length}</span></div></div>
          <div style="display:flex;flex-direction:column;gap:6px">${items.map(renderFn).join('')}</div>`;
      };
      html += renderSection('Nutzer', data.users, u => `<div class="glass" style="padding:12px 14px;border-radius:var(--radius);cursor:pointer" onclick="navigate('admin')"><b>${escHtml(u.name||u.discord_username)}</b> <span class="badge badge-muted" style="margin-left:8px">${escHtml(u.rang)}</span><div style="font-size:12px;color:var(--text-muted);margin-top:2px">Dienstnummer: ${escHtml(u.dienstnummer||'–')}</div></div>`);
      html += renderSection('Tracking', data.tracking, t => `<div class="glass" style="padding:12px 14px;border-radius:var(--radius);cursor:pointer" onclick="navigate('tracking')"><b>${escHtml(t.name)}</b><div style="font-size:12px;color:var(--text-muted);margin-top:2px">${escHtml(t.rang||'')} · ${escHtml(t.dienstnummer||'')}</div></div>`);
      html += renderSection('Tickets', data.tickets, t => `<div class="glass" style="padding:12px 14px;border-radius:var(--radius);cursor:pointer" onclick="navigate('tickets')"><b>${escHtml(t.title)}</b> ${statusBadge(t.status)} ${priorityBadge(t.priority)}</div>`);
      html += renderSection('Kalender', data.calendar, e => `<div class="glass" style="padding:12px 14px;border-radius:var(--radius);cursor:pointer" onclick="navigate('calendar')"><b>${escHtml(e.title)}</b> ${statusBadge(e.status)}<div style="font-size:12px;color:var(--text-muted);margin-top:2px">${fmtDate(e.start_time)}</div></div>`);
      if (!html) html = `<div class="empty-state"><div class="empty-state-icon">🔍</div><h3>Keine Ergebnisse für „${escHtml(q)}"</h3></div>`;
      res.innerHTML = html;
    } catch (_) {}
  };
};

// ── Tracking ──────────────────────────────────────────────────────────────────
views.tracking = async (main) => {
  try {
    const entries = await api.get('/api/tracking');
    const canEdit = hasPerm('tracking.edit');
    const canDel = hasPerm('tracking.delete');
    const kritischStatuses = ['Mangelhaft', 'Durchgefallen', 'Nachprüfung nötig'];

    main.innerHTML = `
      <div class="section-header">
        <div class="section-title">Tracking <span>${entries.length} Personen</span></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-secondary btn-sm" onclick="toggleTrackingCompactMode()">${state.trackingCompact ? 'Normalansicht' : 'Old familiar mode'}</button>
          ${canEdit ? `<button class="btn btn-primary" onclick="openTrackingCreate()">+ Person hinzufügen</button>` : ''}
        </div>
      </div>
      <div class="filters">
        <input type="text" class="form-input filter-input" placeholder="Suche…" id="tr-q" oninput="filterTracking()">
        <select class="form-input filter-select" id="tr-filter" onchange="filterTracking()">
          <option value="">Alle</option>
          <option value="kritisch">Nur kritisch</option>
          <option value="Offen">A1 Offen</option>
          <option value="Bestanden">A1 Bestanden</option>
        </select>
      </div>
      <div class="table-wrap${state.trackingCompact ? ' tracking-compact-mode' : ''}">
        <table id="tracking-table">
          <thead><tr>
            <th>Name</th><th>Dienst-Nr.</th><th>Rolle</th><th>A1</th><th>A2</th><th>A3</th><th>Einw.</th><th>Status</th><th>Aktualisiert</th><th>Inline</th><th>Aktionen</th>
          </tr></thead>
          <tbody id="tracking-tbody">
            ${entries.map(e => renderTrackingRow(e, canEdit, canDel, kritischStatuses)).join('')}
          </tbody>
        </table>
      </div>`;

    window._trackingEntries = entries;
    window.filterTracking = () => {
      const q = document.getElementById('tr-q').value.toLowerCase();
      const f = document.getElementById('tr-filter').value;
      const filtered = entries.filter(e => {
        if (q && !`${e.name}${e.dienstnummer}${e.rolle}`.toLowerCase().includes(q)) return false;
        if (f === 'kritisch' && !e.kritisch) return false;
        if (f === 'Offen' && e.a1_status !== 'Offen') return false;
        if (f === 'Bestanden' && e.a1_status !== 'Bestanden') return false;
        return true;
      });
      document.getElementById('tracking-tbody').innerHTML = filtered.map(e => renderTrackingRow(e, canEdit, canDel, kritischStatuses)).join('');
    };
  } catch (e) { main.innerHTML = errView(e); }
};

function renderTrackingRow(e, canEdit, canDel, kritischStatuses) {
  const isK = e.kritisch || kritischStatuses.some(s => [e.a1_status, e.a2_status, e.a3_status].includes(s));
  const sColor = { 'Bestanden': 'var(--success)', 'Offen': 'var(--text-faint)', 'In Bearbeitung': 'var(--info)', 'Mangelhaft': 'var(--danger)', 'Durchgefallen': 'var(--danger)', 'Nachprüfung nötig': 'var(--warning)' };
  const dot = (s) => `<span style="color:${sColor[s]||'var(--text-faint)'}">●</span> ${escHtml(s)}`;
  return `<tr class="${isK ? 'tracking-kritisch' : ''}">
    <td><b>${escHtml(e.name)}</b>${isK ? ' <span class="badge badge-danger">⚠</span>':''}</td>
    <td>${escHtml(e.dienstnummer||'–')}</td>
    <td>${escHtml(e.rolle||'–')}</td>
    <td><span style="font-size:12px">${dot(e.a1_status)}</span></td>
    <td><span style="font-size:12px">${dot(e.a2_status)}</span></td>
    <td><span style="font-size:12px">${dot(e.a3_status)}</span></td>
    <td><span style="font-size:12px">${dot(e.einweisung)}</span></td>
    <td>${e.kuendigung ? `<span class="badge badge-danger">Kündigung</span>` : statusBadge(e.uebernahmepruefung)}</td>
    <td style="font-size:12px;color:var(--text-faint)">${timeAgo(e.updated_at)}</td>
    <td>
      <div style="display:flex;gap:4px;flex-wrap:wrap">
        ${canEdit ? `<button class="btn btn-sm btn-success" onclick="quickSetTrackingStatus('${e.id}','a1_status','Bestanden')">A1✓</button>` : ''}
        ${canEdit ? `<button class="btn btn-sm btn-success" onclick="quickSetTrackingStatus('${e.id}','a2_status','Bestanden')">A2✓</button>` : ''}
        ${canEdit ? `<button class="btn btn-sm btn-success" onclick="quickSetTrackingStatus('${e.id}','a3_status','Bestanden')">A3✓</button>` : ''}
        ${canEdit ? `<button class="btn btn-sm btn-secondary" onclick="quickSetTrackingStatus('${e.id}','einweisung','Bestanden')">Einw✓</button>` : ''}
        ${canEdit ? `<button class="btn btn-sm ${isK ? 'btn-warning' : 'btn-danger'}" onclick="quickToggleTrackingCritical('${e.id}',${Number(e.kritisch||0)})">${isK ? 'Entschärfen' : 'Kritisch'}</button>` : ''}
      </div>
    </td>
    <td>
      <div style="display:flex;gap:6px">
        <button class="btn btn-sm btn-secondary" onclick="openApplicantContext('${encodeURIComponent(e.name || '')}')">Anträge</button>
        <button class="btn btn-sm btn-secondary" onclick="navigate('calendar')">Kalender</button>
        ${canEdit ? `<button class="btn btn-sm btn-secondary" onclick="openTrackingEdit('${e.id}')">Bearbeiten</button>` : ''}
        ${canDel ? `<button class="btn btn-sm btn-danger" onclick="deleteTracking('${e.id}','${escHtml(e.name)}')">Löschen</button>` : ''}
      </div>
    </td>
  </tr>`;
}

window.quickSetTrackingStatus = async (id, field, value) => {
  try {
    await api.patch(`/api/tracking/${id}`, { [field]: value });
    if (state.route === 'tracking') renderRoute('tracking');
  } catch (e) { toast(e.message, 'error'); }
};

window.quickToggleTrackingCritical = async (id, current) => {
  try {
    await api.patch(`/api/tracking/${id}`, { kritisch: current ? 0 : 1 });
    if (state.route === 'tracking') renderRoute('tracking');
  } catch (e) { toast(e.message, 'error'); }
};

const STATUSES = ['Offen','In Bearbeitung','Bestanden','Mangelhaft','Durchgefallen','Nachprüfung nötig'];
function trackingFormFields(e = {}) {
  const sf = (name, label, val) => `
    <div class="form-group">
      <label class="form-label">${label}</label>
      <select name="${name}" class="form-input">
        ${STATUSES.map(s => `<option value="${s}"${(val||'Offen')===s?' selected':''}>${s}</option>`).join('')}
      </select>
    </div>`;
  return `
    <div class="form-row">
      <div class="form-group"><label class="form-label">Name *</label><input name="name" class="form-input" value="${escHtml(e.name||'')}" required></div>
      <div class="form-group"><label class="form-label">Dienstnummer</label><input name="dienstnummer" class="form-input" value="${escHtml(e.dienstnummer||'')}"></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Rang</label><input name="rang" class="form-input" value="${escHtml(e.rang||'')}"></div>
      <div class="form-group"><label class="form-label">Rolle</label><input name="rolle" class="form-input" value="${escHtml(e.rolle||'')}"></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Discord ID</label><input name="discord_id" class="form-input" value="${escHtml(e.discord_id||'')}"></div>
      <div class="form-group"><label class="form-label">Telefon</label><input name="telefon" class="form-input" value="${escHtml(e.telefon||'')}"></div>
    </div>
    <div class="form-row">${sf('a1_status','A1 Status',e.a1_status)}${sf('a2_status','A2 Status',e.a2_status)}</div>
    <div class="form-row">${sf('a3_status','A3 Status',e.a3_status)}${sf('einweisung','Einweisung',e.einweisung)}</div>
    <div class="form-row">${sf('beobachtung','Beobachtung',e.beobachtung)}${sf('uebernahmepruefung','Übernahmeprüfung',e.uebernahmepruefung)}</div>
    <div class="form-group"><label class="form-label">Kommentar</label><textarea name="kommentar" class="form-input">${escHtml(e.kommentar||'')}</textarea></div>
    <div style="display:flex;gap:16px">
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" name="kritisch" ${e.kritisch?'checked':''}><span style="font-size:13px">Als kritisch markieren</span></label>
      <label style="display:flex;align-items:center;gap:8px;cursor:pointer"><input type="checkbox" name="kuendigung" ${e.kuendigung?'checked':''}><span style="font-size:13px">Kündigung</span></label>
    </div>`;
}

window.openTrackingCreate = () => {
  openModal(`
    <div class="modal-header"><h3 class="modal-title">Person hinzufügen</h3><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body"><form id="tracking-form">${trackingFormFields()}</form></div>
    <div class="modal-footer">
      <button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button>
      <button class="btn btn-primary" onclick="submitTrackingCreate()">Speichern</button>
    </div>`);
};
window.submitTrackingCreate = async () => {
  const form = document.getElementById('tracking-form');
  const data = Object.fromEntries(new FormData(form));
  data.kritisch = form.querySelector('[name=kritisch]')?.checked ? 1 : 0;
  data.kuendigung = form.querySelector('[name=kuendigung]')?.checked ? 1 : 0;
  try { await api.post('/api/tracking', data); closeModal(); toast('Person hinzugefügt'); renderRoute('tracking'); } catch(e) { toast(e.message,'error'); }
};
window.openTrackingEdit = async (id) => {
  const e = await api.get(`/api/tracking/${id}`).catch(() => null);
  if (!e) return toast('Nicht gefunden','error');
  openModal(`
    <div class="modal-header"><h3 class="modal-title">Tracking bearbeiten</h3><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body"><form id="tracking-form">${trackingFormFields(e)}</form></div>
    <div class="modal-footer">
      <button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button>
      <button class="btn btn-primary" onclick="submitTrackingEdit('${id}')">Speichern</button>
    </div>`);
};
window.submitTrackingEdit = async (id) => {
  const form = document.getElementById('tracking-form');
  const data = Object.fromEntries(new FormData(form));
  data.kritisch = form.querySelector('[name=kritisch]')?.checked ? 1 : 0;
  data.kuendigung = form.querySelector('[name=kuendigung]')?.checked ? 1 : 0;
  try { await api.patch(`/api/tracking/${id}`, data); closeModal(); toast('Gespeichert'); renderRoute('tracking'); } catch(e) { toast(e.message,'error'); }
};
window.deleteTracking = (id, name) => confirm(`"${name}" wirklich löschen?`, async () => {
  try { await api.del(`/api/tracking/${id}`); toast('Gelöscht'); renderRoute('tracking'); } catch(e) { toast(e.message,'error'); }
});

// ── Calendar ──────────────────────────────────────────────────────────────────
views.calendar = async (main) => {
  const calState = { view: 'list', year: new Date().getFullYear(), month: new Date().getMonth() };
  const canCreate = hasPerm('calendar.create');

  const render = async () => {
    const from = new Date(calState.year, calState.month, 1).toISOString();
    const to   = new Date(calState.year, calState.month + 1, 0, 23, 59).toISOString();
    let events = [];
    try { events = await api.get(`/api/calendar?from=${from}&to=${to}`); } catch {}

    const monthNames = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
    const typeColors = { 'Prüfung':'pruefung','Nachprüfung':'pruefung','Ausbildung A1':'ausbildung','Ausbildung A2':'ausbildung','Ausbildung A3':'ausbildung','Team-Besprechung':'besprechung' };

    main.innerHTML = `
      <div class="section-header">
        <div class="section-title">Einsatz-Kalender</div>
        <div style="display:flex;gap:8px">
          <button class="btn btn-sm btn-secondary" onclick="calView('list')">Liste</button>
          <button class="btn btn-sm btn-secondary" onclick="calView('month')">Monat</button>
          ${canCreate ? `<button class="btn btn-primary btn-sm" onclick="openCalCreate()">+ Termin</button>` : ''}
        </div>
      </div>
      <div class="filters">
        <div class="cal-nav">
          <button class="btn btn-sm btn-secondary" onclick="calNav(-1)">‹</button>
          <span style="font-weight:600;font-size:14px;min-width:160px;text-align:center">${monthNames[calState.month]} ${calState.year}</span>
          <button class="btn btn-sm btn-secondary" onclick="calNav(1)">›</button>
        </div>
      </div>
      <div id="cal-body">
        ${calState.view === 'list' ? renderCalList(events) : renderCalMonth(events, calState.year, calState.month, typeColors)}
      </div>`;

    window.calNav = (dir) => { calState.month += dir; if (calState.month < 0) { calState.month = 11; calState.year--; } if (calState.month > 11) { calState.month = 0; calState.year++; } render(); };
    window.calView = (v) => { calState.view = v; render(); };
  };
  await render();
};

function renderCalList(events) {
  if (!events.length) return emptyState('📅', 'Keine Termine', 'Starte mit einem neuen Termin oder wechsle auf Sondertermine.', [
    hasPerm('calendar.create') ? '<button class="btn btn-sm btn-primary" onclick="openCalCreate()">+ Termin erstellen</button>' : '',
    '<button class="btn btn-sm btn-secondary" onclick="navigate(\'special-events\')">Sondertermine</button>'
  ].filter(Boolean));
  return `<div style="display:flex;flex-direction:column;gap:10px">${events.map(e => `
    <div class="glass" style="padding:16px;border-radius:var(--radius-lg);display:flex;align-items:center;gap:14px">
      <div style="text-align:center;min-width:50px">
        <div style="font-size:22px;font-weight:800;color:var(--primary-l)">${new Date(e.start_time).getDate()}</div>
        <div style="font-size:11px;color:var(--text-faint);text-transform:uppercase">${['Jan','Feb','Mär','Apr','Mai','Jun','Jul','Aug','Sep','Okt','Nov','Dez'][new Date(e.start_time).getMonth()]}</div>
      </div>
      <div style="flex:1">
        <div style="font-weight:600">${escHtml(e.title)}</div>
        <div style="font-size:12px;color:var(--text-muted);margin-top:2px">${escHtml(e.type)} · ${fmtDateTime(e.start_time)} – ${fmtDateTime(e.end_time)}</div>
        <div style="font-size:12px;color:var(--text-faint);margin-top:3px">Teilnehmer: ${(e.participants||[]).length}${e.max_participants ? ` / ${e.max_participants}` : ''}${(e.required_roles||[]).length ? ` · Benötigt: ${(e.required_roles||[]).map(escHtml).join(', ')}` : ''}</div>
      </div>
      ${statusBadge(e.status)}
      <button class="btn btn-sm btn-secondary" onclick="openCalSignupOverview('${e.id}')">Anfragen</button>
      ${hasPerm('applications.create') ? `<button class="btn btn-sm btn-primary" onclick="openCalBookingRequest('${e.id}')">Einsatz anfragen</button>` : ''}
      ${hasPerm('calendar.edit') ? `<button class="btn btn-sm btn-secondary" onclick="openCalEdit('${e.id}')">✎</button>` : ''}
      ${hasPerm('calendar.delete') ? `<button class="btn btn-sm btn-danger" onclick="deleteCal('${e.id}')">🗑</button>` : ''}
    </div>`).join('')}</div>`;
}

function renderCalMonth(events, year, month, typeColors) {
  const days = ['Mo','Di','Mi','Do','Fr','Sa','So'];
  const firstDay = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const offset = (firstDay === 0 ? 6 : firstDay - 1);
  let html = `<div class="cal-grid">${days.map(d => `<div class="cal-day-header">${d}</div>`).join('')}`;
  for (let i = 0; i < offset; i++) html += `<div class="cal-day other-month"></div>`;
  for (let d = 1; d <= daysInMonth; d++) {
    const isToday = new Date().getDate() === d && new Date().getMonth() === month && new Date().getFullYear() === year;
    const dayEvts = events.filter(e => new Date(e.start_time).getDate() === d);
    html += `<div class="cal-day${isToday ? ' today' : ''}">
      <div class="cal-day-num">${d}</div>
      ${dayEvts.map(e => `<div class="cal-event type-${typeColors[e.type]||'default'}" title="${escHtml(e.title)}">${escHtml(e.title)}</div>`).join('')}
    </div>`;
  }
  html += `</div>`;
  return html;
}

const EINSATZ_TYPES = ['Ausbildung A1','Ausbildung A2','Ausbildung A3','Prüfung','Nachprüfung','Einweisung','Sonderausbildung','Team-Besprechung','Reserve-Dienst','Interne Kontrolle'];
function calFormFields(e = {}) {
  const reqRoles = Array.isArray(e.required_roles) ? e.required_roles.join(', ') : '';
  return `
    <div class="form-group"><label class="form-label">Titel *</label><input name="title" class="form-input" value="${escHtml(e.title||'')}" required></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Typ *</label><select name="type" class="form-input">${EINSATZ_TYPES.map(t=>`<option value="${t}"${e.type===t?' selected':''}>${t}</option>`).join('')}</select></div>
      <div class="form-group"><label class="form-label">Status</label><select name="status" class="form-input">${['Geplant','Läuft','Abgeschlossen','Abgesagt','Verschoben'].map(s=>`<option value="${s}"${(e.status||'Geplant')===s?' selected':''}>${s}</option>`).join('')}</select></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Start *</label><input type="datetime-local" name="start_time" class="form-input" value="${e.start_time?e.start_time.slice(0,16):''}" required></div>
      <div class="form-group"><label class="form-label">Ende *</label><input type="datetime-local" name="end_time" class="form-input" value="${e.end_time?e.end_time.slice(0,16):''}" required></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Max. Teilnehmer (0 = unbegrenzt)</label><input type="number" min="0" name="max_participants" class="form-input" value="${Number(e.max_participants||0)}"></div>
      <div class="form-group"><label class="form-label">Benötigte Rollen (CSV)</label><input name="required_roles_csv" class="form-input" value="${escHtml(reqRoles)}" placeholder="Ausbilder, Senior Ausbilder"></div>
    </div>
    <div class="form-group"><label class="form-label">Beschreibung</label><textarea name="description" class="form-input">${escHtml(e.description||'')}</textarea></div>`;
}

window.openCalCreate = () => openModal(`
  <div class="modal-header"><h3 class="modal-title">Termin erstellen</h3><button class="modal-close" onclick="closeModal()">×</button></div>
  <div class="modal-body"><form id="cal-form">${calFormFields()}</form></div>
  <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button><button class="btn btn-primary" onclick="submitCalCreate()">Speichern</button></div>`);
window.submitCalCreate = async () => {
  const d = Object.fromEntries(new FormData(document.getElementById('cal-form')));
  d.required_roles = (d.required_roles_csv || '').split(',').map(s => s.trim()).filter(Boolean);
  delete d.required_roles_csv;
  try { await api.post('/api/calendar', d); closeModal(); toast('Termin erstellt'); renderRoute('calendar'); } catch(e) { toast(e.message,'error'); }
};
window.openCalEdit = async (id) => {
  const e = await api.get(`/api/calendar/${id}`).catch(() => null);
  if (!e) return toast('Nicht gefunden','error');
  openModal(`
    <div class="modal-header"><h3 class="modal-title">Termin bearbeiten</h3><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body"><form id="cal-form">${calFormFields(e)}</form></div>
    <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button><button class="btn btn-primary" onclick="submitCalEdit('${id}')">Speichern</button></div>`);
};
window.submitCalEdit = async (id) => {
  const d = Object.fromEntries(new FormData(document.getElementById('cal-form')));
  d.required_roles = (d.required_roles_csv || '').split(',').map(s => s.trim()).filter(Boolean);
  delete d.required_roles_csv;
  try { await api.patch(`/api/calendar/${id}`, d); closeModal(); toast('Gespeichert'); renderRoute('calendar'); } catch(e) { toast(e.message,'error'); }
};
window.deleteCal = (id) => confirm('Termin wirklich löschen?', async () => {
  try { await api.del(`/api/calendar/${id}`); toast('Gelöscht'); renderRoute('calendar'); } catch(e) { toast(e.message,'error'); }
});

window.openCalBookingRequest = async (id) => {
  const ev = await api.get(`/api/calendar/${id}`).catch(() => null);
  if (!ev) return toast('Termin nicht gefunden', 'error');
  openModal(`
    <div class="modal-header"><h3 class="modal-title">Einsatz anfragen: ${escHtml(ev.title)}</h3><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body"><form id="cal-booking-form">
      <div class="form-group"><label class="form-label">Gewünschte Rolle</label><input class="form-input" name="requested_role" placeholder="z. B. Ausbilder"></div>
      <div class="form-group"><label class="form-label">Kommentar</label><textarea class="form-input" name="comment" rows="4" placeholder="Verfügbarkeit / Hinweis"></textarea></div>
    </form></div>
    <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button><button class="btn btn-primary" onclick="submitCalBookingRequest('${id}')">Anfrage senden</button></div>
  `);
};

window.submitCalBookingRequest = async (id) => {
  const d = Object.fromEntries(new FormData(document.getElementById('cal-booking-form')));
  try {
    await api.post(`/api/calendar/${id}/booking-request`, d);
    closeModal();
    toast('Einsatzanfrage gesendet');
    renderRoute('calendar');
  } catch (e) { toast(e.message, 'error'); }
};

window.openCalSignupOverview = async (id) => {
  const o = await api.get(`/api/calendar/${id}/signup-overview`).catch(() => null);
  if (!o) return toast('Übersicht konnte nicht geladen werden', 'error');
  const reqs = o.requests || [];
  const canManage = hasPerm('calendar.edit');
  openModal(`
    <div class="modal-header"><h3 class="modal-title">EventSignupOverview: ${escHtml(o.event.title)}</h3><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body">
      <div class="detail-grid" style="margin-bottom:14px">
        <div class="detail-item"><label>Teilnehmer</label><span>${o.stats.participant_count}${o.stats.max_participants ? ` / ${o.stats.max_participants}` : ''}</span></div>
        <div class="detail-item"><label>Offene Plätze</label><span>${o.stats.open_slots === null ? 'Unbegrenzt' : o.stats.open_slots}</span></div>
        <div class="detail-item"><label>Anfragen offen</label><span>${o.stats.requests_open}</span></div>
        <div class="detail-item"><label>Benötigte Rollen</label><span>${(o.event.required_roles||[]).length ? (o.event.required_roles||[]).map(escHtml).join(', ') : '–'}</span></div>
      </div>
      <div class="table-wrap"><table>
        <thead><tr><th>Nutzer</th><th>Rolle</th><th>Status</th><th>Kommentar</th>${canManage?'<th>Aktionen</th>':''}</tr></thead>
        <tbody>
          ${!reqs.length ? `<tr><td colspan="${canManage ? 5 : 4}" style="color:var(--text-faint)">Keine Anfragen</td></tr>` : reqs.map(r => `<tr>
            <td>${escHtml(r.name || r.discord_username || 'Unbekannt')}</td>
            <td>${escHtml(r.requested_role || '–')}</td>
            <td>${statusBadge(r.status)}</td>
            <td style="font-size:12px;color:var(--text-muted)">${escHtml(r.comment || '–')}</td>
            ${canManage ? `<td>${r.status==='Offen' ? `<button class="btn btn-sm btn-success" onclick="approveCalBooking('${id}','${r.id}')">✓</button> <button class="btn btn-sm btn-danger" onclick="rejectCalBooking('${id}','${r.id}')">✕</button>` : '–'}</td>` : ''}
          </tr>`).join('')}
        </tbody>
      </table></div>
    </div>
    <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Schließen</button></div>
  `, true);
};

window.approveCalBooking = async (eventId, requestId) => {
  try {
    await api.post(`/api/calendar/${eventId}/booking-request/${requestId}/approve`, {});
    toast('Anfrage angenommen');
    await window.openCalSignupOverview(eventId);
    renderRoute('calendar');
  } catch (e) { toast(e.message, 'error'); }
};

window.rejectCalBooking = async (eventId, requestId) => {
  try {
    await api.post(`/api/calendar/${eventId}/booking-request/${requestId}/reject`, {});
    toast('Anfrage abgelehnt');
    await window.openCalSignupOverview(eventId);
    renderRoute('calendar');
  } catch (e) { toast(e.message, 'error'); }
};

// ── Special Events ────────────────────────────────────────────────────────────
views['special-events'] = async (main) => {
  try {
    const events = await api.get('/api/special-events');
    const canCreate = hasPerm('special.create');
    main.innerHTML = `
      <div class="section-header">
        <div class="section-title">Sondertermine <span>${events.length}</span></div>
        ${canCreate ? `<button class="btn btn-primary" onclick="openSpecialCreate()">+ Sondertermin</button>` : ''}
      </div>
      ${!events.length ? emptyState('★', 'Keine Sondertermine', 'Lege einen Sondertermin an oder nutze den Einsatz-Kalender.', [
        canCreate ? '<button class="btn btn-sm btn-primary" onclick="openSpecialCreate()">+ Sondertermin</button>' : '',
        '<button class="btn btn-sm btn-secondary" onclick="navigate(\'calendar\')">Zum Kalender</button>'
      ].filter(Boolean)) :
        `<div style="display:flex;flex-direction:column;gap:10px">${events.map(e => {
          const conf = JSON.parse(e.confirmations||'[]').length;
          const rej = JSON.parse(e.rejections||'[]').length;
          return `<div class="glass" style="padding:18px;border-radius:var(--radius-lg)">
            <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
              <div>
                <div style="font-weight:700;font-size:15px">${escHtml(e.title)} ${e.required?`<span class="badge badge-danger">Pflicht</span>`:''}</div>
                <div style="font-size:13px;color:var(--text-muted);margin-top:4px">${fmtDate(e.date)} ${e.time?`· ${e.time}`:''}</div>
                ${e.description?`<div style="font-size:12px;color:var(--text-faint);margin-top:4px">${escHtml(e.description)}</div>`:''}
              </div>
              <div style="display:flex;align-items:center;gap:8px">
                <span class="badge badge-success">✓ ${conf}</span>
                <span class="badge badge-danger">✕ ${rej}</span>
                <button class="btn btn-sm btn-success" onclick="rsvpSpecial('${e.id}','confirm')">Zusagen</button>
                <button class="btn btn-sm btn-danger" onclick="rsvpSpecial('${e.id}','reject')">Absagen</button>
                ${hasPerm('special.edit')?`<button class="btn btn-sm btn-secondary" onclick="openSpecialEdit('${e.id}')">✎</button>`:''}
                ${hasPerm('special.delete')?`<button class="btn btn-sm btn-danger btn-icon" onclick="deleteSpecial('${e.id}')">🗑</button>`:''}
              </div>
            </div>
          </div>`;
        }).join('')}</div>`}`;
  } catch(e) { main.innerHTML = errView(e); }
};
window.rsvpSpecial = async (id, action) => {
  try { await api.post(`/api/special-events/${id}/rsvp`, { action }); toast(action==='confirm'?'Zugesagt':'Abgesagt'); renderRoute('special-events'); } catch(e) { toast(e.message,'error'); }
};
function specialFormFields(e = {}) {
  return `
    <div class="form-group"><label class="form-label">Titel *</label><input name="title" class="form-input" value="${escHtml(e.title||'')}" required></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Datum *</label><input type="date" name="date" class="form-input" value="${e.date?e.date.slice(0,10):''}" required></div>
      <div class="form-group"><label class="form-label">Uhrzeit</label><input type="time" name="time" class="form-input" value="${escHtml(e.time||'')}"></div>
    </div>
    <div class="form-group"><label class="form-label">Beschreibung</label><textarea name="description" class="form-input">${escHtml(e.description||'')}</textarea></div>
    <label style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-top:8px"><input type="checkbox" name="required" ${e.required?'checked':''}><span style="font-size:13px">Pflichttermin</span></label>`;
}
window.openSpecialCreate = () => openModal(`
  <div class="modal-header"><h3 class="modal-title">Sondertermin erstellen</h3><button class="modal-close" onclick="closeModal()">×</button></div>
  <div class="modal-body"><form id="special-form">${specialFormFields()}</form></div>
  <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button><button class="btn btn-primary" onclick="submitSpecialCreate()">Speichern</button></div>`);
window.submitSpecialCreate = async () => {
  const f = document.getElementById('special-form');
  const d = Object.fromEntries(new FormData(f));
  d.required = f.querySelector('[name=required]')?.checked ? 1 : 0;
  try { await api.post('/api/special-events', d); closeModal(); toast('Sondertermin erstellt'); renderRoute('special-events'); } catch(e) { toast(e.message,'error'); }
};
window.openSpecialEdit = async (id) => {
  const e = await api.get(`/api/special-events/${id}`).catch(() => null);
  if (!e) return toast('Nicht gefunden','error');
  openModal(`
    <div class="modal-header"><h3 class="modal-title">Sondertermin bearbeiten</h3><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body"><form id="special-form">${specialFormFields(e)}</form></div>
    <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button><button class="btn btn-primary" onclick="submitSpecialEdit('${id}')">Speichern</button></div>`);
};
window.submitSpecialEdit = async (id) => {
  const f = document.getElementById('special-form');
  const d = Object.fromEntries(new FormData(f));
  d.required = f.querySelector('[name=required]')?.checked ? 1 : 0;
  try { await api.patch(`/api/special-events/${id}`, d); closeModal(); toast('Gespeichert'); renderRoute('special-events'); } catch(e) { toast(e.message,'error'); }
};
window.deleteSpecial = (id) => confirm('Sondertermin wirklich löschen?', async () => {
  try { await api.del(`/api/special-events/${id}`); toast('Gelöscht'); renderRoute('special-events'); } catch(e) { toast(e.message,'error'); }
});

// ── Applications ──────────────────────────────────────────────────────────────
const APP_TYPES = ['Neue Bewerbung','Rollenänderung','Reserve-Antrag','Rückkehr aus Reserve','Technik-Antrag','Sonderberechtigung','Löschanfrage'];
views.applications = async (main) => {
  try {
    const apps = await api.get('/api/applications');
    const canApprove = hasPerm('applications.approve');
    main.innerHTML = `
      <div class="section-header">
        <div class="section-title">Anträge <span>${apps.length}</span></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${canApprove ? `<button class="btn btn-secondary btn-sm" onclick="bulkToggleApps(true)">Alle offen markieren</button><button class="btn btn-success btn-sm" onclick="bulkApproveApps()">Bulk annehmen</button><button class="btn btn-danger btn-sm" onclick="bulkRejectApps()">Bulk ablehnen</button>` : ''}
          <button class="btn btn-primary" onclick="openAppCreate()">+ Antrag stellen</button>
        </div>
      </div>
      ${!apps.length ? emptyState('📋', 'Keine Anträge', 'Erstelle einen neuen Antrag oder starte aus dem Kalender eine Einsatzanfrage.', [
        '<button class="btn btn-sm btn-primary" onclick="openAppCreate()">+ Antrag stellen</button>',
        '<button class="btn btn-sm btn-secondary" onclick="navigate(\'calendar\')">Kalender öffnen</button>'
      ]) :
        `<div class="table-wrap"><table>
          <thead><tr>${canApprove ? '<th style="width:36px">#</th>' : ''}<th>Typ</th><th>Steller</th><th>Angeforderte Rolle</th><th>Status</th><th>Datum</th><th>Aktionen</th></tr></thead>
          <tbody>${apps.map(a => { const eventId = extractCalendarEventId(a.reason); return `<tr>
            ${canApprove ? `<td>${a.status==='Offen' ? `<input type="checkbox" class="bulk-app" value="${a.id}">` : ''}</td>` : ''}
            <td><b>${escHtml(a.type)}</b></td>
            <td>${escHtml(a.applicant_name||'–')}</td>
            <td>${escHtml(a.requested_role||'–')}</td>
            <td>${statusBadge(a.status)}</td>
            <td style="font-size:12px;color:var(--text-faint)">${fmtDate(a.created_at)}</td>
            <td>
              <div style="display:flex;gap:6px">
                <button class="btn btn-sm btn-secondary" onclick="viewApp('${a.id}')">Ansehen</button>
                ${eventId ? `<button class="btn btn-sm btn-secondary" onclick="openCalendarEventContext('${eventId}')">Event</button>` : ''}
                ${a.applicant_name ? `<button class="btn btn-sm btn-secondary" onclick="openApplicantContext('${encodeURIComponent(a.applicant_name)}')">Person</button>` : ''}
                ${canApprove && a.status==='Offen'?`<button class="btn btn-sm btn-success" onclick="approveApp('${a.id}')">✓</button><button class="btn btn-sm btn-danger" onclick="rejectApp('${a.id}')">✕</button>`:''}
              </div>
            </td>
          </tr>`; }).join('')}</tbody>
        </table></div>`}`;

    window.bulkToggleApps = (checked) => {
      document.querySelectorAll('.bulk-app').forEach(cb => { cb.checked = checked; });
    };

    window.bulkApproveApps = async () => {
      const ids = [...document.querySelectorAll('.bulk-app:checked')].map(cb => cb.value);
      if (!ids.length) return toast('Keine offenen Anträge ausgewählt', 'warning');
      for (const id of ids) {
        try { await api.post(`/api/applications/${id}/approve`); } catch (_) {}
      }
      toast(`${ids.length} Antrag/Anträge angenommen`);
      renderRoute('applications');
    };

    window.bulkRejectApps = async () => {
      const ids = [...document.querySelectorAll('.bulk-app:checked')].map(cb => cb.value);
      if (!ids.length) return toast('Keine offenen Anträge ausgewählt', 'warning');
      for (const id of ids) {
        try { await api.post(`/api/applications/${id}/reject`, { reason: 'Bulk-Aktion' }); } catch (_) {}
      }
      toast(`${ids.length} Antrag/Anträge abgelehnt`);
      renderRoute('applications');
    };
  } catch(e) { main.innerHTML = errView(e); }
};
window.openAppCreate = () => openModal(`
  <div class="modal-header"><h3 class="modal-title">Antrag stellen</h3><button class="modal-close" onclick="closeModal()">×</button></div>
  <div class="modal-body"><form id="app-form">
    <div class="form-group"><label class="form-label">Antragstyp *</label><select name="type" class="form-input">${APP_TYPES.map(t=>`<option value="${t}">${t}</option>`).join('')}</select></div>
    <div class="form-group"><label class="form-label">Angeforderte Rolle / Ziel</label><input name="requested_role" class="form-input"></div>
    <div class="form-group"><label class="form-label">Begründung</label><textarea name="reason" class="form-input" rows="4"></textarea></div>
  </form></div>
  <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button><button class="btn btn-primary" onclick="submitApp()">Absenden</button></div>`);
window.submitApp = async () => {
  const d = Object.fromEntries(new FormData(document.getElementById('app-form')));
  try { await api.post('/api/applications', d); closeModal(); toast('Antrag eingereicht'); renderRoute('applications'); } catch(e) { toast(e.message,'error'); }
};
window.viewApp = async (id) => {
  const a = await api.get(`/api/applications/${id}`).catch(() => null);
  if (!a) return toast('Nicht gefunden','error');
  const eventId = extractCalendarEventId(a.reason);
  openModal(`
    <div class="modal-header"><h3 class="modal-title">${escHtml(a.type)}</h3><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body">
      <div class="detail-grid">
        <div class="detail-item"><label>Steller</label><span>${escHtml(a.applicant_name||'–')}</span></div>
        <div class="detail-item"><label>Status</label><span>${statusBadge(a.status)}</span></div>
        <div class="detail-item"><label>Aktuell</label><span>${escHtml(a.current_role||'–')}</span></div>
        <div class="detail-item"><label>Angefordert</label><span>${escHtml(a.requested_role||'–')}</span></div>
        <div class="detail-item" style="grid-column:span 2"><label>Begründung</label><span style="white-space:pre-wrap">${escHtml(a.reason||'–')}</span></div>
        ${a.comment?`<div class="detail-item" style="grid-column:span 2"><label>Kommentar</label><span>${escHtml(a.comment)}</span></div>`:''}
      </div>
    </div>
    <div class="modal-footer">
      ${eventId ? `<button class="btn btn-secondary" onclick="closeModal();openCalendarEventContext('${eventId}')">Zum Event</button>` : ''}
      ${a.applicant_name ? `<button class="btn btn-secondary" onclick="closeModal();openApplicantContext('${encodeURIComponent(a.applicant_name)}')">Zur Person</button>` : ''}
      ${hasPerm('applications.approve')&&a.status==='Offen'?`<button class="btn btn-success" onclick="approveApp('${id}');closeModal()">Annehmen</button><button class="btn btn-danger" onclick="rejectApp('${id}');closeModal()">Ablehnen</button>`:''}
      <button class="btn btn-secondary" onclick="closeModal()">Schließen</button>
    </div>`);
};
window.approveApp = async (id) => {
  try { await api.post(`/api/applications/${id}/approve`); toast('Antrag angenommen','success'); renderRoute('applications'); } catch(e) { toast(e.message,'error'); }
};
window.rejectApp = (id) => {
  openModal(`
    <div class="modal-header"><h3 class="modal-title">Antrag ablehnen</h3><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body"><div class="form-group"><label class="form-label">Begründung (optional)</label><textarea id="reject-reason" class="form-input" rows="3"></textarea></div></div>
    <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button><button class="btn btn-danger" onclick="submitReject('${id}')">Ablehnen</button></div>`);
};
window.submitReject = async (id) => {
  const reason = document.getElementById('reject-reason').value;
  try { await api.post(`/api/applications/${id}/reject`, { reason }); closeModal(); toast('Antrag abgelehnt'); renderRoute('applications'); } catch(e) { toast(e.message,'error'); }
};

// ── Tickets ───────────────────────────────────────────────────────────────────
const TICKET_CATS = ['Technisches Problem','Login / Account','Fehler im Tracking','Kalenderproblem','Antrag fehlerhaft','Rollenproblem','Datenschutz / Account','Sonstiges'];
views.tickets = async (main) => {
  try {
    const tickets = await api.get('/api/tickets');
    const seeAll = hasPerm('tickets.view_all');
    main.innerHTML = `
      <div class="section-header">
        <div class="section-title">Tickets <span>${tickets.length}</span></div>
        <button class="btn btn-primary" onclick="openTicketCreate()">+ Ticket erstellen</button>
      </div>
      <div class="filters">
        <select class="form-input filter-select" id="tkt-status" onchange="filterTickets()">
          <option value="">Alle Status</option>
          ${['Offen','In Bearbeitung','Wartet auf Antwort','Gelöst','Geschlossen'].map(s=>`<option>${s}</option>`).join('')}
        </select>
        <select class="form-input filter-select" id="tkt-prio" onchange="filterTickets()">
          <option value="">Alle Prioritäten</option>
          ${['Niedrig','Normal','Hoch','Kritisch'].map(p=>`<option>${p}</option>`).join('')}
        </select>
      </div>
      ${!tickets.length ? emptyState('🎫', 'Keine Tickets', 'Lege ein neues Ticket an oder starte mit einer Schnellaktion.', [
        '<button class="btn btn-sm btn-primary" onclick="openTicketCreate()">+ Ticket erstellen</button>',
        '<button class="btn btn-sm btn-secondary" onclick="openQuickActions()">Schnellaktionen</button>'
      ]) :
        `<div id="tickets-list" style="display:flex;flex-direction:column;gap:10px">${tickets.map(t => renderTicketCard(t)).join('')}</div>`}`;

    window._tickets = tickets;
    window.filterTickets = () => {
      const st = document.getElementById('tkt-status').value;
      const pr = document.getElementById('tkt-prio').value;
      const filtered = tickets.filter(t => (!st||t.status===st) && (!pr||t.priority===pr));
      document.getElementById('tickets-list').innerHTML = filtered.map(t => renderTicketCard(t)).join('');
    };
  } catch(e) { main.innerHTML = errView(e); }
};

function renderTicketCard(t) {
  const prioClass = { 'Kritisch': 'danger', 'Hoch': 'warning', 'Normal': 'info', 'Niedrig': 'muted' };
  return `<div class="glass" style="padding:16px;border-radius:var(--radius-lg);border-left:3px solid var(--${prioClass[t.priority]||'border'});cursor:pointer" onclick="viewTicket('${t.id}')">
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
      <div>
        <div style="font-weight:600">${escHtml(t.title)}</div>
        <div style="font-size:12px;color:var(--text-muted);margin-top:3px">${escHtml(t.category)} · ${t.creator_name ? escHtml(t.creator_name) : 'Ich'} ${t.linked_type ? `· 🔗 ${escHtml(t.linked_type)}` : ''}</div>
      </div>
      <div style="display:flex;gap:6px;align-items:center">${priorityBadge(t.priority)} ${statusBadge(t.status)}</div>
    </div>
    <div style="font-size:12px;color:var(--text-faint);margin-top:6px">${timeAgo(t.created_at)}</div>
  </div>`;
}

window.openTicketCreate = () => openModal(`
  <div class="modal-header"><h3 class="modal-title">Ticket erstellen</h3><button class="modal-close" onclick="closeModal()">×</button></div>
  <div class="modal-body"><form id="tkt-form">
    <div class="form-group"><label class="form-label">Titel *</label><input name="title" class="form-input" required></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Kategorie *</label><select name="category" class="form-input">${TICKET_CATS.map(c=>`<option>${c}</option>`).join('')}</select></div>
      <div class="form-group"><label class="form-label">Priorität</label><select name="priority" class="form-input"><option>Niedrig</option><option selected>Normal</option><option>Hoch</option><option>Kritisch</option></select></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Kontext-Typ (optional)</label><select name="linked_type" class="form-input"><option value="">Keiner</option><option value="calendar">Event</option><option value="application">Antrag</option><option value="tracking">Tracking</option><option value="ticket">Ticket</option></select></div>
      <div class="form-group"><label class="form-label">Kontext-ID (optional)</label><input name="linked_id" class="form-input" placeholder="z. B. Event- oder Antrag-ID"></div>
    </div>
    <div class="form-group"><label class="form-label">Beschreibung *</label><textarea name="description" class="form-input" rows="5" required></textarea></div>
  </form></div>
  <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button><button class="btn btn-primary" onclick="submitTicket()">Absenden</button></div>`);

window.submitTicket = async () => {
  const d = Object.fromEntries(new FormData(document.getElementById('tkt-form')));
  if (!d.linked_type) delete d.linked_type;
  if (!d.linked_id) delete d.linked_id;
  try { await api.post('/api/tickets', d); closeModal(); toast('Ticket erstellt'); renderRoute('tickets'); } catch(e) { toast(e.message,'error'); }
};

window.viewTicket = async (id) => {
  const t = await api.get(`/api/tickets/${id}`).catch(() => null);
  if (!t) return toast('Nicht gefunden','error');
  const canEdit = hasPerm('tickets.edit');
  const isOwn = t.creator_id === state.user?.id;
  openModal(`
    <div class="modal-header"><h3 class="modal-title">#${t.id.slice(0,6)} · ${escHtml(t.title)}</h3><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body">
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px">${statusBadge(t.status)} ${priorityBadge(t.priority)} <span class="badge badge-muted">${escHtml(t.category)}</span></div>
      ${(t.linked_type && t.linked_id) ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px"><span class="badge badge-info">🔗 ${escHtml(t.linked_type)}:${escHtml(t.linked_id)}</span><button class="btn btn-sm btn-secondary" onclick="openLinkedContext('${escHtml(t.linked_type)}','${escHtml(t.linked_id)}','${escHtml(t.creator_name || '')}')">Kontext öffnen</button></div>` : ''}
      <p style="color:var(--text-muted);font-size:14px;white-space:pre-wrap;margin-bottom:16px">${escHtml(t.description)}</p>
      ${canEdit?`<div class="form-row" style="margin-bottom:16px">
        <div class="form-group"><label class="form-label">Status ändern</label><select id="tkt-new-status" class="form-input">${['Offen','In Bearbeitung','Wartet auf Antwort','Gelöst','Geschlossen'].map(s=>`<option${t.status===s?' selected':''}>${s}</option>`).join('')}</select></div>
        <div class="form-group"><label class="form-label">Priorität</label><select id="tkt-new-prio" class="form-input">${['Niedrig','Normal','Hoch','Kritisch'].map(s=>`<option${t.priority===s?' selected':''}>${s}</option>`).join('')}</select></div>
      </div><button class="btn btn-sm btn-secondary" style="margin-bottom:16px" onclick="updateTicketStatus('${id}')">Status aktualisieren</button>`:''}
      <div style="border-top:1px solid var(--border);padding-top:14px">
        <div style="font-size:12px;font-weight:700;color:var(--text-faint);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:10px">Nachrichten</div>
        <div style="display:flex;flex-direction:column;gap:8px;max-height:250px;overflow-y:auto;margin-bottom:12px">
          ${!t.messages?.length ? `<p style="color:var(--text-faint);font-size:13px">Noch keine Nachrichten</p>` :
            t.messages.map(m => `<div style="background:var(--bg-card);border-radius:10px;padding:10px 12px">
              <div style="font-size:12px;font-weight:600;color:var(--primary-l)">${escHtml(m.author_name||'Unbekannt')}</div>
              <div style="font-size:13px;color:var(--text-muted);margin-top:3px;white-space:pre-wrap">${escHtml(m.message)}</div>
              <div style="font-size:11px;color:var(--text-faint);margin-top:3px">${timeAgo(m.created_at)}</div>
            </div>`).join('')}
        </div>
        <div style="display:flex;gap:8px">
          <textarea id="tkt-reply" class="form-input" placeholder="Antwort schreiben…" rows="2" style="flex:1"></textarea>
          <button class="btn btn-primary" onclick="replyTicket('${id}')">Senden</button>
        </div>
      </div>
    </div>`, true);
};
window.updateTicketStatus = async (id) => {
  const status = document.getElementById('tkt-new-status').value;
  const priority = document.getElementById('tkt-new-prio').value;
  try { await api.patch(`/api/tickets/${id}`, { status, priority }); closeModal(); toast('Ticket aktualisiert'); renderRoute('tickets'); } catch(e) { toast(e.message,'error'); }
};
window.replyTicket = async (id) => {
  const message = document.getElementById('tkt-reply').value;
  if (!message.trim()) return;
  try { await api.post(`/api/tickets/${id}/messages`, { message }); viewTicket(id); } catch(e) { toast(e.message,'error'); }
};

// ── Team Chat ────────────────────────────────────────────────────────────────
views['team-chat'] = async (main) => {
  try {
    const [threads, users] = await Promise.all([
      api.get('/api/chat/threads'),
      api.get('/api/chat/users').catch(() => []),
    ]);
    state.chatUsers = users;

    main.innerHTML = `
      <div class="section-header">
        <div class="section-title">Team-Chat <span>${threads.length} Threads</span></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-secondary" onclick="openQuickActions()">Schnellaktionen</button>
          <button class="btn btn-primary" onclick="openChatThreadCreate()">+ Thread</button>
        </div>
      </div>
      <div class="chat-layout">
        <div class="chat-threads" id="chat-threads-list">
          ${threads.length ? threads.map(t => `
            <button class="chat-thread-item" data-thread-id="${t.id}" onclick="openChatThread('${t.id}')">
              <div class="chat-thread-top">
                <b>${escHtml(t.title)}</b>
              </div>
              <div class="chat-thread-sub">${t.context_type ? `🔗 ${escHtml(t.context_type)}:${escHtml(t.context_id || '')}` : 'Allgemein'} · ${timeAgo(t.last_message_at || t.updated_at || t.created_at)}</div>
              ${t.last_message ? `<div class="chat-thread-last">${escHtml(String(t.last_message).slice(0, 120))}</div>` : ''}
            </button>
          `).join('') : emptyState('💬', 'Keine Threads', 'Starte den ersten Team-Thread.', ['<button class="btn btn-sm btn-primary" onclick="openChatThreadCreate()">+ Thread erstellen</button>'])}
        </div>
        <div class="chat-main" id="chat-main-pane">
          ${emptyState('💬', 'Thread auswählen', 'Öffne links einen Thread oder erstelle einen neuen.')}
        </div>
      </div>`;
  } catch (e) {
    main.innerHTML = errView(e);
  }
};

window.openChatThreadCreate = () => {
  openModal(`
    <div class="modal-header"><h3 class="modal-title">Neuer Thread</h3><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body"><form id="chat-thread-form">
      <div class="form-group"><label class="form-label">Titel *</label><input name="title" class="form-input" required placeholder="z. B. Einsatz Freitag 20:00"></div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Einsatzbezug (optional)</label><select name="context_type" class="form-input"><option value="">Keiner</option><option value="calendar">Event</option><option value="application">Antrag</option><option value="tracking">Tracking</option><option value="ticket">Ticket</option></select></div>
        <div class="form-group"><label class="form-label">Kontext-ID</label><input name="context_id" class="form-input" placeholder="ID aus Event/Antrag/Ticket"></div>
      </div>
    </form></div>
    <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button><button class="btn btn-primary" onclick="submitChatThreadCreate()">Erstellen</button></div>
  `);
};

window.submitChatThreadCreate = async () => {
  const d = Object.fromEntries(new FormData(document.getElementById('chat-thread-form')));
  if (!d.context_type) delete d.context_type;
  if (!d.context_id) delete d.context_id;
  try {
    const r = await api.post('/api/chat/threads', d);
    closeModal();
    navigate('team-chat');
    setTimeout(() => openChatThread(r.id), 250);
  } catch (e) { toast(e.message, 'error'); }
};

function parseMentionIds(text, users) {
  const names = String(text || '').match(/@([\w\-.]+)/g) || [];
  const map = new Map((users || []).map((u) => [String((u.name || u.discord_username || '').toLowerCase()), u.id]));
  const ids = [];
  for (const n of names) {
    const raw = n.replace(/^@/, '').toLowerCase();
    if (map.has(raw)) ids.push(map.get(raw));
  }
  return [...new Set(ids)];
}

function renderChatMessageBody(text) {
  return escHtml(text || '').replace(/@([\w\-.]+)/g, '<span class="chat-mention">@$1</span>').replace(/\n/g, '<br>');
}

window.openChatThread = async (threadId) => {
  try {
    const data = await api.get(`/api/chat/threads/${threadId}`);
    const thread = data.thread;
    const msgs = data.messages || [];
    const users = state.chatUsers || [];
    const mentionOptions = users.map(u => `<option value="${escHtml((u.name || u.discord_username || '').replace(/\s+/g, ''))}">${escHtml(u.name || u.discord_username || '')}</option>`).join('');

    document.querySelectorAll('.chat-thread-item').forEach((el) => {
      el.classList.toggle('active', el.dataset.threadId === threadId);
    });

    document.getElementById('chat-main-pane').innerHTML = `
      <div class="chat-main-head">
        <div>
          <div style="font-weight:700">${escHtml(thread.title)}</div>
          <div style="font-size:12px;color:var(--text-faint)">${thread.context_type ? `🔗 ${escHtml(thread.context_type)}:${escHtml(thread.context_id || '')}` : 'Allgemeiner Thread'}</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${thread.context_type && thread.context_id ? `<button class="btn btn-sm btn-secondary" onclick="openLinkedContext('${escHtml(thread.context_type)}','${escHtml(thread.context_id)}')">Kontext öffnen</button>` : ''}
          <button class="btn btn-sm btn-secondary" onclick="api.post('/api/chat/threads/${threadId}/read',{});toast('Als gelesen markiert')">Als gelesen</button>
        </div>
      </div>
      <div class="chat-message-list" id="chat-message-list">
        ${msgs.length ? msgs.map(m => `<div class="chat-msg ${m.author_id === state.user?.id ? 'own' : ''}">
          <div class="chat-msg-meta">${escHtml(m.author_real_name || m.author_name || 'Unbekannt')} · ${timeAgo(m.created_at)}</div>
          <div class="chat-msg-body">${renderChatMessageBody(m.message)}</div>
          ${(m.attachments || []).length ? `<div class="chat-attachments">${m.attachments.map(a => `<a href="${escHtml(a.url)}" target="_blank" rel="noopener noreferrer">📎 ${escHtml(a.name || a.url)}</a>`).join('')}</div>` : ''}
        </div>`).join('') : emptyState('💬', 'Noch keine Nachrichten', 'Starte die Konversation.')}
      </div>
      <div class="chat-composer">
        <textarea id="chat-msg-input" class="form-input" rows="3" placeholder="Nachricht… Nutze @Name für Erwähnungen"></textarea>
        <div class="form-row" style="margin-top:8px">
          <div class="form-group" style="margin-bottom:0"><label class="form-label">Anhänge (URL, Komma-getrennt)</label><input id="chat-attach-input" class="form-input" placeholder="https://..."></div>
          <div class="form-group" style="margin-bottom:0"><label class="form-label">Erwähnungen (optional)</label><input id="chat-mention-input" class="form-input" list="chat-mentions" placeholder="Name,Name"></div>
        </div>
        <datalist id="chat-mentions">${mentionOptions}</datalist>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:10px">
          <button class="btn btn-secondary" onclick="navigate('tickets');openQuickMessage()">Als Ticket senden</button>
          <button class="btn btn-primary" onclick="sendChatMessage('${threadId}')">Senden</button>
        </div>
      </div>
    `;

    try { await api.post(`/api/chat/threads/${threadId}/read`, {}); } catch (_) {}
    const sc = document.getElementById('chat-message-list');
    if (sc) sc.scrollTop = sc.scrollHeight;
  } catch (e) { toast(e.message, 'error'); }
};

window.sendChatMessage = async (threadId) => {
  const msgEl = document.getElementById('chat-msg-input');
  const attEl = document.getElementById('chat-attach-input');
  const menEl = document.getElementById('chat-mention-input');
  const message = msgEl?.value || '';
  if (!message.trim()) return;

  const attachments = String(attEl?.value || '')
    .split(',')
    .map((u) => u.trim())
    .filter(Boolean)
    .map((url) => ({ name: url.replace(/^https?:\/\//, '').slice(0, 70), url }));

  const explicitNames = String(menEl?.value || '').split(',').map((n) => n.trim().toLowerCase()).filter(Boolean);
  const explicitIds = (state.chatUsers || []).filter((u) => explicitNames.includes(String((u.name || u.discord_username || '').toLowerCase()))).map((u) => u.id);
  const mentionUserIds = [...new Set([...parseMentionIds(message, state.chatUsers || []), ...explicitIds])];

  try {
    await api.post(`/api/chat/threads/${threadId}/messages`, { message, attachments, mention_user_ids: mentionUserIds });
    await openChatThread(threadId);
  } catch (e) { toast(e.message, 'error'); }
};

// ── Minigame ──────────────────────────────────────────────────────────────────
views.minigame = (main) => {
  if (!Number(state.user?.features?.minigame_enabled || 0)) {
    main.innerHTML = emptyState('🎮', 'Minigame optional', 'Der Bereich ist aktuell deaktiviert und beeinflusst keine Kernabläufe.', [
      '<button class="btn btn-sm btn-secondary" onclick="navigate(\'dashboard\')">Zurück zum Dashboard</button>'
    ]);
    return;
  }
  main.innerHTML = `
    <div class="minigame-hero">
      <div style="font-size:48px;margin-bottom:16px">🎮</div>
      <div class="minigame-title">Medical Academy Quiz Arena</div>
      <p style="color:var(--text-muted);font-size:15px;max-width:480px;margin:0 auto">Teste dein medizinisches Wissen, trainiere für A1/A2/A3 Prüfungen und konkurriere mit dem Team!</p>
      <div class="minigame-cards" style="margin-top:32px">
        ${[
          { icon: '🩺', title: 'Medical Quiz', sub: 'Allgemeinwissen testen' },
          { icon: '📚', title: 'A1/A2/A3 Trainer', sub: 'Prüfungsvorbereitung' },
          { icon: '🔬', title: 'Diagnose-Ratespiel', sub: 'Symptome erkennen' },
          { icon: '⚡', title: 'Reaktionsspiel', sub: 'Schnelligkeit testen' },
          { icon: '🚑', title: 'Einsatzsimulation', sub: 'Szenarien bewältigen' },
          { icon: '🏆', title: 'Rangliste', sub: 'Team-Wettbewerb' },
        ].map(c => `<div class="minigame-card">
          <div class="minigame-card-icon">${c.icon}</div>
          <div class="minigame-card-title">${c.title}</div>
          <div class="minigame-card-sub">${c.sub}</div>
          <div style="margin-top:12px"><span class="badge badge-muted">Bald verfügbar</span></div>
        </div>`).join('')}
      </div>
      <div style="margin-top:48px;padding:24px;border-radius:var(--radius-lg);background:var(--bg-card);border:1px solid var(--border);max-width:400px;margin-left:auto;margin-right:auto">
        <div style="font-size:32px;margin-bottom:8px">🏆</div>
        <div style="font-weight:700;margin-bottom:4px">Rangliste</div>
        <p style="font-size:13px;color:var(--text-faint)">Noch keine Einträge – sei der Erste!</p>
      </div>
    </div>`;
};

// ── Admin Panel ───────────────────────────────────────────────────────────────
views.admin = async (main) => {
  if (!hasPerm('admin.panel')) {
    main.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🔒</div><h3>Kein Zugriff</h3><p>Du hast keine Berechtigung für das Admin Panel.</p></div>`;
    return;
  }
  const adminState = { tab: 'users' };
  const render = async () => {
    const stats = await api.get('/api/admin/stats').catch(() => ({}));
    const tabs = [
      ['users','Nutzer', hasPerm('user.view')],
      ['roles','Rollen', hasPerm('roles.manage')],
      ['rank','Rank Settings', hasPerm('roles.manage')],
      ['tracking','Tracking', hasPerm('tracking.view')],
      ['tickets','Tickets', hasPerm('tickets.view_all') || hasPerm('tickets.view_own')],
      ['applications','Anträge', hasPerm('applications.view')],
      ['discord','Discord', hasPerm('settings.edit') || hasPerm('security.manage')],
      ['audit','Audit Logs', hasPerm('admin.audit_logs')],
      ['security','Sicherheit', hasPerm('security.manage') || hasPerm('admin.audit_logs')],
      ['settings','Einstellungen', hasPerm('settings.edit')],
    ].filter(([, , enabled]) => enabled);

    if (!tabs.some(([id]) => id === adminState.tab)) adminState.tab = tabs[0]?.[0] || 'users';

    main.innerHTML = `
      <div class="section-header" style="margin-bottom:20px">
        <div class="section-title">Admin Panel</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <span class="badge badge-danger">Users: ${stats.users?.total||0}</span>
          <span class="badge badge-warning">Tickets: ${stats.tickets?.open||0} offen</span>
          <span class="badge badge-info">Anträge: ${stats.applications?.open||0} offen</span>
        </div>
      </div>
      <div class="admin-tabs">
        ${tabs.map(([id,lbl]) =>
          `<button class="admin-tab${adminState.tab===id?' active':''}" data-tab="${id}" onclick="adminTab('${id}')">${lbl}</button>`
        ).join('')}
      </div>
      <div id="admin-tab-content"><div class="loading-state"><div class="spinner"></div></div></div>`;

    window.adminTab = async (tab) => {
      adminState.tab = tab;
      document.querySelectorAll('.admin-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
      await renderAdminTab(tab);
    };
    await renderAdminTab(adminState.tab);
  };
  await render();
};

async function renderAdminTab(tab) {
  const cont = document.getElementById('admin-tab-content');
  if (!cont) return;
  cont.innerHTML = '<div class="loading-state"><div class="spinner"></div></div>';
  try {
    if (tab === 'users') await renderAdminUsers(cont);
    else if (tab === 'roles') await renderAdminRoles(cont);
    else if (tab === 'rank') await renderAdminRankSettings(cont);
    else if (tab === 'tickets') await renderAdminTickets(cont);
    else if (tab === 'applications') await renderAdminApps(cont);
    else if (tab === 'discord') await renderAdminDiscord(cont);
    else if (tab === 'audit') await renderAdminAudit(cont);
    else if (tab === 'security') await renderAdminSecurity(cont);
    else if (tab === 'settings') await renderAdminSettings(cont);
    else if (tab === 'tracking') await views.tracking(cont);
    else cont.innerHTML = `<div class="empty-state"><h3>Bald verfügbar</h3></div>`;
  } catch(e) { cont.innerHTML = errView(e); }
}

async function renderAdminUsers(cont) {
  const users = await api.get('/api/users');
  const roles = await api.get('/api/roles').catch(() => []);
  cont.innerHTML = `
    <div class="section-header">
      <div class="section-title">Nutzerverwaltung <span>${users.length}</span></div>
      <div style="display:flex;gap:8px">
        <select id="au-filter" class="form-input filter-select" onchange="filterAdminUsers()">
          <option value="">Alle</option>
          <option value="unconfirmed">Ausstehend</option>
          <option value="disabled">Gesperrt</option>
        </select>
        <input type="text" id="au-q" class="form-input filter-input" placeholder="Suche…" oninput="filterAdminUsers()">
      </div>
    </div>
    <div class="table-wrap">
      <table id="admin-users-table">
        <thead><tr><th>Nutzer</th><th>Rang</th><th>Rollen</th><th>Status</th><th>Discord ID</th><th>Letzter Login</th><th>Aktionen</th></tr></thead>
        <tbody id="admin-users-tbody">
          ${users.map(u => renderAdminUserRow(u)).join('')}
        </tbody>
      </table>
    </div>`;
  window._adminUsers = users;
  window._adminRoles = roles;
  window.filterAdminUsers = () => {
    const f = document.getElementById('au-filter').value;
    const q = document.getElementById('au-q').value.toLowerCase();
    const filtered = users.filter(u => {
      if (f === 'unconfirmed' && u.confirmed) return false;
      if (f === 'disabled' && !u.disabled) return false;
      if (q && !`${u.name||''}${u.discord_username||''}${u.dienstnummer||''}`.toLowerCase().includes(q)) return false;
      return true;
    });
    document.getElementById('admin-users-tbody').innerHTML = filtered.map(u => renderAdminUserRow(u)).join('');
  };
}

function renderAdminUserRow(u) {
  const avatarHtml = u.discord_avatar_url ? `<img src="${escHtml(u.discord_avatar_url)}" style="width:28px;height:28px;border-radius:50%;margin-right:8px;vertical-align:middle">` : '';
  const topRole = u.roles?.[0];
  return `<tr>
    <td>${avatarHtml}<b>${escHtml(u.name||u.discord_username||'–')}</b></td>
    <td>${escHtml(u.rang||'–')}</td>
    <td>${topRole?`<span class="badge badge-primary"><span class="role-dot" style="background:${topRole.color}"></span>${escHtml(topRole.name)}</span>`:'–'}</td>
    <td>${u.disabled?`<span class="badge badge-danger">Gesperrt</span>`:u.confirmed?`<span class="badge badge-success">Aktiv</span>`:`<span class="badge badge-warning">Ausstehend</span>`}</td>
    <td style="font-size:12px;color:var(--text-faint)">${escHtml(u.discord_user_id||'–')}</td>
    <td style="font-size:12px;color:var(--text-faint)">${timeAgo(u.last_login)}</td>
    <td>
      <div style="display:flex;gap:4px;flex-wrap:wrap">
        <button class="btn btn-sm btn-secondary" onclick="editAdminUser('${u.id}')">✎</button>
        ${!u.confirmed?`<button class="btn btn-sm btn-success" onclick="confirmUser('${u.id}')">✓ Bestätigen</button>`:''}
        <button class="btn btn-sm ${u.disabled?'btn-success':'btn-danger'}" onclick="toggleDisable('${u.id}')">${u.disabled?'Entsperren':'Sperren'}</button>
        ${u.id !== state.user?.id?`<button class="btn btn-sm btn-danger" onclick="deleteUser('${u.id}','${escHtml(u.name||u.discord_username||'')}')">🗑</button>`:''}
      </div>
    </td>
  </tr>`;
}

window.confirmUser = async (id) => {
  try { await api.post(`/api/users/${id}/confirm`); toast('Nutzer bestätigt'); renderAdminTab('users'); } catch(e) { toast(e.message,'error'); }
};
window.toggleDisable = async (id) => {
  try { const r = await api.post(`/api/users/${id}/disable`); toast(r.disabled?'Nutzer gesperrt':'Nutzer entsperrt'); renderAdminTab('users'); } catch(e) { toast(e.message,'error'); }
};
window.deleteUser = (id, name) => confirm(`Nutzer "${name}" wirklich löschen?`, async () => {
  try { await api.del(`/api/users/${id}`); toast('Gelöscht'); renderAdminTab('users'); } catch(e) { toast(e.message,'error'); }
});
window.editAdminUser = async (id) => {
  const u = await api.get(`/api/users/${id}`).catch(() => null);
  if (!u) return toast('Nicht gefunden','error');
  const roles = window._adminRoles || await api.get('/api/roles').catch(() => []);
  const userRoleIds = u.roles?.map(r => r.id) || [];
  openModal(`
    <div class="modal-header"><h3 class="modal-title">Nutzer bearbeiten</h3><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body"><form id="edit-user-form">
      <div class="form-row">
        <div class="form-group"><label class="form-label">Name</label><input name="name" class="form-input" value="${escHtml(u.name||'')}"></div>
        <div class="form-group"><label class="form-label">Dienstnummer</label><input name="dienstnummer" class="form-input" value="${escHtml(u.dienstnummer||'')}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Rang</label><input name="rang" class="form-input" value="${escHtml(u.rang||'')}"></div>
        <div class="form-group"><label class="form-label">Telefon</label><input name="telefon" class="form-input" value="${escHtml(u.telefon||'')}"></div>
      </div>
      <div class="form-group"><label class="form-label">Rollen</label>
        <div class="perm-grid" style="margin-top:8px">${roles.map(r => `
          <div class="perm-item">
            <span class="perm-label"><span class="role-dot" style="background:${r.color}"></span>${escHtml(r.name)}</span>
            <label class="toggle"><input type="checkbox" name="role_${r.id}" ${userRoleIds.includes(r.id)?'checked':''}><span class="toggle-slider"></span></label>
          </div>`).join('')}
        </div>
      </div>
    </form></div>
    <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button><button class="btn btn-primary" onclick="submitEditUser('${id}')">Speichern</button></div>`, true);
  window._editUserRoles = roles;
};
window.submitEditUser = async (id) => {
  const f = document.getElementById('edit-user-form');
  const data = Object.fromEntries(new FormData(f));
  const roleIds = (window._editUserRoles||[]).filter(r => f.querySelector(`[name=role_${r.id}]`)?.checked).map(r => r.id);
  try {
    await api.patch(`/api/users/${id}`, { name: data.name, rang: data.rang, dienstnummer: data.dienstnummer, telefon: data.telefon });
    await api.patch(`/api/users/${id}/roles`, { roleIds });
    closeModal(); toast('Gespeichert'); renderAdminTab('users');
  } catch(e) { toast(e.message,'error'); }
};

async function renderAdminRoles(cont) {
  const roles = await api.get('/api/roles');
  const perms = await api.get('/api/admin/permissions');
  cont.innerHTML = `
    <div class="section-header"><div class="section-title">Rollen & Berechtigungen</div><button class="btn btn-primary" onclick="openRoleCreate()">+ Rolle erstellen</button></div>
    <div style="display:flex;flex-direction:column;gap:10px">
      ${roles.map(r => `
        <div class="glass" style="padding:16px;border-radius:var(--radius-lg)">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:12px">
            <div style="display:flex;align-items:center;gap:10px">
              <div style="width:14px;height:14px;border-radius:50%;background:${r.color}"></div>
              <span style="font-weight:700;font-size:15px">${escHtml(r.name)}</span>
              ${r.is_admin?`<span class="badge badge-danger">Admin</span>`:''}
              ${r.is_tech?`<span class="badge badge-info">Techniker</span>`:''}
              <span class="badge badge-muted">${r.member_count} Mitglieder</span>
            </div>
            <div style="display:flex;gap:6px">
              <button class="btn btn-sm btn-secondary" onclick="editRolePerms('${r.id}')">Berechtigungen</button>
              <button class="btn btn-sm btn-danger" onclick="deleteRole('${r.id}','${escHtml(r.name)}')">🗑</button>
            </div>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:4px">${r.permissions.slice(0,8).map(p => `<span class="badge badge-primary" style="font-size:10px">${p}</span>`).join('')}${r.permissions.length>8?`<span class="badge badge-muted">+${r.permissions.length-8}</span>`:''}</div>
        </div>`).join('')}
    </div>`;
  window._allPerms = perms;
}
window.openRoleCreate = () => openModal(`
  <div class="modal-header"><h3 class="modal-title">Rolle erstellen</h3><button class="modal-close" onclick="closeModal()">×</button></div>
  <div class="modal-body"><form id="role-form">
    <div class="form-row">
      <div class="form-group"><label class="form-label">Name *</label><input name="name" class="form-input" required></div>
      <div class="form-group"><label class="form-label">Farbe</label><input name="color" type="color" class="form-input" value="#7c3aed" style="height:42px;padding:4px 8px"></div>
    </div>
    <div class="form-group"><label class="form-label">Priorität (höher = mehr Rechte)</label><input name="priority" type="number" class="form-input" value="1"></div>
  </form></div>
  <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button><button class="btn btn-primary" onclick="submitRoleCreate()">Erstellen</button></div>`);
window.submitRoleCreate = async () => {
  const d = Object.fromEntries(new FormData(document.getElementById('role-form')));
  try { await api.post('/api/roles', d); closeModal(); toast('Rolle erstellt'); renderAdminTab('roles'); } catch(e) { toast(e.message,'error'); }
};
window.deleteRole = (id, name) => confirm(`Rolle "${name}" wirklich löschen?`, async () => {
  try { await api.del(`/api/roles/${id}`); toast('Gelöscht'); renderAdminTab('roles'); } catch(e) { toast(e.message,'error'); }
});
window.editRolePerms = async (id) => {
  const roles = await api.get('/api/roles').catch(() => []);
  const role = roles.find(r => r.id === id);
  const allPerms = window._allPerms || await api.get('/api/admin/permissions').catch(() => []);
  if (!role) return;
  const cur = new Set(role.permissions);
  openModal(`
    <div class="modal-header"><h3 class="modal-title">Berechtigungen: ${escHtml(role.name)}</h3><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body">
      <div class="perm-grid">
        ${allPerms.map(p => `
          <div class="perm-item">
            <span class="perm-label" style="font-size:11px">${p.key}</span>
            <label class="toggle"><input type="checkbox" id="perm_${p.key}" ${cur.has(p.key)?'checked':''}><span class="toggle-slider"></span></label>
          </div>`).join('')}
      </div>
    </div>
    <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button><button class="btn btn-primary" onclick="submitRolePerms('${id}')">Speichern</button></div>`, true);
  window._allPermsCache = allPerms;
};
window.submitRolePerms = async (id) => {
  const perms = (window._allPermsCache||[]).filter(p => document.getElementById(`perm_${p.key}`)?.checked).map(p => p.key);
  try { await api.patch(`/api/roles/${id}/permissions`, { permissions: perms }); closeModal(); toast('Berechtigungen gespeichert'); renderAdminTab('roles'); } catch(e) { toast(e.message,'error'); }
};

async function renderAdminRankSettings(cont) {
  const roles = await api.get('/api/roles');
  cont.innerHTML = `
    <div class="section-header"><div class="section-title">Rank Settings</div><div class="badge badge-info">Rollenpriorität steuert Verwaltungshoheit</div></div>
    <div class="table-wrap"><table>
      <thead><tr><th>Rolle</th><th>Priorität</th><th>Farbe</th><th>Flags</th><th>Aktionen</th></tr></thead>
      <tbody>
        ${roles.map(r => `<tr>
          <td><b>${escHtml(r.name)}</b></td>
          <td>${Number(r.priority || 0)}</td>
          <td><span class="badge" style="background:${escHtml(r.color || '#7c3aed')};color:#fff">${escHtml(r.color || '')}</span></td>
          <td>${r.is_admin ? '<span class="badge badge-danger">Admin</span>' : ''} ${r.is_tech ? '<span class="badge badge-info">Techniker</span>' : ''}</td>
          <td><button class="btn btn-sm btn-secondary" onclick="openRankEdit('${r.id}')">Bearbeiten</button></td>
        </tr>`).join('')}
      </tbody>
    </table></div>`;
  window._rankRoles = roles;
}

window.openRankEdit = async (id) => {
  const role = (window._rankRoles || []).find(r => r.id === id) || (await api.get('/api/roles')).find(r => r.id === id);
  if (!role) return toast('Rolle nicht gefunden', 'error');
  openModal(`
    <div class="modal-header"><h3 class="modal-title">Rank bearbeiten: ${escHtml(role.name)}</h3><button class="modal-close" onclick="closeModal()">×</button></div>
    <div class="modal-body"><form id="rank-edit-form">
      <div class="form-row">
        <div class="form-group"><label class="form-label">Name</label><input name="name" class="form-input" value="${escHtml(role.name)}"></div>
        <div class="form-group"><label class="form-label">Farbe</label><input name="color" type="color" class="form-input" value="${escHtml(role.color || '#7c3aed')}" style="height:42px;padding:4px 8px"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Priorität</label><input name="priority" type="number" class="form-input" value="${Number(role.priority || 0)}"></div>
        <div class="form-group"><label class="form-label">Discord-Rolle ID</label><input name="discord_role_id" class="form-input" value="${escHtml(role.discord_role_id || '')}"></div>
      </div>
      <div class="perm-grid">
        <div class="perm-item"><span class="perm-label">Als Admin markieren</span><label class="toggle"><input type="checkbox" name="is_admin" ${role.is_admin ? 'checked' : ''}><span class="toggle-slider"></span></label></div>
        <div class="perm-item"><span class="perm-label">Als Techniker markieren</span><label class="toggle"><input type="checkbox" name="is_tech" ${role.is_tech ? 'checked' : ''}><span class="toggle-slider"></span></label></div>
        <div class="perm-item"><span class="perm-label">Team-Rolle sichtbar</span><label class="toggle"><input type="checkbox" name="is_team" ${role.is_team ? 'checked' : ''}><span class="toggle-slider"></span></label></div>
      </div>
    </form></div>
    <div class="modal-footer"><button class="btn btn-secondary" onclick="closeModal()">Abbrechen</button><button class="btn btn-primary" onclick="submitRankEdit('${id}')">Speichern</button></div>
  `, true);
};

window.submitRankEdit = async (id) => {
  const f = document.getElementById('rank-edit-form');
  const d = Object.fromEntries(new FormData(f));
  d.priority = Number(d.priority || 0);
  d.is_admin = f.querySelector('[name=is_admin]').checked ? 1 : 0;
  d.is_tech = f.querySelector('[name=is_tech]').checked ? 1 : 0;
  d.is_team = f.querySelector('[name=is_team]').checked ? 1 : 0;
  try {
    await api.patch(`/api/roles/${id}`, d);
    closeModal();
    toast('Rank gespeichert');
    renderAdminTab('rank');
  } catch (e) { toast(e.message, 'error'); }
};

async function renderAdminDiscord(cont) {
  const settings = await api.get('/api/admin/settings');
  const logs = await api.get('/api/admin/audit-logs?action=discord&limit=50').catch(() => []);
  cont.innerHTML = `
    <div class="section-header"><div class="section-title">Discord Settings & Sync Logs</div></div>
    <div class="glass" style="padding:20px;border-radius:var(--radius-lg);margin-bottom:14px">
      <form id="discord-settings-form">
        <div class="form-group"><label class="form-label">Webhook URL</label><input name="discord_webhook_url" class="form-input" value="${escHtml(settings.discord_webhook_url || '')}"></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-primary" onclick="saveDiscordSettings()">Speichern</button>
          <button type="button" class="btn btn-secondary" onclick="testDiscordWebhook()">Test-Webhook</button>
          <button type="button" class="btn btn-secondary" onclick="triggerDiscordSync()">Sync starten</button>
        </div>
      </form>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Zeit</th><th>Aktion</th><th>Actor</th><th>Beschreibung</th></tr></thead>
      <tbody>${logs.length ? logs.map(l => `<tr><td style="font-size:12px;color:var(--text-faint)">${fmtDateTime(l.created_at)}</td><td>${escHtml(l.action)}</td><td>${escHtml(l.actor_name || 'System')}</td><td>${escHtml(l.description || '–')}</td></tr>`).join('') : '<tr><td colspan="4" style="color:var(--text-faint)">Keine Discord-Logs vorhanden</td></tr>'}</tbody>
    </table></div>`;
}

window.saveDiscordSettings = async () => {
  const f = document.getElementById('discord-settings-form');
  const d = Object.fromEntries(new FormData(f));
  try { await api.patch('/api/admin/settings', d); toast('Discord Settings gespeichert'); } catch (e) { toast(e.message, 'error'); }
};

window.testDiscordWebhook = async () => {
  try {
    await api.post('/api/admin/discord/test-webhook', {});
    toast('Webhook-Test erfolgreich gesendet');
    renderAdminTab('discord');
  } catch (e) { toast(e.message, 'error'); }
};

window.triggerDiscordSync = async () => {
  try {
    const r = await api.post('/api/admin/discord/sync', {});
    toast(r.message || 'Discord Sync gestartet');
    renderAdminTab('discord');
  } catch (e) { toast(e.message, 'error'); }
};

async function renderAdminSecurity(cont) {
  const stats = await api.get('/api/admin/stats').catch(() => ({}));
  const recentAuth = await api.get('/api/admin/audit-logs?action=auth.login&limit=30').catch(() => []);
  cont.innerHTML = `
    <div class="section-header"><div class="section-title">Sicherheitsübersicht</div></div>
    <div class="cards-grid" style="margin-bottom:16px">
      <div class="stat-card"><div class="stat-card-lbl">Unbestätigte Nutzer</div><div class="stat-card-val">${stats.users?.pending || 0}</div></div>
      <div class="stat-card" style="--card-accent:var(--danger)"><div class="stat-card-lbl">Gesperrte Nutzer</div><div class="stat-card-val">${stats.users?.disabled || 0}</div></div>
      <div class="stat-card" style="--card-accent:var(--warning)"><div class="stat-card-lbl">Offene Tickets</div><div class="stat-card-val">${stats.tickets?.open || 0}</div></div>
      <div class="stat-card" style="--card-accent:var(--secondary)"><div class="stat-card-lbl">Kritische Tracking-Fälle</div><div class="stat-card-val">${stats.tracking?.kritisch || 0}</div></div>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Zeit</th><th>Nutzer</th><th>Aktion</th><th>IP</th></tr></thead>
      <tbody>${recentAuth.length ? recentAuth.map(l => `<tr><td style="font-size:12px;color:var(--text-faint)">${fmtDateTime(l.created_at)}</td><td>${escHtml(l.actor_name || '–')}</td><td>${escHtml(l.action)}</td><td style="font-size:12px;color:var(--text-muted)">${escHtml(l.ip || '–')}</td></tr>`).join('') : '<tr><td colspan="4" style="color:var(--text-faint)">Keine Login-Logs</td></tr>'}</tbody>
    </table></div>`;
}

async function renderAdminTickets(cont) {
  const tickets = await api.get('/api/tickets');
  cont.innerHTML = `
    <div class="section-header"><div class="section-title">Alle Tickets <span>${tickets.length}</span></div></div>
    <div class="table-wrap"><table>
      <thead><tr><th>Titel</th><th>Kategorie</th><th>Priorität</th><th>Status</th><th>Ersteller</th><th>Datum</th><th>Aktionen</th></tr></thead>
      <tbody>${tickets.map(t => `<tr>
        <td><b>${escHtml(t.title)}</b></td>
        <td style="font-size:12px;color:var(--text-muted)">${escHtml(t.category)}</td>
        <td>${priorityBadge(t.priority)}</td>
        <td>${statusBadge(t.status)}</td>
        <td style="font-size:12px">${escHtml(t.creator_name||'–')}</td>
        <td style="font-size:12px;color:var(--text-faint)">${fmtDate(t.created_at)}</td>
        <td><button class="btn btn-sm btn-secondary" onclick="viewTicket('${t.id}')">Öffnen</button></td>
      </tr>`).join('')}</tbody>
    </table></div>`;
}

async function renderAdminApps(cont) {
  const apps = await api.get('/api/applications');
  cont.innerHTML = `
    <div class="section-header"><div class="section-title">Alle Anträge <span>${apps.length}</span></div></div>
    <div class="table-wrap"><table>
      <thead><tr><th>Typ</th><th>Antragsteller</th><th>Gewünschte Rolle</th><th>Status</th><th>Datum</th><th>Aktionen</th></tr></thead>
      <tbody>${apps.map(a => `<tr>
        <td><b>${escHtml(a.type)}</b></td>
        <td>${escHtml(a.applicant_name||'–')}</td>
        <td>${escHtml(a.requested_role||'–')}</td>
        <td>${statusBadge(a.status)}</td>
        <td style="font-size:12px;color:var(--text-faint)">${fmtDate(a.created_at)}</td>
        <td>
          <div style="display:flex;gap:4px">
            <button class="btn btn-sm btn-secondary" onclick="viewApp('${a.id}')">Ansehen</button>
            ${a.status==='Offen'?`<button class="btn btn-sm btn-success" onclick="approveApp('${a.id}')">✓</button><button class="btn btn-sm btn-danger" onclick="rejectApp('${a.id}')">✕</button>`:''}
          </div>
        </td>
      </tr>`).join('')}</tbody>
    </table></div>`;
}

async function renderAdminAudit(cont) {
  const logs = await api.get('/api/admin/audit-logs?limit=100');
  cont.innerHTML = `
    <div class="section-header"><div class="section-title">Audit Logs <span>${logs.length}</span></div></div>
    <div class="table-wrap"><table>
      <thead><tr><th>Zeitpunkt</th><th>Aktion</th><th>Ausgeführt von</th><th>Betroffene Entität</th><th>Beschreibung</th></tr></thead>
      <tbody>${logs.map(l => `<tr>
        <td style="font-size:12px;white-space:nowrap;color:var(--text-faint)">${fmtDateTime(l.created_at)}</td>
        <td><span class="badge badge-${l.action.includes('delete')||l.action.includes('disabled')?'danger':l.action.includes('create')?'success':'info'}">${escHtml(l.action)}</span></td>
        <td style="font-size:12px">${escHtml(l.actor_name||l.actor_id||'System')}</td>
        <td style="font-size:12px;color:var(--text-muted)">${l.entity_type?`${l.entity_type}`:''} ${l.entity_id?`<code style="font-size:10px;background:var(--bg);padding:1px 4px;border-radius:3px">${l.entity_id.slice(0,8)}</code>`:''}</td>
        <td style="font-size:12px;color:var(--text-muted)">${escHtml(l.description||'–')}</td>
      </tr>`).join('')}</tbody>
    </table></div>`;
}

async function renderAdminSettings(cont) {
  const settings = await api.get('/api/admin/settings');
  cont.innerHTML = `
    <div class="section-header"><div class="section-title">Systemeinstellungen</div></div>
    <div class="glass" style="padding:24px;border-radius:var(--radius-lg);max-width:600px">
      <form id="settings-form">
        <div class="form-group"><label class="form-label">Website-Name</label><input name="site_name" class="form-input" value="${escHtml(settings.site_name||'Medical Academy Hub')}"></div>
        <div class="form-group"><label class="form-label">Discord WebHook URL (Ticket-Benachrichtigungen)</label><input name="discord_webhook_url" class="form-input" type="url" value="${escHtml(settings.discord_webhook_url||'')}"></div>
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:16px">
          <label class="toggle"><input type="checkbox" name="maintenance_mode" ${settings.maintenance_mode==='1'?'checked':''}><span class="toggle-slider"></span></label>
          <span style="font-size:14px">Wartungsmodus aktivieren</span>
        </div>
        <button type="button" class="btn btn-primary" onclick="saveSettings()">Einstellungen speichern</button>
      </form>
    </div>`;
  window.saveSettings = async () => {
    const f = document.getElementById('settings-form');
    const d = Object.fromEntries(new FormData(f));
    d.maintenance_mode = f.querySelector('[name=maintenance_mode]')?.checked ? '1' : '0';
    try { await api.patch('/api/admin/settings', d); toast('Einstellungen gespeichert'); } catch(e) { toast(e.message,'error'); }
  };
}

// ── Settings ──────────────────────────────────────────────────────────────────
views.settings = async (main) => {
  const u = state.user;
  const profile = await api.get('/api/me/profile').catch(() => null);
  const progress = profile?.progress;
  const progressItems = [
    ['A1', progress?.a1_status || 'Offen'],
    ['A2', progress?.a2_status || 'Offen'],
    ['A3', progress?.a3_status || 'Offen'],
    ['Einweisung', progress?.einweisung || 'Offen'],
  ];
  const historyItems = [
    ...(profile?.user?.profile_history || []),
    ...(profile?.tracking_history || []).map((h) => ({
      at: h.changed_at,
      text: `${h.field}: ${h.old_value || '∅'} → ${h.new_value || '∅'}`,
      by: h.changed_by,
    })),
  ].slice(0, 30);
  const skills = profile?.user?.skills || [];
  const availability = profile?.user?.availability_status || 'Unbekannt';
  const availabilityNote = profile?.user?.availability_note || '';

  main.innerHTML = `
    <div style="max-width:560px;margin:0 auto">
      <div class="section-header"><div class="section-title">Einstellungen</div></div>

      <div class="glass" style="padding:24px;border-radius:var(--radius-lg);margin-bottom:16px">
        <div style="display:flex;align-items:center;gap:14px;margin-bottom:20px">
          ${u.discord_avatar_url ? `<img src="${escHtml(u.discord_avatar_url)}" style="width:64px;height:64px;border-radius:50%;border:2px solid var(--border-s)">` : ''}
          <div>
            <div style="font-size:18px;font-weight:700">${escHtml(u.name||u.discord_username)}</div>
            <div style="font-size:13px;color:var(--text-muted)">${u.roles?.map(r=>`<span class="badge badge-primary" style="margin-right:4px"><span class="role-dot" style="background:${r.color}"></span>${r.name}</span>`).join('')||escHtml(u.rang)}</div>
          </div>
        </div>
        <div class="detail-grid">
          <div class="detail-item"><label>Discord Username</label><span>${escHtml(u.discord_username||'–')}</span></div>
          <div class="detail-item"><label>Discord ID</label><span style="font-size:12px;color:var(--text-faint)">${escHtml(u.discord_user_id||'–')}</span></div>
          <div class="detail-item"><label>Dienstnummer</label><span>${escHtml(u.dienstnummer||'–')}</span></div>
          <div class="detail-item"><label>Rang</label><span>${escHtml(u.rang||'–')}</span></div>
        </div>
      </div>

      <div class="glass" style="padding:24px;border-radius:var(--radius-lg);margin-bottom:16px">
        <div style="font-weight:600;margin-bottom:14px">Profil-Einstellungen</div>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
          <div><div style="font-size:14px;font-weight:500">Discord Avatar synchronisieren</div><div style="font-size:12px;color:var(--text-faint)">Avatar automatisch von Discord aktualisieren</div></div>
          <label class="toggle"><input type="checkbox" id="avatar-sync" ${u.discord_avatar_sync?'checked':''}><span class="toggle-slider"></span></label>
        </div>
        <button class="btn btn-primary" onclick="saveProfileSettings()">Speichern</button>
      </div>

      <div class="glass" style="padding:24px;border-radius:var(--radius-lg);margin-bottom:16px">
        <div class="section-header" style="margin-bottom:10px"><div class="section-title">Member-Profil</div><button class="btn btn-sm btn-secondary" onclick="navigate('tracking')">Tracking öffnen</button></div>
        <div class="detail-grid" style="margin-bottom:14px">
          ${progressItems.map(([label, val]) => `<div class="detail-item"><label>${label}</label><span>${statusBadge(val)}</span></div>`).join('')}
        </div>
        <div class="form-group">
          <label class="form-label">Skills (Komma-getrennt)</label>
          <input id="profile-skills" class="form-input" value="${escHtml(skills.join(', '))}" placeholder="z. B. Trauma, Funk, Führung">
        </div>
        <div class="form-row">
          <div class="form-group">
            <label class="form-label">Verfügbarkeit</label>
            <select id="profile-availability" class="form-input">
              ${['Unbekannt','Verfügbar','Teilweise verfügbar','Nicht verfügbar'].map(v => `<option value="${v}"${availability===v?' selected':''}>${v}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">Hinweis</label>
            <input id="profile-availability-note" class="form-input" value="${escHtml(availabilityNote)}" placeholder="z. B. nur abends">
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">Historie-Eintrag</label>
          <input id="profile-history-event" class="form-input" placeholder="z. B. Zusatzqualifikation abgeschlossen">
        </div>
        <div style="display:flex;justify-content:flex-end"><button class="btn btn-primary" onclick="saveMemberProfile()">Profil speichern</button></div>
      </div>

      <div class="glass" style="padding:20px;border-radius:var(--radius-lg);margin-bottom:16px">
        <div style="font-weight:600;margin-bottom:10px">Historie</div>
        ${historyItems.length ? `<div style="display:flex;flex-direction:column;gap:8px;max-height:220px;overflow:auto">${historyItems.map(h => `<div class="glass" style="padding:10px;border-radius:10px"><div style="font-size:12px;color:var(--text-muted)">${escHtml(h.text || '–')}</div><div style="font-size:11px;color:var(--text-faint);margin-top:4px">${timeAgo(h.at)}</div></div>`).join('')}</div>` : '<p style="font-size:13px;color:var(--text-faint)">Noch keine Historie.</p>'}
      </div>

      <div class="glass" style="padding:20px;border-radius:var(--radius-lg);margin-bottom:16px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
          <div>
            <div style="font-weight:600">Minigame als optionaler Bereich</div>
            <div style="font-size:12px;color:var(--text-faint)">Minigame wird nur angezeigt, wenn es serverseitig aktiviert ist.</div>
          </div>
          <span class="badge ${Number(u.features?.minigame_enabled || 0) ? 'badge-success' : 'badge-muted'}">${Number(u.features?.minigame_enabled || 0) ? 'Aktiv' : 'Deaktiviert'}</span>
        </div>
      </div>

      <div class="glass" style="padding:20px;border-radius:var(--radius-lg)">
        <div style="font-weight:600;margin-bottom:12px">Konto</div>
        <button class="btn btn-danger" onclick="logout()">Abmelden</button>
      </div>
    </div>`;

  window.saveProfileSettings = async () => {
    const avatarSync = document.getElementById('avatar-sync').checked ? 1 : 0;
    try { await api.patch('/api/me', { discord_avatar_sync: avatarSync }); toast('Gespeichert'); } catch(e) { toast(e.message,'error'); }
  };

  window.saveMemberProfile = async () => {
    const skillsCsv = document.getElementById('profile-skills').value;
    const availability_status = document.getElementById('profile-availability').value;
    const availability_note = document.getElementById('profile-availability-note').value;
    const profile_history_event = document.getElementById('profile-history-event').value;
    const skillsArr = skillsCsv.split(',').map(s => s.trim()).filter(Boolean);
    try {
      const r = await api.patch('/api/me', { skills: skillsArr, availability_status, availability_note, profile_history_event });
      state.user = { ...state.user, ...(r.user || {}) };
      toast('Member-Profil aktualisiert');
      renderRoute('settings');
    } catch (e) { toast(e.message, 'error'); }
  };
};

// ── Error view helper ─────────────────────────────────────────────────────────
function errView(e) {
  return `<div class="empty-state"><div class="empty-state-icon">⚠</div><h3>Fehler beim Laden</h3><p>${escHtml(e.message)}</p></div>`;
}

// ═══════════════════════════════════════════════════════════════════════════════
// Init
// ═══════════════════════════════════════════════════════════════════════════════
window.addEventListener('DOMContentLoaded', async () => {
  // Check URL params for auth feedback
  const params = new URLSearchParams(window.location.search);
  const authStatus = params.get('auth_status');
  const authError = params.get('auth_error');

  // Try to load current user
  try {
    state.user = await api.get('/api/me');
  } catch (e) {
    const isOffline = !e || e.status === 503 || e.name === 'TypeError' || /Failed to fetch|NetworkError/i.test(String(e.message || ''));
    if (isOffline) {
      document.getElementById('offline-screen').classList.remove('hidden');
      return;
    }
    // Show login or pending based on status/error
    document.getElementById('login-screen').classList.remove('hidden');
    if (authStatus === 'pending') {
      document.getElementById('login-screen').classList.add('hidden');
      document.getElementById('pending-screen').classList.remove('hidden');
    } else if (authError) {
      const msgs = { cancelled: 'Login abgebrochen.', disabled: 'Dein Account ist gesperrt.', failed: 'Login fehlgeschlagen. Bitte versuche es erneut.' };
      const el = document.getElementById('login-status');
      el.textContent = msgs[authError] || 'Login fehlgeschlagen.';
      el.className = `login-status ${authError === 'disabled' ? 'error' : 'warning'}`;
      el.classList.remove('hidden');
    }
    if (authStatus || authError) history.replaceState(null, '', '/');
    return;
  }

  if (!state.user.confirmed) {
    document.getElementById('pending-screen').classList.remove('hidden');
    return;
  }

  // User is authenticated and confirmed
  document.getElementById('app').classList.remove('hidden');
  if (authStatus || authError) history.replaceState(null, '', '/');

  // Render sidebar
  renderSidebar();

  // Load initial data
  await Promise.all([loadDashboardStats(), loadOpenTickets(), loadOpenApplications(), loadNotifications()]);

  // Determine initial route
  const path = window.location.pathname.replace(/^\//, '') || 'dashboard';
  const validRoutes = ['dashboard','search','tracking','calendar','special-events','applications','tickets','team-chat','minigame','admin','settings'];
  const initialRoute = validRoutes.includes(path) ? path : 'dashboard';
  navigate(initialRoute);

  // Connect SSE
  connectSSE();

  if (!Number(state.user.onboarding_completed || 0)) {
    openFirstLoginOnboarding();
  }

  // Handle back/forward
  window.addEventListener('popstate', (e) => {
    const r = e.state?.route || 'dashboard';
    state.route = r;
    document.getElementById('page-title').textContent = ROUTE_TITLES[r] || r;
    document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
    const activeNav = document.querySelector(`[data-route="${r}"]`);
    if (activeNav) activeNav.classList.add('active');
    renderRoute(r);
  });
});
