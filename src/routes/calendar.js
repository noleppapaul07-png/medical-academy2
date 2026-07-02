'use strict';
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDB, writeAudit, createNotification } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { broadcastAll } = require('../sse');

const router = express.Router();

router.get('/', requireAuth, requirePermission('calendar.view'), (req, res) => {
  const { from, to, type, status } = req.query;
  let sql = 'SELECT * FROM calendar_events WHERE 1=1';
  const params = [];
  if (from) { sql += ' AND start_time >= ?'; params.push(from); }
  if (to) { sql += ' AND start_time <= ?'; params.push(to); }
  if (type) { sql += ' AND type = ?'; params.push(type); }
  if (status) { sql += ' AND status = ?'; params.push(status); }
  sql += ' ORDER BY start_time ASC';
  const rows = getDB().prepare(sql).all(...params);
  res.json(rows.map(r => ({
    ...r,
    participants: JSON.parse(r.participants || '[]'),
    required_roles: JSON.parse(r.required_roles || '[]'),
  })));
});

router.get('/:id', requireAuth, requirePermission('calendar.view'), (req, res) => {
  const ev = getDB().prepare('SELECT * FROM calendar_events WHERE id = ?').get(req.params.id);
  if (!ev) return res.status(404).json({ error: 'Not found' });
  res.json({
    ...ev,
    participants: JSON.parse(ev.participants || '[]'),
    required_roles: JSON.parse(ev.required_roles || '[]'),
  });
});

