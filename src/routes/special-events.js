'use strict';
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDB, getUserPermissions, writeAudit } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { broadcastAll } = require('../sse');

const router = express.Router();

router.get('/', requireAuth, requirePermission('special.view'), (req, res) => {
  const perms = getUserPermissions(req.user.id);
  const isAdmin = perms.has('admin.panel');
  let events = getDB().prepare('SELECT * FROM special_events ORDER BY date ASC').all();
  if (!isAdmin) {
    const userRoleIds = getDB().prepare('SELECT role_id FROM user_roles WHERE user_id = ?').all(req.user.id).map(r => r.role_id);
    events = events.filter(e => {
      const vis = JSON.parse(e.visible_roles || '[]');
      return vis.length === 0 || userRoleIds.some(rid => vis.includes(rid));
    });
  }
  res.json(events);
});

router.get('/:id', requireAuth, requirePermission('special.view'), (req, res) => {
  const ev = getDB().prepare('SELECT * FROM special_events WHERE id = ?').get(req.params.id);
  if (!ev) return res.status(404).json({ error: 'Not found' });
  res.json(ev);
});

router.post('/', requireAuth, requirePermission('special.create'), (req, res) => {
  const { title, description, date, time, required, visible_roles, repeat, reminder } = req.body;
  if (!title?.trim() || !date) return res.status(400).json({ error: 'title and date required' });
  const id = uuidv4();
  getDB().prepare(`
    INSERT INTO special_events (id, title, description, date, time, required, visible_roles, repeat, reminder, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, title.trim(), description || null, date, time || null, required ? 1 : 0,
    JSON.stringify(visible_roles || []), repeat || 'none', reminder ? 1 : 0, req.user.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'special.created', entityType: 'special', entityId: id, description: title, ip: req.ip });
  broadcastAll('special_events:update', { action: 'created', id });
  res.status(201).json({ id });
});

router.patch('/:id', requireAuth, requirePermission('special.edit'), (req, res) => {
  const ev = getDB().prepare('SELECT * FROM special_events WHERE id = ?').get(req.params.id);
  if (!ev) return res.status(404).json({ error: 'Not found' });
  const allowed = ['title','description','date','time','required','visible_roles','repeat','reminder'];
  const updates = {};
  for (const k of allowed) if (req.body[k] !== undefined) updates[k] = k === 'visible_roles' ? JSON.stringify(req.body[k]) : req.body[k];
  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });
  const clauses = Object.keys(updates).map(k => `${k} = ?`).join(', ');
  getDB().prepare(`UPDATE special_events SET ${clauses}, updated_at = datetime('now') WHERE id = ?`).run(...Object.values(updates), req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'special.edited', entityType: 'special', entityId: req.params.id, ip: req.ip });
  broadcastAll('special_events:update', { action: 'edited', id: req.params.id });
  res.json({ ok: true });
});

router.delete('/:id', requireAuth, requirePermission('special.delete'), (req, res) => {
  const ev = getDB().prepare('SELECT * FROM special_events WHERE id = ?').get(req.params.id);
  if (!ev) return res.status(404).json({ error: 'Not found' });
  getDB().prepare('DELETE FROM special_events WHERE id = ?').run(req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'special.deleted', entityType: 'special', entityId: req.params.id, ip: req.ip });
  broadcastAll('special_events:update', { action: 'deleted', id: req.params.id });
  res.json({ ok: true });
});

// RSVP – confirm or reject attendance
router.post('/:id/rsvp', requireAuth, (req, res) => {
  const { action } = req.body; // 'confirm' | 'reject'
  if (!['confirm', 'reject'].includes(action)) return res.status(400).json({ error: 'action must be confirm or reject' });
  const ev = getDB().prepare('SELECT * FROM special_events WHERE id = ?').get(req.params.id);
  if (!ev) return res.status(404).json({ error: 'Not found' });
  const confirmations = JSON.parse(ev.confirmations || '[]');
  const rejections = JSON.parse(ev.rejections || '[]');
  const uid = req.user.id;
  if (action === 'confirm') {
    if (!confirmations.includes(uid)) confirmations.push(uid);
    const ri = rejections.indexOf(uid); if (ri > -1) rejections.splice(ri, 1);
  } else {
    if (!rejections.includes(uid)) rejections.push(uid);
    const ci = confirmations.indexOf(uid); if (ci > -1) confirmations.splice(ci, 1);
  }
  getDB().prepare('UPDATE special_events SET confirmations = ?, rejections = ?, updated_at = datetime(\'now\') WHERE id = ?')
    .run(JSON.stringify(confirmations), JSON.stringify(rejections), req.params.id);
  res.json({ ok: true });
});

module.exports = router;
