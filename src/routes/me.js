'use strict';
const express = require('express');
const { getUserById, getUserRoles, getUserPermissions, getDB } = require('../db');
const { requireAuthLoose } = require('../middleware/auth');

const router = express.Router();

router.get('/', requireAuthLoose, (req, res) => {
  const user = req.user;
  const roles = getUserRoles(user.id);
  const perms = [...getUserPermissions(user.id)];
  const unread = getDB().prepare('SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND read = 0').get(user.id)?.c || 0;
  const minigameEnabled = getDB().prepare("SELECT value FROM settings WHERE key = 'minigame_enabled'").get()?.value || '0';
  res.json({
    id: user.id,
    discord_user_id: user.discord_user_id,
    discord_username: user.discord_username,
    discord_avatar_url: user.discord_avatar_url,
    discord_avatar_sync: user.discord_avatar_sync,
    name: user.name || user.discord_username,
    vorname: user.vorname,
    nachname: user.nachname,
    dienstnummer: user.dienstnummer,
    telefon: user.telefon,
    rang: user.rang,
    onboarding_role: user.onboarding_role,
    kurzbeschreibung: user.kurzbeschreibung,
    skills: JSON.parse(user.skills_json || '[]'),
    availability_status: user.availability_status,
    availability_note: user.availability_note,
    profile_history: JSON.parse(user.profile_history_json || '[]'),
    onboarding_completed: Number(user.onboarding_completed || 0),
    confirmed: user.confirmed,
    roles,
    permissions: perms,
    unread_notifications: unread,
    features: {
      minigame_enabled: Number(minigameEnabled || 0),
    },
  });
});

router.get('/profile', requireAuthLoose, (req, res) => {
  const db = getDB();
  const user = getUserById(req.user.id);
  const tracking = db.prepare(`
    SELECT *
    FROM tracking_entries
    WHERE user_id = ?
       OR (dienstnummer IS NOT NULL AND dienstnummer != '' AND dienstnummer = ?)
       OR (name IS NOT NULL AND name != '' AND lower(name) = lower(?))
    ORDER BY updated_at DESC
    LIMIT 1
  `).get(user.id, user.dienstnummer || '', user.name || '');

  const trackingHistory = tracking
    ? db.prepare('SELECT * FROM tracking_history WHERE tracking_id = ? ORDER BY changed_at DESC LIMIT 30').all(tracking.id)
    : [];

  res.json({
    user: {
      id: user.id,
      name: user.name || user.discord_username,
      dienstnummer: user.dienstnummer,
      rang: user.rang,
      onboarding_role: user.onboarding_role,
      kurzbeschreibung: user.kurzbeschreibung,
      skills: JSON.parse(user.skills_json || '[]'),
      availability_status: user.availability_status,
      availability_note: user.availability_note,
      profile_history: JSON.parse(user.profile_history_json || '[]'),
    },
    progress: tracking ? {
      tracking_id: tracking.id,
      a1_status: tracking.a1_status,
      a2_status: tracking.a2_status,
      a3_status: tracking.a3_status,
      einweisung: tracking.einweisung,
      beobachtung: tracking.beobachtung,
      uebernahmepruefung: tracking.uebernahmepruefung,
      kritisch: Number(tracking.kritisch || 0),
      kommentar: tracking.kommentar,
      updated_at: tracking.updated_at,
    } : null,
    tracking_history: trackingHistory,
  });
});

