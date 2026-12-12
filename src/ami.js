'use strict';
/**
 * Ami invisible pour les entreprises — route /api/ami.
 *
 * Organisateur : crée l'événement (confirmé par un code reçu par e-mail), inscrit les participants (prénom, nom, e-mail),
 * lance le tirage, révèle le jour J. Il ne voit jamais les paires avant la révélation.
 * Participant : confirme que c'est bien lui avec le code reçu par e-mail, note ses envies et 3 indices sur lui-même,
 * reçoit le nom de son protégé, lui écrit des petits mots anonymes, et joue au détective : chaque bonne réponse à une
 * question du Génie en herbe (niveau 5) débloque un indice sur son propre ami invisible ; 3 essais pour le démasquer.
 *
 *  GET  ?id=EVENT[&p=PID]                         -> état (selon le jeton X-Ami-Token : organisateur / participant / visiteur)
 *  POST { action:'create', … }                    -> crée l'événement et envoie un code à l'organisateur
 *  POST { action:'code', id, email | pid }        -> (r)envoie un code de connexion
 *  POST { action:'verify', id, email | pid, code } -> { token } (confirme la participation)
 *  organisateur : settings | add | remove | invite | remind | draw | reveal
 *  participant  : profile | write | reply | question | answer | guess
 *
 * Données (Redis) : onefoo:ami:ev:<id> (document JSON versionné, écrit en compare-and-set), onefoo:ami:tok:<sha(jeton)>.
 */
const crypto = require('crypto');
const { GameError } = require('../public/js/core/rooms-core.js');
const Bank = require('../public/js/genie/bank.js');
const { THEME } = require('../public/js/genie/engine.js');
const { DEFAULT_MESSAGE } = require('../public/js/ami-shared.js');
const { getStore } = require('./db');
const { send, query, readBody, clientIp, wrap } = require('./http');
const Mail = require('./mail');
const T = require('./ami-mails');

const TTL = 150 * 24 * 3600; // un événement est gardé 5 mois
const TOKEN_TTL = 150 * 24 * 3600;
const LOGIN_CODE_MS = 30 * 60e3;
const ORG_CODE_MS = 24 * 3600e3;
const INVITE_CODE_MS = 14 * 24 * 3600e3;
const CODE_GAP_MS = 60e3; // un nouveau code au plus par minute et par adresse
const MAX_TRIES = 6;
const MAX_PEOPLE = 300;
const QUESTION_MS = 45e3;
const LOCK_MS = 15 * 60e3; // après une mauvaise réponse
const MAX_GUESSES = 3;
const MSG_PER_DAY = 8;
const NOTIFY_GAP_MS = 3 * 3600e3; // au plus un e-mail « petit mot » toutes les 3 h par personne
const DISCREET_BONUS = 30;

const K = {
  ev: (id) => `onefoo:ami:ev:${id}`,
  tok: (h) => `onefoo:ami:tok:${h}`,
  day: (k, d) => `onefoo:ami:day:${d}:${k}`,
};
const ID_RE = /^[A-Za-z0-9_-]{8,24}$/;
const EMAIL_RE = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,180}\.[a-z]{2,24}$/i;
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const today = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (msg, status) => Object.assign(new GameError(msg), status ? { status } : {});
const cleanEmail = (e) => String(e || '').trim().toLowerCase();
const cleanText = (s, max) =>
  String(s == null ? '' : s)
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f<>]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
const cleanName = (s) => cleanText(s, 40).replace(/\s+/g, ' ');
const full = (p) => `${p.prenom} ${p.nom}`.trim();
const newId = () => crypto.randomBytes(9).toString('base64url');
const newPid = () => 'p' + crypto.randomBytes(5).toString('hex');
const newCode = () => String(crypto.randomInt(0, 1e6)).padStart(6, '0');
/** Message simple quand l'envoi échoue à cause de la configuration du serveur (le détail technique reste dans ?mailcheck=1). */
const MAIL_DOWN = 'L’envoi des e-mails est momentanément indisponible. Réessayez un peu plus tard.';
const mailError = (r, fallback) => (r && ['auth', 'apppass', 'network'].includes(r.reason) ? MAIL_DOWN : fallback);

// ------------------------------------------------------------------ lecture / écriture
async function loadEvent(st, id) {
  if (!ID_RE.test(String(id || ''))) return null;
  const doc = await st.loadDoc(K.ev(id));
  if (!doc) return null;
  const ev = doc.d;
  ev.version = doc.v;
  return ev;
}

