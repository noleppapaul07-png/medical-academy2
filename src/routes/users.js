'use strict';
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDB, getUserById, getUserRoles, writeAudit, createNotification } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { broadcastAdmins } = require('../sse');
const { canManageUser, ensureManageableRoleIds } = require('../security/rbac');

const router = express.Router();

router.get('/', requireAuth, requirePermission('user.view'), (req, res) => {
  const canSeeSensitive = req.userPermissions?.has('security.manage');
  const { q, confirmed, disabled } = req.query;
  let sql = `SELECT u.id, u.discord_user_id, u.discord_username, u.discord_avatar_url,
    u.name, u.dienstnummer, u.rang, u.confirmed, u.disabled, u.telefon, u.created_at, u.last_login
    FROM users u WHERE 1=1`;
  const params = [];
  if (q) { sql += ' AND (u.name LIKE ? OR u.discord_username LIKE ? OR u.dienstnummer LIKE ? OR u.discord_user_id LIKE ?)'; params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`); }
  if (confirmed !== undefined) { sql += ' AND u.confirmed = ?'; params.push(confirmed === 'true' ? 1 : 0); }
  if (disabled !== undefined) { sql += ' AND u.disabled = ?'; params.push(disabled === 'true' ? 1 : 0); }
  sql += ' ORDER BY u.created_at DESC';
  const users = getDB().prepare(sql).all(...params).map(u => ({
    ...u,
    discord_user_id: canSeeSensitive ? u.discord_user_id : null,
    telefon: canSeeSensitive ? u.telefon : null,
    roles: getUserRoles(u.id),
  }));
  res.json(users);
});

router.get('/:id', requireAuth, requirePermission('user.view'), (req, res) => {
  const canSeeSensitive = req.userPermissions?.has('security.manage') || req.user.id === req.params.id;
  const user = getUserById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const { ...safe } = user;
  if (!canSeeSensitive) {
    safe.discord_user_id = null;
    safe.telefon = null;
  }
  safe.roles = getUserRoles(user.id);
  res.json(safe);
});

router.post('/', requireAuth, requirePermission('user.create'), (req, res) => {
  const { name, discord_user_id, discord_username, rang, dienstnummer, telefon } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Name required' });
  const id = uuidv4();
  try {
    getDB().prepare(`INSERT INTO users (id, name, discord_user_id, discord_username, rang, dienstnummer, telefon, confirmed) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`)
      .run(id, name.trim(), discord_user_id || null, discord_username || null, rang || 'Mitglied', dienstnummer || null, telefon || null);
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'User already exists (duplicate dienstnummer or discord_id)' });
    throw e;
  }
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'user.created', entityType: 'user', entityId: id, description: `Created user ${name}`, ip: req.ip });
  broadcastAdmins('users:update', { action: 'created', userId: id });
  res.status(201).json({ id });
});

router.patch('/:id', requireAuth, requirePermission('user.edit'), (req, res) => {
  const user = getUserById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  const isSelf = req.user.id === req.params.id;
  if (!isSelf && !canManageUser(req.user.id, req.params.id)) return res.status(403).json({ error: 'Cannot manage equal or higher-ranked user' });
  const allowed = ['name', 'dienstnummer', 'telefon', 'rang', 'discord_avatar_sync', 'discord_user_id', 'discord_username'];
  const updates = {};
  for (const k of allowed) if (req.body[k] !== undefined) updates[k] = req.body[k];
  if (isSelf) {
    const selfAllowed = new Set(['discord_avatar_sync', 'telefon', 'name']);
    for (const key of Object.keys(updates)) {
      if (!selfAllowed.has(key)) delete updates[key];
    }
  }
  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });
  const clauses = Object.keys(updates).map(k => `${k} = ?`).join(', ');
  getDB().prepare(`UPDATE users SET ${clauses}, updated_at = datetime('now') WHERE id = ?`).run(...Object.values(updates), req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'user.edited', entityType: 'user', entityId: req.params.id, description: `Updated: ${Object.keys(updates).join(', ')}`, ip: req.ip });
  broadcastAdmins('users:update', { action: 'edited', userId: req.params.id });
  res.json({ ok: true });
});

router.post('/:id/confirm', requireAuth, requirePermission('user.confirm'), (req, res) => {
  const user = getUserById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (!canManageUser(req.user.id, req.params.id)) return res.status(403).json({ error: 'Cannot confirm equal or higher-ranked user' });
  getDB().prepare(`UPDATE users SET confirmed = 1, updated_at = datetime('now') WHERE id = ?`).run(req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'user.confirmed', entityType: 'user', entityId: req.params.id, ip: req.ip });
  createNotification({ userId: req.params.id, type: 'success', title: 'Account bestätigt', message: 'Willkommen im Medical Academy Hub!' });
  broadcastAdmins('users:update', { action: 'confirmed', userId: req.params.id });
  res.json({ ok: true });
});

router.post('/:id/disable', requireAuth, requirePermission('user.edit'), (req, res) => {
  const user = getUserById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (user.id === req.user.id) return res.status(400).json({ error: 'Cannot disable own account' });
  if (!canManageUser(req.user.id, req.params.id)) return res.status(403).json({ error: 'Cannot manage equal or higher-ranked user' });
  const disabled = user.disabled ? 0 : 1;
  getDB().prepare(`UPDATE users SET disabled = ?, updated_at = datetime('now') WHERE id = ?`).run(disabled, req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: disabled ? 'user.disabled' : 'user.enabled', entityType: 'user', entityId: req.params.id, ip: req.ip });
  broadcastAdmins('users:update', { action: 'toggled', userId: req.params.id, disabled });
  res.json({ ok: true, disabled });
});

router.delete('/:id', requireAuth, requirePermission('user.delete'), (req, res) => {
  const user = getUserById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (user.id === req.user.id) return res.status(400).json({ error: 'Cannot delete own account' });
  if (!canManageUser(req.user.id, req.params.id)) return res.status(403).json({ error: 'Cannot delete equal or higher-ranked user' });
  getDB().prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'user.deleted', entityType: 'user', entityId: req.params.id, description: `Deleted ${user.name}`, ip: req.ip });
  broadcastAdmins('users:update', { action: 'deleted', userId: req.params.id });
  res.json({ ok: true });
});

router.patch('/:id/roles', requireAuth, requirePermission('roles.manage'), (req, res) => {
  const { roleIds } = req.body;
  if (!Array.isArray(roleIds)) return res.status(400).json({ error: 'roleIds must be array' });
  const user = getUserById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (!canManageUser(req.user.id, req.params.id)) return res.status(403).json({ error: 'Cannot manage equal or higher-ranked user' });
  const roleCheck = ensureManageableRoleIds(req.user.id, roleIds);
  if (!roleCheck.ok) return res.status(403).json({ error: roleCheck.error });
  const db = getDB();
  db.prepare('DELETE FROM user_roles WHERE user_id = ?').run(req.params.id);
  const ins = db.prepare('INSERT OR IGNORE INTO user_roles (user_id, role_id, assigned_by) VALUES (?, ?, ?)');
  for (const rId of roleIds) { try { ins.run(req.params.id, rId, req.user.id); } catch (_) {} }
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'user.roles_changed', entityType: 'user', entityId: req.params.id, ip: req.ip });
  broadcastAdmins('users:update', { action: 'roles_changed', userId: req.params.id });
  res.json({ ok: true });
});

module.exports = router;
