'use strict';
/**
 * Relais audio Cloudflare Realtime (SFU), partagé par les salons (/api/room) et Quiz Éclair (/api/quiz).
 * Chaque téléphone ouvre UNE connexion vers Cloudflare (le plus proche), y publie sa voix et reçoit celle des autres.
 * Variables : CF_REALTIME_APP_ID + CF_REALTIME_APP_TOKEN (le jeton reste ici, jamais envoyé aux téléphones).
 */
const { GameError } = require('../public/js/core/rooms-core.js');

const SFU_BASE = 'https://rtc.live.cloudflare.com/v1/apps/';
const TRACK_RE = /^[a-z0-9]{4,24}$/i;
const sfuState = { fetch: (...a) => globalThis.fetch(...a) }; // tests : remplacer sfuState.fetch
const sfuConfig = (env = process.env) =>
  env.CF_REALTIME_APP_ID && env.CF_REALTIME_APP_TOKEN ? { app: env.CF_REALTIME_APP_ID, token: env.CF_REALTIME_APP_TOKEN } : null;

async function sfuRequest(cfg, method, path, body) {
  const r = await sfuState.fetch(SFU_BASE + encodeURIComponent(cfg.app) + path, {
    method,
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try {
    data = await r.json();
  } catch {}
  const trackErr = Array.isArray(data.tracks) && data.tracks.find((t) => t.errorCode && t.errorCode !== 'close_track_error');
  if (!r.ok || data.errorCode || trackErr) {
    const e = trackErr || data;
    console.error('[sfu]', method, path.replace(/sessions\/[^/]+/, 'sessions/…'), r.status, e.errorCode, e.errorDescription);
    throw new GameError('Liaison audio momentanément impossible, nouvel essai…');
  }
  return data;
}

const sdpOk = (s) => typeof s === 'string' && s.length > 10 && s.length <= 30000;

/**
 * Opérations audio d'un participant (sa session est gardée côté serveur, jamais fournie par le client).
 * @param {object} o { st, key (clé Redis de la session), body, source(from) -> { s, t } | null (piste publiée et audible) }
 */
async function sfuOp(o) {
  const cfg = sfuConfig();
  if (!cfg) throw new GameError('Relais audio non configuré.');
  const { st, key, body } = o;
  const op = String(body.op || '');
  if (op === 'session') {
    const { sessionId } = await sfuRequest(cfg, 'POST', '/sessions/new');
    await st.redis('SET', key, sessionId, 'EX', 6 * 3600);
    return { ok: true };
  }
  const session = await st.redis('GET', key);
  if (!session) throw new GameError('Session audio expirée, nouvel essai…');
  const sp = '/sessions/' + encodeURIComponent(session);
  if (op === 'push') {
    if (!sdpOk(body.sdp) || !/^\d{1,4}$/.test(String(body.mid)) || !TRACK_RE.test(String(body.track))) throw new GameError('Requête audio invalide.');
    const r = await sfuRequest(cfg, 'POST', sp + '/tracks/new', {
      sessionDescription: { type: 'offer', sdp: body.sdp },
      tracks: [{ location: 'local', mid: String(body.mid), trackName: String(body.track) }],
    });
    return { ok: true, sdp: r.sessionDescription && r.sessionDescription.sdp };
  }
  if (op === 'pull') {
    const pub = o.source(String(body.from || ''));
    if (!pub) throw new GameError('Ce joueur n’a pas de micro allumé.');
    const r = await sfuRequest(cfg, 'POST', sp + '/tracks/new', { tracks: [{ location: 'remote', sessionId: pub.s, trackName: pub.t }] });
    const t = (r.tracks || [])[0] || {};
    return {
      ok: true,
      track: pub.t,
      mid: t.mid,
      renegotiate: !!r.requiresImmediateRenegotiation,
      sdp: r.sessionDescription && r.sessionDescription.sdp,
      type: r.sessionDescription && r.sessionDescription.type,
    };
  }
  if (op === 'answer') {
    if (!sdpOk(body.sdp)) throw new GameError('Requête audio invalide.');
    await sfuRequest(cfg, 'PUT', sp + '/renegotiate', { sessionDescription: { type: 'answer', sdp: body.sdp } });
    return { ok: true };
  }
  if (op === 'close') {
    const mids = (Array.isArray(body.mids) ? body.mids : []).map(String).filter((m) => /^\d{1,4}$/.test(m)).slice(0, 16);
    if (mids.length) await sfuRequest(cfg, 'PUT', sp + '/tracks/close', { tracks: mids.map((mid) => ({ mid })), force: true });
    return { ok: true };
  }
  throw new GameError('Opération audio inconnue.');
}

module.exports = { SFU_BASE, TRACK_RE, sfuState, sfuConfig, sfuRequest, sdpOk, sfuOp };