/** Lit, modifie, écrit en compare-and-set (recommence en cas de conflit). Les e-mails partent après l'écriture. */
async function mutate(st, id, fn) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const ev = await loadEvent(st, id);
    if (!ev) throw fail('Cet Ami invisible n’existe pas (ou plus).');
    const prev = ev.version;
    const out = fn(ev) || {};
    if (out.noWrite) {
      if (out.err) throw fail(out.err);
      return { ev, out };
    }
    ev.version = prev + 1;
    if (await st.saveDoc(K.ev(id), ev, ev.version, prev, TTL)) {
      if (out.mails && out.mails.length) out.mailResult = await Mail.sendMails(out.mails);
      if (out.err) throw fail(out.err);
      return { ev, out };
    }
    await sleep(20 + Math.random() * 60);
  }
  throw fail('Le serveur est très sollicité, réessayez.');
}

// ------------------------------------------------------------------ sessions
async function newToken(st, eventId, email) {
  const token = crypto.randomBytes(24).toString('hex');
  await st.redis('SET', K.tok(sha(token)), JSON.stringify({ e: eventId, m: email }), 'EX', TOKEN_TTL);
  return token;
}
async function sessionEmail(st, req, eventId) {
  const token = String(req.headers['x-ami-token'] || '');
  if (!/^[a-f0-9]{48}$/.test(token)) return null;
  const raw = await st.redis('GET', K.tok(sha(token)));
  if (!raw) return null;
  const s = JSON.parse(raw);
  return s.e === eventId ? s.m : null;
}

// ------------------------------------------------------------------ codes envoyés par e-mail
function issueCode(ev, email, ms, now) {
  const code = newCode();
  ev.codes = ev.codes || {};
  ev.codes[email] = { h: sha(`${ev.id}:${email}:${code}`), exp: now + ms, tries: 0, last: now };
  return code;
}
function canResend(ev, email, now) {
  const c = ev.codes && ev.codes[email];
  return !c || now - (c.last || 0) >= CODE_GAP_MS;
}

// ------------------------------------------------------------------ outils
const byId = (ev, id) => ev.participants.find((p) => p.id === id) || null;
const byEmail = (ev, email) => ev.participants.find((p) => p.email === email) || null;
const giverOf = (ev, p) => ev.participants.find((x) => x.to === p.id) || null;
const drawn = (ev) => ev.participants.filter((p) => p.to);
const isOrg = (ev, email) => !!email && ev.organizer.email === email && ev.organizer.verified;
const letters = (s) => String(s || '').normalize('NFD').replace(/[^A-Za-z]/g, '').length;
const initial = (s) => String(s || '').trim().charAt(0).toUpperCase();

function baseUrl(req) {
  if (process.env.VERCEL) return 'https://' + (process.env.PUBLIC_HOST || 'onefoo.vercel.app'); // jamais l'en-tête Host (liens dans les e-mails)
  return `http://${req.headers.host || 'localhost:3000'}`;
}
const link = (base, ev, p) => `${base}/ami/${ev.id}${p ? `?p=${p.id}` : ''}`;

