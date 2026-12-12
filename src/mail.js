'use strict';
/**
 * Envoi d'e-mails (Ami invisible : codes de confirmation, tirage, petits mots, révélation).
 * Fournisseur choisi par les variables d'environnement (le premier configuré est utilisé) :
 *  - Gmail  : GMAIL_USER (adresse Gmail) + GMAIL_APP_PASSWORD (mot de passe d'application à 16 lettres,
 *             créé sur myaccount.google.com/apppasswords). Environ 500 destinataires par jour.
 *  - SMTP   : SMTP_HOST + SMTP_USER + SMTP_PASS [+ SMTP_PORT, 465 par défaut ; MAIL_FROM_EMAIL] (messagerie d'entreprise…)
 *  - Brevo  : BREVO_API_KEY + MAIL_FROM_EMAIL (adresse d'expéditeur validée dans Brevo).
 *  - Resend : RESEND_API_KEY + MAIL_FROM_EMAIL (adresse d'un domaine validé dans Resend).
 *  MAIL_FROM_NAME (facultatif) : nom affiché de l'expéditeur.
 * Sans fournisseur : en local, les e-mails sont gardés dans une boîte de test en mémoire ; sur Vercel, l'envoi est refusé.
 */
const { GameError } = require('../public/js/core/rooms-core.js');

const state = {
  fetch: (...a) => globalThis.fetch(...a),
  createTransport: (...a) => require('nodemailer').createTransport(...a), // remplaçable dans les tests
  outbox: [],
};

function config(env = process.env) {
  const name = env.MAIL_FROM_NAME || 'OneFOO · Ami invisible';
  if (env.GMAIL_USER && env.GMAIL_APP_PASSWORD) {
    const user = env.GMAIL_USER.trim();
    return { provider: 'gmail', smtp: { host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass: env.GMAIL_APP_PASSWORD.replace(/\s+/g, '') } }, from: { email: user, name } };
  }
  if (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS) {
    const port = Number(env.SMTP_PORT) || 465;
    return { provider: 'smtp', smtp: { host: env.SMTP_HOST, port, secure: port === 465, auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } }, from: { email: env.MAIL_FROM_EMAIL || env.SMTP_USER, name } };
  }
  const from = { email: env.MAIL_FROM_EMAIL, name };
  if (env.BREVO_API_KEY && from.email) return { provider: 'brevo', key: env.BREVO_API_KEY, from };
  if (env.RESEND_API_KEY && from.email) return { provider: 'resend', key: env.RESEND_API_KEY, from };
  if (!env.VERCEL) return { provider: 'outbox', from: { email: 'ami@onefoo.local', name } };
  return null;
}

async function sendHttp(cfg, m) {
  let r;
  if (cfg.provider === 'brevo') {
    r = await state.fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': cfg.key, 'Content-Type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: cfg.from, to: [m.name ? { email: m.to, name: m.name } : { email: m.to }], subject: m.subject, htmlContent: m.html, textContent: m.text }),
    });
  } else {
    r = await state.fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: `${cfg.from.name} <${cfg.from.email}>`, to: [m.to], subject: m.subject, html: m.html, text: m.text }),
    });
  }
  if (!r.ok) {
    let detail = '';
    try {
      detail = JSON.stringify(await r.json()).slice(0, 300);
    } catch {}
    throw new Error(`${cfg.provider} ${r.status} ${detail}`);
  }
}

/**
 * Envoie une liste d'e-mails { to, name?, subject, html, text }.
 * SMTP (Gmail…) : quelques connexions réutilisées ; API (Brevo, Resend) : paquets de 8 en parallèle.
 * @returns {Promise<{sent:number, failed:string[]}>}
 */
async function sendMails(list) {
  if (!list || !list.length) return { sent: 0, failed: [] };
  const cfg = config();
  if (!cfg) throw new GameError("L'envoi d'e-mails n'est pas encore configuré sur ce site. L'administrateur doit ajouter une adresse Gmail ou une clé Brevo (voir le README).");
  if (cfg.provider === 'outbox') {
    for (const m of list) state.outbox.push(Object.assign({ at: Date.now() }, m));
    state.outbox.splice(0, Math.max(0, state.outbox.length - 1000));
    return { sent: list.length, failed: [] };
  }
  const failed = [];
  let sent = 0;
  let one;
  let transport = null;
  if (cfg.smtp) {
    transport = state.createTransport(Object.assign({ pool: true, maxConnections: 3, maxMessages: 200, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000 }, cfg.smtp));
    one = (m) =>
      transport.sendMail({
        from: { name: cfg.from.name, address: cfg.from.email },
        to: m.name ? { name: m.name, address: m.to } : m.to,
        subject: m.subject,
        html: m.html,
        text: m.text,
      });
  } else one = (m) => sendHttp(cfg, m);
  try {
    for (let i = 0; i < list.length; i += 8) {
      const part = list.slice(i, i + 8);
      const res = await Promise.allSettled(part.map(one));
      res.forEach((r, k) => {
        if (r.status === 'fulfilled') sent++;
        else {
          failed.push(part[k].to);
          console.error('[mail]', cfg.provider, r.reason && (r.reason.response || r.reason.message));
        }
      });
    }
  } finally {
    if (transport && transport.close) transport.close();
  }
  return { sent, failed };
}

module.exports = { sendMails, config, state };
