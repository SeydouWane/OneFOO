'use strict';
/* Génie en herbe : banque de questions, réponses écrites, moteur (manches, rebond, sprint, mise), salons, confidentialité. */
const assert = require('assert');
const E = require('../public/js/genie/engine.js');
const Bank = require('../public/js/genie/bank.js');
const Rooms = require('../public/js/genie/rooms.js');

// ---------------------------------------------------------------- banque
const all = Bank.LEVELS.flatMap((l) => Bank.byLevel[l]);
assert.strictEqual(all.length, 4000, '4 000 questions');
for (const l of Bank.LEVELS) assert.strictEqual(Bank.byLevel[l].length, 800, `800 questions au niveau ${l}`);
const per = (t) => all.filter((q) => q.t === t).length;
assert.ok(per('sn') >= 400, 'au moins 400 questions sur le Sénégal');
assert.ok(per('af') >= 300, 'au moins 300 questions sur l’Afrique');
assert.ok(per('ps') >= 400, 'questions psychotechniques');
for (const t of E.THEMES) assert.ok(per(t.id) >= 200, `thème ${t.id} fourni`);
assert.ok(all.filter((q) => q.m).length >= 200, 'questions sur image');
assert.strictEqual(new Set(all.map((q) => q.i)).size, 4000, 'identifiants uniques');
for (const q of all) {
  assert.ok(q.q && q.a.length && q.f.length === 3, 'question complète ' + q.i);
  if (!q.c) for (const w of q.f) assert.ok(!E.matchAnswer(w, q.a), `mauvaise réponse acceptée : ${q.q} / ${w}`);
}
console.log(`✔ banque : ${all.length} questions (Sénégal ${per('sn')}, Afrique ${per('af')}, psychotechnique ${per('ps')}, images ${all.filter((q) => q.m).length})`);

// ---------------------------------------------------------------- réponses écrites
const ok = (t, a) => assert.ok(E.matchAnswer(t, a), `« ${t} » devrait être accepté pour ${a[0]}`);
const ko = (t, a) => assert.ok(!E.matchAnswer(t, a), `« ${t} » devrait être refusé pour ${a[0]}`);
ok('senghor', ['Léopold Sédar Senghor', 'Senghor']);
ok('Sengor', ['Léopold Sédar Senghor', 'Senghor']);
ok('le Sénégal', ['Le fleuve Sénégal', 'Sénégal']);
ok('quatorze', ['14']);
ok('1 960', ['1960']);
ok('niokolokoba', ['Le Niokolo-Koba']);
ok('THIEBOUDIENNE', ['Le thiéboudienne']);
ko('1961', ['1960']);
ko('Bali', ['Mali']);
ko('anarchie', ['La monarchie']);
ko('XVIIe', ['Le XVIIIe siècle', 'XVIIIe']);
ko('vertébrés', ['Les invertébrés']);
ko('', ['Dakar']);
console.log('✔ réponses écrites : accents, articles, nombres, fautes de frappe tolérés ; pièges refusés');

