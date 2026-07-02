'use strict';
const express = require('express');
const axios = require('axios');
const { v4: uuidv4 } = require('uuid');
const { getDB, getUserByDiscordId, getUserById, writeAudit } = require('../db');
const { requireAuthLoose } = require('../middleware/auth');

const router = express.Router();
const DISCORD_CLIENT_ID = process.env.DISCORD_CLIENT_ID;
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET;
const DISCORD_REDIRECT_URI = process.env.DISCORD_REDIRECT_URI || 'https://ducks.team/auth/discord/callback';
const ADMIN_DISCORD_IDS = (process.env.ADMIN_DISCORD_IDS || '').split(',').map(s => s.trim()).filter(Boolean);

// GET /auth/discord
router.get('/discord', (req, res) => {
  if (!DISCORD_CLIENT_ID) return res.status(500).send('Discord OAuth2 not configured. Set DISCORD_CLIENT_ID.');
  const params = new URLSearchParams({
    client_id: DISCORD_CLIENT_ID,
    redirect_uri: DISCORD_REDIRECT_URI,
    response_type: 'code',
    scope: 'identify',
  });
  res.redirect(`https://discord.com/api/oauth2/authorize?${params}`);
});

// GET /auth/discord/callback
router.get('/discord/callback', async (req, res) => {
  const { code, error } = req.query;
  if (error || !code || typeof code !== 'string') return res.redirect('/?auth_error=cancelled');

  try {
    const tokenRes = await axios.post('https://discord.com/api/oauth2/token',
      new URLSearchParams({
        client_id: DISCORD_CLIENT_ID,
        client_secret: DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code,
        redirect_uri: DISCORD_REDIRECT_URI,
      }),
      { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
    );

    const userRes = await axios.get('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${tokenRes.data.access_token}` },
    });

    const discord = userRes.data;
    if (!discord.id) throw new Error('Invalid Discord user response');

    const avatarUrl = discord.avatar
      ? `https://cdn.discordapp.com/avatars/${discord.id}/${discord.avatar}.png?size=128`
      : `https://cdn.discordapp.com/embed/avatars/${parseInt(discord.discriminator || '0') % 5}.png`;

    const db = getDB();
    let user = getUserByDiscordId(discord.id);
    const isAutoAdmin = ADMIN_DISCORD_IDS.includes(discord.id);

    if (!user) {
      const newId = uuidv4();
      db.prepare(`
        INSERT INTO users (id, discord_user_id, discord_username, discord_avatar_url, name, confirmed, rang)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(newId, discord.id, discord.username, avatarUrl, discord.username,
        isAutoAdmin ? 1 : 0, isAutoAdmin ? 'Admin' : 'Mitglied');

      if (isAutoAdmin) {
        const adminRole = db.prepare("SELECT id FROM roles WHERE name = 'Admin'").get();
        if (adminRole) db.prepare('INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)').run(newId, adminRole.id);
      } else {
        const memberRole = db.prepare("SELECT id FROM roles WHERE name = 'Mitglied'").get();
        if (memberRole) db.prepare('INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)').run(newId, memberRole.id);
      }

      req.session.userId = newId;
      req.session.save(() => res.redirect(isAutoAdmin ? '/' : '/?auth_status=pending'));
      return;
    }

    if (user.disabled) return res.redirect('/?auth_error=disabled');

    db.prepare(`
      UPDATE users SET
        discord_username = ?,
        discord_avatar_url = CASE WHEN discord_avatar_sync = 1 THEN ? ELSE discord_avatar_url END,
        last_login = datetime('now'),
        updated_at = datetime('now')
      WHERE id = ?
    `).run(discord.username, avatarUrl, user.id);

    writeAudit({ actorId: user.id, actorName: discord.username, action: 'auth.login', description: 'Discord login', ip: req.ip });

    req.session.userId = user.id;
    req.session.save(() => {
      if (!user.confirmed) return res.redirect('/?auth_status=pending');
      res.redirect('/');
    });

  } catch (err) {
    console.error('[Auth] Discord callback error:', err.message);
    res.redirect('/?auth_error=failed');
  }
});

// POST /auth/logout
router.post('/logout', requireAuthLoose, (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('mah.sid');
    res.json({ ok: true });
  });
});

module.exports = router;
