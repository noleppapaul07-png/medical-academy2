'use strict';
const express = require('express');
const { getDB, writeAudit } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { sendWebhookMessage } = require('../services/discord');

const router = express.Router();

// GET /api/admin/stats
router.get('/stats', requireAuth, requirePermission('admin.panel'), (_req, res) => {
  const db = getDB();
  res.json({
    users: {
      total: db.prepare('SELECT COUNT(*) as c FROM users').get().c,
      confirmed: db.prepare('SELECT COUNT(*) as c FROM users WHERE confirmed = 1').get().c,
      pending: db.prepare('SELECT COUNT(*) as c FROM users WHERE confirmed = 0').get().c,
      disabled: db.prepare('SELECT COUNT(*) as c FROM users WHERE disabled = 1').get().c,
    },
    tickets: {
      total: db.prepare('SELECT COUNT(*) as c FROM tickets').get().c,
      open: db.prepare("SELECT COUNT(*) as c FROM tickets WHERE status = 'Offen'").get().c,
      inProgress: db.prepare("SELECT COUNT(*) as c FROM tickets WHERE status = 'In Bearbeitung'").get().c,
    },
    applications: {
      total: db.prepare('SELECT COUNT(*) as c FROM applications').get().c,
      open: db.prepare("SELECT COUNT(*) as c FROM applications WHERE status = 'Offen'").get().c,
    },
    tracking: {
      total: db.prepare('SELECT COUNT(*) as c FROM tracking_entries').get().c,
      kritisch: db.prepare('SELECT COUNT(*) as c FROM tracking_entries WHERE kritisch = 1').get().c,
    },
    calendar: {
      upcoming: db.prepare("SELECT COUNT(*) as c FROM calendar_events WHERE start_time >= datetime('now') AND status != 'Abgesagt'").get().c,
    },
  });
});

// GET /api/admin/audit-logs
router.get('/audit-logs', requireAuth, requirePermission('admin.audit_logs'), (req, res) => {
  const { actor, action, entity_type, limit, offset } = req.query;
  let sql = 'SELECT * FROM audit_logs WHERE 1=1';
  const params = [];
  if (actor) { sql += ' AND (actor_name LIKE ? OR actor_id = ?)'; params.push(`%${actor}%`, actor); }
  if (action) { sql += ' AND action LIKE ?'; params.push(`%${action}%`); }
  if (entity_type) { sql += ' AND entity_type = ?'; params.push(entity_type); }
  sql += ' ORDER BY created_at DESC';
  sql += ` LIMIT ${Math.min(parseInt(limit) || 100, 500)} OFFSET ${parseInt(offset) || 0}`;
  res.json(getDB().prepare(sql).all(...params));
});

// GET /api/admin/settings
router.get('/settings', requireAuth, requirePermission('admin.panel'), (_req, res) => {
  const rows = getDB().prepare('SELECT key, value FROM settings').all();
  const out = {};
  for (const r of rows) out[r.key] = r.value;
  res.json(out);
});

// PATCH /api/admin/settings
router.patch('/settings', requireAuth, requirePermission('settings.edit'), (req, res) => {
  const allowed = ['site_name', 'maintenance_mode', 'discord_webhook_url', 'minigame_enabled'];
  const db = getDB();
  const upd = db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, datetime('now'))");
  for (const k of allowed) {
    if (req.body[k] !== undefined) upd.run(k, String(req.body[k]));
  }
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'settings.updated', ip: req.ip });
  res.json({ ok: true });
});

router.post('/discord/test-webhook', requireAuth, requirePermission('discord.manage'), async (req, res, next) => {
  try {
    const webhook = getDB().prepare("SELECT value FROM settings WHERE key = 'discord_webhook_url'").get()?.value;
    await sendWebhookMessage(webhook, {
      username: 'Medical Academy Hub',
      content: `Webhook-Test erfolgreich (${new Date().toISOString()})`,
    });
    writeAudit({
      actorId: req.user.id,
      actorName: req.user.name,
      action: 'discord.webhook_test',
      entityType: 'discord',
      description: 'Discord webhook test sent',
      ip: req.ip,
    });
    res.json({ ok: true });
  } catch (err) {
    next(Object.assign(new Error(`Discord webhook test failed: ${err.message}`), { status: 400 }));
  }
});

router.post('/discord/sync', requireAuth, requirePermission('discord.manage'), (req, res) => {
  // Placeholder sync action with audit trail; extend with guild role sync worker if needed.
  writeAudit({
    actorId: req.user.id,
    actorName: req.user.name,
    action: 'discord.sync_triggered',
    entityType: 'discord',
    description: 'Manual Discord sync triggered',
    ip: req.ip,
  });
  res.json({ ok: true, message: 'Discord sync triggered' });
});