// ---------------------------------------------------------------- moteur : partie complète contre une équipe de bots
function play({ sides, players, opts, answer }) {
  let rngSeed = 7;
  const rng = () => ((rngSeed = (rngSeed * 16807) % 2147483647) / 2147483647);
  const g = E.GenieGame.create({ players, sides, opts, bank: Bank, rng });
  let now = 1000;
  const seen = { rounds: new Set(), rebounds: 0, bets: 0, picks: 0, leaks: 0 };
  for (let i = 0; i < 20000 && g.status === 'playing'; i++) {
    g.tick(now, rng);
    const c = g.cur;
    if (c && c.k === 'intro') seen.rounds.add(c.round);
    if (c && c.k === 'q' && c.round === 'rebound' && seen.lastRebound !== c.si) {
      seen.lastRebound = c.si;
      seen.rebounds++;
    }
    for (const p of players.filter((x) => !x.isBot)) {
      const v = g.viewFor(p.id);
      // jamais la bonne réponse avant la correction, sauf dans les propositions d'un QCM
      if (v.stage === 'question' && v.question.mode === 'ecrit' && !v.question.choices && !v.answers.mine && JSON.stringify(v).includes(JSON.stringify(c.q.a[0])) && !c.q.q.includes(c.q.a[0])) {
        seen.leaks++;
        if (seen.leaks === 1) console.log('FUITE ?', c.q.a[0], JSON.stringify(v).slice(0, 600));
      }
      if (v.stage === 'question' && v.question.canAnswer && now - c.t0 > 1500) answer(g, p, v, c, now);
      if (v.stage === 'pick' && v.pick.mine) {
        g.pickTheme(p.id, v.pick.options[0], now, rng);
        seen.picks++;
      }
      if (v.stage === 'bet' && v.bet.mine === null && v.bet.placed[p.side] === false) {
        g.placeBet(p.id, v.bet.max);
        seen.bets++;
      }
    }
    now += 400;
  }
  return { g, seen, minutes: (now - 1000) / 60000 };
}

{
  const sides = [{ id: 'A', name: 'Moi', icon: '😎', color: '#f00' }, { id: 'B', name: 'Le système', icon: '🤖', color: '#00f' }];
  const players = [{ id: 'h1', name: 'Ibou', avatar: '😎', isBot: false, side: 'A' }, { id: 'b1', name: 'Awa', avatar: '🤖', isBot: true, side: 'B' }, { id: 'b2', name: 'Moussa', avatar: '👾', isBot: true, side: 'B' }];
  let wrote = 0;
  const { g, seen, minutes } = play({
    sides,
    players,
    opts: { level: 2, theme: 'all', format: 'complet', answers: 'mixte', botLevel: 4 },
    answer: (game, p, v, c) => {
      // une fois sur deux juste ; réponses écrites tapées avec une petite faute
      const right = (c.si + p.id.length) % 2 === 0;
      if (v.question.mode === 'qcm') game.answer(p.id, { choice: right ? c.ok : (c.ok + 1) % 4 }, c.t0 + 2000);
      else {
        wrote++;
        game.answer(p.id, { text: right ? c.q.a[0].toUpperCase() : 'je ne sais pas' }, c.t0 + 2000);
      }
    },
  });
  assert.strictEqual(g.status, 'ended');
  for (const r of ['warmup', 'team', 'image', 'sprint', 'final']) assert.ok(seen.rounds.has(r), 'manche jouée : ' + r);
  assert.ok(seen.picks >= 1 && seen.bets === 1 && wrote > 0, 'thème choisi, mise placée, réponses écrites');
  assert.strictEqual(seen.leaks, 0, 'la réponse ne fuit jamais pendant une question écrite');
  assert.ok(g.history.length >= 15, 'historique des questions');
  assert.ok(g.isDraw || g.winnerSide, 'un vainqueur (ou une égalité après départage)');
  assert.ok(['win', 'loss', 'draw'].includes(g.outcomeFor('h1')));
  console.log(`✔ moteur : partie complète contre le système en ${minutes.toFixed(1)} min, ${g.history.length} questions, score ${g.scores.A}–${g.scores.B}, rebonds ${seen.rebounds}`);
}

