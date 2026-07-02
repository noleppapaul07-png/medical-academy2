'use strict';
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDB, getUserPermissions, writeAudit, createNotification } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { broadcastAdmins, broadcastUser } = require('../sse');

const router = express.Router();

router.get('/', requireAuth, (req, res) => {
  const perms = getUserPermissions(req.user.id);
  const seeAll = perms.has('applications.view');
  const { status, type } = req.query;
  let sql = 'SELECT * FROM applications WHERE 1=1';
  const params = [];
  if (!seeAll) { sql += ' AND applicant_id = ?'; params.push(req.user.id); }
  if (status) { sql += ' AND status = ?'; params.push(status); }
  if (type) { sql += ' AND type = ?'; params.push(type); }
  sql += ' ORDER BY created_at DESC';
  res.json(getDB().prepare(sql).all(...params));
});

router.get('/:id', requireAuth, (req, res) => {
  const app = getDB().prepare('SELECT * FROM applications WHERE id = ?').get(req.params.id);
  if (!app) return res.status(404).json({ error: 'Not found' });
  const perms = getUserPermissions(req.user.id);
  if (!perms.has('applications.view') && app.applicant_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });
  res.json(app);
});

router.post('/', requireAuth, (req, res) => {
  const perms = getUserPermissions(req.user.id);
  if (!perms.has('applications.create')) return res.status(403).json({ error: 'Missing permission' });
  const { type, current_role, requested_role, reason, applicant_name, discord_id } = req.body;
  if (!type) return res.status(400).json({ error: 'type required' });
  const id = uuidv4();
  getDB().prepare(`INSERT INTO applications (id, applicant_id, applicant_name, discord_id, type, current_role, requested_role, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, req.user.id, applicant_name || req.user.name || req.user.discord_username, discord_id || req.user.discord_user_id, type, current_role || null, requested_role || null, reason || null);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'application.created', entityType: 'application', entityId: id, ip: req.ip });
  broadcastAdmins('applications:new', { id, type, applicant: req.user.name || req.user.discord_username });
  res.status(201).json({ id });
});

router.patch('/:id', requireAuth, (req, res) => {
  const perms = getUserPermissions(req.user.id);
  if (!perms.has('applications.view')) return res.status(403).json({ error: 'Access denied' });
  const app = getDB().prepare('SELECT * FROM applications WHERE id = ?').get(req.params.id);
  if (!app) return res.status(404).json({ error: 'Not found' });
  if (req.body.status !== undefined) {
    const target = String(req.body.status);
    if (target === 'Angenommen' && !perms.has('applications.approve')) return res.status(403).json({ error: 'Missing permission: applications.approve' });
    if (target === 'Abgelehnt' && !perms.has('applications.reject')) return res.status(403).json({ error: 'Missing permission: applications.reject' });
    if (!['Offen', 'In Bearbeitung', 'Angenommen', 'Abgelehnt'].includes(target)) return res.status(400).json({ error: 'Invalid status value' });
  }
  const allowed = ['comment', 'status'];
  const updates = {};
  for (const k of allowed) if (req.body[k] !== undefined) updates[k] = req.body[k];
  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });
  updates.reviewed_by = req.user.id;
  const clauses = Object.keys(updates).map(k => `${k} = ?`).join(', ');
  getDB().prepare(`UPDATE applications SET ${clauses}, updated_at = datetime('now') WHERE id = ?`).run(...Object.values(updates), req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'application.updated', entityType: 'application', entityId: req.params.id, ip: req.ip });
  if (app.applicant_id) broadcastUser(app.applicant_id, 'applications:update', { id: req.params.id, status: updates.status });
  res.json({ ok: true });
});

router.post('/:id/approve', requireAuth, (req, res) => {
  const perms = getUserPermissions(req.user.id);
  if (!perms.has('applications.approve')) return res.status(403).json({ error: 'Missing permission' });
  const app = getDB().prepare('SELECT * FROM applications WHERE id = ?').get(req.params.id);
  if (!app) return res.status(404).json({ error: 'Not found' });
  getDB().prepare(`UPDATE applications SET status = 'Angenommen', reviewed_by = ?, updated_at = datetime('now') WHERE id = ?`).run(req.user.id, req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'application.approved', entityType: 'application', entityId: req.params.id, ip: req.ip });
  if (app.applicant_id) {
    createNotification({ userId: app.applicant_id, type: 'success', title: 'Antrag angenommen', message: `Dein Antrag "${app.type}" wurde angenommen.` });
    broadcastUser(app.applicant_id, 'applications:update', { id: req.params.id, status: 'Angenommen' });
  }
  broadcastAdmins('applications:update', { action: 'approved', id: req.params.id });
  res.json({ ok: true });
});

router.post('/:id/reject', requireAuth, (req, res) => {
  const perms = getUserPermissions(req.user.id);
  if (!perms.has('applications.reject')) return res.status(403).json({ error: 'Missing permission' });
  const app = getDB().prepare('SELECT * FROM applications WHERE id = ?').get(req.params.id);
  if (!app) return res.status(404).json({ error: 'Not found' });
  const { reason } = req.body;
  getDB().prepare(`UPDATE applications SET status = 'Abgelehnt', comment = ?, reviewed_by = ?, updated_at = datetime('now') WHERE id = ?`).run(reason || null, req.user.id, req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'application.rejected', entityType: 'application', entityId: req.params.id, ip: req.ip });
  if (app.applicant_id) {
    createNotification({ userId: app.applicant_id, type: 'warning', title: 'Antrag abgelehnt', message: `Dein Antrag "${app.type}" wurde abgelehnt.` });
    broadcastUser(app.applicant_id, 'applications:update', { id: req.params.id, status: 'Abgelehnt' });
  }
  broadcastAdmins('applications:update', { action: 'rejected', id: req.params.id });
  res.json({ ok: true });
});

module.exports = router;
