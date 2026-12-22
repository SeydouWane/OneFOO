'use strict';
/**
 * Quiz Éclair — une seule route /api/quiz.
 *  - quiz personnels (éditeur) : enregistrés pour l'appareil qui les crée, lien de modification envoyable par e-mail ;
 *  - quiz prêts à jouer : tirés des 2 000 questions du Génie en herbe (thème, niveau, nombre de questions) ;
 *  - partie en direct : code PIN à 6 chiffres, l'animateur fait avancer les questions, points selon la rapidité ;
 *  - défi : chacun joue à son rythme jusqu'à une date limite ; compte rendu par e-mail à la fin.
 *
 * Tenir avec beaucoup de joueurs sur Vercel + Upstash (pas de websocket) :
 *  - l'état public d'une partie est le même pour tous : GET /api/quiz?pin=… est gardé 1 s par le CDN de Vercel,
 *    100 joueurs qui interrogent chaque seconde coûtent donc à peu près un appel de fonction par seconde ;
 *  - une réponse ne réécrit pas la partie : c'est un champ d'un hash Redis (HSETNX), lu une fois à la fin de la question ;
 *  - aucun minuteur : la partie avance quand quelqu'un la consulte (temps écoulé, tout le monde a répondu, enchaînement auto).
 *
 *  GET  ?pin=123456          état public (live ou défi)          GET ?cfg=1   bibliothèque, audio, e-mail
 *  GET  ?mine=1 | ?quiz=id    mes quiz / un de mes quiz            GET ?time=1  heure du serveur
 *  GET  ?cron=1               clôture des défis échus (tâche planifiée Vercel)
 *  POST { action } : save | load | delete | mailLink | bank | host | hello | join | leave | answer | react
 *                    | start | next | end | kick | opts | results | close | dnext | danswer | voice | sfu
 */
const crypto = require('crypto');
const { GameError } = require('../public/js/core/rooms-core.js');
const Q = require('../public/js/quiz/shared.js');
const { getStore } = require('./db');
const { query, readBody, clientIp, wrap } = require('./http');
const { TRACK_RE, sfuConfig, sfuOp } = require('./sfu');
const Mail = require('./mail');
const T = require('./quiz-mails');

let genie = null; // banque du Génie en herbe : chargée seulement quand on en a besoin
const G = () => genie || (genie = { Bank: require('../public/js/genie/bank.js'), Engine: require('../public/js/genie/engine.js') });

const DEF_TTL = 400 * 86400; // un quiz est gardé 400 jours après sa dernière utilisation
const LIVE_TTL = 8 * 3600;
const DEFI_KEEP = 30 * 86400; // résultats d'un défi gardés 30 jours après la fin
const LEAD_MS = 5000; // la question s'affiche, les réponses s'ouvrent 5 s plus tard
const DEFI_LEAD_MS = 3000;
const GRACE_MS = 900; // délai du réseau toléré après la fin du temps
const AUTO_REVEAL_MS = 7000;
const AUTO_BOARD_MS = 6000;
const MAX_LIVE = 150;
const MAX_DEFI = 500;
const MAX_MICS = 6; // micros de joueurs ouverts en même temps (en plus de l'animateur)
const MAX_OWN = 60;