// rebond : une équipe qui se trompe à sa question d'équipe laisse la main à l'autre
{
  const sides = [{ id: 'A', name: 'Lions' }, { id: 'B', name: 'Baobabs' }];
  const players = [{ id: 'a', name: 'A', isBot: false, side: 'A' }, { id: 'b', name: 'B', isBot: false, side: 'B' }];
  const g = E.GenieGame.create({ players, sides, opts: { level: 1, theme: 'sn', format: 'court', answers: 'mixte' }, bank: Bank });
  let now = 0;
  while (!(g.cur && g.cur.k === 'q' && g.cur.round === 'team')) {
    if (g.cur && g.cur.k === 'q') for (const p of players) if (g.cur && g.cur.stage === 'run' && !g.cur.resp[p.side]) g.answer(p.id, { choice: 0 }, now);
    g.tick((now += 500));
  }
  const c = g.cur;
  const asked = c.sides[0];
  const other = asked === 'A' ? 'b' : 'a';
  assert.throws(() => g.answer(other, { text: 'x' }, now), /pas à votre équipe/, 'l’autre équipe attend son tour');
  const before = g.viewFor(other);
  assert.strictEqual(before.question.choices, null, 'question écrite : pas de propositions affichées');
  g.answer(asked === 'A' ? 'a' : 'b', { text: 'réponse fausse' }, now);
  assert.ok(c.partial && c.stage === 'reveal', 'mauvaise réponse : rebond annoncé');
  assert.strictEqual(g.viewFor(other).reveal.answer, null, 'la bonne réponse reste cachée avant le rebond');
  g.tick((now += 3000));
  assert.ok(g.cur.round === 'rebound' && g.cur.sides[0] !== asked, 'rebond chez l’adversaire');
  g.answer(other, { choice: g.cur.ok }, now);
  assert.strictEqual(g.cur.results[g.cur.sides[0]].pts, 10, 'rebond réussi : 10 points');
  console.log('✔ rebond : question d’équipe ratée → adversaire, réponse cachée jusqu’au bout');
}

// propositions demandées : la réponse vaut moitié ; écrit juste : double
{
  const sides = [{ id: 'A', name: 'Seul' }];
  const players = [{ id: 'a', name: 'A', isBot: false, side: 'A' }];
  const g = E.GenieGame.create({ players, sides, opts: { level: 3, theme: 'all', format: 'court', answers: 'ecrit' }, bank: Bank });
  let now = 0;
  const pts = [];
  while (g.status === 'playing' && pts.length < 3) {
    g.tick((now += 400));
    const c = g.cur;
    if (c && c.k === 'q' && c.stage === 'run' && !c.resp.A && c.mode.A === 'ecrit') {
      if (pts.length === 0) g.answer('a', { text: c.q.a[c.q.a.length - 1] }, now);
      else {
        g.askChoices('a');
        assert.ok(g.viewFor('a').question.choices.length === 4, 'propositions affichées');
        g.answer('a', { choice: c.ok }, now);
      }
      pts.push(c.results.A.pts);
    }
  }
  assert.ok(pts[0] === 2 * pts[1], `réponse écrite = double (${pts.join(', ')})`);
  console.log('✔ propositions : demander les 4 choix divise les points par deux');
}

