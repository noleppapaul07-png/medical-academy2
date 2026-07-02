'use strict';
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDB, writeAudit } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { broadcastAll } = require('../sse');

const router = express.Router();
const VALID_STATUSES = ['Offen', 'In Bearbeitung', 'Bestanden', 'Mangelhaft', 'Durchgefallen', 'Nachprüfung nötig'];

router.get('/', requireAuth, requirePermission('tracking.view'), (req, res) => {
  const { q, kritisch, a1_status, a2_status, a3_status } = req.query;
  let sql = 'SELECT * FROM tracking_entries WHERE 1=1';
  const params = [];
  if (q) { sql += ' AND (name LIKE ? OR dienstnummer LIKE ? OR rolle LIKE ? OR discord_id LIKE ?)'; params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`); }
  if (kritisch === 'true') { sql += ' AND kritisch = 1'; }
  if (a1_status) { sql += ' AND a1_status = ?'; params.push(a1_status); }
  if (a2_status) { sql += ' AND a2_status = ?'; params.push(a2_status); }
  if (a3_status) { sql += ' AND a3_status = ?'; params.push(a3_status); }
  sql += ' ORDER BY updated_at DESC';
  res.json(getDB().prepare(sql).all(...params));
});

router.get('/stats', requireAuth, requirePermission('tracking.view'), (_req, res) => {
  const db = getDB();
  const all = db.prepare('SELECT * FROM tracking_entries').all();
  const kritischStatuses = ['Mangelhaft', 'Durchgefallen', 'Nachprüfung nötig'];
  const isDone = e => ['Bestanden'].includes(e.a1_status) && ['Bestanden'].includes(e.a2_status) && ['Bestanden'].includes(e.a3_status);
  const isPartial = e => !isDone(e) && (e.a1_status !== 'Offen' || e.a2_status !== 'Offen' || e.a3_status !== 'Offen');
  const isKritisch = e => e.kritisch || kritischStatuses.includes(e.a1_status) || kritischStatuses.includes(e.a2_status) || kritischStatuses.includes(e.a3_status);
  res.json({
    total: all.length,
    offen: all.filter(e => e.a1_status === 'Offen' && e.a2_status === 'Offen' && e.a3_status === 'Offen').length,
    teilweise: all.filter(isPartial).length,
    fertig: all.filter(isDone).length,
    kritisch: all.filter(isKritisch).length,
  });
});

router.get('/:id/history', requireAuth, requirePermission('tracking.view'), (req, res) => {
  res.json(getDB().prepare('SELECT * FROM tracking_history WHERE tracking_id = ? ORDER BY changed_at DESC').all(req.params.id));
});

router.get('/:id', requireAuth, requirePermission('tracking.view'), (req, res) => {
  const entry = getDB().prepare('SELECT * FROM tracking_entries WHERE id = ?').get(req.params.id);
  if (!entry) return res.status(404).json({ error: 'Not found' });
  res.json(entry);
});

router.post('/', requireAuth, requirePermission('tracking.edit'), (req, res) => {
  const { name, dienstnummer, rang, rolle, discord_id, telefon } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Name required' });
  const id = uuidv4();
  getDB().prepare(`
    INSERT INTO tracking_entries (id, name, dienstnummer, rang, rolle, discord_id, telefon, updated_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, name.trim(), dienstnummer || null, rang || null, rolle || null, discord_id || null, telefon || null, req.user.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'tracking.created', entityType: 'tracking', entityId: id, ip: req.ip });
  broadcastAll('tracking:update', { action: 'created', id });
  res.status(201).json({ id });
});

router.patch('/:id', requireAuth, requirePermission('tracking.edit'), (req, res) => {
  const entry = getDB().prepare('SELECT * FROM tracking_entries WHERE id = ?').get(req.params.id);
  if (!entry) return res.status(404).json({ error: 'Not found' });
  const allowed = ['name','dienstnummer','rang','rolle','discord_id','telefon','a1_status','a2_status','a3_status','einweisung','beobachtung','uebernahmepruefung','kuendigung','kommentar','kritisch','nachpruefung_date'];
  const updates = {};
  for (const k of allowed) if (req.body[k] !== undefined) updates[k] = req.body[k];
  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });

  // Validate status fields
  const statusFields = ['a1_status','a2_status','a3_status','einweisung','beobachtung','uebernahmepruefung'];
  for (const f of statusFields) {
    if (updates[f] && !VALID_STATUSES.includes(updates[f])) return res.status(400).json({ error: `Invalid status for ${f}` });
  }

  // Write history
  const db = getDB();
  const histIns = db.prepare('INSERT INTO tracking_history (id, tracking_id, field, old_value, new_value, changed_by) VALUES (?, ?, ?, ?, ?, ?)');
  for (const [k, v] of Object.entries(updates)) {
    if (entry[k] !== v) histIns.run(uuidv4(), req.params.id, k, String(entry[k] ?? ''), String(v ?? ''), req.user.id);
  }

  // Compute kritisch
  const kritischStatuses = ['Mangelhaft', 'Durchgefallen', 'Nachprüfung nötig'];
  const merged = { ...entry, ...updates };
  const autoKritisch = kritischStatuses.some(s => [merged.a1_status, merged.a2_status, merged.a3_status].includes(s));
  if (autoKritisch && !updates.kritisch) updates.kritisch = 1;

  const clauses = Object.keys(updates).map(k => `${k} = ?`).join(', ');
  db.prepare(`UPDATE tracking_entries SET ${clauses}, updated_at = datetime('now'), updated_by = ? WHERE id = ?`)
    .run(...Object.values(updates), req.user.id, req.params.id);

  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'tracking.edited', entityType: 'tracking', entityId: req.params.id, ip: req.ip });
  broadcastAll('tracking:update', { action: 'edited', id: req.params.id });
  res.json({ ok: true });
});

router.delete('/:id', requireAuth, requirePermission('tracking.delete'), (req, res) => {
  const entry = getDB().prepare('SELECT * FROM tracking_entries WHERE id = ?').get(req.params.id);
  if (!entry) return res.status(404).json({ error: 'Not found' });
  getDB().prepare('DELETE FROM tracking_entries WHERE id = ?').run(req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'tracking.deleted', entityType: 'tracking', entityId: req.params.id, ip: req.ip });
  broadcastAll('tracking:update', { action: 'deleted', id: req.params.id });
  res.json({ ok: true });
});

module.exports = router;