function readSettings(body, cur = {}) {
  const has = (k) => body[k] !== undefined;
  const out = {};
  out.name = has('name') ? cleanText(body.name, 80) || 'Ami invisible de fin d’année' : cur.name || 'Ami invisible de fin d’année';
  out.company = has('company') ? cleanText(body.company, 80) : cur.company || '';
  out.message = has('message') ? cleanText(body.message, 1500) || DEFAULT_MESSAGE : cur.message || DEFAULT_MESSAGE;
  out.quiz = has('quiz') ? body.quiz !== false && body.quiz !== 'false' : cur.quiz !== false;
  const dateJ = has('dateJ') ? String(body.dateJ || '') : cur.dateJ;
  const t = Date.parse(dateJ + 'T12:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateJ || '') || !Number.isFinite(t)) throw fail('Choisissez la date du jour J.');
  if (has('dateJ') && (t < Date.now() - 2 * 86400e3 || t > Date.now() + 400 * 86400e3)) throw fail('La date du jour J doit être dans les mois qui viennent.');
  out.dateJ = dateJ;
  const budget = has('budget') ? Math.round(Number(body.budget)) : cur.budget;
  if (!Number.isFinite(budget) || budget < 0 || budget > 10000000) throw fail('Indiquez un budget (en F CFA).');
  out.budget = budget;
  const max = has('budgetMax') ? (body.budgetMax === '' || body.budgetMax == null ? null : Math.round(Number(body.budgetMax))) : cur.budgetMax || null;
  if (max != null && (!Number.isFinite(max) || max < budget || max > 10000000)) throw fail('Le budget maximum doit être supérieur au budget minimum.');
  out.budgetMax = max;
  return out;
}

/** Les indices sur un donneur : les siens (écrits par lui) en alternance avec des indices automatiques. */
function clueList(g) {
  if (!g) return [];
  const custom = (g.clues || []).map((c) => cleanText(c, 140)).filter(Boolean);
  const auto = [
    `Son prénom compte ${letters(g.prenom)} lettres (sans espace ni tiret).`,
    g.service ? `Son service ou son équipe : ${g.service}.` : null,
    `Son prénom commence par la lettre « ${initial(g.prenom)} ».`,
    `Son nom de famille commence par la lettre « ${initial(g.nom)} ».`,
  ].filter(Boolean);
  const out = [];
  for (let i = 0; i < Math.max(custom.length, auto.length); i++) {
    if (custom[i]) out.push({ t: custom[i], perso: true });
    if (auto[i]) out.push({ t: auto[i], perso: false });
  }
  return out;
}

function ranking(ev, final) {
  return drawn(ev)
    .map((p) => {
      const protege = byId(ev, p.to);
      const discreet = final && protege && !protege.found;
      const bonus = final ? p.bonus || 0 : 0;
      return { id: p.id, name: full(p), points: p.points || 0, bonus, total: (p.points || 0) + bonus, found: !!p.found, discreet: !!discreet, unlocked: p.unlocked || 0 };
    })
    .filter((r) => final || r.found)
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'fr'));
}

// ------------------------------------------------------------------ vues
function publicView(ev) {
  return {
    id: ev.id,
    name: ev.name,
    company: ev.company,
    dateJ: ev.dateJ,
    budget: ev.budget,
    budgetMax: ev.budgetMax,
    message: ev.message,
    quiz: ev.quiz !== false,
    status: ev.status,
    organizer: ev.organizer.name,
    total: ev.participants.length,
    confirmed: ev.participants.filter((p) => p.confirmed).length,
    drawnAt: ev.drawnAt || null,
    revealedAt: ev.revealedAt || null,
  };
}

function orgView(ev) {
  const players = drawn(ev);
  return {
    email: ev.organizer.email,
    join: ev.organizer.join !== false,
    participants: ev.participants.map((p) => ({
      id: p.id,
      prenom: p.prenom,
      nom: p.nom,
      email: p.email,
      service: p.service || '',
      confirmed: !!p.confirmed,
      invitedAt: p.invitedAt || null,
      clues: (p.clues || []).filter(Boolean).length,
      wishes: !!p.wishes,
      inGame: !!p.to,
    })),
    stats:
      ev.status === 'drawn' || ev.status === 'revealed'
        ? {
            players: players.length,
            messages: ev.participants.reduce((n, p) => n + (p.chat || []).length, 0),
            unlocked: ev.participants.reduce((n, p) => n + (p.unlocked || 0), 0),
            found: ev.participants.filter((p) => p.found).length,
          }
        : null,
    ranking: ev.status === 'drawn' || ev.status === 'revealed' ? ranking(ev, ev.status === 'revealed') : null,
    pairs: ev.status === 'revealed' ? players.map((p) => ({ from: full(p), to: full(byId(ev, p.to)) })) : null,
  };
}