// ---------------------------------------------------------------- salons : équipes entre amis, bots, confidentialité
{
  const now0 = 1000;
  const room = Rooms.newRoom('GENIE', 'friends', { id: 'p1', name: 'Ibou', avatar: '😎' }, now0);
  Rooms.join(room, { id: 'p2', name: 'Awa', avatar: '🦁' }, now0);
  Rooms.join(room, { id: 'p3', name: 'Modou', avatar: '🐯' }, now0);
  assert.deepStrictEqual([room.teams.p1, room.teams.p2, room.teams.p3], ['A', 'B', 'A'], 'équipes équilibrées à l’arrivée');
  Rooms.act(room, 'p3', 'team', { side: 'B' }, now0);
  assert.throws(() => Rooms.act(room, 'p2', 'options', { format: 'court' }, now0), /hôte/);
  Rooms.act(room, 'p1', 'options', { format: 'court', level: 2, answers: 'mixte' }, now0);
  Rooms.act(room, 'p1', 'addBot', { side: 'A' }, now0);
  const bot = room.players.find((p) => p.isBot);
  assert.strictEqual(room.teams[bot.id], 'A', 'bot ajouté dans l’équipe choisie');
  Rooms.act(room, 'p1', 'start', {}, now0);
  assert.strictEqual(Rooms.status(room), 'playing');
  let now = now0;
  let privateSeen = false;
  let hidden = true;
  for (let i = 0; i < 6000 && room.game.status === 'playing'; i++) {
    now += 500;
    Rooms.advance(room, now);
    for (const pid of ['p1', 'p2', 'p3']) Rooms.touch(room, pid, now);
    const g = room.game;
    const v1 = Rooms.view(room, 'p1', now).game;
    const v2 = Rooms.view(room, 'p2', now).game;
    if (v1.privateAudio) privateSeen = true;
    if (v1.stage === 'question') {
      if (v1.answers.mine && v2.answers.done.A && JSON.stringify(v2).includes(JSON.stringify(v1.answers.mine.given)) && !(v2.question.choices || []).includes(v1.answers.mine.given)) hidden = false;
      for (const pid of ['p1', 'p2']) {
        const v = Rooms.view(room, pid, now).game;
        if (v.question.canAnswer) Rooms.act(room, pid, 'answer', v.question.mode === 'qcm' ? { choice: g.cur.ok } : { text: g.cur.q.a[0] }, now);
      }
    }
    if (v1.stage === 'pick' && v1.pick.mine) Rooms.act(room, 'p1', 'pick', { theme: v1.pick.options[1] }, now);
    if (v2.stage === 'pick' && v2.pick.mine) Rooms.act(room, 'p3', 'pick', { theme: v2.pick.options[0] }, now);
    if (v2.stage === 'bet' && v2.bet.mine === null) Rooms.act(room, 'p3', 'bet', { amount: 10 }, now);
  }
  const g = room.game;
  assert.strictEqual(g.status, 'ended', 'partie entre amis terminée');
  assert.ok(privateSeen, 'micro privé par équipe pendant les questions');
  assert.ok(hidden, 'la réponse d’une équipe reste cachée à l’autre pendant la question');
  const win = g.winnerSide;
  if (win) assert.ok(g.players.filter((p) => p.side === win).every((p) => (room.scores[p.id] || 0) === 1), 'chaque membre de l’équipe gagnante marque');
  const view = Rooms.view(room, 'p2', now);
  assert.ok(!JSON.stringify(view).includes('"plans"') && !JSON.stringify(view).includes('"plan"'), 'le plan de la partie n’est jamais envoyé');
  Rooms.act(room, 'p1', 'lobby', {}, now);
  Rooms.act(room, 'p1', 'options', { teams: false }, now);
  Rooms.act(room, 'p1', 'start', {}, now);
  assert.strictEqual(room.game.sides.length, 4, 'chacun pour soi : un camp par joueur');
  console.log(`✔ salons : équipes Lions/Baobabs + bot, ${g.history.length} questions, ${g.scores.A}–${g.scores.B}, chacun pour soi`);
}

// entraînement seul et contre le système
{
  const practice = Rooms.newSoloRoom('S1', { id: 'local', name: 'Ibou', avatar: '😎' }, 0, 3, { practice: true, qLevel: 4, theme: 'ps' });
  Rooms.startGame(practice, 0);
  assert.strictEqual(practice.game.sides.length, 1);
  assert.ok(practice.game.plan.filter((s) => s.q).every((s) => s.q.t === 'ps'), 'entraînement : thème imposé');
  const vs = Rooms.newSoloRoom('S2', { id: 'local', name: 'Ibou', avatar: '😎' }, 0, 9, {});
  assert.strictEqual(vs.players.filter((p) => p.isBot).length, 3, 'niveau 9 : trois bots');
  Rooms.startGame(vs, 0);
  assert.strictEqual(vs.game.opts.level, 5, 'niveau 9 : questions de niveau 5');
  const copy = Rooms.parse(JSON.parse(JSON.stringify(vs)));
  assert.strictEqual(typeof copy.game.tick, 'function', 'salon rechargé depuis le stockage');
  console.log('✔ solo : entraînement par thème et niveau, système à 3 bots au niveau 9');
}

console.log('✔ genie tests OK');
