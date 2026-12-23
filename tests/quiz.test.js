'use strict';
/* Quiz Éclair : quiz personnels, lien e-mail, partie en direct (points, révélation, classement, compte rendu), défi, micros, réactions. */
process.env.PORT = '3921';
delete process.env.VERCEL;
delete process.env.KV_REST_API_URL;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.BREVO_API_KEY;
delete process.env.RESEND_API_KEY;
delete process.env.GMAIL_USER;
delete process.env.SMTP_HOST;
delete process.env.CF_REALTIME_APP_ID;
delete process.env.CRON_SECRET;

const assert = require('assert');
const crypto = require('crypto');
const { server } = require('../local-server');
const Mail = require('../src/mail');
const Quiz = require('../src/quiz');
const Api = require('../src/api');
const Q = require('../public/js/quiz/shared.js');
const { getStore } = require('../src/db');

// horloge contrôlée : la partie avance avec le temps (aucun minuteur côté serveur)
const realNow = Date.now;
let clock = realNow();
Date.now = () => clock;
const wait = (ms) => (clock += ms);

const BASE = `http://localhost:${process.env.PORT}/api/quiz`;
const key = () => crypto.randomBytes(16).toString('hex');
const pidOf = (k) => Quiz.publicId(k);
async function post(k, body) {
  const r = await fetch(BASE, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-OneFOO-Key': k }, body: JSON.stringify(body) });
  return r.json();
}
async function get(q, k) {
  const r = await fetch(BASE + q, k ? { headers: { 'X-OneFOO-Key': k } } : {});
  return Object.assign(await r.json(), { cache: r.headers.get('cache-control') });
}
const lastMail = (to, re) => [...Mail.state.outbox].reverse().find((m) => m.to === to && (!re || re.test(m.subject)));

const QUIZ = {
  title: 'Réveil du lundi',
  cover: '🧠',
  questions: [
    { type: 'qcm', text: 'Capitale du Sénégal ?', choices: ['Thiès', 'Dakar', 'Saint-Louis', ''], correct: [1], time: 20, points: 1 },
    { type: 'ecrit', text: 'Quel fleuve traverse Saint-Louis ?', answers: 'Fleuve Sénégal ; Sénégal', time: 30, points: 2 },
    { type: 'vf', text: 'Le baobab est l’emblème du Sénégal.', correct: [0], time: 10, points: 1 },
  ],
};

(async () => {
  try {
    // ---------------------------------------------------------------- règles communes
    assert.throws(() => Q.cleanQuiz({ title: '', questions: [] }), /titre/);
    assert.throws(() => Q.cleanQuiz({ title: 'x', questions: [{ type: 'qcm', text: 'q', choices: ['a', 'b'], correct: [] }] }), /bonne réponse/);
    assert.throws(() => Q.cleanQuiz({ title: 'x', questions: [{ type: 'qcm', text: 'q', choices: ['a', 'A'], correct: [0] }] }), /identiques/);
    const cq = Q.cleanQuestion({ type: 'qcm', text: 'q', choices: ['', 'a', '', 'b'], correct: [3], img: 'javascript:alert(1)' });
    assert.deepStrictEqual(cq.choices, ['a', 'b']);
    assert.deepStrictEqual(cq.correct, [1], 'les réponses vides sont retirées, la bonne réponse suit');
    assert.ok(!cq.img, 'seuls les liens https sont acceptés pour les images');
    assert.strictEqual(Q.points(true, 0, 20, 1, 1), 1000);
    assert.strictEqual(Q.points(true, 20000, 20, 1, 1), 500);
    assert.strictEqual(Q.points(true, 0, 20, 2, 3), 2100, 'question double + série de 3');
    assert.strictEqual(Q.points(false, 0, 20, 1, 0), 0);
    assert.strictEqual(Quiz.publicId('ab'.repeat(16)), Api.publicId('ab'.repeat(16)), 'même identifiant que les salons');
    console.log('✔ règles : validation des quiz, points selon la rapidité et les séries');

    // ---------------------------------------------------------------- quiz personnels
    const owner = key();
    const other = key();
    assert.match((await post(owner, { action: 'save', quiz: { title: 'Vide', questions: [] } })).error, /au moins une question/);
    const saved = await post(owner, { action: 'save', quiz: QUIZ });
    assert.ok(saved.ok && saved.id, 'quiz enregistré');
    const qid = saved.id;
    assert.deepStrictEqual(saved.quiz.questions[1].answers, ['Fleuve Sénégal', 'Sénégal']);
    const mine = await get('?mine=1', owner);
    assert.strictEqual(mine.quizzes.length, 1);
    assert.strictEqual(mine.quizzes[0].count, 3);
    assert.match((await get('?quiz=' + qid, other)).error, /plus valable/, 'un autre appareil ne peut pas lire le quiz');
    assert.match((await post(other, { action: 'save', id: qid, quiz: QUIZ })).error, /modifier/);
    // lien par e-mail : un autre appareil peut ensuite modifier et lancer le quiz
    assert.ok((await post(owner, { action: 'mailLink', id: qid, email: 'awa@teranga.sn' })).ok);
    const linkMail = lastMail('awa@teranga.sn', /Votre quiz/);
    assert.strictEqual(linkMail.fromName, 'OneFOO · Quiz Éclair', 'e-mails du quiz signés « Quiz Éclair »');
    const token = (linkMail.text.match(/#e=[^.]+\.([A-Za-z0-9_-]+)/) || [])[1];
    assert.ok(token, 'lien de modification dans l’e-mail');
    assert.match((await post(owner, { action: 'mailLink', id: qid, email: 'awa@teranga.sn' })).error, /patientez/, 'un e-mail par minute et par adresse');
    const viaLink = await post(other, { action: 'load', id: qid, key: token });
    assert.ok(viaLink.ok && viaLink.quiz.title === 'Réveil du lundi' && viaLink.mine === false);
    assert.ok((await post(other, { action: 'save', id: qid, key: token, quiz: Object.assign({}, QUIZ, { title: 'Réveil du mardi' }) })).ok, 'modifié avec le lien');
    assert.match((await post(other, { action: 'delete', id: qid })).error, /Seul/);
    console.log('✔ quiz personnels : validation, propriétaire, lien de modification par e-mail');

    // ---------------------------------------------------------------- partie en direct
    const host = key();
    assert.match((await post(other, { action: 'host', quizId: qid })).error, /propres quiz/, 'lancer : propriétaire ou lien requis');
    const h = await post(owner, { action: 'host', quizId: qid, kind: 'live', name: 'Awa', email: 'awa@teranga.sn', opts: { hostPlays: false } });
    assert.ok(h.ok && /^\d{6}$/.test(h.pin) && h.role === 'host');
    const pin = h.pin;
    const pub0 = await get('?pin=' + pin);
    assert.strictEqual(pub0.phase, 'lobby');
    assert.match(pub0.cache, /s-maxage=1/, 'état public partagé par le CDN');
    assert.ok(!JSON.stringify(pub0).includes('awa@teranga.sn'), 'l’e-mail de l’animateur n’est jamais public');
    const [k1, k2, k3] = [key(), key(), key()];
    assert.ok((await post(k1, { action: 'join', pin, name: 'Moussa', avatar: '🦁' })).ok);
    const j2 = await post(k2, { action: 'join', pin, name: 'moussa', avatar: '🐼' });
    assert.strictEqual(j2.state.players.find((p) => p.id === pidOf(k2)).n, 'moussa 2', 'pseudos uniques');
    assert.ok((await post(k3, { action: 'join', pin, name: 'Fatou' })).ok);
    assert.match((await post(k1, { action: 'start', pin })).error, /animateur/, 'seul l’animateur lance');
    let s = (await post(owner, { action: 'start', pin })).state;
    assert.strictEqual(s.phase, 'question');
    assert.ok(s.q && !('correct' in s.q) && !s.res, 'pas de bonne réponse pendant la question');
    assert.match((await post(k1, { action: 'answer', pin, q: 0, c: 1 })).error, /pas encore/, 'réponses ouvertes après la lecture');
    wait(Quiz.LEAD_MS + 1000);
    assert.ok((await post(k1, { action: 'answer', pin, q: 0, c: 1 })).ok, 'Moussa répond vite (juste)');
    assert.ok((await post(k1, { action: 'answer', pin, q: 0, c: 0 })).already, 'une seule réponse');
    wait(9000);
    const a2 = await post(k2, { action: 'answer', pin, q: 0, c: 1 });
    assert.strictEqual(a2.answered, 2);
    const a3 = await post(k3, { action: 'answer', pin, q: 0, c: 0 });
    assert.strictEqual(a3.state.phase, 'reveal', 'tout le monde a répondu : révélation immédiate');
    s = a3.state;
    assert.deepStrictEqual(s.res.correct, [1]);
    assert.deepStrictEqual(s.res.counts, [1, 2, 0]);
    const P = (st, k) => st.players.find((p) => p.id === pidOf(k));
    assert.strictEqual(P(s, k1).d, 980, 'rapide (1 s sur 20) : 980 points');
    assert.strictEqual(P(s, k2).d, 750, 'plus lent (10 s sur 20) : 750 points');
    assert.strictEqual(P(s, k3).d, 0);
    assert.strictEqual(P(s, k1).r, 1);
    // question 2 : réponse écrite (fautes tolérées), points doubles, fin par le temps
    s = (await post(owner, { action: 'next', pin })).state;
    assert.strictEqual(s.phase, 'board');
    s = (await post(owner, { action: 'next', pin })).state;
    assert.strictEqual(s.phase, 'question');
    assert.strictEqual(s.qi, 1);
    wait(Quiz.LEAD_MS + 500);
    await post(k1, { action: 'answer', pin, q: 1, x: 'le fleuve senegal' });
    await post(k3, { action: 'answer', pin, q: 1, x: 'la Gambie' });
    assert.strictEqual((await get('?pin=' + pin)).answered, 2);
    wait(31000);
    s = await get('?pin=' + pin);
    assert.strictEqual(s.phase, 'reveal', 'temps écoulé : la consultation suivante révèle');
    assert.deepStrictEqual(s.res.answers, ['Fleuve Sénégal', 'Sénégal']);
    assert.strictEqual(P(s, k1).last, 1, 'réponse écrite avec article et sans accents acceptée');
    assert.strictEqual(P(s, k1).st, 2, 'série de 2');
    assert.ok(P(s, k1).d > 1000, 'question double + bonus de série');
    assert.strictEqual(P(s, k2).last, null, 'pas de réponse');
    assert.strictEqual(P(s, k3).last, 0);
    // réactions (limitées), retrait d'un joueur
    assert.ok((await post(k3, { action: 'react', pin, e: '🔥' })).ok);
    assert.ok((await post(k3, { action: 'react', pin, e: '😂' })).slow, 'pas plus d’une réaction toutes les 2 s');
    assert.strictEqual((await get('?pin=' + pin)).rx.length, 1);
    s = (await post(owner, { action: 'kick', pin, pid: pidOf(k2) })).state;
    assert.ok(!P(s, k2), 'joueur retiré');
    assert.match((await post(k2, { action: 'join', pin, name: 'moussa' })).error, /retiré/);
    // micros : l'animateur parle, les joueurs seulement si l'animateur les ouvre
    const st = getStore();
    await st.redis('SET', Quiz.K.sfu(pin, pidOf(owner)), 'SESSION-HOST', 'EX', 60);
    await st.redis('SET', Quiz.K.sfu(pin, pidOf(k1)), 'SESSION-P1', 'EX', 60);
    s = (await post(owner, { action: 'voice', pin, on: true, track: 'qhost1234' })).state;
    assert.strictEqual(s.mics[pidOf(owner)], 'qhost1234');
    assert.ok(!JSON.stringify(s).includes('SESSION-HOST'), 'la session audio reste sur le serveur');
    assert.match((await post(k1, { action: 'voice', pin, on: true, track: 'qplay1234' })).error, /pas ouvert les micros/);
    await post(owner, { action: 'opts', pin, opts: { mics: true } });
    assert.strictEqual((await post(k1, { action: 'voice', pin, on: true, track: 'qplay1234' })).state.mics[pidOf(k1)], 'qplay1234');
    s = (await post(owner, { action: 'opts', pin, opts: { mics: false } })).state;
    assert.ok(!s.mics[pidOf(k1)] && s.mics[pidOf(owner)], 'micros des joueurs refermés, celui de l’animateur reste');
    // dernière question, podium, compte rendu par e-mail à l'animateur
    await post(owner, { action: 'next', pin });
    s = (await post(owner, { action: 'next', pin })).state;
    assert.strictEqual(s.qi, 2);
    wait(Quiz.LEAD_MS + 200);
    await post(k1, { action: 'answer', pin, q: 2, c: 0 });
    s = (await post(k3, { action: 'answer', pin, q: 2, c: 0 })).state;
    assert.strictEqual(s.phase, 'reveal');
    s = (await post(owner, { action: 'next', pin })).state;
    assert.strictEqual(s.phase, 'end', 'après la dernière question : podium');
    const report = lastMail('awa@teranga.sn', /Résultats/);
    assert.ok(report && report.html.includes('Moussa') && /Réussite par question/.test(report.html), 'compte rendu envoyé');
    assert.ok(!report.html.includes('<script'), 'contenu échappé');
    const res = await post(owner, { action: 'results', pin });
    assert.ok(res.ok && res.players[0].n === 'Moussa' && res.players[0].h.length === 3, 'résultats détaillés pour l’animateur');
    assert.match((await post(k1, { action: 'results', pin })).error, /animateur/);
    assert.match((await post(k3, { action: 'join', pin, name: 'Tard' })).error, /terminée/);
    console.log('✔ en direct : code PIN, points par rapidité, révélation, réponses écrites, réactions, micros, podium, compte rendu');

    // ---------------------------------------------------------------- quiz prêt à jouer (Génie en herbe), l'animateur joue aussi
    const cfg = await get('?cfg=1');
    assert.ok(cfg.lib.length >= 15 && cfg.lib.find((t) => t.id === 'ps').count === 807 && cfg.lib.find((t) => t.id === 'all').count === 4000, 'bibliothèque');
    assert.match(cfg.cache, /s-maxage=60/);
    const hb = await post(host, { action: 'host', bank: { theme: 'ps', level: 2, n: 5 }, kind: 'live', name: 'Ibou', opts: { hostPlays: true, auto: true } });
    assert.ok(hb.ok && hb.state.total === 5 && hb.state.count === 1, 'l’animateur est aussi joueur');
    await post(host, { action: 'start', pin: hb.pin });
    wait(Quiz.LEAD_MS + 100);
    await post(host, { action: 'answer', pin: hb.pin, q: 0, c: 0 });
    s = await get('?pin=' + hb.pin);
    assert.strictEqual(s.phase, 'reveal');
    wait(Quiz.AUTO_REVEAL_MS + 10);
    assert.strictEqual((await get('?pin=' + hb.pin)).phase, 'board', 'enchaînement automatique');
    wait(Quiz.AUTO_BOARD_MS + 10);
    s = await get('?pin=' + hb.pin);
    assert.strictEqual(s.phase, 'question');
    assert.strictEqual(s.qi, 1);
    const ed = await post(host, { action: 'bank', theme: 'sn', level: 3, n: 5 });
    assert.ok(ed.ok && ed.questions.length === 5 && ed.questions.every((x) => x.choices.length >= 2 && x.correct.length === 1), 'questions du Génie pour l’éditeur');
    console.log('✔ quiz prêts à jouer : bibliothèque, animateur joueur, enchaînement automatique');

    // ---------------------------------------------------------------- défi
    const d = await post(host, { action: 'host', quizId: qid, key: token, kind: 'defi', hours: 1, name: 'Ibou', email: 'ibou@teranga.sn' });
    assert.ok(d.ok && d.state.kind === 'defi', 'défi lancé (avec le lien e-mail du quiz)');
    assert.ok(lastMail('ibou@teranga.sn', /Défi lancé/), 'e-mail « défi lancé »');
    const dp = d.pin;
    const [d1, d2] = [key(), key()];
    const dj = await post(d1, { action: 'join', pin: dp, name: 'Khady', email: 'khady@teranga.sn' });
    assert.ok(dj.ok && dj.run.i === 0);
    await post(d2, { action: 'join', pin: dp, name: 'Lamine' });
    let n1 = await post(d1, { action: 'dnext', pin: dp });
    assert.ok(n1.q && !('correct' in n1.q) && n1.openAt > clock, 'question servie sans la réponse');
    assert.deepStrictEqual((await post(d1, { action: 'dnext', pin: dp })).openAt, n1.openAt, 'redemander la question ne relance pas le chrono');
    wait(Quiz.DEFI_LEAD_MS + 2000);
    let r1 = await post(d1, { action: 'danswer', pin: dp, i: 0, c: 1 });
    assert.ok(r1.good && r1.pts === 950 && r1.rank === 1, 'bonne réponse rapide');
    assert.match((await post(d1, { action: 'danswer', pin: dp, i: 0, c: 1 })).error, /déjà passée/);
    n1 = await post(d1, { action: 'dnext', pin: dp });
    wait(Quiz.DEFI_LEAD_MS + 1000);
    r1 = await post(d1, { action: 'danswer', pin: dp, i: 1, x: 'senegal' });
    assert.ok(r1.good && r1.run.st === 2);
    n1 = await post(d1, { action: 'dnext', pin: dp });
    wait(Quiz.DEFI_LEAD_MS + 12000);
    r1 = await post(d1, { action: 'danswer', pin: dp, i: 2, c: 0 });
    assert.ok(r1.late && r1.pts === 0 && r1.run.done, 'trop tard : 0 point, défi fini');
    // Lamine : laisse filer une question (page fermée), puis répond juste
    await post(d2, { action: 'dnext', pin: dp });
    wait(Quiz.DEFI_LEAD_MS + 25000);
    const n2 = await post(d2, { action: 'dnext', pin: dp });
    assert.strictEqual(n2.run.i, 1, 'question manquée : on passe à la suivante');
    let pubD = await get('?pin=' + dp);
    assert.match(pubD.cache, /s-maxage=3/);
    assert.strictEqual(pubD.count, 2);
    assert.strictEqual(pubD.top[0].n, 'Khady');
    assert.ok(!JSON.stringify(pubD).includes('khady@'), 'jamais l’e-mail d’un joueur dans le classement public');
    assert.ok(!pubD.closed);
    // date limite passée : clôture à la consultation suivante, e-mails envoyés une seule fois
    wait(3600e3);
    assert.match((await post(d2, { action: 'danswer', pin: dp, i: 1, c: 0 })).error || 'late', /./);
    pubD = await get('?pin=' + dp);
    assert.ok(pubD.closed, 'défi clos');
    const rep = lastMail('ibou@teranga.sn', /Résultats/);
    assert.ok(rep && rep.html.includes('Khady') && rep.html.includes('Lamine'), 'compte rendu du défi');
    const pm = lastMail('khady@teranga.sn', /vous finissez 1er/);
    assert.ok(pm, 'classement final envoyé au joueur qui l’a demandé');
    const before = Mail.state.outbox.length;
    await get('?pin=' + dp);
    await get('?cron=1');
    assert.strictEqual(Mail.state.outbox.length, before, 'pas d’e-mail en double');
    assert.match((await post(key(), { action: 'join', pin: dp, name: 'Tard' })).error, /terminé/);
    console.log('✔ défi : questions chronométrées par le serveur, classement, clôture, e-mails aux joueurs et à l’animateur');

    // ---------------------------------------------------------------- tâche planifiée
    const d3 = await post(host, { action: 'host', bank: { theme: 'af', n: 5 }, kind: 'defi', hours: 1, name: 'Ibou', email: 'ibou2@teranga.sn' });
    wait(2 * 3600e3);
    const c = await get('?cron=1');
    assert.ok(c.ok && c.closed >= 1, 'la tâche planifiée clôt les défis échus');
    assert.ok(lastMail('ibou2@teranga.sn', /Résultats/), 'compte rendu même si personne ne consulte');
    assert.ok((await get('?pin=' + d3.pin)).closed);
    console.log('✔ tâche planifiée : défis échus clos et comptes rendus envoyés');
    console.log('✔ quiz tests OK');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    Date.now = realNow;
    server.close();
    setTimeout(() => process.exit(process.exitCode || 0), 50);
  }
})();