// GET /api/admin/permissions
router.get('/permissions', requireAuth, requirePermission('admin.panel'), (_req, res) => {
  res.json(getDB().prepare('SELECT * FROM permissions ORDER BY key ASC').all());
});

// GET /api/admin/search - global search
router.get('/search', requireAuth, requirePermission('search.use'), (req, res) => {
  const { q, role, rang, ticketstatus, applicationstatus, from, to, kritisch, open_tickets, open_apps, unconfirmed } = req.query;
  if (!q?.trim() || q.trim().length < 2) return res.status(400).json({ error: 'Query too short' });
  const term = `%${q.trim()}%`;
  const db = getDB();

  let usersSql = `
    SELECT DISTINCT u.id, u.name, u.discord_username, u.dienstnummer, u.rang, u.confirmed
    FROM users u
    LEFT JOIN user_roles ur ON ur.user_id = u.id
    LEFT JOIN roles r ON r.id = ur.role_id
    WHERE (u.name LIKE ? OR u.discord_username LIKE ? OR u.dienstnummer LIKE ? OR u.discord_user_id LIKE ?)
  `;
  const usersParams = [term, term, term, term];
  if (role) { usersSql += ' AND r.name = ?'; usersParams.push(role); }
  if (rang) { usersSql += ' AND u.rang = ?'; usersParams.push(rang); }
  if (unconfirmed === '1') usersSql += ' AND u.confirmed = 0';
  usersSql += ' ORDER BY u.updated_at DESC LIMIT 15';

  let trackingSql = `
    SELECT id, name, dienstnummer, rang, a1_status, a2_status, a3_status, kritisch, updated_at
    FROM tracking_entries
    WHERE name LIKE ? OR dienstnummer LIKE ? OR kommentar LIKE ? OR discord_id LIKE ?
  `;
  const trackingParams = [term, term, term, term];
  if (kritisch === '1') trackingSql += ' AND kritisch = 1';
  trackingSql += ' ORDER BY updated_at DESC LIMIT 15';

  let ticketsSql = `
    SELECT id, title, status, priority, category, updated_at
    FROM tickets
    WHERE title LIKE ? OR description LIKE ?
  `;
  const ticketsParams = [term, term];
  if (ticketstatus) { ticketsSql += ' AND status = ?'; ticketsParams.push(ticketstatus); }
  if (open_tickets === '1') ticketsSql += " AND status IN ('Offen','In Bearbeitung','Wartet auf Antwort')";
  if (from) { ticketsSql += ' AND datetime(created_at) >= datetime(?)'; ticketsParams.push(from); }
  if (to) { ticketsSql += ' AND datetime(created_at) <= datetime(?)'; ticketsParams.push(to); }
  ticketsSql += ' ORDER BY updated_at DESC LIMIT 15';

  let calendarSql = `
    SELECT id, title, type, start_time, status
    FROM calendar_events
    WHERE title LIKE ? OR description LIKE ? OR notes LIKE ?
  `;
  const calendarParams = [term, term, term];
  if (from) { calendarSql += ' AND datetime(start_time) >= datetime(?)'; calendarParams.push(from); }
  if (to) { calendarSql += ' AND datetime(start_time) <= datetime(?)'; calendarParams.push(to); }
  calendarSql += ' ORDER BY start_time ASC LIMIT 15';

  let specialSql = `
    SELECT id, title, date, time
    FROM special_events
    WHERE title LIKE ? OR description LIKE ?
    ORDER BY date ASC LIMIT 15
  `;
  const specialParams = [term, term];

  let appsSql = `
    SELECT id, type, status, applicant_name, requested_role, updated_at
    FROM applications
    WHERE type LIKE ? OR applicant_name LIKE ? OR requested_role LIKE ? OR reason LIKE ?
  `;
  const appsParams = [term, term, term, term];
  if (applicationstatus) { appsSql += ' AND status = ?'; appsParams.push(applicationstatus); }
  if (open_apps === '1') appsSql += " AND status = 'Offen'";
  appsSql += ' ORDER BY updated_at DESC LIMIT 15';

  const logs = db.prepare(`
    SELECT id, action, actor_name, entity_type, description, created_at
    FROM audit_logs
    WHERE action LIKE ? OR actor_name LIKE ? OR description LIKE ?
    ORDER BY created_at DESC LIMIT 15
  `).all(term, term, term);

  const users = db.prepare(usersSql).all(...usersParams);
  const tracking = db.prepare(trackingSql).all(...trackingParams);
  const tickets = db.prepare(ticketsSql).all(...ticketsParams);
  const calendar = db.prepare(calendarSql).all(...calendarParams);
  const special_events = db.prepare(specialSql).all(...specialParams);
  const applications = db.prepare(appsSql).all(...appsParams);
  res.json({ users, tracking, tickets, calendar, special_events, applications, audit_logs: logs });
});

module.exports = router;