const K = {
  def: (id) => `onefoo:qz:def:${id}`,
  own: (pid) => `onefoo:qz:own:${pid}`,
  game: (pin) => `onefoo:qz:g:${pin}`,
  ans: (pin, qi) => `onefoo:qz:a:${pin}:${qi}`,
  dp: (pin) => `onefoo:qz:dp:${pin}`,
  dz: (pin) => `onefoo:qz:dz:${pin}`,
  rx: (pin) => `onefoo:qz:rx:${pin}`,
  rxl: (pin, pid) => `onefoo:qz:rxl:${pin}:${pid}`,
  due: 'onefoo:qz:due',
  sfu: (pin, pid) => `onefoo:sfu:qz${pin}:${pid}`,
  day: (k, d) => `onefoo:qz:day:${d}:${k}`,
  mailGap: (e) => `onefoo:qz:mailgap:${e}`,
};
const PIN_RE = /^[1-9]\d{5}$/;
const ID_RE = /^[A-Za-z0-9_-]{10,16}$/;
const SECRET_RE = /^[a-f0-9]{24,64}$/i;
const EMAIL_RE = /^[^\s@<>"',;]{1,64}@[^\s@<>"',;]{1,180}\.[a-z]{2,24}$/i;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const fail = (msg, status) => Object.assign(new GameError(msg), status ? { status } : {});
const today = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cleanEmail = (e) => String(e || '').trim().toLowerCase().slice(0, 200);
/** Même identifiant public que /api/room (dérivé de la clé secrète de l'appareil). */
const publicId = (secret) => 'p' + crypto.createHash('sha256').update('onefoo:' + secret.toLowerCase()).digest('hex').slice(0, 16);
const normPin = (p) => String(p || '').replace(/\D/g, '').slice(0, 6);
const parse = (s) => {
  try {
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
};
const toObj = (flat) => {
  if (!flat) return {};
  if (!Array.isArray(flat)) return flat;
  const o = {};
  for (let i = 0; i + 1 < flat.length; i += 2) o[flat[i]] = flat[i + 1];
  return o;
};

function baseUrl(req) {
  if (process.env.VERCEL) return 'https://' + (process.env.PUBLIC_HOST || 'onefoo.vercel.app'); // jamais l'en-tête Host (liens des e-mails)
  return `http://${req.headers.host || 'localhost:3000'}`;
}
function who(req) {
  const secret = String(req.headers['x-onefoo-key'] || '');
  if (!SECRET_RE.test(secret)) throw fail('Identifiant invalide, rechargez la page.');
  return publicId(secret);
}
async function limit(st, key, max, msg) {
  const k = K.day(key, today());
  const [n] = await st.pipeline([
    ['INCRBY', k, 1],
    ['EXPIRE', k, 2 * 86400],
  ]);
  if (Number(n) > max) throw fail(msg);
}
function sendJson(res, obj, cacheSec = 0) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  // état public d'une partie : partagé par le CDN de Vercel pendant 1 à 3 s (identique pour tous les joueurs)
  res.setHeader('Cache-Control', cacheSec ? `public, max-age=0, s-maxage=${cacheSec}` : 'no-store');
  res.end(JSON.stringify(obj));
}

// ------------------------------------------------------------------ bibliothèque (Génie en herbe)
let libCache = null;
function library() {
  if (libCache) return libCache;
  const { Bank, Engine } = G();
  const TH = Engine.THEME;
  const first = [
    { id: 'all', name: 'Culture générale', icon: '🧠', sub: 'Un peu de tout, du Sénégal au monde' },
    { id: 'ps', name: 'Logique & casse-tête', icon: '🧩', sub: 'Suites, calculs, raisonnement' },
    { id: 'sn', name: TH.sn.name, icon: TH.sn.icon, sub: 'Histoire, culture, géographie' },
    { id: 'af', name: TH.af.name, icon: TH.af.icon, sub: 'Pays, capitales, grandes figures' },
    { id: 'img', name: 'Cartes & drapeaux', icon: '🗺️', sub: 'Reconnaître pays, régions et drapeaux' },
  ];
  const rest = Engine.THEMES.filter((t) => !['sn', 'af', 'ps'].includes(t.id)).map((t) => ({ id: t.id, name: t.name, icon: t.icon, sub: '' }));
  libCache = [...first, ...rest].map((t) => ({ ...t, count: Bank.count(t.id === 'all' ? {} : t.id === 'img' ? { image: true } : { theme: t.id }) }));
  return libCache;
}

function shuffle(a, rng = Math.random) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
/** Une question du Génie en herbe en question à choix multiple (la bonne réponse + 3 mauvaises, mélangées). */
function fromBank(q, rng) {
  const wrong = [...new Set((q.f || []).filter((x) => x && x !== q.a[0]))].slice(0, 3);
  if (!wrong.length) return null;
  const choices = shuffle([q.a[0], ...wrong], rng);
  const out = { type: 'qcm', text: q.q, choices, correct: [choices.indexOf(q.a[0])], time: q.t === 'ps' || q.l >= 4 ? 30 : 20, points: 1 };
  if (q.m) out.m = q.m;
  return out;
}
function bankQuiz(o, rng = Math.random) {
  const { Bank } = G();
  const lib = library();
  const t = lib.find((x) => x.id === o.theme) || lib[0];
  const n = [5, 10, 15, 20].includes(Number(o.n)) ? Number(o.n) : 10;
  const level = [1, 2, 3, 4, 5].includes(Number(o.level)) ? Number(o.level) : 0;
  const filter = t.id === 'all' ? {} : t.id === 'img' ? { image: true } : { theme: t.id };
  const plan = {};
  for (let i = 0; i < n; i++) {
    const L = level || 1 + Math.floor((i * 5) / n); // progressif : de facile à expert
    plan[L] = (plan[L] || 0) + 1;
  }
  const used = new Set();
  const out = [];
  for (const L of Object.keys(plan).map(Number).sort()) {
    const got = Bank.draw({ ...filter, level: L, n: plan[L] + 2, used, rng });
    let k = 0;
    for (const q of got) {
      if (k >= plan[L]) break;
      const x = fromBank(q, rng);
      if (!x) continue;
      used.add(q.i);
      out.push(x);
      k++;
    }
  }
  if (!out.length) throw fail('Pas assez de questions pour ce choix.');
  out[out.length - 1].points = 2; // la dernière question compte double
  const lvl = level ? ` · niveau ${level}` : '';
  return { title: `${t.name}${lvl}`, cover: t.icon, questions: out };
}

// ------------------------------------------------------------------ quiz personnels
const canEdit = (d, pid, key) => d.owner === pid || (!!key && Array.isArray(d.keys) && d.keys.includes(sha(key)));
const quizView = (id, d) => ({ id, title: d.title, desc: d.desc || '', cover: d.cover, questions: d.questions, updatedAt: d.updatedAt });
const newId = () => crypto.randomBytes(9).toString('base64url');

async function saveQuiz(st, pid, body, now, ip) {
  let quiz;
  try {
    quiz = Q.cleanQuiz(body.quiz);
  } catch (e) {
    throw fail(e.message);
  }
  await limit(st, 'save:' + ip, 400, 'Trop de modifications aujourd’hui depuis cette connexion.');
  if (body.id) {
    if (!ID_RE.test(String(body.id))) throw fail('Quiz introuvable.');
    for (let i = 0; i < 4; i++) {
      const doc = await st.loadDoc(K.def(body.id));
      if (!doc) throw fail('Ce quiz n’existe plus.');
      if (!canEdit(doc.d, pid, body.key)) throw fail('Vous ne pouvez pas modifier ce quiz.');
      const d = Object.assign(doc.d, quiz, { updatedAt: now });
      if (await st.saveDoc(K.def(body.id), d, doc.v + 1, doc.v, DEF_TTL)) {
        if (d.owner === pid) await st.redis('ZADD', K.own(pid), now, body.id);
        return { ok: true, id: body.id, quiz: quizView(body.id, d) };
      }
      await sleep(30);
    }
    throw fail('Le serveur est très sollicité, réessayez.');
  }
  const count = Number(await st.redis('ZCARD', K.own(pid))) || 0;
  if (count >= MAX_OWN) throw fail(`${MAX_OWN} quiz au maximum par appareil : supprimez-en un.`);
  for (let i = 0; i < 4; i++) {
    const id = newId();
    const d = Object.assign({ owner: pid, createdAt: now, updatedAt: now, keys: [] }, quiz);
    if (await st.saveDoc(K.def(id), d, 1, 0, DEF_TTL)) {
      await st.redis('ZADD', K.own(pid), now, id);
      return { ok: true, id, quiz: quizView(id, d) };
    }
  }
  throw fail('Impossible d’enregistrer le quiz, réessayez.');
}

async function loadQuiz(st, pid, id, key) {
  if (!ID_RE.test(String(id || ''))) throw fail('Quiz introuvable.');
  const doc = await st.loadDoc(K.def(id));
  if (!doc) throw fail('Ce quiz n’existe plus.');
  if (!canEdit(doc.d, pid, key)) throw fail('Ce lien n’est plus valable.');
  return { ok: true, quiz: quizView(id, doc.d), mine: doc.d.owner === pid };
}

async function myQuizzes(st, pid) {
  const ids = (await st.redis('ZREVRANGE', K.own(pid), 0, MAX_OWN - 1)) || [];
  if (!ids.length) return { ok: true, quizzes: [] };
  const docs = await st.loadDocs(ids.map((id) => K.def(id)));
  const out = [];
  const gone = [];
  ids.forEach((id, i) => {
    const d = docs[i] && docs[i].d;
    if (!d) return gone.push(id);
    out.push({ id, title: d.title, cover: d.cover, count: d.questions.length, updatedAt: d.updatedAt });
  });
  if (gone.length) await st.pipeline(gone.map((id) => ['ZREM', K.own(pid), id]));
  return { ok: true, quizzes: out };
}

async function deleteQuiz(st, pid, body) {
  const id = String(body.id || '');
  if (!ID_RE.test(id)) throw fail('Quiz introuvable.');
  const doc = await st.loadDoc(K.def(id));
  if (doc && doc.d.owner !== pid) throw fail('Seul l’appareil qui a créé ce quiz peut le supprimer.');
  await st.pipeline([
    ['DEL', K.def(id)],
    ['ZREM', K.own(pid), id],
  ]);
  return { ok: true };
}

/** Lien de modification envoyé par e-mail : on garde seulement l'empreinte du jeton (3 liens valides au plus). */
async function mailLink(st, pid, body, now, ip, base) {
  if (!Mail.config()) throw fail('L’envoi des e-mails n’est pas disponible pour le moment.');
  const email = cleanEmail(body.email);
  if (!EMAIL_RE.test(email)) throw fail('Cette adresse e-mail semble incorrecte.');
  const id = String(body.id || '');
  if (!ID_RE.test(id)) throw fail('Quiz introuvable.');
  if ((await st.redis('SET', K.mailGap(email), '1', 'NX', 'EX', 60)) === null) throw fail('Un e-mail vient de partir vers cette adresse : patientez une minute.');
  await limit(st, 'mail:' + ip, 20, 'Trop d’e-mails envoyés aujourd’hui depuis cette connexion.');
  const token = crypto.randomBytes(18).toString('base64url');
  let quiz = null;
  for (let i = 0; i < 4 && !quiz; i++) {
    const doc = await st.loadDoc(K.def(id));
    if (!doc) throw fail('Ce quiz n’existe plus.');
    if (!canEdit(doc.d, pid, body.key)) throw fail('Vous ne pouvez pas partager ce quiz.');
    doc.d.keys = [...(doc.d.keys || []), sha(token)].slice(-3);
    if (await st.saveDoc(K.def(id), doc.d, doc.v + 1, doc.v, DEF_TTL)) quiz = doc.d;
  }
  if (!quiz) throw fail('Le serveur est très sollicité, réessayez.');
  const r = await Mail.sendMails([T.editLinkMail(quiz, email, `${base}/quiz#e=${id}.${token}`)]);
  if (r.failed.length) throw fail('L’e-mail n’a pas pu partir. Vérifiez l’adresse ou réessayez plus tard.');
  return { ok: true };
}

// ------------------------------------------------------------------ parties : outils
const isLive = (g) => g.kind === 'live';
const activeIds = (g) => Object.keys(g.players || {}).filter((id) => !g.players[id].out);
const ttlFor = (g, now) => (isLive(g) ? LIVE_TTL : Math.max(3600, Math.ceil((g.deadline - now) / 1000) + DEFI_KEEP));
const defiClosed = (g, now) => !!g.closed || now > g.deadline;

function cleanOpts(o, cur) {
  o = o || {};
  cur = cur || {};
  const b = (k, d) => (o[k] === undefined ? (cur[k] === undefined ? d : !!cur[k]) : o[k] === true || o[k] === 'true' || o[k] === 1);
  return { music: b('music', true), read: b('read', true), mics: b('mics', false), auto: b('auto', false), hostPlays: b('hostPlays', false) };
}
function newPlayer(name, avatar, now) {
  return { n: name, a: Q.AVATARS.includes(avatar) ? avatar : Q.AVATARS[crypto.randomInt(Q.AVATARS.length)], s: 0, ok: 0, st: 0, d: 0, last: null, h: [], j: now };
}
function uniqueName(names, name) {
  const taken = new Set(names.map((n) => n.toLowerCase()));
  let n = name;
  for (let k = 2; taken.has(n.toLowerCase()); k++) n = `${name.slice(0, Q.LIMITS.name - 3)} ${k}`;
  return n;
}

/** Lit, modifie, écrit en compare-and-set (recommence en cas de conflit). fn renvoie { noWrite } pour ne rien écrire. */
async function mutate(st, pin, fn, now) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const doc = await st.loadDoc(K.game(pin));
    if (!doc) throw fail('Aucune partie avec ce code.');
    const out = (await fn(doc.d)) || {};
    if (out.noWrite) return { g: doc.d, v: doc.v, out };
    if (await st.saveDoc(K.game(pin), doc.d, doc.v + 1, doc.v, ttlFor(doc.d, now))) return { g: doc.d, v: doc.v + 1, out };
    await sleep(15 + Math.random() * 50);
  }
  throw fail('Le serveur est très sollicité, réessayez.');
}

