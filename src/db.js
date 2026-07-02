'use strict';
const Database = require('better-sqlite3');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const DB_PATH = path.join(__dirname, '../data/mah.sqlite');
let db;

function getDB() {
  if (!db) {
    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
  }
  return db;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id                  TEXT PRIMARY KEY,
  discord_user_id     TEXT UNIQUE,
  discord_username    TEXT,
  discord_avatar_url  TEXT,
  discord_avatar_sync INTEGER NOT NULL DEFAULT 1,
  name                TEXT,
  vorname             TEXT,
  nachname            TEXT,
  dienstnummer        TEXT UNIQUE,
  telefon             TEXT,
  rang                TEXT NOT NULL DEFAULT 'Mitglied',
  onboarding_role     TEXT,
  kurzbeschreibung    TEXT,
  skills_json         TEXT NOT NULL DEFAULT '[]',
  availability_status TEXT,
  availability_note   TEXT,
  profile_history_json TEXT NOT NULL DEFAULT '[]',
  onboarding_completed INTEGER NOT NULL DEFAULT 0,
  confirmed           INTEGER NOT NULL DEFAULT 0,
  disabled            INTEGER NOT NULL DEFAULT 0,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now')),
  last_login          TEXT
);

CREATE TABLE IF NOT EXISTS roles (
  id               TEXT PRIMARY KEY,
  name             TEXT UNIQUE NOT NULL,
  color            TEXT NOT NULL DEFAULT '#7c3aed',
  priority         INTEGER NOT NULL DEFAULT 0,
  is_admin         INTEGER NOT NULL DEFAULT 0,
  is_tech          INTEGER NOT NULL DEFAULT 0,
  is_team          INTEGER NOT NULL DEFAULT 1,
  discord_role_id  TEXT,
  created_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS permissions (
  key         TEXT PRIMARY KEY,
  description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id        TEXT NOT NULL,
  permission_key TEXT NOT NULL,
  PRIMARY KEY (role_id, permission_key),
  FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
  FOREIGN KEY (permission_key) REFERENCES permissions(key) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id     TEXT NOT NULL,
  role_id     TEXT NOT NULL,
  assigned_by TEXT,
  assigned_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, role_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS tracking_entries (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT,
  name               TEXT NOT NULL,
  dienstnummer       TEXT,
  rang               TEXT,
  rolle              TEXT,
  discord_id         TEXT,
  telefon            TEXT,
  a1_status          TEXT NOT NULL DEFAULT 'Offen',
  a2_status          TEXT NOT NULL DEFAULT 'Offen',
  a3_status          TEXT NOT NULL DEFAULT 'Offen',
  einweisung         TEXT NOT NULL DEFAULT 'Offen',
  beobachtung        TEXT NOT NULL DEFAULT 'Offen',
  uebernahmepruefung TEXT NOT NULL DEFAULT 'Offen',
  kuendigung         INTEGER NOT NULL DEFAULT 0,
  kommentar          TEXT,
  kritisch           INTEGER NOT NULL DEFAULT 0,
  nachpruefung_date  TEXT,
  created_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by         TEXT
);

CREATE TABLE IF NOT EXISTS tracking_history (
  id          TEXT PRIMARY KEY,
  tracking_id TEXT NOT NULL,
  field       TEXT NOT NULL,
  old_value   TEXT,
  new_value   TEXT,
  changed_by  TEXT,
  changed_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS calendar_events (
  id                  TEXT PRIMARY KEY,
  title               TEXT NOT NULL,
  type                TEXT NOT NULL,
  start_time          TEXT NOT NULL,
  end_time            TEXT NOT NULL,
  responsible_user_id TEXT,
  participants        TEXT NOT NULL DEFAULT '[]',
  required_roles      TEXT NOT NULL DEFAULT '[]',
  max_participants    INTEGER NOT NULL DEFAULT 0,
  status              TEXT NOT NULL DEFAULT 'Geplant',
  description         TEXT,
  notes               TEXT,
  created_by          TEXT,
  updated_by          TEXT,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS event_booking_requests (
  id             TEXT PRIMARY KEY,
  event_id       TEXT NOT NULL,
  user_id        TEXT NOT NULL,
  requested_role TEXT,
  comment        TEXT,
  status         TEXT NOT NULL DEFAULT 'Offen',
  reviewed_by    TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (event_id) REFERENCES calendar_events(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS special_events (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  description   TEXT,
  date          TEXT NOT NULL,
  time          TEXT,
  required      INTEGER NOT NULL DEFAULT 0,
  visible_roles TEXT NOT NULL DEFAULT '[]',
  participants  TEXT NOT NULL DEFAULT '[]',
  confirmations TEXT NOT NULL DEFAULT '[]',
  rejections    TEXT NOT NULL DEFAULT '[]',
  repeat        TEXT NOT NULL DEFAULT 'none',
  reminder      INTEGER NOT NULL DEFAULT 0,
  created_by    TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tickets (
  id            TEXT PRIMARY KEY,
  creator_id    TEXT NOT NULL,
  assigned_to   TEXT,
  title         TEXT NOT NULL,
  category      TEXT NOT NULL,
  priority      TEXT NOT NULL DEFAULT 'Normal',
  status        TEXT NOT NULL DEFAULT 'Offen',
  description   TEXT NOT NULL,
  linked_type   TEXT,
  linked_id     TEXT,
  internal_note TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at     TEXT,
  FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS ticket_messages (
  id         TEXT PRIMARY KEY,
  ticket_id  TEXT NOT NULL,
  author_id  TEXT NOT NULL,
  message    TEXT NOT NULL,
  internal   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (ticket_id) REFERENCES tickets(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS applications (
  id             TEXT PRIMARY KEY,
  applicant_id   TEXT,
  applicant_name TEXT,
  discord_id     TEXT,
  type           TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'Offen',
  current_role   TEXT,
  requested_role TEXT,
  reason         TEXT,
  comment        TEXT,
  reviewed_by    TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_threads (
  id              TEXT PRIMARY KEY,
  title           TEXT NOT NULL,
  visibility      TEXT NOT NULL DEFAULT 'team',
  role_ids_json   TEXT NOT NULL DEFAULT '[]',
  context_type    TEXT,
  context_id      TEXT,
  created_by      TEXT,
  is_archived     INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at      TEXT NOT NULL DEFAULT (datetime('now')),
  last_message_at TEXT,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS chat_participants (
  thread_id     TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  last_read_at  TEXT,
  muted         INTEGER NOT NULL DEFAULT 0,
  joined_at     TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (thread_id, user_id),
  FOREIGN KEY (thread_id) REFERENCES chat_threads(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id                  TEXT PRIMARY KEY,
  thread_id           TEXT NOT NULL,
  author_id           TEXT NOT NULL,
  message             TEXT NOT NULL,
  attachments         TEXT NOT NULL DEFAULT '[]',
  mentions            TEXT NOT NULL DEFAULT '[]',
  reply_to_message_id TEXT,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (thread_id) REFERENCES chat_threads(id) ON DELETE CASCADE,
  FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (reply_to_message_id) REFERENCES chat_messages(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          TEXT PRIMARY KEY,
  actor_id    TEXT,
  actor_name  TEXT,
  action      TEXT NOT NULL,
  entity_type TEXT,
  entity_id   TEXT,
  old_value   TEXT,
  new_value   TEXT,
  description TEXT,
  ip          TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notifications (
  id         TEXT PRIMARY KEY,
  user_id    TEXT,
  type       TEXT NOT NULL DEFAULT 'info',
  title      TEXT NOT NULL,
  message    TEXT,
  read       INTEGER NOT NULL DEFAULT 0,
  data       TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

const DEFAULT_PERMISSIONS = [
  ['dashboard.view', 'Dashboard ansehen'],
  ['search.use', 'Globale Suche nutzen'],
  ['user.view', 'Nutzer ansehen'],
  ['user.create', 'Nutzer erstellen'],
  ['user.edit', 'Nutzer bearbeiten'],
  ['user.delete', 'Nutzer löschen'],
  ['user.confirm', 'Nutzer bestätigen'],
  ['tracking.view', 'Tracking ansehen'],
  ['tracking.edit', 'Tracking bearbeiten'],
  ['tracking.delete', 'Tracking-Eintrag löschen'],
  ['calendar.view', 'Kalender ansehen'],
  ['calendar.create', 'Kalender: Termin erstellen'],
  ['calendar.edit', 'Kalender: Termin bearbeiten'],
  ['calendar.delete', 'Kalender: Termin löschen'],
  ['special.view', 'Sondertermine ansehen'],
  ['special.create', 'Sondertermine erstellen'],
  ['special.edit', 'Sondertermine bearbeiten'],
  ['special.delete', 'Sondertermine löschen'],
  ['tickets.create', 'Tickets erstellen'],
  ['tickets.view_own', 'Eigene Tickets ansehen'],
  ['tickets.view_all', 'Alle Tickets ansehen'],
  ['tickets.edit', 'Tickets bearbeiten'],
  ['tickets.delete', 'Tickets löschen'],
  ['applications.create', 'Anträge erstellen'],
  ['applications.view', 'Anträge ansehen'],
  ['applications.approve', 'Anträge annehmen'],
  ['applications.reject', 'Anträge ablehnen'],
  ['admin.panel', 'Admin Panel öffnen'],
  ['admin.audit_logs', 'Audit Logs ansehen'],
  ['roles.manage', 'Rollen verwalten'],
  ['settings.edit', 'Einstellungen bearbeiten'],
  ['security.manage', 'Sicherheit verwalten'],
  ['discord.manage', 'Discord Einstellungen/Sync verwalten'],
  ['sse.manage', 'SSE/Systemstatus verwalten'],
  ['chat.view', 'Team-Chat ansehen'],
  ['chat.post', 'Team-Chat schreiben'],
];

const ALL_PERMS = DEFAULT_PERMISSIONS.map(p => p[0]);

const DEFAULT_ROLES = [
  { name: 'Admin', color: '#ef4444', priority: 9, is_admin: 1, is_tech: 0, permissions: ALL_PERMS },
  {
    name: 'Ausbildungsleitung', color: '#f59e0b', priority: 8, is_admin: 0, is_tech: 0,
    permissions: ['dashboard.view','search.use','user.view','user.edit','user.confirm','tracking.view','tracking.edit','tracking.delete','calendar.view','calendar.create','calendar.edit','calendar.delete','special.view','special.create','special.edit','special.delete','tickets.create','tickets.view_own','tickets.view_all','tickets.edit','applications.create','applications.view','applications.approve','applications.reject','admin.panel','admin.audit_logs','roles.manage','discord.manage','sse.manage','chat.view','chat.post'],
  },
  {
    name: 'Stv. Ausbildungsleitung', color: '#f97316', priority: 7, is_admin: 0, is_tech: 0,
    permissions: ['dashboard.view','search.use','user.view','user.edit','user.confirm','tracking.view','tracking.edit','calendar.view','calendar.create','calendar.edit','calendar.delete','special.view','special.create','special.edit','tickets.create','tickets.view_own','tickets.view_all','tickets.edit','applications.create','applications.view','applications.approve','applications.reject','admin.panel','admin.audit_logs','discord.manage','sse.manage','chat.view','chat.post'],
  },
  {
    name: 'Techniker', color: '#0ea5e9', priority: 6, is_admin: 0, is_tech: 1,
    permissions: ['dashboard.view','search.use','user.view','tracking.view','calendar.view','special.view','tickets.create','tickets.view_own','tickets.view_all','tickets.edit','tickets.delete','applications.create','applications.view','admin.panel','admin.audit_logs','discord.manage','sse.manage','chat.view','chat.post'],
  },
  {
    name: 'Senior Ausbilder', color: '#8b5cf6', priority: 5, is_admin: 0, is_tech: 0,
    permissions: ['dashboard.view','search.use','user.view','tracking.view','tracking.edit','calendar.view','calendar.create','calendar.edit','special.view','special.create','tickets.create','tickets.view_own','applications.create','applications.view','chat.view','chat.post'],
  },
  {
    name: 'Ausbilder', color: '#7c3aed', priority: 4, is_admin: 0, is_tech: 0,
    permissions: ['dashboard.view','search.use','user.view','tracking.view','tracking.edit','calendar.view','calendar.create','special.view','tickets.create','tickets.view_own','applications.create','chat.view','chat.post'],
  },
  {
    name: 'Ausbilder auf Probe', color: '#6d28d9', priority: 3, is_admin: 0, is_tech: 0,
    permissions: ['dashboard.view','search.use','tracking.view','calendar.view','special.view','tickets.create','tickets.view_own','applications.create','chat.view','chat.post'],
  },
  {
    name: 'Reserve Ausbilder', color: '#64748b', priority: 2, is_admin: 0, is_tech: 0,
    permissions: ['dashboard.view','calendar.view','special.view','tickets.create','tickets.view_own','applications.create','chat.view','chat.post'],
  },
  {
    name: 'Mitglied', color: '#475569', priority: 1, is_admin: 0, is_tech: 0,
    permissions: ['dashboard.view','tickets.create','tickets.view_own','applications.create','chat.view','chat.post'],
  },
];

function initDB() {
  const database = getDB();
  database.exec(SCHEMA);

  const userCols = database.prepare("PRAGMA table_info('users')").all().map(c => c.name);
  if (!userCols.includes('vorname')) database.exec('ALTER TABLE users ADD COLUMN vorname TEXT');
  if (!userCols.includes('nachname')) database.exec('ALTER TABLE users ADD COLUMN nachname TEXT');
  if (!userCols.includes('onboarding_role')) database.exec('ALTER TABLE users ADD COLUMN onboarding_role TEXT');
  if (!userCols.includes('kurzbeschreibung')) database.exec('ALTER TABLE users ADD COLUMN kurzbeschreibung TEXT');
  if (!userCols.includes('skills_json')) database.exec("ALTER TABLE users ADD COLUMN skills_json TEXT NOT NULL DEFAULT '[]'");
  if (!userCols.includes('availability_status')) database.exec('ALTER TABLE users ADD COLUMN availability_status TEXT');
  if (!userCols.includes('availability_note')) database.exec('ALTER TABLE users ADD COLUMN availability_note TEXT');
  if (!userCols.includes('profile_history_json')) database.exec("ALTER TABLE users ADD COLUMN profile_history_json TEXT NOT NULL DEFAULT '[]'");
  if (!userCols.includes('onboarding_completed')) database.exec('ALTER TABLE users ADD COLUMN onboarding_completed INTEGER NOT NULL DEFAULT 0');

  const ticketCols = database.prepare("PRAGMA table_info('tickets')").all().map(c => c.name);
  if (!ticketCols.includes('linked_type')) database.exec('ALTER TABLE tickets ADD COLUMN linked_type TEXT');
  if (!ticketCols.includes('linked_id')) database.exec('ALTER TABLE tickets ADD COLUMN linked_id TEXT');

  const chatThreadCols = database.prepare("PRAGMA table_info('chat_threads')").all().map(c => c.name);
  if (!chatThreadCols.includes('visibility')) database.exec("ALTER TABLE chat_threads ADD COLUMN visibility TEXT NOT NULL DEFAULT 'team'");
  if (!chatThreadCols.includes('role_ids_json')) database.exec("ALTER TABLE chat_threads ADD COLUMN role_ids_json TEXT NOT NULL DEFAULT '[]'");

  const colNames = database.prepare("PRAGMA table_info('calendar_events')").all().map(c => c.name);
  if (!colNames.includes('required_roles')) {
    database.exec("ALTER TABLE calendar_events ADD COLUMN required_roles TEXT NOT NULL DEFAULT '[]'");
  }
  if (!colNames.includes('max_participants')) {
    database.exec("ALTER TABLE calendar_events ADD COLUMN max_participants INTEGER NOT NULL DEFAULT 0");
  }

  const insertPerm = database.prepare('INSERT OR IGNORE INTO permissions (key, description) VALUES (?, ?)');
  for (const [key, desc] of DEFAULT_PERMISSIONS) insertPerm.run(key, desc);

  const insertRole = database.prepare('INSERT OR IGNORE INTO roles (id, name, color, priority, is_admin, is_tech) VALUES (?, ?, ?, ?, ?, ?)');
  const insertRolePerm = database.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?, ?)');
  const getRoleByName = database.prepare('SELECT id FROM roles WHERE name = ?');

  for (const role of DEFAULT_ROLES) {
    let existing = getRoleByName.get(role.name);
    if (!existing) {
      const id = uuidv4();
      insertRole.run(id, role.name, role.color, role.priority, role.is_admin, role.is_tech);
      existing = { id };
    }
    for (const perm of role.permissions) insertRolePerm.run(existing.id, perm);
  }

  const insertSetting = database.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  insertSetting.run('site_name', 'Medical Academy Hub');
  insertSetting.run('maintenance_mode', '0');
  insertSetting.run('discord_webhook_url', '');
  insertSetting.run('minigame_enabled', '0');

  console.log('[DB] Initialized successfully');
  return database;
}

function getUserById(id) {
  return getDB().prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function getUserByDiscordId(discordId) {
  return getDB().prepare('SELECT * FROM users WHERE discord_user_id = ?').get(discordId);
}

function getUserRoles(userId) {
  return getDB().prepare(`
    SELECT r.* FROM roles r
    JOIN user_roles ur ON ur.role_id = r.id
    WHERE ur.user_id = ?
    ORDER BY r.priority DESC
  `).all(userId);
}

function getUserPermissions(userId) {
  const rows = getDB().prepare(`
    SELECT DISTINCT rp.permission_key FROM role_permissions rp
    JOIN user_roles ur ON ur.role_id = rp.role_id
    WHERE ur.user_id = ?
  `).all(userId);
  return new Set(rows.map(r => r.permission_key));
}

function hasPermission(userId, permission) {
  return getUserPermissions(userId).has(permission);
}

function writeAudit({ actorId, actorName, action, entityType, entityId, oldValue, newValue, description, ip }) {
  getDB().prepare(`
    INSERT INTO audit_logs (id, actor_id, actor_name, action, entity_type, entity_id, old_value, new_value, description, ip)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    uuidv4(), actorId || null, actorName || null, action,
    entityType || null, entityId || null,
    oldValue != null ? JSON.stringify(oldValue) : null,
    newValue != null ? JSON.stringify(newValue) : null,
    description || null, ip || null
  );
}

function createNotification({ userId, type, title, message, data }) {
  getDB().prepare(`
    INSERT INTO notifications (id, user_id, type, title, message, data)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(uuidv4(), userId || null, type || 'info', title, message || null, data ? JSON.stringify(data) : null);
}

module.exports = { getDB, initDB, getUserById, getUserByDiscordId, getUserRoles, getUserPermissions, hasPermission, writeAudit, createNotification };