function participantView(ev, me, now) {
  const v = {
    me: { id: me.id, prenom: me.prenom, nom: me.nom, email: me.email, service: me.service || '', wishes: me.wishes || '', dislikes: me.dislikes || '', clues: me.clues || ['', '', ''] },
  };
  const live = ev.status === 'drawn' || ev.status === 'revealed';
  if (!live || !me.to) return v;
  const pro = byId(ev, me.to);
  v.people = drawn(ev)
    .filter((p) => p.id !== me.id)
    .map((p) => ({ id: p.id, name: full(p), service: p.service || '' }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  v.protege = {
    name: full(pro),
    prenom: pro.prenom,
    service: pro.service || '',
    wishes: pro.wishes || '',
    dislikes: pro.dislikes || '',
    chat: (pro.chat || []).slice(-100),
    unlocked: pro.unlocked || 0,
    totalClues: clueList(me).length,
    found: !!pro.found,
    guesses: (pro.guesses || []).length,
  };
  const giver = giverOf(ev, me);
  const clues = clueList(giver);
  v.mystery = {
    chat: (me.chat || []).slice(-100),
    clues: clues.slice(0, me.unlocked || 0),
    total: clues.length,
    unlocked: me.unlocked || 0,
    good: me.good || 0,
    lockUntil: me.lockUntil && me.lockUntil > now ? me.lockUntil : null,
    question: me.q && now < me.q.exp ? { text: me.q.text, theme: me.q.theme, choices: me.q.choices, exp: me.q.exp } : null,
    guesses: (me.guesses || []).map((id) => (byId(ev, id) ? full(byId(ev, id)) : '?')),
    guessesLeft: MAX_GUESSES - (me.guesses || []).length,
    found: !!me.found,
    points: me.points || 0,
    giver: me.found || ev.status === 'revealed' ? full(giver) : null,
  };
  v.ranking = ranking(ev, ev.status === 'revealed');
  if (ev.status === 'revealed') v.pairs = drawn(ev).map((p) => ({ from: full(p), to: full(byId(ev, p.to)) }));
  return v;
}

function views(ev, email, pid, now) {
  const me = email ? byEmail(ev, email) : null;
  const org = isOrg(ev, email);
  const out = { event: publicView(ev), role: org ? 'org' : me && me.confirmed ? 'participant' : null };
  if (org) out.org = orgView(ev);
  if (me && me.confirmed) out.participant = participantView(ev, me, now);
  if (!out.role && pid) {
    const p = byId(ev, pid);
    if (p) out.greet = { prenom: p.prenom, confirmed: !!p.confirmed };
  }
  return out;
}

// ------------------------------------------------------------------ création, codes
async function create(st, req, body, now) {
  if (!Mail.config()) throw fail("L'envoi d'e-mails n'est pas encore configuré sur ce site : impossible d'envoyer les codes de confirmation.");
  const ip = clientIp(req);
  const [n] = await st.pipeline([
    ['INCRBY', K.day('create:' + ip, today(now)), 1],
    ['EXPIRE', K.day('create:' + ip, today(now)), 2 * 86400],
  ]);
  if (Number(n) > 6) throw fail('Trop d’événements créés aujourd’hui depuis cette connexion.');
  const email = cleanEmail(body.email);
  if (!EMAIL_RE.test(email)) throw fail('Votre adresse e-mail semble incorrecte.');
  const prenom = cleanName(body.prenom);
  const nom = cleanName(body.nom);
  if (!prenom) throw fail('Indiquez votre prénom.');
  const settings = readSettings(body);
  for (let i = 0; i < 5; i++) {
    const ev = Object.assign(
      { id: newId(), createdAt: now, status: 'draft', participants: [], codes: {}, sent: {} },
      settings,
      { organizer: { prenom, nom, name: `${prenom} ${nom}`.trim(), email, verified: false, join: body.join !== false && body.join !== 'false' } }
    );
    const code = issueCode(ev, email, ORG_CODE_MS, now);
    if (!(await st.saveDoc(K.ev(ev.id), ev, 1, 0, TTL))) continue;
    const r = await Mail.sendMails([T.codeMail(ev, email, prenom, code, link(baseUrl(req), ev))]);
    if (r.failed.length) throw fail(mailError(r, 'L’e-mail de confirmation n’a pas pu partir. Vérifiez votre adresse et réessayez.'));
    return { ok: true, id: ev.id, email };
  }
  throw fail('Impossible de créer l’événement, réessayez.');
}

/** Résout l'adresse visée par une demande de code ou une vérification (e-mail, ou identifiant d'invitation). */
function targetEmail(ev, body) {
  if (body.pid) {
    const p = byId(ev, String(body.pid));
    if (p) return p.email;
  }
  return cleanEmail(body.email);
}

async function requestCode(st, req, body, now) {
  const base = baseUrl(req);
  await mutate(st, String(body.id), (ev) => {
    const email = targetEmail(ev, body);
    const p = byEmail(ev, email);
    const org = ev.organizer.email === email;
    if (!p && !org) return { noWrite: true, err: null, notFound: true };
    if (!canResend(ev, email, now)) return { noWrite: true, wait: true };
    if (p && !p.confirmed) {
      const code = issueCode(ev, email, INVITE_CODE_MS, now);
      p.invitedAt = now;
      return { mails: [T.inviteMail(ev, p, code, link(base, ev, p))] };
    }
    const code = issueCode(ev, email, org && !ev.organizer.verified ? ORG_CODE_MS : LOGIN_CODE_MS, now);
    return { mails: [T.codeMail(ev, email, p ? p.prenom : ev.organizer.prenom, code, link(base, ev, p))] };
  }).then(({ out }) => {
    if (out.notFound) throw fail('Cette adresse n’est pas inscrite à cet Ami invisible. Demandez à l’organisateur de vous ajouter.');
    if (out.wait) throw fail('Un code vient d’être envoyé : patientez une minute avant d’en demander un autre.');
    if (out.mailResult && out.mailResult.failed.length) throw fail(mailError(out.mailResult, 'L’e-mail n’a pas pu partir. Vérifiez l’adresse ou réessayez plus tard.'));
  });
  return { ok: true };
}

async function verify(st, req, body, now) {
  const base = baseUrl(req);
  const code = String(body.code || '').replace(/\D/g, '');
  let email;
  const { ev } = await mutate(st, String(body.id), (ev) => {
    email = targetEmail(ev, body);
    const c = ev.codes && ev.codes[email];
    if (!c) return { noWrite: true, err: 'Aucun code en cours pour cette adresse : demandez-en un nouveau.' };
    if (now > c.exp) return { noWrite: true, err: 'Ce code a expiré : demandez-en un nouveau.' };
    if (c.tries >= MAX_TRIES) return { noWrite: true, err: 'Trop d’essais : demandez un nouveau code.' };
    if (sha(`${ev.id}:${email}:${code}`) !== c.h) {
      c.tries++;
      return { err: `Code incorrect (${MAX_TRIES - c.tries} essai${MAX_TRIES - c.tries > 1 ? 's' : ''} restant${MAX_TRIES - c.tries > 1 ? 's' : ''}).` };
    }
    delete ev.codes[email];
    if (ev.organizer.email === email) {
      ev.organizer.verified = true;
      if (ev.status === 'draft') ev.status = 'open';
      if (ev.organizer.join !== false && !byEmail(ev, email) && ev.status === 'open') {
        ev.participants.push(newParticipant({ prenom: ev.organizer.prenom, nom: ev.organizer.nom, email }, now, true));
      }
    }
    const p = byEmail(ev, email);
    if (p && !p.confirmed) {
      p.confirmed = true;
      p.confirmedAt = now;
      // e-mail « inscription confirmée » avec le lien personnel (son échec ne bloque pas la confirmation)
      if (ev.status === 'open') return { mails: [T.welcomeMail(ev, p, link(base, ev, p))] };
    }
    return {};
  });
  const token = await newToken(st, ev.id, email);
  return { ok: true, token, serverNow: now, ...views(ev, email, null, now) };
}

function newParticipant(x, now, confirmed = false) {
  return {
    id: newPid(),
    prenom: x.prenom,
    nom: x.nom,
    email: x.email,
    service: x.service || '',
    addedAt: now,
    invitedAt: confirmed ? null : now,
    confirmed,
    confirmedAt: confirmed ? now : null,
    wishes: '',
    dislikes: '',
    clues: ['', '', ''],
    to: null,
    chat: [],
    unlocked: 0,
    asked: [],
    q: null,
    lockUntil: 0,
    good: 0,
    bad: 0,
    guesses: [],
    found: false,
    points: 0,
    bonus: 0,
  };
}

// ------------------------------------------------------------------ organisateur
function orgAction(ev, a, body, now, base) {
  switch (a) {
    case 'settings':
      if (ev.status === 'revealed') return { err: 'L’Ami invisible est terminé.' };
      Object.assign(ev, readSettings(body, ev));
      return {};
    case 'add': {
      if (ev.status !== 'open') return { noWrite: true, err: 'Le tirage a déjà eu lieu : on ne peut plus ajouter de participants.' };
      const list = Array.isArray(body.people) ? body.people.slice(0, MAX_PEOPLE) : [];
      const mails = [];
      const skipped = [];
      let added = 0;
      for (const x of list) {
        const email = cleanEmail(x && x.email);
        const prenom = cleanName(x && x.prenom);
        const nom = cleanName(x && x.nom);
        const label = `${prenom} ${nom}`.trim() || email || '?';
        if (!EMAIL_RE.test(email)) {
          skipped.push(`${label} : e-mail invalide`);
          continue;
        }
        if (!prenom) {
          skipped.push(`${email} : prénom manquant`);
          continue;
        }
        if (byEmail(ev, email)) {
          skipped.push(`${label} : déjà inscrit(e)`);
          continue;
        }
        if (ev.participants.length >= MAX_PEOPLE) {
          skipped.push(`${label} : limite de ${MAX_PEOPLE} participants`);
          continue;
        }
        const p = newParticipant({ prenom, nom, email, service: cleanText(x.service, 60) }, now);
        ev.participants.push(p);
        const code = issueCode(ev, email, INVITE_CODE_MS, now);
        mails.push(T.inviteMail(ev, p, code, link(base, ev, p)));
        added++;
      }
      return { mails, added, skipped };
    }
    case 'remove': {
      if (ev.status !== 'open') return { noWrite: true, err: 'Le tirage a déjà eu lieu.' };
      const i = ev.participants.findIndex((p) => p.id === body.pid);
      if (i === -1) return { noWrite: true };
      const [p] = ev.participants.splice(i, 1);
      if (ev.codes) delete ev.codes[p.email];
      return {};
    }
    case 'invite': {
      const p = byId(ev, body.pid);
      if (!p || p.confirmed || ev.status !== 'open') return { noWrite: true, err: 'Rien à renvoyer.' };
      if (!canResend(ev, p.email, now)) return { noWrite: true, err: 'Invitation déjà renvoyée il y a moins d’une minute.' };
      const code = issueCode(ev, p.email, INVITE_CODE_MS, now);
      p.invitedAt = now;
      return { mails: [T.inviteMail(ev, p, code, link(base, ev, p))], sentTo: 1 };
    }
    case 'remind': {
      if (ev.status !== 'open') return { noWrite: true, err: 'Le tirage a déjà eu lieu.' };
      ev.sent = ev.sent || {};
      if (now - (ev.sent.remind || 0) < 3600e3) return { noWrite: true, err: 'Une relance a déjà été envoyée il y a moins d’une heure.' };
      ev.sent.remind = now;
      const mails = [];
      for (const p of ev.participants.filter((x) => !x.confirmed)) {
        const code = issueCode(ev, p.email, INVITE_CODE_MS, now);
        p.invitedAt = now;
        mails.push(T.inviteMail(ev, p, code, link(base, ev, p)));
      }
      return { mails, sentTo: mails.length };
    }
    case 'draw': {
      if (ev.status !== 'open') return { noWrite: true, err: 'Le tirage a déjà eu lieu.' };
      const players = ev.participants.filter((p) => p.confirmed);
      if (players.length < 3) return { noWrite: true, err: 'Il faut au moins 3 participants confirmés pour le tirage.' };
      // Un seul grand cercle : personne ne se tire, et jamais deux personnes qui se tirent l'une l'autre
      for (let i = players.length - 1; i > 0; i--) {
        const j = crypto.randomInt(0, i + 1);
        [players[i], players[j]] = [players[j], players[i]];
      }
      players.forEach((p, i) => (p.to = players[(i + 1) % players.length].id));
      ev.status = 'drawn';
      ev.drawnAt = now;
      if (ev.codes) for (const p of ev.participants.filter((x) => !x.confirmed)) delete ev.codes[p.email];
      return { mails: players.map((g) => T.drawMail(ev, g, byId(ev, g.to), link(base, ev, g))), sentTo: players.length };
    }
    case 'reveal': {
      if (ev.status !== 'drawn') return { noWrite: true, err: 'Le tirage n’a pas encore eu lieu.' };
      for (const g of drawn(ev)) {
        const r = byId(ev, g.to);
        g.bonus = r && !r.found ? DISCREET_BONUS : 0;
      }
      ev.status = 'revealed';
      ev.revealedAt = now;
      const rank = ranking(ev, true);
      return { mails: drawn(ev).map((p) => T.revealMail(ev, p, giverOf(ev, p), rank, link(base, ev, p))), sentTo: drawn(ev).length };
    }
    default:
      return null;
  }
}

// ------------------------------------------------------------------ participant
function dailyCount(p, now) {
  const d = today(now);
  if (!p.daily || p.daily.d !== d) p.daily = { d, n: 0 };
  return p.daily;
}

function participantAction(ev, me, a, body, now, base) {
  const live = ev.status === 'drawn' && !!me.to;
  switch (a) {
    case 'profile': {
      if (ev.status === 'revealed') return { err: 'L’Ami invisible est terminé.' };
      if (body.wishes !== undefined) me.wishes = cleanText(body.wishes, 500);
      if (body.dislikes !== undefined) me.dislikes = cleanText(body.dislikes, 300);
      if (Array.isArray(body.clues)) {
        if (ev.status !== 'open') return { err: 'Vos indices sont figés depuis le tirage.' };
        me.clues = [0, 1, 2].map((i) => cleanText(body.clues[i], 140));
      }
      return {};
    }
    case 'write':
    case 'reply': {
      if (!live) return { noWrite: true, err: 'Les petits mots s’envoient entre le tirage et le jour J.' };
      const text = cleanText(body.text, 300);
      if (!text) return { noWrite: true, err: 'Écrivez votre petit mot.' };
      const day = dailyCount(me, now);
      if (day.n >= MSG_PER_DAY) return { noWrite: true, err: `Pas plus de ${MSG_PER_DAY} petits mots par jour : gardez-en pour demain !` };
      day.n++;
      const fromGiver = a === 'write';
      const thread = fromGiver ? byId(ev, me.to) : me; // la conversation est rangée chez le protégé
      const dest = fromGiver ? thread : giverOf(ev, me);
      if (!dest) return { noWrite: true, err: 'Destinataire introuvable.' };
      thread.chat = [...(thread.chat || []), { w: fromGiver ? 'g' : 'r', t: text, at: now }].slice(-200);
      const key = fromGiver ? 'in' : 'out';
      dest.notified = dest.notified || {};
      const mails = [];
      if (now - (dest.notified[key] || 0) >= NOTIFY_GAP_MS) {
        dest.notified[key] = now;
        mails.push(T.chatMail(ev, Object.assign({}, dest, { protegeName: fromGiver ? null : me.prenom }), fromGiver, text, link(base, ev, dest)));
      }
      return { mails };
    }
    case 'question': {
      if (!live) return { noWrite: true, err: 'Le jeu du détective commence après le tirage.' };
      if (ev.quiz === false) return { noWrite: true, err: 'Les indices par le Génie en herbe sont désactivés pour cet événement.' };
      if (me.found) return { noWrite: true, err: 'Vous avez déjà démasqué votre ami invisible !' };
      const total = clueList(giverOf(ev, me)).length;
      if ((me.unlocked || 0) >= total) return { noWrite: true, err: 'Vous avez débloqué tous les indices.' };
      if (me.q && now < me.q.exp) return { noWrite: true };
      if (me.lockUntil && now < me.lockUntil) return { noWrite: true, err: `Prochaine question dans ${Math.ceil((me.lockUntil - now) / 60000)} min.` };
      const asked = new Set(me.asked || []);
      const pool = Bank.byLevel[5].filter((q) => !q.m && !asked.has(q.i));
      const q = (pool.length ? pool : Bank.byLevel[5].filter((x) => !x.m))[crypto.randomInt(0, pool.length || 1)];
      const choices = [q.a[0], ...q.f];
      for (let i = choices.length - 1; i > 0; i--) {
        const j = crypto.randomInt(0, i + 1);
        [choices[i], choices[j]] = [choices[j], choices[i]];
      }
      me.q = { i: q.i, text: q.q, theme: THEME[q.t] ? `${THEME[q.t].icon} ${THEME[q.t].name}` : '', choices, ok: choices.indexOf(q.a[0]), exp: now + QUESTION_MS };
      me.asked = [...(me.asked || []), q.i].slice(-400);
      return {};
    }
    case 'answer': {
      const q = me.q;
      if (!q) return { noWrite: true, err: 'Pas de question en cours.' };
      me.q = null;
      const choice = Number(body.choice);
      const correct = now <= q.exp + 2000 && choice === q.ok;
      const clues = clueList(giverOf(ev, me));
      if (correct) {
        me.good = (me.good || 0) + 1;
        me.unlocked = Math.min(clues.length, (me.unlocked || 0) + 1);
      } else {
        me.bad = (me.bad || 0) + 1;
        me.lockUntil = now + LOCK_MS;
      }
      return { result: { correct, late: now > q.exp + 2000, answer: q.choices[q.ok], clue: correct ? clues[me.unlocked - 1].t : null } };
    }
    case 'guess': {
      if (!live) return { noWrite: true, err: 'Le jeu du détective commence après le tirage.' };
      if (me.found) return { noWrite: true, err: 'Vous l’avez déjà trouvé !' };
      if ((me.guesses || []).length >= MAX_GUESSES) return { noWrite: true, err: 'Plus d’essais : réponse le jour J !' };
      const target = byId(ev, body.pid);
      if (!target || !target.to || target.id === me.id) return { noWrite: true, err: 'Choisissez un participant.' };
      if ((me.guesses || []).includes(target.id)) return { noWrite: true, err: 'Vous avez déjà proposé cette personne.' };
      const giver = giverOf(ev, me);
      if (target.id === giver.id) {
        me.found = true;
        me.foundAt = now;
        me.points = Math.max(10, 100 - 10 * (me.unlocked || 0) - 25 * (me.guesses || []).length);
        return { result: { found: true, points: me.points }, mails: [T.foundMail(ev, giver, me, link(base, ev, giver))] };
      }
      me.guesses = [...(me.guesses || []), target.id];
      return { result: { found: false, left: MAX_GUESSES - me.guesses.length } };
    }
    default:
      return null;
  }
}

// ------------------------------------------------------------------ route
const handler = wrap(async (req, res) => {
  const st = getStore();
  if (!st) return send(res, 503, { ok: false, error: 'La base de données n’est pas connectée.' });
  const now = Date.now();
  if (req.method === 'GET') {
    const q = query(req);
    // boîte de test (serveur local sans fournisseur d'e-mails uniquement)
    if (q.outbox && Mail.config() && Mail.config().provider === 'outbox') return send(res, 200, { ok: true, outbox: Mail.state.outbox.slice(-60) });
    // diagnostic de l'envoi d'e-mails (connexion vérifiée sans rien envoyer ; résultat gardé 1 min pour ne pas insister auprès de Gmail)
    if (q.mailcheck) {
      const cached = await st.redis('GET', 'onefoo:ami:mailcheck');
      const r = cached ? JSON.parse(cached) : await Mail.check();
      if (!cached) await st.redis('SET', 'onefoo:ami:mailcheck', JSON.stringify(r), 'EX', 60);
      return send(res, 200, { ok: true, mail: { ok: r.ok, provider: r.provider, status: r.status, from: r.from || null, message: Mail.explain(r.status, r.provider) } });
    }
    const ev = await loadEvent(st, String(q.id || ''));
    if (!ev) throw fail('Cet Ami invisible n’existe pas (ou plus).');
    const email = await sessionEmail(st, req, ev.id);
    return send(res, 200, { ok: true, mail: !!Mail.config(), serverNow: now, ...views(ev, email, q.p ? String(q.p) : null, now) });
  }
  if (req.method !== 'POST') return send(res, 405, { ok: false, error: 'Méthode non autorisée.' });
  const body = (await readBody(req)) || {};
  const a = String(body.action || '');
  if (a === 'create') return send(res, 200, await create(st, req, body, now));
  if (a === 'code') return send(res, 200, await requestCode(st, req, body, now));
  if (a === 'verify') return send(res, 200, await verify(st, req, body, now));

  const id = String(body.id || '');
  const email = await sessionEmail(st, req, id);
  if (!email) throw fail('Session expirée : reconnectez-vous avec votre e-mail.', 401);
  const base = baseUrl(req);
  const { ev, out } = await mutate(st, id, (ev) => {
    let r = null;
    if (isOrg(ev, email)) r = orgAction(ev, a, body, now, base);
    if (r === null) {
      const me = byEmail(ev, email);
      if (me && me.confirmed) r = participantAction(ev, me, a, body, now, base);
    }
    if (r === null) return { noWrite: true, err: 'Action impossible.' };
    return r;
  });
  const extra = {};
  if (out.added !== undefined) Object.assign(extra, { added: out.added, skipped: out.skipped });
  if (out.sentTo !== undefined) extra.sentTo = out.sentTo;
  if (out.result) extra.result = out.result;
  if (out.mailResult && out.mailResult.failed.length) {
    extra.mailFailed = out.mailResult.failed;
    extra.mailError = mailError(out.mailResult, null);
  }
  return send(res, 200, { ok: true, ...extra, mail: true, serverNow: now, ...views(ev, email, null, now) });
});

module.exports = handler;
Object.assign(module.exports, { clueList, ranking, K, loadEvent, MAX_GUESSES });
