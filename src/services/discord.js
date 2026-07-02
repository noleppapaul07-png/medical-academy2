'use strict';

const axios = require('axios');

async function sendWebhookMessage(webhookUrl, payload) {
  if (!webhookUrl) throw new Error('discord_webhook_url not configured');
  await axios.post(webhookUrl, payload, {
    headers: { 'Content-Type': 'application/json' },
    timeout: 8000,
  });
}

module.exports = { sendWebhookMessage };