// ------------------------------------------------------------------ partie en direct : déroulé
function nextQuestion(g, now) {
  g.qi++;
  g.status = 'play';
  g.phase = 'question';
  g.startAt = now + LEAD_MS;
  g.endAt = g.startAt + g.questions[g.qi].time * 1000;
  g.until = 0;
}
function toEnd(g, now) {
  g.status = 'end';
  g.phase = 'end';
  g.until = 0;
  g.endedAt = now;
}
/** Fin d'une question : points de chacun (rapidité + série), répartition des réponses, classement avant/après. */
function computeReveal(g, answers, now) {
  const q = g.questions[g.qi];
  const ids = activeIds(g);
  const before = new Map(Q.rank(ids.map((id) => ({ id, s: g.players[id].s, ok: g.players[id].ok, j: g.players[id].j }))).map((p) => [p.id, p.r]));
  const counts = q.choices ? q.choices.map(() => 0) : [];
  let n = 0;
  let okN = 0;
  const { matchAnswer } = G().Engine;
  for (const id of ids) {
    const p = g.players[id];
    const a = parse(answers[id]);
    let ok = false;
    if (a) {
      n++;
      if (q.type === 'ecrit') ok = matchAnswer(a.x, q.answers);
      else {
        if (counts[a.c] !== undefined) counts[a.c]++;
        ok = q.correct.includes(a.c);
      }
    }
    p.st = ok ? (p.st || 0) + 1 : 0;
    const pts = Q.points(ok, a ? a.t - g.startAt : 0, q.time, q.points, p.st);
    p.d = pts;
    p.s += pts;
    if (ok) {
      p.ok = (p.ok || 0) + 1;
      okN++;
    }
    p.last = a ? (ok ? 1 : 0) : null;
    p.h = p.h || [];
    p.h[g.qi] = a ? (ok ? pts : -1) : null;
  }
  for (const r of Q.rank(ids.map((id) => ({ id, s: g.players[id].s, ok: g.players[id].ok, j: g.players[id].j })))) {
    g.players[r.id].pr = before.get(r.id) || r.r;
    g.players[r.id].r = r.r;
  }
  g.res = g.res || [];
  g.res[g.qi] = { counts, n, ok: okN };
  g.phase = 'reveal';
  g.until = g.opts.auto ? now + AUTO_REVEAL_MS : 0;
}
/** Révèle la question en cours si le temps est écoulé, si tout le monde a répondu, ou si l'animateur passe (force). */
async function reveal(st, pin, now, force = false) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const doc = await st.loadDoc(K.game(pin));
    if (!doc) return null;
    const g = doc.d;
    if (!isLive(g) || g.phase !== 'question') return doc;
    const n = Number(await st.redis('HLEN', K.ans(pin, g.qi))) || 0;
    const active = activeIds(g).length;
    const due = force || now > g.endAt + GRACE_MS || (now >= g.startAt && active > 0 && n >= active);
    if (!due) return Object.assign(doc, { answered: n });
    computeReveal(g, toObj(await st.redis('HGETALL', K.ans(pin, g.qi))), now);
    if (await st.saveDoc(K.game(pin), g, doc.v + 1, doc.v, LIVE_TTL)) return { v: doc.v + 1, d: g };
    await sleep(15 + Math.random() * 40);
  }
  return st.loadDoc(K.game(pin));
}
/** Enchaînement automatique (option) : révélation → classement → question suivante → … → podium. */
function autoStep(g, now) {
  if (!isLive(g) || !g.opts.auto || !g.until || now < g.until) return false;
  if (g.phase === 'reveal') {
    if (g.qi >= g.questions.length - 1) toEnd(g, now);
    else {
      g.phase = 'board';
      g.until = now + AUTO_BOARD_MS;
    }
    return true;
  }
  if (g.phase === 'board') {
    nextQuestion(g, now);
    return true;
  }
  return false;
}

