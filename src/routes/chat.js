'use strict';
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDB, getUserPermissions, createNotification, writeAudit } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { broadcastAll, broadcastUser } = require('../sse');

const router = express.Router();

function canViewChat(userId) {
  return getUserPermissions(userId).has('chat.view');
}

function canPostChat(userId) {
  return getUserPermissions(userId).has('chat.post');
}

function normalizeAttachments(raw) {
  const arr = Array.isArray(raw) ? raw : [];
  return arr
    .map((a) => ({
      name: String(a?.name || '').trim().slice(0, 120),
      url: String(a?.url || '').trim().slice(0, 1000),
      size: Number(a?.size || 0) || 0,
    }))
    .filter((a) => a.url);
}

function normalizeMentions(raw) {
  const arr = Array.isArray(raw) ? raw : [];
  return [...new Set(arr.map((id) => String(id || '').trim()).filter(Boolean))].slice(0, 30);
}

router.get('/users', requireAuth, (req, res) => {
  if (!canViewChat(req.user.id)) return res.status(403).json({ error: 'Missing permission: chat.view' });
  const perms = getUserPermissions(req.user.id);
  const db = getDB();
  if (perms.has('user.view')) {
    const users = db.prepare(`
      SELECT id, name, discord_username, dienstnummer, rang
      FROM users
      WHERE confirmed = 1 AND disabled = 0
      ORDER BY COALESCE(name, discord_username) ASC
      LIMIT 500
    `).all();
    return res.json(users);
  }
  res.json([{ id: req.user.id, name: req.user.name || req.user.discord_username || 'Ich' }]);
});

router.get('/threads', requireAuth, (req, res) => {
  if (!canViewChat(req.user.id)) return res.status(403).json({ error: 'Missing permission: chat.view' });
  const db = getDB();
  const { context_type, context_id, q } = req.query;

  let sql = `
    SELECT
      t.*,
      u.discord_username as created_by_name,
      (
        SELECT m.message
        FROM chat_messages m
        WHERE m.thread_id = t.id
        ORDER BY datetime(m.created_at) DESC
        LIMIT 1
      ) as last_message
    FROM chat_threads t
    LEFT JOIN users u ON u.id = t.created_by
    WHERE t.is_archived = 0
  `;
  const params = [];

  if (context_type) {
    sql += ' AND t.context_type = ?';
    params.push(String(context_type));
  }
  if (context_id) {
    sql += ' AND t.context_id = ?';
    params.push(String(context_id));
  }
  if (q) {
    sql += ' AND (t.title LIKE ? OR COALESCE(last_message,\'\') LIKE ?)';
    params.push(`%${q}%`, `%${q}%`);
  }

  sql += ' ORDER BY datetime(COALESCE(t.last_message_at, t.updated_at, t.created_at)) DESC LIMIT 200';
  res.json(db.prepare(sql).all(...params));
});

router.post('/threads', requireAuth, (req, res) => {
  if (!canPostChat(req.user.id)) return res.status(403).json({ error: 'Missing permission: chat.post' });
  const db = getDB();
  const title = String(req.body.title || '').trim().slice(0, 160);
  const context_type = req.body.context_type ? String(req.body.context_type).trim().slice(0, 40) : null;
  const context_id = req.body.context_id ? String(req.body.context_id).trim().slice(0, 80) : null;

  if (!title) return res.status(400).json({ error: 'title required' });

  const id = uuidv4();
  db.prepare(`
    INSERT INTO chat_threads (id, title, context_type, context_id, created_by, last_message_at)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
  `).run(id, title, context_type, context_id, req.user.id);

  db.prepare(`
    INSERT OR IGNORE INTO chat_participants (thread_id, user_id, last_read_at)
    VALUES (?, ?, datetime('now'))
  `).run(id, req.user.id);

  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'chat.thread.created', entityType: 'chat_thread', entityId: id, description: title, ip: req.ip });
  broadcastAll('chat:update', { action: 'thread_created', threadId: id });
  res.status(201).json({ id });
});

