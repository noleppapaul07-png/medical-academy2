'use strict';

const { getDB } = require('../db');

function getUserTopPriority(userId) {
  const row = getDB().prepare(`
    SELECT COALESCE(MAX(r.priority), 0) AS p
    FROM user_roles ur
    JOIN roles r ON r.id = ur.role_id
    WHERE ur.user_id = ?
  `).get(userId);
  return Number(row?.p || 0);
}

function getRoleById(roleId) {
  return getDB().prepare('SELECT * FROM roles WHERE id = ?').get(roleId);
}

function getUserTopRole(userId) {
  return getDB().prepare(`
    SELECT r.*
    FROM user_roles ur
    JOIN roles r ON r.id = ur.role_id
    WHERE ur.user_id = ?
    ORDER BY r.priority DESC
    LIMIT 1
  `).get(userId);
}

function canManageRole(actorUserId, role) {
  if (!role) return false;
  return getUserTopPriority(actorUserId) > Number(role.priority || 0);
}

function canManageUser(actorUserId, targetUserId) {
  if (!actorUserId || !targetUserId) return false;
  if (actorUserId === targetUserId) return false;
  return getUserTopPriority(actorUserId) > getUserTopPriority(targetUserId);
}

function ensureManageableRoleIds(actorUserId, roleIds = []) {
  const actorPriority = getUserTopPriority(actorUserId);
  for (const roleId of roleIds) {
    const role = getRoleById(roleId);
    if (!role) return { ok: false, error: `Role not found: ${roleId}` };
    if (actorPriority <= Number(role.priority || 0)) {
      return { ok: false, error: `Cannot assign/manage role: ${role.name}` };
    }
  }
  return { ok: true };
}

module.exports = {
  getRoleById,
  getUserTopPriority,
  getUserTopRole,
  canManageRole,
  canManageUser,
  ensureManageableRoleIds,
};