// ------------------------------------------------------------------ comptes rendus
function liveRanking(g) {
  return Q.rank(activeIds(g).map((id) => ({ id, n: g.players[id].n, a: g.players[id].a, s: g.players[id].s, ok: g.players[id].ok, j: g.players[id].j, h: g.players[id].h || [] })));
}
const answerText = (q) => (q.type === 'ecrit' ? q.answers[0] : q.correct.map((i) => q.choices[i]).join(' / '));
function liveStats(g) {
  return g.questions.map((q, i) => ({ text: q.text, answer: answerText(q), n: (g.res && g.res[i] && g.res[i].n) || 0, ok: (g.res && g.res[i] && g.res[i].ok) || 0 })).filter((s, i) => i <= g.qi);
}
async function defiPlayers(st, pin) {
  const all = toObj(await st.redis('HGETALL', K.dp(pin)));
  return Object.entries(all)
    .map(([id, raw]) => Object.assign({ id }, parse(raw)))
    .filter((p) => p && p.n);
}
function defiStats(g, players) {
  return g.questions.map((q, i) => {
    const seen = players.filter((p) => p.h && p.h.length > i);
    return { text: q.text, answer: answerText(q), n: seen.length, ok: seen.filter((p) => p.h[i] != null && p.h[i] >= 0).length };
  });
}
async function sendReport(g, base) {
  if (!g.email || !Mail.config()) return;
  try {
    await Mail.sendMails([T.reportMail(g, g.email, liveRanking(g), liveStats(g), `${base}/quiz/${g.pin}`)]);
  } catch (err) {
    console.error('[quiz] compte rendu', err.message);
  }
}
/** Défi échu (ou clos par l'animateur) : une seule fois, compte rendu à l'animateur et classement aux joueurs qui l'ont demandé. */
async function closeDefi(st, pin, now, base, force = false) {
  const { g, out } = await mutate(
    st,
    pin,
    (d) => {
      if (isLive(d) || d.reported || (!force && now <= d.deadline)) return { noWrite: true };
      d.closed = true;
      d.reported = true;
      if (force) d.deadline = Math.min(d.deadline, now);
      return { report: true };
    },
    now
  );
  await st.redis('ZREM', K.due, pin);
  if (!out.report || !Mail.config()) return g;
  const players = Q.rank(await defiPlayers(st, pin));
  const url = `${base}/quiz/${pin}`;
  const mails = [];
  if (g.email) mails.push(T.reportMail(g, g.email, players, defiStats(g, players), url));
  for (const p of players.filter((x) => x.mail).slice(0, 300)) mails.push(T.playerResultMail(g, p, players, url));
  if (mails.length) {
    try {
      await Mail.sendMails(mails);
    } catch (err) {
      console.error('[quiz] défi', err.message);
    }
  }
  return g;
}

// ------------------------------------------------------------------ vues
function liveView(g, now, ex = {}) {
  const q = g.qi >= 0 && g.qi < g.questions.length ? g.questions[g.qi] : null;
  const shown = q && g.phase !== 'lobby';
  const showRes = q && ['reveal', 'board', 'end'].includes(g.phase) && g.res && g.res[g.qi];
  const players = Q.rank(
    activeIds(g).map((id) => {
      const p = g.players[id];
      return { id, n: p.n, a: p.a, s: p.s, ok: p.ok || 0, j: p.j, d: p.d || 0, st: p.st || 0, last: p.last === undefined ? null : p.last, pr: p.pr || null };
    })
  );
  return {
    ok: true,
    pin: g.pin,
    kind: 'live',
    title: g.title,
    cover: g.cover,
    host: g.host,
    hostName: g.hostName,
    opts: g.opts,
    status: g.status,
    phase: g.phase,
    qi: g.qi,
    total: g.questions.length,
    startAt: g.startAt || 0,
    endAt: g.endAt || 0,
    until: g.until || 0,
    serverNow: now,
    q: shown ? Q.publicQuestion(q) : null,
    res: showRes ? Object.assign({ correct: q.correct || null, answers: q.answers ? q.answers.slice(0, 3) : null }, g.res[g.qi]) : null,
    answered: g.phase === 'question' ? ex.answered || 0 : null,
    players,
    count: players.length,
    mics: Object.fromEntries(Object.entries(g.mics || {}).map(([id, m]) => [id, m.t])),
    rx: ex.rx || [],
  };
}
function defiView(g, now, ex = {}) {
  return {
    ok: true,
    pin: g.pin,
    kind: 'defi',
    title: g.title,
    cover: g.cover,
    host: g.host,
    hostName: g.hostName,
    opts: g.opts,
    deadline: g.deadline,
    closed: defiClosed(g, now),
    total: g.questions.length,
    count: ex.count || 0,
    top: ex.top || [],
    serverNow: now,
  };
}
async function defiExtras(st, pin) {
  const [count, flat] = await st.pipeline([
    ['HLEN', K.dp(pin)],
    ['ZREVRANGE', K.dz(pin), 0, 49, 'WITHSCORES'],
  ]);
  const ids = [];
  for (let i = 0; i + 1 < (flat || []).length; i += 2) ids.push(flat[i]);
  const rows = ids.length ? await st.redis('HMGET', K.dp(pin), ...ids) : [];
  const top = Q.rank(
    ids
      .map((id, i) => {
        const p = parse(rows[i]);
        // jamais l'e-mail d'un joueur dans une réponse publique
        return p && { id, n: p.n, a: p.a, s: p.s || 0, ok: p.ok || 0, j: p.j, done: !!p.done, i: p.i || 0 };
      })
      .filter(Boolean)
  );
  return { count: Number(count) || 0, top };
}
async function liveExtras(st, pin, g, now) {
  const cmds = [['LRANGE', K.rx(pin), 0, 14]];
  if (g.phase === 'question') cmds.push(['HLEN', K.ans(pin, g.qi)]);
  const [rx, n] = await st.pipeline(cmds);
  return {
    rx: (rx || [])
      .map(parse)
      .filter((r) => r && now - r.t < 9000)
      .reverse(),
    answered: Number(n) || 0,
  };
}
async function viewOf(st, g, now) {
  return isLive(g) ? liveView(g, now, await liveExtras(st, g.pin, g, now)) : defiView(g, now, await defiExtras(st, g.pin));
}

