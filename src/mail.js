'use strict';
/**
 * Envoi d'e-mails (Ami invisible : codes de confirmation, tirage, petits mots, révélation).
 * Fournisseur choisi par les variables d'environnement (le premier configuré est utilisé) :
 *  - Brevo  : BREVO_API_KEY + MAIL_FROM_EMAIL (adresse d'expéditeur validée dans Brevo). Gratuit : 300 e-mails/jour.
 *  - Resend : RESEND_API_KEY + MAIL_FROM_EMAIL (adresse d'un domaine validé dans Resend).
 *  MAIL_FROM_NAME (facultatif) : nom affiché de l'expéditeur.
 * Sans fournisseur : en local, les e-mails sont gardés dans une boîte de test en mémoire ; sur Vercel, l'envoi est refusé.
 */
const { GameError } = require('../public/js/core/rooms-core.js');

const state = { fetch: (...a) => globalThis.fetch(...a), outbox: [] };

function config(env = process.env) {
  const from = { email: env.MAIL_FROM_EMAIL, name: env.MAIL_FROM_NAME || 'OneFOO · Ami invisible' };
  if (env.BREVO_API_KEY && from.email) return { provider: 'brevo', key: env.BREVO_API_KEY, from };
  if (env.RESEND_API_KEY && from.email) return { provider: 'resend', key: env.RESEND_API_KEY, from };
  if (!env.VERCEL) return { provider: 'outbox', from: { email: 'ami@onefoo.local', name: from.name } };
  return null;
}

async function sendOne(cfg, m) {
  if (cfg.provider === 'outbox') {
    state.outbox.push(Object.assign({ at: Date.now() }, m));
    if (state.outbox.length > 1000) state.outbox.shift();
    return;
  }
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
 * Envoie une liste d'e-mails { to, name?, subject, html, text }, par paquets de 8 en parallèle.
 * @returns {Promise<{sent:number, failed:string[]}>}
 */
async function sendMails(list) {
  if (!list || !list.length) return { sent: 0, failed: [] };
  const cfg = config();
  if (!cfg) throw new GameError("L'envoi d'e-mails n'est pas encore configuré sur ce site. L'administrateur doit ajouter une clé Brevo (voir le README).");
  const failed = [];
  let sent = 0;
  for (let i = 0; i < list.length; i += 8) {
    const part = list.slice(i, i + 8);
    const res = await Promise.allSettled(part.map((m) => sendOne(cfg, m)));
    res.forEach((r, k) => {
      if (r.status === 'fulfilled') sent++;
      else {
        failed.push(part[k].to);
        console.error('[mail]', r.reason && r.reason.message);
      }
    });
  }
  return { sent, failed };
}

module.exports = { sendMails, config, state };
