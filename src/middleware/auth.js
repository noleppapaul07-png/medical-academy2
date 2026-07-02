'use strict';
const { getUserById } = require('../db');

function requireAuth(req, res, next) {
  if (!req.session?.userId) return res.status(401).json({ error: 'Not authenticated' });
  const user = getUserById(req.session.userId);
  if (!user || user.disabled) {
    req.session.destroy(() => {});
    return res.status(401).json({ error: 'Account disabled or not found' });
  }
  if (!user.confirmed) return res.status(403).json({ error: 'Account not yet confirmed', code: 'UNCONFIRMED' });
  req.user = user;
  next();
}

function requireAuthLoose(req, res, next) {
  if (!req.session?.userId) return res.status(401).json({ error: 'Not authenticated' });
  const user = getUserById(req.session.userId);
  if (!user || user.disabled) {
    req.session.destroy(() => {});
    return res.status(401).json({ error: 'Account disabled or not found' });
  }
  req.user = user;
  next();
}

module.exports = { requireAuth, requireAuthLoose };