/** GET ?pin= : fait avancer la partie si besoin, puis renvoie l'état public (mis en cache 1 s par le CDN). */
async function publicState(st, pin, now, base) {
  if (!PIN_RE.test(pin)) return { ok: false, gone: true, error: 'Code invalide : il a 6 chiffres.' };
  let doc = await st.loadDoc(K.game(pin));
  if (!doc) return { ok: false, gone: true, error: 'Aucune partie avec ce code.' };
  let g = doc.d;
  if (isLive(g)) {
    if (g.phase === 'question' && now >= g.startAt) {
      doc = (await reveal(st, pin, now)) || doc;
      g = doc.d;
    }
    if (g.opts.auto && g.until && now >= g.until) {
      const r = await mutate(st, pin, (d) => (autoStep(d, now) ? {} : { noWrite: true }), now);
      g = r.g;
    }
    if (g.phase === 'end' && g.email && !g.reported) {
      const r = await mutate(
        st,
        pin,
        (d) => {
          if (d.reported) return { noWrite: true };
          d.reported = true;
          return { report: true };
        },
        now
      );
      g = r.g;
      if (r.out.report) await sendReport(g, base);
    }
  } else if (!g.reported && now > g.deadline) {
    g = await closeDefi(st, pin, now, base);
  }
  return viewOf(st, g, now);
}

// ------------------------------------------------------------------ lancer une partie
async function host(st, pid, body, now, ip, base) {
  await limit(st, 'host:' + ip, 120, 'Trop de parties lancées aujourd’hui depuis cette connexion.');
  let src;
  if (body.quizId) {
    if (!ID_RE.test(String(body.quizId))) throw fail('Quiz introuvable.');
    const doc = await st.loadDoc(K.def(body.quizId));
    if (!doc) throw fail('Ce quiz n’existe plus.');
    if (!canEdit(doc.d, pid, body.key)) throw fail('Vous ne pouvez lancer que vos propres quiz.');
    src = { title: doc.d.title, cover: doc.d.cover, questions: doc.d.questions };
    await st.saveDoc(K.def(body.quizId), doc.d, doc.v + 1, doc.v, DEF_TTL); // utilisé : on le garde plus longtemps
  } else src = bankQuiz(body.bank || {});
  const kind = body.kind === 'defi' ? 'defi' : 'live';
  const email = cleanEmail(body.email);
  if (email && !EMAIL_RE.test(email)) throw fail('Cette adresse e-mail semble incorrecte.');
  const hostName = Q.cleanName(body.name) || 'Animateur';
  const opts = cleanOpts(body.opts);
  const g = {
    kind,
    title: src.title,
    cover: src.cover,
    questions: src.questions,
    host: pid,
    hostName,
    email: email || null,
    createdAt: now,
    opts,
    players: {},
    reported: false,
  };
  if (kind === 'live') {
    Object.assign(g, { status: 'lobby', phase: 'lobby', qi: -1, startAt: 0, endAt: 0, until: 0, res: [], mics: {}, banned: [] });
    if (opts.hostPlays) g.players[pid] = newPlayer(hostName, body.avatar, now);
  } else {
    const hours = Number(body.hours);
    const deadline = Number(body.deadline) || now + (hours > 0 ? hours : 24) * 3600e3;
    g.deadline = Math.min(now + 30 * 86400e3, Math.max(now + 10 * 60e3, deadline));
    g.closed = false;
  }
  for (let i = 0; i < 12; i++) {
    const pin = String(crypto.randomInt(100000, 1000000));
    g.pin = pin;
    if (!(await st.saveDoc(K.game(pin), g, 1, 0, ttlFor(g, now)))) continue;
    let mailFailed = false;
    if (kind === 'defi') {
      await st.redis('ZADD', K.due, g.deadline, pin);
      if (g.email && Mail.config()) {
        const r = await Mail.sendMails([T.defiCreatedMail(g, g.email, `${base}/quiz/${pin}`)]).catch(() => ({ failed: [1] }));
        mailFailed = !!r.failed.length;
      }
    }
    return { ok: true, pin, me: pid, role: 'host', mailFailed, serverNow: now, state: await viewOf(st, g, now) };
  }
  throw fail('Impossible de créer la partie, réessayez.');
}

// ------------------------------------------------------------------ joueurs
async function hello(st, pid, body, now) {
  const pin = normPin(body.pin);
  const doc = PIN_RE.test(pin) && (await st.loadDoc(K.game(pin)));
  if (!doc) throw fail('Aucune partie avec ce code.');
  const g = doc.d;
  const out = { ok: true, me: pid, serverNow: now, role: g.host === pid ? 'host' : null, state: await viewOf(st, g, now) };
  if (isLive(g)) {
    const p = g.players[pid];
    if (p && !p.out) {
      out.role = out.role || 'player';
      out.player = true;
      if (g.phase === 'question') out.answered = !!(await st.redis('HGET', K.ans(pin, g.qi), pid));
    }
    if ((g.banned || []).includes(pid)) out.banned = true;
  } else {
    const run = parse(await st.redis('HGET', K.dp(pin), pid));
    if (run) {
      out.role = out.role || 'player';
      out.run = runView(run, g);
    }
  }
  return out;
}

