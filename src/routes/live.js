'use strict';
const express = require('express');
const { addClient, getConnectedCount } = require('../sse');
const { getUserById, getUserRoles } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/permissions');

const router = express.Router();

router.get('/stream', (req, res) => {
  if (!req.session?.userId) return res.status(401).end();
  const user = getUserById(req.session.userId);
  if (!user || user.disabled || !user.confirmed) return res.status(403).end();

  const roles = getUserRoles(user.id);
  const isAdmin = roles.some(r => r.is_admin === 1 || r.is_tech === 1);

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  res.write(`event: connected\ndata: ${JSON.stringify({ userId: user.id, ts: Date.now() })}\n\n`);
  addClient(user.id, res, isAdmin);
});

router.get('/status', requireAuth, requirePermission('sse.manage'), (req, res) => {
  res.json({ connected: getConnectedCount() });
});

module.exports = router;
