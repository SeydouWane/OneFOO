'use strict';
/* Ami invisible : création, codes e-mail, inscriptions, tirage secret, petits mots, indices Génie en herbe, devinettes, révélation. */
process.env.PORT = '3919';
delete process.env.VERCEL;
delete process.env.KV_REST_API_URL;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.BREVO_API_KEY;
delete process.env.RESEND_API_KEY;

const assert = require('assert');
const { server } = require('../local-server');
const Mail = require('../src/mail');
const Ami = require('../src/ami');
const { getStore } = require('../src/db');

const BASE = `http://localhost:${process.env.PORT}/api/ami`;
async function call(body, token, method = 'POST', q = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['X-Ami-Token'] = token;
  const r = await fetch(BASE + q, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return Object.assign(await r.json(), { status: r.status });
}
const get = (id, token, extra = '') => call(null, token, 'GET', `?id=${id}${extra}`);
const lastMail = (to, re) => [...Mail.state.outbox].reverse().find((m) => m.to === to && (!re || re.test(m.subject)));
const codeOf = (m) => (m.text.match(/(\d{6})/) || [])[1];
const mailsTo = (to) => Mail.state.outbox.filter((m) => m.to === to);

(async () => {
  // ---------------------------------------------------------------- création
  assert.match((await call({ action: 'create', email: 'pas-un-mail', prenom: 'Awa', dateJ: '2099-01-01' })).error, /adresse e-mail/);
  assert.match((await call({ action: 'create', email: 'awa@boite.sn', prenom: 'Awa' })).error, /jour J/);
  const dateJ = new Date(Date.now() + 10 * 86400e3).toISOString().slice(0, 10);
  const created = await call({ action: 'create', name: 'Ami invisible 2026', company: 'Teranga SARL', dateJ, budget: 5000, budgetMax: 10000, prenom: 'Awa', nom: 'Ndiaye', email: 'Awa.Ndiaye@teranga.sn', join: true, quiz: true });
  assert.ok(created.ok && created.id, 'événement créé');
  const id = created.id;
  const orgMail = lastMail('awa.ndiaye@teranga.sn', /code/i);
  assert.ok(orgMail && /Votre code OneFOO/.test(orgMail.subject), 'code envoyé à l’organisateur');
  const wrong = await call({ action: 'verify', id, email: 'awa.ndiaye@teranga.sn', code: '000000' === codeOf(orgMail) ? '111111' : '000000' });
  assert.match(wrong.error, /Code incorrect \(5 essais/);
  const org = await call({ action: 'verify', id, email: 'awa.ndiaye@teranga.sn', code: codeOf(orgMail) });
  assert.ok(org.ok && org.role === 'org' && org.token, 'organisateur confirmé');
  assert.strictEqual(org.event.status, 'open');
  assert.strictEqual(org.org.participants.length, 1, 'l’organisateur participe aussi');
  const tokOrg = org.token;
  console.log('✔ création : code e-mail, erreurs de saisie, organisateur participant');

  // ---------------------------------------------------------------- inscriptions
  const people = [
    { prenom: 'Moussa', nom: 'Diop', email: 'moussa.diop@teranga.sn', service: 'Comptabilité' },
    { prenom: 'Fatou', nom: 'Sarr', email: 'fatou.sarr@teranga.sn' },
    { prenom: 'Ibou', nom: 'Fall', email: 'ibou.fall@teranga.sn', service: 'Ventes' },
    { prenom: 'Khady', nom: 'Ba', email: 'khady.ba@teranga.sn' },
    { prenom: 'Lamine', nom: 'Sow', email: 'lamine.sow@teranga.sn' },
    { prenom: 'Faux', nom: 'Mail', email: 'faux@' },
    { prenom: 'Moussa', nom: 'Doublon', email: 'MOUSSA.DIOP@teranga.sn' },
  ];
  const add = await call({ action: 'add', id, people }, tokOrg);
  assert.strictEqual(add.added, 5, '5 participants inscrits');
  assert.strictEqual(add.skipped.length, 2, 'e-mail invalide et doublon ignorés');
  const invite = lastMail('moussa.diop@teranga.sn', /confirmez/);
  assert.ok(invite && /Teranga SARL/.test(invite.html) && /Jour J/.test(invite.text) && /10 000 F CFA/.test(invite.text), 'invitation avec principe, jour J et budget');
  assert.ok(!/<script/i.test(invite.html));
  assert.match((await call({ action: 'add', id, people }, null)).error, /Session/, 'sans jeton : refusé');
  const pids = Object.fromEntries(add.org.participants.map((p) => [p.email, p.id]));

  // le lien d'invitation salue la personne sans rien révéler d'autre
  const teaser = await get(id, null, `&p=${pids['fatou.sarr@teranga.sn']}`);
  assert.strictEqual(teaser.greet.prenom, 'Fatou');
  assert.ok(!JSON.stringify(teaser).includes('@'), 'aucune adresse e-mail visible sans connexion');

  // confirmations (Lamine ne confirme pas)
  const tok = { 'awa.ndiaye@teranga.sn': tokOrg };
  for (const p of people.slice(0, 4)) {
    const m = lastMail(p.email, /confirmez/);
    const r = await call({ action: 'verify', id, pid: pids[p.email], code: codeOf(m) });
    assert.ok(r.ok && r.role === 'participant', 'confirmé : ' + p.prenom);
    tok[p.email] = r.token;
    const welcome = lastMail(p.email, /Inscription confirmée/);
    const myLink = `/ami/${id}?p=${pids[p.email]}`;
    assert.ok(welcome && welcome.text.includes(myLink) && welcome.html.includes(myLink), 'e-mail de bienvenue avec le lien personnel : ' + p.prenom);
  }
  assert.ok(!lastMail('lamine.sow@teranga.sn', /Inscription confirmée/), 'pas de bienvenue sans confirmation');
  assert.ok(/Copiez ce lien/.test(invite.html) && invite.html.includes(`/ami/${id}?p=${pids['moussa.diop@teranga.sn']}`), 'le lien est aussi écrit en clair dans l’invitation');
  assert.match((await call({ action: 'code', id, pid: pids['lamine.sow@teranga.sn'] })).error, /patientez/, 'pas deux codes en moins d’une minute');
  // indices et envies
  const clues = { 'moussa.diop@teranga.sn': ['Je bois mon café sans sucre.', 'Je supporte le Jaraaf.', ''] };
  for (const [email, t] of Object.entries(tok)) {
    const r = await call({ action: 'profile', id, wishes: `Envies de ${email}`, dislikes: 'pas de parfum', clues: clues[email] || ['Indice A de ' + email, 'Indice B', 'Indice C'] }, t);
    assert.ok(r.ok);
  }
  const before = await get(id, tok['fatou.sarr@teranga.sn']);
  assert.ok(!JSON.stringify(before.participant).includes('moussa.diop@'), 'un participant ne voit pas les e-mails des autres');
  console.log('✔ inscriptions : invitations par e-mail, doublons, confirmation par code, envies et indices');

  // ---------------------------------------------------------------- tirage
  const drawn = await call({ action: 'draw', id }, tokOrg);
  assert.ok(drawn.ok && drawn.event.status === 'drawn' && drawn.sentTo === 5, 'tirage entre les 5 confirmés');
  const st = getStore();
  let ev = await Ami.loadEvent(st, id);
  const players = ev.participants.filter((p) => p.to);
  assert.strictEqual(players.length, 5);
  assert.ok(!ev.participants.find((p) => p.email === 'lamine.sow@teranga.sn').to, 'non confirmé : hors tirage');
  // un seul cercle : on parcourt tout le monde avant de revenir au départ
  let cur = players[0];
  const seen = new Set();
  for (let i = 0; i < 5; i++) {
    assert.notStrictEqual(cur.to, cur.id, 'personne ne se tire');
    seen.add(cur.id);
    cur = ev.participants.find((p) => p.id === cur.to);
  }
  assert.strictEqual(seen.size, 5, 'un seul grand cercle');
  for (const g of players) {
    const m = lastMail(g.email, /Tirage/);
    const pro = ev.participants.find((p) => p.id === g.to);
    assert.ok(m && m.text.includes(`${pro.prenom} ${pro.nom}`), 'chacun reçoit le nom de son protégé');
  }
  const orgAfter = await get(id, tokOrg);
  assert.ok(!JSON.stringify(orgAfter.org).includes('"to"') && orgAfter.org.pairs === null, 'l’organisateur ne voit pas les paires');
  assert.match((await call({ action: 'add', id, people: [{ prenom: 'Tard', nom: 'X', email: 'tard@teranga.sn' }] }, tokOrg)).error, /tirage/);
  console.log('✔ tirage : un seul cercle, personne ne se tire, e-mails individuels, paires cachées à l’organisateur');

  // ---------------------------------------------------------------- petits mots, indices, devinettes
  const moussa = ev.participants.find((p) => p.email === 'moussa.diop@teranga.sn');
  const receiver = ev.participants.find((p) => p.id === moussa.to);
  const giverOfMoussa = ev.participants.find((p) => p.to === moussa.id);
  const tR = tok[receiver.email];
  const tM = tok[moussa.email];
  const nMails = mailsTo(receiver.email).length;
  assert.ok((await call({ action: 'write', id, text: 'Coucou, prépare-toi à une belle surprise !' }, tM)).ok);
  assert.ok((await call({ action: 'write', id, text: 'Deuxième petit mot' }, tM)).ok);
  assert.strictEqual(mailsTo(receiver.email).length, nMails + 1, 'un seul e-mail de notification (anti-spam)');
  assert.ok(/Coucou/.test(lastMail(receiver.email, /écrit/).text) && !lastMail(receiver.email, /écrit/).text.includes('Moussa'), 'le petit mot reste anonyme');
  let rv = await get(id, tR);
  assert.strictEqual(rv.participant.mystery.chat.length, 2);
  assert.strictEqual(rv.participant.mystery.giver, null, 'l’identité reste cachée');
  assert.ok((await call({ action: 'reply', id, text: 'Merci, j’ai hâte !' }, tR)).ok);
  const mv = await get(id, tM);
  assert.ok(mv.participant.protege.chat.some((m) => m.w === 'r' && /hâte/.test(m.t)), 'la réponse arrive chez Moussa');

  // question du Génie en herbe (niveau 5) : bonne réponse = indice
  const q1 = await call({ action: 'question', id }, tR);
  assert.ok(q1.participant.mystery.question && q1.participant.mystery.question.choices.length === 4, 'question à 4 propositions');
  ev = await Ami.loadEvent(st, id);
  let rec = ev.participants.find((p) => p.id === receiver.id);
  const lvl5 = require('../public/js/genie/bank.js').byLevel[5].find((x) => x.i === rec.q.i);
  assert.ok(lvl5, 'question de niveau 5');
  const a1 = await call({ action: 'answer', id, choice: rec.q.ok }, tR);
  assert.ok(a1.result.correct && a1.result.clue === 'Je bois mon café sans sucre.', 'premier indice : celui écrit par Moussa');
  // mauvaise réponse : pause de 15 minutes
  await call({ action: 'question', id }, tR);
  ev = await Ami.loadEvent(st, id);
  rec = ev.participants.find((p) => p.id === receiver.id);
  const a2 = await call({ action: 'answer', id, choice: (rec.q.ok + 1) % 4 }, tR);
  assert.ok(!a2.result.correct && a2.participant.mystery.lockUntil, 'mauvaise réponse : question suivante plus tard');
  assert.match((await call({ action: 'question', id }, tR)).error, /Prochaine question/);
  assert.strictEqual(a2.participant.mystery.clues.length, 1);
  // devinettes : une erreur puis la bonne personne
  const other = ev.participants.find((p) => p.to && p.id !== moussa.id && p.id !== receiver.id);
  const g1 = await call({ action: 'guess', id, pid: other.id }, tR);
  assert.ok(!g1.result.found && g1.result.left === 2);
  const g2 = await call({ action: 'guess', id, pid: moussa.id }, tR);
  assert.ok(g2.result.found && g2.result.points === 100 - 10 - 25, 'trouvé : 100 − 10 par indice − 25 par erreur');
  assert.ok(lastMail(moussa.email, /démasqué/), 'Moussa apprend qu’il est démasqué');
  rv = await get(id, tR);
  assert.strictEqual(rv.participant.mystery.giver, 'Moussa Diop', 'une fois trouvé, le nom s’affiche');
  assert.ok(rv.participant.ranking.length === 1 && rv.participant.ranking[0].points === 65, 'classement des détectives');
  // Moussa, lui, n'a pas trouvé qui le gâte
  const mm = await get(id, tM);
  assert.strictEqual(mm.participant.mystery.giver, null);
  assert.ok(!JSON.stringify(mm).includes(giverOfMoussa.email), 'aucune fuite de l’identité de son propre ami invisible');
  console.log('✔ jeu : petits mots anonymes (e-mail limité), indice débloqué par le Génie en herbe, pause après erreur, devinette et points');

  // ---------------------------------------------------------------- jour J
  const rev = await call({ action: 'reveal', id }, tokOrg);
  assert.ok(rev.ok && rev.event.status === 'revealed' && rev.sentTo === 5);
  assert.strictEqual(rev.org.pairs.length, 5, 'les paires sont publiées');
  const final = rev.org.ranking;
  assert.ok(final.find((r) => r.name === 'Moussa Diop' && r.bonus === 0), 'Moussa démasqué : pas de bonus de discrétion');
  assert.ok(final.filter((r) => r.discreet && r.bonus === 30).length === 4, 'les 4 autres restés invisibles : +30');
  for (const p of players) assert.ok(lastMail(p.email, /Jour J/), 'e-mail de révélation à chacun');
  const fin = await get(id, tok['fatou.sarr@teranga.sn']);
  assert.ok(fin.participant.mystery.giver && fin.participant.pairs.length === 5);
  console.log('✔ jour J : révélation par e-mail, paires, bonus de discrétion, classement final');

  // ---------------------------------------------------------------- envoi par Gmail (faux serveur SMTP)
  {
    const sentMails = [];
    let opts = null;
    let closed = false;
    const realCreate = Mail.state.createTransport;
    Mail.state.createTransport = (o) => {
      opts = o;
      return {
        sendMail: async (m) => {
          if (m.to.address === 'refuse@teranga.sn') throw new Error('550 adresse inconnue');
          if (m.to.address === 'mauvais-mdp@teranga.sn') throw Object.assign(new Error('Invalid login'), { response: '535-5.7.8 Username and Password not accepted.' });
          sentMails.push(m);
        },
        verify: async () => {
          throw Object.assign(new Error('Invalid login'), { response: '534-5.7.9 Application-specific password required.' });
        },
        close: () => (closed = true),
      };
    };
    process.env.GMAIL_USER = 'organisateur.test@gmail.com';
    process.env.GMAIL_APP_PASSWORD = 'abcd efgh ijkl mnop';
    const cfg = Mail.config();
    assert.strictEqual(cfg.provider, 'gmail');
    const r = await Mail.sendMails([
      { to: 'awa@teranga.sn', name: 'Awa Ndiaye', subject: 'Votre code OneFOO : 123456', html: '<p>123456</p>', text: '123456' },
      { to: 'refuse@teranga.sn', name: 'X', subject: 'Test', html: '<p>x</p>', text: 'x' },
    ]);
    assert.ok(opts.host === 'smtp.gmail.com' && opts.port === 465 && opts.secure && opts.auth.pass === 'abcdefghijklmnop', 'connexion Gmail sécurisée, mot de passe d’application sans espaces');
    assert.strictEqual(sentMails[0].from.address, 'organisateur.test@gmail.com', 'expéditeur = l’adresse Gmail');
    assert.strictEqual(sentMails[0].from.name, 'OneFOO · Ami invisible', 'nom d’expéditeur par défaut');
    await Mail.sendMails([{ to: 'awa@teranga.sn', subject: 'Quiz', html: 'x', text: 'x', fromName: 'OneFOO · Quiz Éclair' }]);
    assert.strictEqual(sentMails.at(-1).from.name, 'OneFOO · Quiz Éclair', 'nom d’expéditeur propre au message');
    assert.strictEqual(sentMails.at(-1).from.address, 'organisateur.test@gmail.com', 'même adresse d’envoi');
    assert.ok(r.sent === 1 && r.failed[0] === 'refuse@teranga.sn' && closed, 'échec signalé, connexion fermée');
    // mot de passe Gmail ordinaire au lieu d'un mot de passe d'application : diagnostic clair
    const bad = await Mail.sendMails([{ to: 'mauvais-mdp@teranga.sn', name: 'Test', subject: 'x', html: 'x', text: 'x' }]);
    assert.strictEqual(bad.reason, 'auth', 'identifiants refusés reconnus');
    const chk = await Mail.check();
    assert.ok(!chk.ok && chk.status === 'apppass', 'vérification sans envoi : mot de passe d’application exigé');
    assert.match(Mail.explain(chk.status, chk.provider), /mot de passe d’application de 16 lettres/);
    assert.ok(!JSON.stringify(chk).includes('abcdefghijklmnop'), 'le mot de passe n’apparaît jamais dans le diagnostic');
    delete process.env.GMAIL_USER;
    delete process.env.GMAIL_APP_PASSWORD;
    Mail.state.createTransport = realCreate;
    process.env.VERCEL = '1';
    assert.strictEqual(Mail.config(), null, 'en ligne sans fournisseur : envoi refusé');
    delete process.env.VERCEL;
    console.log('✔ e-mails : envoi par Gmail (mot de passe d’application), erreurs signalées');
  }

  console.log('✔ ami tests OK');
  server.close();
  process.exit(0);
})().catch((err) => {
  console.error('✘', err);
  process.exit(1);
});