async function join(st, pid, body, now) {
  const pin = normPin(body.pin);
  if (!PIN_RE.test(pin)) throw fail('Le code a 6 chiffres.');
  const name = Q.cleanName(body.name);
  if (!name) throw fail('Choisissez un pseudo.');
  const first = await st.loadDoc(K.game(pin));
  if (!first) throw fail('Aucune partie avec ce code.');
  if (!isLive(first.d)) return joinDefi(st, pid, pin, first.d, name, body, now);
  const { g } = await mutate(
    st,
    pin,
    (d) => {
      if ((d.banned || []).includes(pid)) throw fail('L’animateur vous a retiré de cette partie.');
      if (d.status === 'end') throw fail('Cette partie est terminée.');
      const others = Object.entries(d.players)
        .filter(([id, p]) => id !== pid && !p.out)
        .map(([, p]) => p.n);
      const p = d.players[pid];
      if (p) {
        p.out = false;
        p.n = uniqueName(others, name);
        if (Q.AVATARS.includes(body.avatar)) p.a = body.avatar;
        return {};
      }
      if (others.length >= MAX_LIVE) throw fail(`La partie est complète (${MAX_LIVE} joueurs).`);
      d.players[pid] = newPlayer(uniqueName(others, name), body.avatar, now);
      return {};
    },
    now
  );
  return { ok: true, me: pid, role: g.host === pid ? 'host' : 'player', player: true, serverNow: now, state: await viewOf(st, g, now) };
}

async function leave(st, pid, body, now) {
  const pin = normPin(body.pin);
  if (!PIN_RE.test(pin)) return { ok: true };
  try {
    await mutate(
      st,
      pin,
      (d) => {
        if (!isLive(d) || !d.players[pid]) return { noWrite: true };
        if (d.status === 'lobby') delete d.players[pid];
        else d.players[pid].out = true;
        if (d.mics) delete d.mics[pid];
        return {};
      },
      now
    );
  } catch (err) {
    if (!err.isGameError) throw err;
  }
  return { ok: true };
}

async function answer(st, pid, body, now) {
  const pin = normPin(body.pin);
  const doc = PIN_RE.test(pin) && (await st.loadDoc(K.game(pin)));
  if (!doc) throw fail('Aucune partie avec ce code.');
  const g = doc.d;
  if (!isLive(g)) throw fail('Action impossible.');
  const p = g.players[pid];
  if (!p || p.out) throw fail('Vous ne faites pas partie de cette partie.');
  if (g.phase !== 'question' || Number(body.q) !== g.qi) throw fail('Trop tard : la question est terminée.');
  if (now < g.startAt - 400) throw fail('Patientez : les réponses ne sont pas encore ouvertes.');
  if (now > g.endAt + GRACE_MS) throw fail('Trop tard : le temps est écoulé.');
  const q = g.questions[g.qi];
  let a;
  if (q.type === 'ecrit') {
    const x = Q.clean(body.x, Q.LIMITS.answer);
    if (!x) throw fail('Écrivez votre réponse.');
    a = { x, t: now };
  } else {
    const c = Number(body.c);
    if (!Number.isInteger(c) || c < 0 || c >= q.choices.length) throw fail('Réponse invalide.');
    a = { c, t: now };
  }
  const [set, , n] = await st.pipeline([
    ['HSETNX', K.ans(pin, g.qi), pid, JSON.stringify(a)],
    ['EXPIRE', K.ans(pin, g.qi), LIVE_TTL],
    ['HLEN', K.ans(pin, g.qi)],
  ]);
  const out = { ok: true, already: !Number(set), answered: Number(n) || 0, serverNow: now };
  // dernière réponse attendue : on révèle tout de suite (inutile d'attendre la fin du temps)
  if (out.answered >= activeIds(g).length && now >= g.startAt) {
    const r = await reveal(st, pin, now);
    if (r && r.d.phase !== 'question') out.state = await viewOf(st, r.d, now);
  }
  return out;
}

async function react(st, pid, body, now) {
  const pin = normPin(body.pin);
  if (!Q.REACTIONS.includes(body.e)) throw fail('Réaction inconnue.');
  const doc = PIN_RE.test(pin) && (await st.loadDoc(K.game(pin)));
  if (!doc || !isLive(doc.d)) throw fail('Aucune partie avec ce code.');
  const p = doc.d.players[pid];
  const name = p && !p.out ? p.n : doc.d.host === pid ? doc.d.hostName : null;
  if (!name) throw fail('Rejoignez la partie pour réagir.');
  if ((await st.redis('SET', K.rxl(pin, pid), '1', 'NX', 'EX', 2)) === null) return { ok: true, slow: true };
  await st.pipeline([
    ['LPUSH', K.rx(pin), JSON.stringify({ e: body.e, n: name, t: now })],
    ['LTRIM', K.rx(pin), 0, 19],
    ['EXPIRE', K.rx(pin), LIVE_TTL],
  ]);
  return { ok: true, serverNow: now };
}

// ------------------------------------------------------------------ animateur
async function hostAct(st, pid, a, body, now, base) {
  const pin = normPin(body.pin);
  if (!PIN_RE.test(pin)) throw fail('Code invalide.');
  const check = (d) => {
    if (d.host !== pid) throw fail('Action réservée à l’animateur.');
  };
  if (a === 'close') {
    const doc = await st.loadDoc(K.game(pin));
    if (!doc) throw fail('Aucune partie avec ce code.');
    check(doc.d);
    if (isLive(doc.d)) throw fail('Action impossible.');
    const g = await closeDefi(st, pin, now, base, true);
    return { ok: true, serverNow: now, state: await viewOf(st, g, now) };
  }
  if (a === 'results') {
    const doc = await st.loadDoc(K.game(pin));
    if (!doc) throw fail('Aucune partie avec ce code.');
    check(doc.d);
    const g = doc.d;
    const players = isLive(g) ? liveRanking(g) : Q.rank(await defiPlayers(st, pin));
    return {
      ok: true,
      questions: g.questions.map((q) => ({ text: q.text, answer: answerText(q) })),
      players: players.map((p) => ({ r: p.r, n: p.n, a: p.a, s: p.s, ok: p.ok || 0, h: p.h || [] })),
      stats: isLive(g) ? liveStats(g) : defiStats(g, players),
    };
  }
  if (a === 'next') {
    // fin de la question en cours : l'animateur passe (les réponses déjà données comptent)
    const first = await st.loadDoc(K.game(pin));
    if (!first) throw fail('Aucune partie avec ce code.');
    check(first.d);
    if (first.d.phase === 'question') {
      const r = await reveal(st, pin, now, true);
      return { ok: true, serverNow: now, state: await viewOf(st, r.d, now) };
    }
  }
  const { g, out } = await mutate(
    st,
    pin,
    (d) => {
      check(d);
      if (!isLive(d)) throw fail('Action impossible.');
      switch (a) {
        case 'start':
        case 'next':
          if (d.phase === 'lobby') {
            if (!activeIds(d).length) throw fail('Attendez qu’au moins un joueur ait rejoint la partie.');
            nextQuestion(d, now);
          } else if (d.phase === 'reveal') {
            if (d.qi >= d.questions.length - 1) {
              toEnd(d, now);
              if (d.email && !d.reported) {
                d.reported = true;
                return { report: true };
              }
            } else {
              d.phase = 'board';
              d.until = d.opts.auto ? now + AUTO_BOARD_MS : 0;
            }
          } else if (d.phase === 'board') nextQuestion(d, now);
          else return { noWrite: true };
          return {};
        case 'end':
          if (d.phase === 'end') return { noWrite: true };
          if (d.phase === 'lobby') d.qi = -1;
          toEnd(d, now);
          d.reported = !d.email || d.qi < 0;
          return { report: d.qi >= 0 && !!d.email };
        case 'kick': {
          const t = String(body.pid || '');
          if (!d.players[t] || t === pid) return { noWrite: true };
          d.players[t].out = true;
          d.banned = [...new Set([...(d.banned || []), t])];
          if (d.mics) delete d.mics[t];
          return {};
        }
        case 'opts':
          d.opts = cleanOpts(Object.assign({}, body.opts, { hostPlays: d.opts.hostPlays }), d.opts);
          if (!d.opts.mics) for (const id of Object.keys(d.mics || {})) if (id !== d.host) delete d.mics[id];
          if (!d.opts.auto) d.until = 0;
          else if (['reveal', 'board'].includes(d.phase) && !d.until) d.until = now + (d.phase === 'reveal' ? AUTO_REVEAL_MS : AUTO_BOARD_MS);
          return {};
        default:
          throw fail('Action inconnue.');
      }
    },
    now
  );
  if (out.report) await sendReport(g, base);
  return { ok: true, serverNow: now, state: await viewOf(st, g, now) };
}

