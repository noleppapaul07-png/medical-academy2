'use strict';
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDB, getUserPermissions, writeAudit, createNotification } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { broadcastAll, broadcastAdmins, broadcastUser } = require('../sse');

const router = express.Router();

function canSeeAllTickets(req) {
  const perms = getUserPermissions(req.user.id);
  return perms.has('tickets.view_all');
}

router.get('/', requireAuth, (req, res) => {
  const seeAll = canSeeAllTickets(req);
  const { status, priority, category, q } = req.query;
  let sql = 'SELECT t.*, u.discord_username as creator_name, u.discord_avatar_url as creator_avatar FROM tickets t LEFT JOIN users u ON u.id = t.creator_id WHERE 1=1';
  const params = [];
  if (!seeAll) { sql += ' AND t.creator_id = ?'; params.push(req.user.id); }
  if (status) { sql += ' AND t.status = ?'; params.push(status); }
  if (priority) { sql += ' AND t.priority = ?'; params.push(priority); }
  if (category) { sql += ' AND t.category = ?'; params.push(category); }
  if (q) { sql += ' AND (t.title LIKE ? OR t.description LIKE ?)'; params.push(`%${q}%`, `%${q}%`); }
  sql += ' ORDER BY t.created_at DESC';
  res.json(getDB().prepare(sql).all(...params));
});

router.get('/:id', requireAuth, (req, res) => {
  const ticket = getDB().prepare('SELECT * FROM tickets WHERE id = ?').get(req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
  if (!canSeeAllTickets(req) && ticket.creator_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });
  const messages = getDB().prepare(`
    SELECT tm.*, u.discord_username as author_name, u.discord_avatar_url as author_avatar
    FROM ticket_messages tm LEFT JOIN users u ON u.id = tm.author_id
    WHERE tm.ticket_id = ? ORDER BY tm.created_at ASC
  `).all(req.params.id);
  const canSeeInternal = canSeeAllTickets(req);
  res.json({
    ...ticket,
    messages: messages.filter(m => canSeeInternal || !m.internal),
  });
});

router.post('/', requireAuth, (req, res) => {
  const perms = getUserPermissions(req.user.id);
  if (!perms.has('tickets.create')) return res.status(403).json({ error: 'Missing permission: tickets.create' });
  const { title, category, description, priority, linked_type, linked_id } = req.body;
  if (!title?.trim() || !category || !description?.trim()) return res.status(400).json({ error: 'title, category, description required' });
  const id = uuidv4();
  getDB().prepare(`
    INSERT INTO tickets (id, creator_id, title, category, description, priority, linked_type, linked_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    req.user.id,
    title.trim(),
    category,
    description.trim(),
    priority || 'Normal',
    linked_type ? String(linked_type).trim().slice(0, 40) : null,
    linked_id ? String(linked_id).trim().slice(0, 80) : null
  );
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'ticket.created', entityType: 'ticket', entityId: id, description: title, ip: req.ip });
  broadcastAdmins('tickets:new', { id, title, category, priority: priority || 'Normal', creator: req.user.name || req.user.discord_username });
  res.status(201).json({ id });
});

router.patch('/:id', requireAuth, (req, res) => {
  const ticket = getDB().prepare('SELECT * FROM tickets WHERE id = ?').get(req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
  const perms = getUserPermissions(req.user.id);
  if (!perms.has('tickets.edit') && ticket.creator_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });
  const allowed = ['title','category','priority','status','assigned_to','internal_note','description','linked_type','linked_id'];
  const updates = {};
  for (const k of allowed) {
    if (req.body[k] !== undefined) {
      if (k === 'internal_note' && !perms.has('tickets.edit')) continue;
      updates[k] = req.body[k];
    }
  }
  if (updates.status === 'Geschlossen' || updates.status === 'Gelöst') updates.closed_at = new Date().toISOString();
  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });
  const clauses = Object.keys(updates).map(k => `${k} = ?`).join(', ');
  getDB().prepare(`UPDATE tickets SET ${clauses}, updated_at = datetime('now') WHERE id = ?`).run(...Object.values(updates), req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'ticket.edited', entityType: 'ticket', entityId: req.params.id, ip: req.ip });
  broadcastAdmins('tickets:update', { action: 'edited', id: req.params.id });
  broadcastUser(ticket.creator_id, 'tickets:update', { id: req.params.id, status: updates.status });
  res.json({ ok: true });
});

router.post('/:id/messages', requireAuth, (req, res) => {
  const ticket = getDB().prepare('SELECT * FROM tickets WHERE id = ?').get(req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
  const perms = getUserPermissions(req.user.id);
  if (!perms.has('tickets.view_all') && ticket.creator_id !== req.user.id) return res.status(403).json({ error: 'Access denied' });
  const { message, internal } = req.body;
  if (!message?.trim()) return res.status(400).json({ error: 'message required' });
  const isInternal = internal && perms.has('tickets.edit') ? 1 : 0;
  const id = uuidv4();
  getDB().prepare('INSERT INTO ticket_messages (id, ticket_id, author_id, message, internal) VALUES (?, ?, ?, ?, ?)').run(id, req.params.id, req.user.id, message.trim(), isInternal);
  getDB().prepare(`UPDATE tickets SET updated_at = datetime('now') WHERE id = ?`).run(req.params.id);
  if (!isInternal) broadcastUser(ticket.creator_id, 'tickets:update', { id: req.params.id, new_message: true });
  res.status(201).json({ id });
});

router.delete('/:id', requireAuth, (req, res) => {
  const perms = getUserPermissions(req.user.id);
  if (!perms.has('tickets.delete')) return res.status(403).json({ error: 'Missing permission: tickets.delete' });
  const ticket = getDB().prepare('SELECT * FROM tickets WHERE id = ?').get(req.params.id);
  if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
  getDB().prepare('DELETE FROM tickets WHERE id = ?').run(req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'ticket.deleted', entityType: 'ticket', entityId: req.params.id, ip: req.ip });
  broadcastAdmins('tickets:update', { action: 'deleted', id: req.params.id });
  res.json({ ok: true });
});

module.exports = router;