router.get('/threads/:id', requireAuth, (req, res) => {
  if (!canViewChat(req.user.id)) return res.status(403).json({ error: 'Missing permission: chat.view' });
  const db = getDB();
  const thread = db.prepare('SELECT * FROM chat_threads WHERE id = ?').get(req.params.id);
  if (!thread || Number(thread.is_archived || 0) === 1) return res.status(404).json({ error: 'Thread not found' });

  db.prepare('INSERT OR IGNORE INTO chat_participants (thread_id, user_id) VALUES (?, ?)').run(thread.id, req.user.id);

  const messages = db.prepare(`
    SELECT m.*, u.discord_username as author_name, u.discord_avatar_url as author_avatar, u.name as author_real_name
    FROM chat_messages m
    LEFT JOIN users u ON u.id = m.author_id
    WHERE m.thread_id = ?
    ORDER BY datetime(m.created_at) ASC
    LIMIT 400
  `).all(req.params.id).map((m) => ({
    ...m,
    attachments: JSON.parse(m.attachments || '[]'),
    mentions: JSON.parse(m.mentions || '[]'),
  }));

  const participants = db.prepare(`
    SELECT u.id, u.name, u.discord_username, u.rang, cp.last_read_at, cp.joined_at
    FROM chat_participants cp
    JOIN users u ON u.id = cp.user_id
    WHERE cp.thread_id = ?
    ORDER BY COALESCE(u.name, u.discord_username) ASC
  `).all(req.params.id);

  res.json({ thread, participants, messages });
});

router.post('/threads/:id/join', requireAuth, (req, res) => {
  if (!canViewChat(req.user.id)) return res.status(403).json({ error: 'Missing permission: chat.view' });
  const db = getDB();
  const thread = db.prepare('SELECT * FROM chat_threads WHERE id = ? AND is_archived = 0').get(req.params.id);
  if (!thread) return res.status(404).json({ error: 'Thread not found' });
  db.prepare('INSERT OR IGNORE INTO chat_participants (thread_id, user_id) VALUES (?, ?)').run(req.params.id, req.user.id);
  res.json({ ok: true });
});

router.post('/threads/:id/read', requireAuth, (req, res) => {
  if (!canViewChat(req.user.id)) return res.status(403).json({ error: 'Missing permission: chat.view' });
  const db = getDB();
  const thread = db.prepare('SELECT * FROM chat_threads WHERE id = ? AND is_archived = 0').get(req.params.id);
  if (!thread) return res.status(404).json({ error: 'Thread not found' });
  db.prepare(`
    INSERT INTO chat_participants (thread_id, user_id, last_read_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(thread_id, user_id)
    DO UPDATE SET last_read_at = datetime('now')
  `).run(req.params.id, req.user.id);
  res.json({ ok: true });
});

router.post('/threads/:id/messages', requireAuth, (req, res) => {
  if (!canPostChat(req.user.id)) return res.status(403).json({ error: 'Missing permission: chat.post' });
  const db = getDB();
  const thread = db.prepare('SELECT * FROM chat_threads WHERE id = ? AND is_archived = 0').get(req.params.id);
  if (!thread) return res.status(404).json({ error: 'Thread not found' });

  const message = String(req.body.message || '').trim();
  const attachments = normalizeAttachments(req.body.attachments);
  const mentionUserIds = normalizeMentions(req.body.mention_user_ids);
  const replyTo = req.body.reply_to_message_id ? String(req.body.reply_to_message_id).trim() : null;

  if (!message) return res.status(400).json({ error: 'message required' });

  const msgId = uuidv4();
  db.prepare(`
    INSERT INTO chat_messages (id, thread_id, author_id, message, attachments, mentions, reply_to_message_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(msgId, req.params.id, req.user.id, message, JSON.stringify(attachments), JSON.stringify(mentionUserIds), replyTo || null);

  db.prepare(`
    UPDATE chat_threads
    SET updated_at = datetime('now'), last_message_at = datetime('now')
    WHERE id = ?
  `).run(req.params.id);

  db.prepare(`
    INSERT INTO chat_participants (thread_id, user_id, last_read_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(thread_id, user_id)
    DO UPDATE SET last_read_at = datetime('now')
  `).run(req.params.id, req.user.id);

  const validMentionRows = mentionUserIds.length ? db.prepare(`SELECT id FROM users WHERE id IN (${mentionUserIds.map(() => '?').join(',')})`).all(...mentionUserIds) : [];
  for (const row of validMentionRows) {
    if (row.id === req.user.id) continue;
    createNotification({
      userId: row.id,
      type: 'info',
      title: 'Erwähnung im Team-Chat',
      message: `${req.user.name || req.user.discord_username || 'Jemand'} hat dich in "${thread.title}" erwähnt.`,
      data: { threadId: req.params.id, messageId: msgId },
    });
    broadcastUser(row.id, 'notifications:new', { type: 'mention', threadId: req.params.id, messageId: msgId });
  }

  writeAudit({ actorId: req.user.id, actorName: req.user.name, action: 'chat.message.created', entityType: 'chat_thread', entityId: req.params.id, ip: req.ip });
  broadcastAll('chat:update', { action: 'message_created', threadId: req.params.id, messageId: msgId });
  res.status(201).json({ id: msgId });
});

module.exports = router;