// ------------------------------------------------------------------ défi (chacun à son rythme)
function runView(p, g) {
  return { n: p.n, a: p.a, s: p.s || 0, ok: p.ok || 0, st: p.st || 0, i: p.i || 0, done: !!p.done, total: g.questions.length, h: p.h || [] };
}
async function joinDefi(st, pid, pin, g, name, body, now) {
  if (defiClosed(g, now)) throw fail('Ce défi est terminé : regardez le classement final.');
  let run = parse(await st.redis('HGET', K.dp(pin), pid));
  const email = cleanEmail(body.email);
  if (email && !EMAIL_RE.test(email)) throw fail('Cette adresse e-mail semble incorrecte.');
  if (!run) {
    if ((Number(await st.redis('HLEN', K.dp(pin))) || 0) >= MAX_DEFI) throw fail(`Ce défi est complet (${MAX_DEFI} joueurs).`);
    run = Object.assign(newPlayer(name, body.avatar, now), { i: 0, at: 0, done: false });
  } else if (!run.i && !run.at) {
    run.n = name;
    if (Q.AVATARS.includes(body.avatar)) run.a = body.avatar;
  }
  if (email) run.mail = email;
  await st.pipeline([
    ['HSET', K.dp(pin), pid, JSON.stringify(run)],
    ['ZADD', K.dz(pin), run.s || 0, pid],
    ['EXPIRE', K.dp(pin), ttlFor(g, now)],
    ['EXPIRE', K.dz(pin), ttlFor(g, now)],
  ]);
  return { ok: true, me: pid, role: g.host === pid ? 'host' : 'player', serverNow: now, run: runView(run, g), state: await viewOf(st, g, now) };
}
async function defiContext(st, pid, body, now) {
  const pin = normPin(body.pin);
  const doc = PIN_RE.test(pin) && (await st.loadDoc(K.game(pin)));
  if (!doc || isLive(doc.d)) throw fail('Aucun défi avec ce code.');
  const run = parse(await st.redis('HGET', K.dp(pin), pid));
  if (!run) throw fail('Inscrivez-vous d’abord avec votre pseudo.');
  return { pin, g: doc.d, run };
}
/** Question manquée (temps écoulé sans réponse, page fermée…) : on passe à la suivante. */
function skipMissed(run, g, now) {
  while (!run.done && run.at) {
    const q = g.questions[run.i];
    if (now <= run.at + DEFI_LEAD_MS + q.time * 1000 + GRACE_MS) break;
    run.h[run.i] = null;
    run.st = 0;
    run.i++;
    run.at = 0;
    if (run.i >= g.questions.length) {
      run.done = true;
      run.fin = run.fin || now;
    }
  }
}
async function saveRun(st, pin, pid, run, g, now) {
  const [, , rank, count] = await st.pipeline([
    ['HSET', K.dp(pin), pid, JSON.stringify(run)],
    ['ZADD', K.dz(pin), run.s || 0, pid],
    ['ZREVRANK', K.dz(pin), pid],
    ['ZCARD', K.dz(pin)],
  ]);
  return { rank: Number(rank) + 1 || null, count: Number(count) || 0 };
}
async function dnext(st, pid, body, now) {
  const { pin, g, run } = await defiContext(st, pid, body, now);
  run.h = run.h || [];
  skipMissed(run, g, now);
  if (!run.done && defiClosed(g, now)) {
    run.done = true;
    run.fin = now;
  }
  if (!run.done && !run.at) run.at = now;
  const pos = await saveRun(st, pin, pid, run, g, now);
  const out = { ok: true, serverNow: now, run: runView(run, g), ...pos };
  if (!run.done) {
    const q = g.questions[run.i];
    out.q = Q.publicQuestion(q);
    out.openAt = run.at + DEFI_LEAD_MS;
    out.endAt = out.openAt + q.time * 1000;
  }
  return out;
}
async function danswer(st, pid, body, now) {
  const { pin, g, run } = await defiContext(st, pid, body, now);
  run.h = run.h || [];
  if (run.done || Number(body.i) !== run.i || !run.at) throw fail('Cette question est déjà passée.');
  const q = g.questions[run.i];
  const openAt = run.at + DEFI_LEAD_MS;
  if (now < openAt - 400) throw fail('Patientez : les réponses ne sont pas encore ouvertes.');
  const late = now > openAt + q.time * 1000 + GRACE_MS || defiClosed(g, now);
  let ok = false;
  if (!late) {
    if (q.type === 'ecrit') ok = G().Engine.matchAnswer(Q.clean(body.x, Q.LIMITS.answer), q.answers);
    else ok = q.correct.includes(Number(body.c));
  }
  run.st = ok ? (run.st || 0) + 1 : 0;
  const pts = Q.points(ok, now - openAt, q.time, q.points, run.st);
  run.s = (run.s || 0) + pts;
  if (ok) run.ok = (run.ok || 0) + 1;
  run.h[run.i] = late ? null : ok ? pts : -1;
  run.i++;
  run.at = 0;
  if (run.i >= g.questions.length || defiClosed(g, now)) {
    run.done = true;
    run.fin = now;
  }
  const pos = await saveRun(st, pin, pid, run, g, now);
  return { ok: true, serverNow: now, late, good: ok, pts, correct: q.correct || null, answers: q.answers ? q.answers.slice(0, 3) : null, run: runView(run, g), ...pos };
}

