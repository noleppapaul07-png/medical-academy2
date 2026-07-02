'use strict';
const { getUserPermissions } = require('../db');

function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Not authenticated' });
    const perms = getUserPermissions(req.user.id);
    if (!perms.has(permission)) return res.status(403).json({ error: `Missing permission: ${permission}` });
    req.userPermissions = perms;
    next();
  };
}

function requireAnyPermission(...permissions) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Not authenticated' });
    const perms = getUserPermissions(req.user.id);
    if (!permissions.some(p => perms.has(p))) return res.status(403).json({ error: 'Insufficient permissions' });
    req.userPermissions = perms;
    next();
  };
}

module.exports = { requirePermission, requireAnyPermission };