router.post('/', requireAuth, requirePermission('calendar.create'), (req, res) => {
  const { title, type, start_time, end_time, responsible_user_id, participants, required_roles, max_participants, status, description, notes } = req.body;
  if (!title?.trim() || !type || !start_time || !end_time) return res.status(400).json({ error: 'title, type, start_time, end_time required' });
  const id = uuidv4();
  getDB().prepare(`
    INSERT INTO calendar_events (id, title, type, start_time, end_time, responsible_user_id, participants, required_roles, max_participants, status, description, notes, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, title.trim(), type, start_time, end_time, responsible_user_id || null,
    JSON.stringify(participants || []), JSON.stringify(required_roles || []), Math.max(0, parseInt(max_participants) || 0), status || 'Geplant', description || null, notes || null, req.user.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'calendar.created', entityType: 'calendar', entityId: id, description: title, ip: req.ip });
  broadcastAll('calendar:update', { action: 'created', id });
  res.status(201).json({ id });
});

router.patch('/:id', requireAuth, requirePermission('calendar.edit'), (req, res) => {
  const ev = getDB().prepare('SELECT * FROM calendar_events WHERE id = ?').get(req.params.id);
  if (!ev) return res.status(404).json({ error: 'Not found' });
  const allowed = ['title','type','start_time','end_time','responsible_user_id','participants','required_roles','max_participants','status','description','notes'];
  const updates = {};
  for (const k of allowed) {
    if (req.body[k] === undefined) continue;
    if (k === 'participants' || k === 'required_roles') updates[k] = JSON.stringify(req.body[k]);
    else if (k === 'max_participants') updates[k] = Math.max(0, parseInt(req.body[k]) || 0);
    else updates[k] = req.body[k];
  }
  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });
  const clauses = Object.keys(updates).map(k => `${k} = ?`).join(', ');
  getDB().prepare(`UPDATE calendar_events SET ${clauses}, updated_at = datetime('now'), updated_by = ? WHERE id = ?`).run(...Object.values(updates), req.user.id, req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'calendar.edited', entityType: 'calendar', entityId: req.params.id, ip: req.ip });
  broadcastAll('calendar:update', { action: 'edited', id: req.params.id });
  res.json({ ok: true });
});

router.get('/:id/signup-overview', requireAuth, requirePermission('calendar.view'), (req, res) => {
  const ev = getDB().prepare('SELECT * FROM calendar_events WHERE id = ?').get(req.params.id);
  if (!ev) return res.status(404).json({ error: 'Not found' });
  const participants = JSON.parse(ev.participants || '[]');
  const requiredRoles = JSON.parse(ev.required_roles || '[]');
  const requests = getDB().prepare(`
    SELECT br.*, u.name, u.discord_username, u.discord_avatar_url
    FROM event_booking_requests br
    JOIN users u ON u.id = br.user_id
    WHERE br.event_id = ?
    ORDER BY br.created_at DESC
  `).all(req.params.id);

  const byStatus = requests.reduce((acc, r) => {
    acc[r.status] = (acc[r.status] || 0) + 1;
    return acc;
  }, {});

  res.json({
    event: {
      ...ev,
      participants,
      required_roles: requiredRoles,
    },
    stats: {
      participant_count: participants.length,
      max_participants: Number(ev.max_participants || 0),
      open_slots: Number(ev.max_participants || 0) > 0 ? Math.max(0, Number(ev.max_participants || 0) - participants.length) : null,
      requests_open: byStatus.Offen || 0,
      requests_approved: byStatus.Akzeptiert || 0,
      requests_rejected: byStatus.Abgelehnt || 0,
    },
    requests,
  });
});

router.post('/:id/booking-request', requireAuth, requirePermission('applications.create'), (req, res) => {
  const ev = getDB().prepare('SELECT * FROM calendar_events WHERE id = ?').get(req.params.id);
  if (!ev) return res.status(404).json({ error: 'Not found' });
  const { requested_role, comment } = req.body;
  const db = getDB();

  const existingOpen = db.prepare('SELECT id FROM event_booking_requests WHERE event_id = ? AND user_id = ? AND status = ?')
    .get(req.params.id, req.user.id, 'Offen');
  if (existingOpen) return res.status(409).json({ error: 'Offene Einsatzanfrage existiert bereits' });

  const bookingId = uuidv4();
  db.prepare(`
    INSERT INTO event_booking_requests (id, event_id, user_id, requested_role, comment, status)
    VALUES (?, ?, ?, ?, ?, 'Offen')
  `).run(bookingId, req.params.id, req.user.id, requested_role || null, comment || null);

  const appId = uuidv4();
  db.prepare(`
    INSERT INTO applications (id, applicant_id, applicant_name, discord_id, type, status, requested_role, reason)
    VALUES (?, ?, ?, ?, 'Einsatz-Anfrage', 'Offen', ?, ?)
  `).run(
    appId,
    req.user.id,
    req.user.name || req.user.discord_username,
    req.user.discord_user_id || null,
    requested_role || null,
    `[Kalender:${req.params.id}] ${ev.title}${comment ? `\n${comment}` : ''}`
  );

  writeAudit({
    actorId: req.user.id,
    actorName: req.user.name,
    action: 'calendar.booking_request.created',
    entityType: 'calendar',
    entityId: req.params.id,
    description: `Booking request for ${ev.title}`,
    ip: req.ip,
  });
  broadcastAll('applications:new', { id: appId, type: 'Einsatz-Anfrage', applicant: req.user.name || req.user.discord_username });
  broadcastAll('calendar:update', { action: 'booking_request', id: req.params.id });
  res.status(201).json({ id: bookingId, application_id: appId });
});

router.post('/:id/booking-request/:requestId/approve', requireAuth, requirePermission('calendar.edit'), (req, res) => {
  const db = getDB();
  const ev = db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(req.params.id);
  if (!ev) return res.status(404).json({ error: 'Not found' });
  const br = db.prepare('SELECT * FROM event_booking_requests WHERE id = ? AND event_id = ?').get(req.params.requestId, req.params.id);
  if (!br) return res.status(404).json({ error: 'Request not found' });
  if (br.status !== 'Offen') return res.status(400).json({ error: 'Request already processed' });

  const participants = JSON.parse(ev.participants || '[]');
  if (!participants.includes(br.user_id)) participants.push(br.user_id);

  db.prepare("UPDATE event_booking_requests SET status = 'Akzeptiert', reviewed_by = ?, updated_at = datetime('now') WHERE id = ?")
    .run(req.user.id, req.params.requestId);
  db.prepare("UPDATE calendar_events SET participants = ?, updated_at = datetime('now'), updated_by = ? WHERE id = ?")
    .run(JSON.stringify(participants), req.user.id, req.params.id);
  db.prepare(`
    UPDATE applications
    SET status = 'Genehmigt', reviewed_by = ?, updated_at = datetime('now')
    WHERE type = 'Einsatz-Anfrage'
      AND applicant_id = ?
      AND status = 'Offen'
      AND reason LIKE ?
  `).run(req.user.id, br.user_id, `[Kalender:${req.params.id}]%`);

  createNotification({
    userId: br.user_id,
    type: 'success',
    title: 'Einsatzanfrage angenommen',
    message: `Deine Anfrage für "${ev.title}" wurde angenommen.`,
    data: { event_id: ev.id },
  });
  writeAudit({
    actorId: req.user.id,
    actorName: req.user.name,
    action: 'calendar.booking_request.approved',
    entityType: 'calendar',
    entityId: req.params.id,
    description: `Approved booking request ${req.params.requestId}`,
    ip: req.ip,
  });
  broadcastAll('calendar:update', { action: 'booking_approved', id: req.params.id });
  broadcastAll('applications:update', { action: 'booking_approved', id: req.params.requestId });
  res.json({ ok: true });
});

router.post('/:id/booking-request/:requestId/reject', requireAuth, requirePermission('calendar.edit'), (req, res) => {
  const db = getDB();
  const ev = db.prepare('SELECT * FROM calendar_events WHERE id = ?').get(req.params.id);
  if (!ev) return res.status(404).json({ error: 'Not found' });
  const br = db.prepare('SELECT * FROM event_booking_requests WHERE id = ? AND event_id = ?').get(req.params.requestId, req.params.id);
  if (!br) return res.status(404).json({ error: 'Request not found' });
  if (br.status !== 'Offen') return res.status(400).json({ error: 'Request already processed' });

  db.prepare("UPDATE event_booking_requests SET status = 'Abgelehnt', reviewed_by = ?, updated_at = datetime('now') WHERE id = ?")
    .run(req.user.id, req.params.requestId);
  db.prepare(`
    UPDATE applications
    SET status = 'Abgelehnt', reviewed_by = ?, updated_at = datetime('now')
    WHERE type = 'Einsatz-Anfrage'
      AND applicant_id = ?
      AND status = 'Offen'
      AND reason LIKE ?
  `).run(req.user.id, br.user_id, `[Kalender:${req.params.id}]%`);

  createNotification({
    userId: br.user_id,
    type: 'warning',
    title: 'Einsatzanfrage abgelehnt',
    message: `Deine Anfrage für "${ev.title}" wurde abgelehnt.`,
    data: { event_id: ev.id },
  });
  writeAudit({
    actorId: req.user.id,
    actorName: req.user.name,
    action: 'calendar.booking_request.rejected',
    entityType: 'calendar',
    entityId: req.params.id,
    description: `Rejected booking request ${req.params.requestId}`,
    ip: req.ip,
  });
  broadcastAll('calendar:update', { action: 'booking_rejected', id: req.params.id });
  broadcastAll('applications:update', { action: 'booking_rejected', id: req.params.requestId });
  res.json({ ok: true });
});

router.delete('/:id', requireAuth, requirePermission('calendar.delete'), (req, res) => {
  const ev = getDB().prepare('SELECT * FROM calendar_events WHERE id = ?').get(req.params.id);
  if (!ev) return res.status(404).json({ error: 'Not found' });
  getDB().prepare('DELETE FROM calendar_events WHERE id = ?').run(req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'calendar.deleted', entityType: 'calendar', entityId: req.params.id, ip: req.ip });
  broadcastAll('calendar:update', { action: 'deleted', id: req.params.id });
  res.json({ ok: true });
});

module.exports = router;