// ------------------------------------------------------------------ audio en direct
async function voice(st, pid, body, now) {
  const pin = normPin(body.pin);
  if (!PIN_RE.test(pin)) throw fail('Code invalide.');
  const on = body.on === true || body.on === 'true';
  const track = String(body.track || '');
  const session = on ? await st.redis('GET', K.sfu(pin, pid)) : null;
  if (on && (!session || !TRACK_RE.test(track))) throw fail('Liaison audio pas encore prête, nouvel essai…');
  const { g } = await mutate(
    st,
    pin,
    (d) => {
      if (!isLive(d)) throw fail('Action impossible.');
      const isHost = d.host === pid;
      const p = d.players[pid];
      if (!isHost && (!p || p.out)) throw fail('Vous ne faites pas partie de cette partie.');
      d.mics = d.mics || {};
      if (!on) {
        if (!d.mics[pid]) return { noWrite: true };
        delete d.mics[pid];
        return {};
      }
      if (!isHost && !d.opts.mics) throw fail('L’animateur n’a pas ouvert les micros des joueurs.');
      const open = Object.keys(d.mics).filter((id) => id !== d.host && id !== pid).length;
      if (!isHost && open >= MAX_MICS) throw fail(`${MAX_MICS} micros sont déjà ouverts : attendez qu’un joueur coupe le sien.`);
      d.mics[pid] = { t: track, s: session };
      return {};
    },
    now
  );
  return { ok: true, serverNow: now, state: await viewOf(st, g, now) };
}
async function sfu(st, pid, body) {
  const pin = normPin(body.pin);
  if (!sfuConfig()) throw fail('Relais audio non configuré.');
  const doc = PIN_RE.test(pin) && (await st.loadDoc(K.game(pin)));
  if (!doc || !isLive(doc.d)) throw fail('Aucune partie avec ce code.');
  const g = doc.d;
  const member = g.host === pid || (g.players[pid] && !g.players[pid].out);
  if (!member) throw fail('Vous ne faites pas partie de cette partie.');
  return sfuOp({
    st,
    key: K.sfu(pin, pid),
    body,
    source: (from) => {
      const m = g.mics && g.mics[from];
      if (!m || from === pid) return null;
      return from === g.host || g.opts.mics ? m : null;
    },
  });
}

// ------------------------------------------------------------------ tâche planifiée : défis échus
async function cron(st, req, now) {
  const secret = process.env.CRON_SECRET;
  if (secret && String(req.headers.authorization || '') !== `Bearer ${secret}`) throw fail('Accès refusé.', 401);
  const pins = (await st.redis('ZRANGEBYSCORE', K.due, '-inf', now, 'LIMIT', 0, 25)) || [];
  let closed = 0;
  for (const pin of pins) {
    try {
      const doc = await st.loadDoc(K.game(pin));
      if (!doc) await st.redis('ZREM', K.due, pin);
      else {
        await closeDefi(st, pin, now, baseUrl(req));
        closed++;
      }
    } catch (err) {
      console.error('[quiz] cron', pin, err.message);
    }
  }
  return { ok: true, closed };
}

// ------------------------------------------------------------------ route
const handler = wrap(async (req, res) => {
  const st = getStore();
  if (!st) return sendJson(res, { ok: false, error: 'La base de données n’est pas connectée.' });
  const now = Date.now();
  if (req.method === 'GET') {
    const q = query(req);
    if (q.time) return sendJson(res, { ok: true, serverNow: now });
    if (q.cfg) return sendJson(res, { ok: true, sfu: !!sfuConfig(), mail: !!Mail.config(), lib: library() }, 60);
    if (q.cron) return sendJson(res, await cron(st, req, now));
    if (q.pin) {
      const out = await publicState(st, normPin(q.pin), now, baseUrl(req));
      return sendJson(res, out, out.kind === 'defi' ? 3 : 1);
    }
    const pid = who(req);
    if (q.mine) return sendJson(res, await myQuizzes(st, pid));
    if (q.quiz) return sendJson(res, await loadQuiz(st, pid, q.quiz, q.key));
    throw fail('Requête inconnue.');
  }
  if (req.method !== 'POST') throw fail('Méthode non autorisée.', 405);
  const pid = who(req);
  const body = (await readBody(req)) || {};
  const a = String(body.action || '');
  const ip = clientIp(req);
  const base = baseUrl(req);
  let out;
  switch (a) {
    case 'save':
      out = await saveQuiz(st, pid, body, now, ip);
      break;
    case 'load':
      out = await loadQuiz(st, pid, body.id, body.key);
      break;
    case 'delete':
      out = await deleteQuiz(st, pid, body);
      break;
    case 'mailLink':
      out = await mailLink(st, pid, body, now, ip, base);
      break;
    case 'bank': {
      const n = Math.min(10, Math.max(1, Number(body.n) || 5));
      const pickN = [5, 10].includes(n) ? n : 5;
      out = { ok: true, questions: bankQuiz({ theme: body.theme, level: body.level, n: pickN }).questions.slice(0, n).map((x) => Object.assign(x, { points: 1 })) };
      break;
    }
    case 'host':
      out = await host(st, pid, body, now, ip, base);
      if (body.join && out.state.kind === 'defi') {
        const j = await join(st, pid, { pin: out.pin, name: body.name, avatar: body.avatar }, now);
        Object.assign(out, { run: j.run, state: j.state });
      }
      break;
    case 'hello':
      out = await hello(st, pid, body, now);
      break;
    case 'join':
      out = await join(st, pid, body, now);
      break;
    case 'leave':
      out = await leave(st, pid, body, now);
      break;
    case 'answer':
      out = await answer(st, pid, body, now);
      break;
    case 'react':
      out = await react(st, pid, body, now);
      break;
    case 'start':
    case 'next':
    case 'end':
    case 'kick':
    case 'opts':
    case 'results':
    case 'close':
      out = await hostAct(st, pid, a, body, now, base);
      break;
    case 'dnext':
      out = await dnext(st, pid, body, now);
      break;
    case 'danswer':
      out = await danswer(st, pid, body, now);
      break;
    case 'voice':
      out = await voice(st, pid, body, now);
      break;
    case 'sfu':
      out = await sfu(st, pid, body);
      break;
    default:
      throw fail('Action inconnue.');
  }
  sendJson(res, out);
});

module.exports = handler;
Object.assign(module.exports, { K, bankQuiz, library, publicId, computeReveal, LEAD_MS, DEFI_LEAD_MS, GRACE_MS, AUTO_REVEAL_MS, AUTO_BOARD_MS });
