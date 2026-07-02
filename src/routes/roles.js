'use strict';
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDB, writeAudit } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');
const { broadcastAll } = require('../sse');
const { getRoleById, getUserTopPriority, canManageRole } = require('../security/rbac');

const router = express.Router();

router.get('/', requireAuth, requirePermission('roles.manage'), (req, res) => {
  const roles = getDB().prepare(`
    SELECT r.*, (SELECT COUNT(*) FROM user_roles ur WHERE ur.role_id = r.id) as member_count
    FROM roles r ORDER BY r.priority DESC
  `).all().map(r => ({
    ...r,
    permissions: getDB().prepare('SELECT permission_key FROM role_permissions WHERE role_id = ?').all(r.id).map(p => p.permission_key),
  }));
  res.json(roles);
});

router.post('/', requireAuth, requirePermission('roles.manage'), (req, res) => {
  const { name, color, priority } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Name required' });
  const normalizedPriority = Number(priority || 0);
  if (!Number.isFinite(normalizedPriority) || normalizedPriority < 0) return res.status(400).json({ error: 'Invalid priority' });
  const actorPriority = getUserTopPriority(req.user.id);
  if (normalizedPriority >= actorPriority) return res.status(403).json({ error: 'Cannot create role with equal/higher priority' });
  if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) return res.status(400).json({ error: 'Invalid color format' });
  const id = uuidv4();
  try {
    getDB().prepare('INSERT INTO roles (id, name, color, priority) VALUES (?, ?, ?, ?)').run(id, name.trim(), color || '#7c3aed', normalizedPriority);
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'Role name already exists' });
    throw e;
  }
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'role.created', entityType: 'role', entityId: id, description: `Created role ${name}`, ip: req.ip });
  broadcastAll('roles:update', { action: 'created' });
  res.status(201).json({ id });
});

router.patch('/:id', requireAuth, requirePermission('roles.manage'), (req, res) => {
  const role = getRoleById(req.params.id);
  if (!role) return res.status(404).json({ error: 'Role not found' });
  if (!canManageRole(req.user.id, role)) return res.status(403).json({ error: 'Cannot manage equal or higher-ranked role' });
  const allowed = ['name', 'color', 'priority', 'is_admin', 'is_tech', 'is_team', 'discord_role_id'];
  const updates = {};
  for (const k of allowed) if (req.body[k] !== undefined) updates[k] = req.body[k];
  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });
  if (updates.color && !/^#[0-9a-fA-F]{6}$/.test(String(updates.color))) return res.status(400).json({ error: 'Invalid color format' });
  if (updates.priority !== undefined) {
    const prio = Number(updates.priority);
    if (!Number.isFinite(prio) || prio < 0) return res.status(400).json({ error: 'Invalid priority' });
    if (prio >= getUserTopPriority(req.user.id)) return res.status(403).json({ error: 'Cannot set role priority >= your own' });
    updates.priority = prio;
  }
  const clauses = Object.keys(updates).map(k => `${k} = ?`).join(', ');
  getDB().prepare(`UPDATE roles SET ${clauses} WHERE id = ?`).run(...Object.values(updates), req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'role.edited', entityType: 'role', entityId: req.params.id, ip: req.ip });
  broadcastAll('roles:update', { action: 'edited' });
  res.json({ ok: true });
});

router.patch('/:id/permissions', requireAuth, requirePermission('roles.manage'), (req, res) => {
  const { permissions } = req.body;
  if (!Array.isArray(permissions)) return res.status(400).json({ error: 'permissions must be array' });
  const role = getRoleById(req.params.id);
  if (!role) return res.status(404).json({ error: 'Role not found' });
  if (!canManageRole(req.user.id, role)) return res.status(403).json({ error: 'Cannot manage equal or higher-ranked role' });
  const db = getDB();
  db.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(req.params.id);
  const ins = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_key) VALUES (?, ?)');
  for (const p of permissions) ins.run(req.params.id, p);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'role.permissions_changed', entityType: 'role', entityId: req.params.id, ip: req.ip });
  broadcastAll('roles:update', { action: 'permissions_changed' });
  res.json({ ok: true });
});

router.delete('/:id', requireAuth, requirePermission('roles.manage'), (req, res) => {
  const role = getRoleById(req.params.id);
  if (!role) return res.status(404).json({ error: 'Role not found' });
  if (!canManageRole(req.user.id, role)) return res.status(403).json({ error: 'Cannot manage equal or higher-ranked role' });
  const usage = getDB().prepare('SELECT COUNT(*) AS c FROM user_roles WHERE role_id = ?').get(req.params.id)?.c || 0;
  if (usage > 0) return res.status(409).json({ error: 'Role is still assigned to users' });
  getDB().prepare('DELETE FROM roles WHERE id = ?').run(req.params.id);
  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'role.deleted', entityType: 'role', entityId: req.params.id, description: `Deleted role ${role.name}`, ip: req.ip });
  broadcastAll('roles:update', { action: 'deleted' });
  res.json({ ok: true });
});

module.exports = router;
