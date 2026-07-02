'use strict';

// In-process SSE broadcast hub
// For multi-process: replace with Redis pub/sub

const clients = new Map(); // userId → Set<res>
const adminClients = new Set();
let heartbeatTimer = null;

function addClient(userId, res, isAdmin) {
  if (!clients.has(userId)) clients.set(userId, new Set());
  clients.get(userId).add(res);
  if (isAdmin) adminClients.add(res);
  res.on('close', () => removeClient(userId, res, isAdmin));
  startHeartbeat();
  broadcastAdmins('user:presence', { userId, state: 'online', connected: getConnectedCount() });
}

function removeClient(userId, res, isAdmin) {
  const set = clients.get(userId);
  if (set) { set.delete(res); if (set.size === 0) clients.delete(userId); }
  if (isAdmin) adminClients.delete(res);
  broadcastAdmins('user:presence', { userId, state: 'offline', connected: getConnectedCount() });
}

function send(res, event, data) {
  try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch (_) {}
}

function broadcastAll(event, data, excludeUserId) {
  for (const [uid, set] of clients) {
    if (uid === excludeUserId) continue;
    for (const res of set) send(res, event, data);
  }
}

function broadcastAdmins(event, data) {
  for (const res of adminClients) send(res, event, data);
}

function broadcastUser(userId, event, data) {
  const set = clients.get(userId);
  if (set) for (const res of set) send(res, event, data);
}

function startHeartbeat() {
  if (heartbeatTimer) return;
  heartbeatTimer = setInterval(() => {
    if (clients.size === 0) { clearInterval(heartbeatTimer); heartbeatTimer = null; return; }
    for (const [, set] of clients) for (const res of set) {
      try { res.write(': ping\n\n'); } catch (_) {}
    }
  }, 25000);
  if (heartbeatTimer.unref) heartbeatTimer.unref();
}

function getConnectedCount() {
  let n = 0;
  for (const set of clients.values()) n += set.size;
  return n;
}

module.exports = { addClient, broadcastAll, broadcastAdmins, broadcastUser, getConnectedCount };