router.patch('/', requireAuthLoose, (req, res) => {
  const current = getUserById(req.user.id);
  const updates = {};
  if (req.body.discord_avatar_sync !== undefined) updates.discord_avatar_sync = req.body.discord_avatar_sync ? 1 : 0;
  if (req.body.name !== undefined) updates.name = String(req.body.name || '').trim().slice(0, 120);
  if (req.body.vorname !== undefined) updates.vorname = String(req.body.vorname || '').trim().slice(0, 80) || null;
  if (req.body.nachname !== undefined) updates.nachname = String(req.body.nachname || '').trim().slice(0, 80) || null;
  if (req.body.dienstnummer !== undefined) updates.dienstnummer = String(req.body.dienstnummer || '').trim().slice(0, 40) || null;
  if (req.body.telefon !== undefined) updates.telefon = String(req.body.telefon || '').trim().slice(0, 60) || null;
  if (req.body.onboarding_role !== undefined) updates.onboarding_role = String(req.body.onboarding_role || '').trim().slice(0, 80) || null;
  if (req.body.kurzbeschreibung !== undefined) updates.kurzbeschreibung = String(req.body.kurzbeschreibung || '').trim().slice(0, 500) || null;
  if (req.body.availability_status !== undefined) updates.availability_status = String(req.body.availability_status || '').trim().slice(0, 60) || null;
  if (req.body.availability_note !== undefined) updates.availability_note = String(req.body.availability_note || '').trim().slice(0, 300) || null;
  if (req.body.skills !== undefined) {
    const skills = Array.isArray(req.body.skills) ? req.body.skills : [];
    updates.skills_json = JSON.stringify(skills.map(s => String(s || '').trim().slice(0, 50)).filter(Boolean).slice(0, 40));
  }
  if (req.body.profile_history_event !== undefined) {
    const oldEvents = JSON.parse(current?.profile_history_json || '[]');
    const entry = {
      at: new Date().toISOString(),
      by: req.user.id,
      text: String(req.body.profile_history_event || '').trim().slice(0, 200),
    };
    if (entry.text) updates.profile_history_json = JSON.stringify([entry, ...oldEvents].slice(0, 100));
  }

  if (req.body.complete_onboarding) {
    const merged = {
      vorname: updates.vorname !== undefined ? updates.vorname : current?.vorname,
      nachname: updates.nachname !== undefined ? updates.nachname : current?.nachname,
      dienstnummer: updates.dienstnummer !== undefined ? updates.dienstnummer : current?.dienstnummer,
      telefon: updates.telefon !== undefined ? updates.telefon : current?.telefon,
      onboarding_role: updates.onboarding_role !== undefined ? updates.onboarding_role : current?.onboarding_role,
      kurzbeschreibung: updates.kurzbeschreibung !== undefined ? updates.kurzbeschreibung : current?.kurzbeschreibung,
    };
    if (!merged.vorname || !merged.nachname || !merged.dienstnummer || !merged.telefon || !merged.onboarding_role || !merged.kurzbeschreibung) {
      return res.status(400).json({ error: 'Bitte alle Pflichtfelder für die Erstregistrierung ausfüllen' });
    }
    updates.onboarding_completed = 1;
  }

  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });
  const clauses = Object.keys(updates).map(k => `${k} = ?`).join(', ');
  try {
    getDB().prepare(`UPDATE users SET ${clauses}, updated_at = datetime('now') WHERE id = ?`).run(...Object.values(updates), req.user.id);
  } catch (e) {
    if (String(e.message || '').includes('users.dienstnummer')) {
      return res.status(409).json({ error: 'Diese Dienstnummer ist bereits vergeben' });
    }
    throw e;
  }
  const updated = getUserById(req.user.id);
  res.json({
    ok: true,
    user: {
      id: updated.id,
      name: updated.name,
      vorname: updated.vorname,
      nachname: updated.nachname,
      dienstnummer: updated.dienstnummer,
      telefon: updated.telefon,
      onboarding_role: updated.onboarding_role,
      kurzbeschreibung: updated.kurzbeschreibung,
      skills: JSON.parse(updated.skills_json || '[]'),
      availability_status: updated.availability_status,
      availability_note: updated.availability_note,
      profile_history: JSON.parse(updated.profile_history_json || '[]'),
      onboarding_completed: Number(updated.onboarding_completed || 0),
      discord_avatar_sync: updated.discord_avatar_sync,
    },
  });
});

module.exports = router;
