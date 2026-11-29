/**
 * Génie en herbe — moteur de partie (fichier partagé navigateur + serveur).
 *
 * Des « camps » s'affrontent : deux équipes, chacun pour soi, un joueur contre l'équipe du système, ou un joueur seul.
 * Une partie enchaîne plusieurs manches :
 *  1. Échauffement        — tout le monde répond en même temps (QCM).
 *  2. Questions d'équipe   — chaque camp choisit un thème ; on se concerte (micro privé) puis on écrit la réponse.
 *                            Mauvaise réponse : la question rebondit chez les adversaires.
 *  3. Cartes & drapeaux    — questions sur image.
 *  4. Sprint               — le premier camp qui trouve marque ; une erreur coûte 5 points.
 *  5. Finale               — chaque camp mise une partie de ses points sur une dernière question écrite.
 *  (+ question de départage en cas d'égalité)
 * Une réponse écrite rapporte le double d'un QCM ; on peut demander les 4 propositions (points d'un QCM).
 * Aucun minuteur : tick(now) fait avancer la partie (bots, temps écoulé), comme les autres jeux de OneFOO.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../core/rooms-core.js'));
  else root.GenieEngine = factory(root.RoomsCore);
})(typeof self !== 'undefined' ? self : this, function (Core) {
  'use strict';
  const { GameError } = Core;

  const THEMES = [
    { id: 'sn', name: 'Sénégal', icon: '🇸🇳' },
    { id: 'af', name: 'Afrique', icon: '🌍' },
    { id: 'hi', name: 'Histoire', icon: '📜' },
    { id: 'ge', name: 'Géographie', icon: '🗺️' },
    { id: 'sc', name: 'Sciences & nature', icon: '🔬' },
    { id: 'sp', name: 'Sport', icon: '⚽' },
    { id: 're', name: 'Religions', icon: '🙏' },
    { id: 'po', name: 'Politique & institutions', icon: '🏛️' },
    { id: 'li', name: 'Lettres & langue', icon: '📚' },
    { id: 'ar', name: 'Arts, musique & cinéma', icon: '🎭' },
    { id: 'te', name: 'Technologie & inventions', icon: '💻' },
    { id: 'ma', name: 'Maths & logique', icon: '➗' },
    { id: 'ps', name: 'Psychotechnique', icon: '🧩' },
  ];
  const THEME = Object.fromEntries(THEMES.map((t) => [t.id, t]));
  const TEAM_STYLE = {
    A: { name: 'Les Lions', icon: '🦁', color: '#f59e0b' },
    B: { name: 'Les Baobabs', icon: '🌳', color: '#22c55e' },
  };
  const SOLO_COLORS = ['#f59e0b', '#22c55e', '#38bdf8', '#f472b6', '#a78bfa', '#2dd4bf', '#f87171', '#facc15'];

  const ROUNDS = {
    warmup: { title: 'Échauffement', icon: '🔥', sub: 'Tout le monde répond en même temps.', base: 10, mode: 'qcm', ms: [20000, 30000] },
    team: { title: 'Questions d’équipe', icon: '🎯', sub: 'Choisissez un thème. Concertez-vous, puis écrivez la réponse.', base: 10, mode: 'ecrit', ms: [25000, 40000] },
    rebound: { title: 'Rebond', icon: '↪️', sub: '', base: 10, mode: 'qcm', ms: [15000, 22000] },
    image: { title: 'Cartes & drapeaux', icon: '🗺️', sub: 'Que montre l’image ?', base: 10, mode: 'qcm', ms: [20000, 28000] },
    sprint: { title: 'Sprint', icon: '⚡', sub: 'Le premier qui trouve marque. Une erreur : −5 points.', base: 15, mode: 'qcm', ms: [15000, 22000] },
    final: { title: 'La finale', icon: '👑', sub: 'Misez vos points sur la dernière question.', base: 0, mode: 'ecrit', ms: [35000, 45000] },
    tiebreak: { title: 'Départage', icon: '⚖️', sub: 'Égalité ! Le premier qui trouve gagne.', base: 5, mode: 'qcm', ms: [15000, 22000] },
  };
  const INTRO_MS = 3200;
  const PICK_MS = 15000;
  const BET_MS = 20000;
  const REVEAL_MS = 4200;
  const PARTIAL_MS = 2600;
  const SPRINT_PENALTY = 5;
  const FINAL_WRITTEN_BONUS = 10;
  const FAST_BONUS = 3;

  // ------------------------------------------------------------------ réponses écrites
  const NUM_WORDS = {
    zero: '0', un: '1', une: '1', deux: '2', trois: '3', quatre: '4', cinq: '5', six: '6', sept: '7', huit: '8', neuf: '9', dix: '10',
    onze: '11', douze: '12', treize: '13', quatorze: '14', quinze: '15', seize: '16', vingt: '20', trente: '30', quarante: '40',
    cinquante: '50', soixante: '60', cent: '100', mille: '1000',
  };
  const STOP = new Set(['le', 'la', 'les', 'l', 'un', 'une', 'des', 'du', 'de', 'd', 'au', 'aux', 'en', 'a', 'the', 'el', 'al']);

  /** Texte comparable : minuscules, sans accents ni ponctuation, sans article initial, nombres en chiffres. */
  function normalize(s) {
    let t = String(s == null ? '' : s)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/œ/g, 'oe')
      .replace(/æ/g, 'ae')
      .replace(/ß/g, 'ss');
    for (let i = 0; i < 3; i++) t = t.replace(/(\d)[\s  .](\d{3})(?!\d)/g, '$1$2'); // 1 000 -> 1000
    t = t
      .replace(/(\d),(\d)/g, '$1.$2')
      .replace(/[^a-z0-9.]+/g, ' ')
      .replace(/\.(?!\d)|(?<!\d)\./g, ' ');
    const words = t.split(' ').filter(Boolean).map((w) => NUM_WORDS[w] || w);
    while (words.length > 1 && STOP.has(words[0])) words.shift();
    return words.join(' ');
  }

  function levenshtein(a, b) {
    if (a === b) return 0;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }

  /** Deux mots « presque » identiques : mots courts exacts, une faute permise jusqu'à 8 lettres, deux au-delà. */
  function closeWord(a, b) {
    if (a === b) return true;
    if (/\d/.test(a) || /\d/.test(b)) return false;
    // préfixe en plus (invertébré / vertébré, inhumain / humain) : ce n'est pas une faute de frappe
    if (Math.abs(a.length - b.length) >= 2 && (a.endsWith(b) || b.endsWith(a))) return false;
    // chiffres romains (XVIIe, Louis XIV…) : exacts
    if (/^[ivxlcdm]+(e|er|eme|ieme)?$/.test(a) || /^[ivxlcdm]+(e|er|eme|ieme)?$/.test(b)) return false;
    if (a[0] !== b[0]) return false; // une faute de frappe touche rarement la première lettre
    const L = Math.max(a.length, b.length);
    const tol = L <= 4 ? 0 : L <= 9 ? 1 : 2;
    return tol > 0 && Math.abs(a.length - b.length) <= tol && levenshtein(a, b) <= tol;
  }

  /** La réponse écrite correspond-elle à l'une des réponses acceptées ? (petites fautes de frappe tolérées, mot par mot) */
  function matchAnswer(typed, accepted) {
    const t = normalize(typed);
    if (!t) return false;
    const tc = t.replace(/ /g, '');
    const tw = t.split(' ');
    for (const a of accepted) {
      const n = normalize(a);
      if (!n) continue;
      const nc = n.replace(/ /g, '');
      if (t === n || tc === nc) return true;
      if (/\d/.test(nc)) continue; // nombres et dates : exacts
      const nw = n.split(' ');
      if (tw.length === nw.length && tw.every((w, i) => closeWord(w, nw[i]))) return true;
      // mots collés ou séparés autrement (« Niokolokoba ») : une seule faute permise
      if (tw.length !== nw.length && nc.length >= 8 && Math.abs(tc.length - nc.length) <= 1 && levenshtein(tc, nc) <= 1) return true;
    }
    return false;
  }
  const cleanText = (s) =>
    String(s == null ? '' : s)
      .replace(/[\u0000-\u001f\u007f<>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 60);

  // ------------------------------------------------------------------ outils
  function shuffle(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const pickOne = (arr, rng) => arr[Math.floor(rng() * arr.length)];

  /** Réglages du système : niveau des questions et force de ses bots. */
  function profile(level) {
    const lv = Core.clampLevel(level);
    return {
      level: lv,
      questionLevel: Math.min(5, Math.ceil(lv / 2)),
      bots: lv <= 3 ? 1 : lv <= 8 ? 2 : 3,
      botLevel: lv,
    };
  }
  /** Probabilité qu'un bot trouve la bonne réponse. */
  const botAccuracy = (botLevel, qLevel) => clamp(0.42 + 0.05 * botLevel - 0.07 * (qLevel - 1), 0.2, 0.93);

  function stepMode(round, answers, q) {
    if (q.c) return 'qcm'; // question à choix uniquement
    if (answers === 'qcm' || answers === 'ecrit') return answers;
    return ROUNDS[round].mode;
  }

  // ------------------------------------------------------------------ préparation de la partie
  /**
   * Tire toutes les questions de la partie à l'avance : la partie ne dépend plus de la banque ensuite.
   * bank.draw({ level, theme, image, written, n, used, recent, rng }) -> questions { i, t, l, q, a, f, m?, c? }
   */
  function buildPlan(sides, opts, bank, rng, recent) {
    const used = new Set();
    const short = opts.format === 'court';
    const written = opts.answers !== 'qcm';
    const theme = opts.theme && opts.theme !== 'all' ? opts.theme : null;
    const lvl = (prog) => opts.level || prog;
    const take = (filter, n) => {
      const qs = bank.draw(Object.assign({ theme, n, used, recent, rng }, filter));
      for (const q of qs) used.add(q.i);
      return qs;
    };
    const plan = [];
    const ids = sides.map((s) => s.id);
    const round = (name, steps) => {
      if (!steps.length) return;
      plan.push({ k: 'intro', round: name });
      plan.push(...steps);
    };
    const qs = (name, list, who) => list.map((q) => ({ k: 'q', round: name, q, sides: who || ids }));

    // 1. Échauffement
    const nWarm = short ? 4 : 6;
    round('warmup', qs('warmup', [...take({ level: lvl(1), image: false }, Math.ceil(nWarm / 2)), ...take({ level: lvl(2), image: false }, Math.floor(nWarm / 2))]));

    // 2. Questions d'équipe : chaque camp choisit un thème (ou le thème imposé)
    const picks = !short && sides.length <= 3 ? 2 : 1;
    const team = [];
    for (let j = 0; j < picks; j++) {
      for (const s of sides) {
        const level = lvl(j === 0 ? 2 : 3);
        if (theme) {
          team.push(...qs('team', take({ level, image: false, written }, 2), [s.id]));
          continue;
        }
        const options = [];
        for (const t of shuffle(THEMES, rng)) {
          if (options.length === 3) break;
          const two = bank.draw({ theme: t.id, level, image: false, written, n: 2, used, recent, rng, strict: true });
          if (two.length < 2) continue;
          two.forEach((q) => used.add(q.i));
          options.push({ theme: t.id, qs: two });
        }
        if (options.length) team.push({ k: 'pick', side: s.id, options });
      }
    }
    round('team', team);

    // 3. Cartes & drapeaux
    const nImg = short ? 3 : 4;
    const imgs = [...take({ level: lvl(2), image: true }, Math.ceil(nImg / 2)), ...take({ level: lvl(3), image: true }, Math.floor(nImg / 2))].filter((q) => q.m);
    if (imgs.length >= Math.min(2, nImg)) round('image', qs('image', imgs));

    // 4. Sprint
    const nSprint = short ? 4 : 6;
    round('sprint', qs('sprint', [...take({ level: lvl(3), image: false }, Math.ceil(nSprint / 2)), ...take({ level: lvl(4), image: false }, Math.floor(nSprint / 2))]));

    // 5. Finale (mise, puis une question)
    const finalQ = take({ level: opts.level ? Math.min(5, opts.level + 1) : 5, image: false, written }, 1);
    if (finalQ.length) round('final', [{ k: 'bet' }, ...qs('final', finalQ)]);

    const reserve = take({ level: lvl(3), image: false }, 2);
    return { plan, reserve };
  }

  // ------------------------------------------------------------------ partie
  class GenieGame {
    constructor(data) {
      Object.assign(this, data);
    }

    /**
     * @param {object} o { players:[{id,name,avatar,isBot,side}], sides:[{id,name,icon,color}],
     *                     opts:{ level (0 = progressif), theme, format, answers, botLevel }, bank, rng, recent }
     */
    static create(o) {
      const rng = o.rng || Math.random;
      const opts = Object.assign({ level: 0, theme: 'all', format: 'complet', answers: 'mixte', botLevel: 4 }, o.opts);
      const { plan, reserve } = buildPlan(o.sides, opts, o.bank, rng, o.recent || null);
      if (!plan.some((s) => s.k === 'q' || s.k === 'pick')) throw new GameError('Pas assez de questions pour ce choix. Essayez un autre thème.');
      const g = new GenieGame({
        id: Core.randomId(),
        kind: 'genie',
        status: 'playing',
        players: o.players.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, isBot: !!p.isBot, side: p.side })),
        sides: o.sides.map((s) => ({ id: s.id, name: s.name, icon: s.icon, color: s.color })),
        scores: Object.fromEntries(o.sides.map((s) => [s.id, 0])),
        good: Object.fromEntries(o.sides.map((s) => [s.id, 0])),
        asked: Object.fromEntries(o.sides.map((s) => [s.id, 0])),
        opts,
        plan,
        reserve,
        si: -1,
        cur: null,
        bets: {},
        history: [],
        events: [],
        evSeq: 0,
        tiebreaks: 0,
        winnerSide: null,
        drawSides: [],
        isDraw: false,
        winnerId: null,
        ranking: null,
      });
      g.event('start', {});
      return g;
    }
    static fromJSON(d) {
      return new GenieGame(typeof d === 'string' ? JSON.parse(d) : d);
    }

    player(id) {
      return this.players.find((p) => p.id === id) || null;
    }
    side(id) {
      return this.sides.find((s) => s.id === id) || null;
    }
    checkEnd() {} // compatibilité avec le socle des salons
    usedIds() {
      const ids = [];
      for (const s of this.plan) {
        if (s.q) ids.push(s.q.i);
        if (s.options) for (const o of s.options) for (const q of o.qs) ids.push(q.i);
      }
      return ids;
    }
    event(type, data) {
      this.events.push(Object.assign({ seq: ++this.evSeq, type }, data));
      if (this.events.length > 30) this.events.shift();
    }

    // ---------------------------------------------------------------- le temps qui passe
    /** @returns {boolean} la partie a changé */
    tick(now, rng = Math.random) {
      if (this.status !== 'playing') return false;
      let changed = false;
      for (let guard = 0; guard < 40; guard++) {
        if (!this.cur) {
          changed = true;
          if (!this.enterNext(now, rng)) break;
          continue;
        }
        const c = this.cur;
        if (c.k === 'intro') {
          if (now < c.until) break;
          this.cur = null;
          continue;
        }
        if (c.k === 'pick') {
          if (c.botAt && now >= c.botAt) {
            this.applyPick(c, pickOne(c.options, rng).theme, now, rng);
            changed = true;
            continue;
          }
          if (now >= c.deadline) {
            this.applyPick(c, pickOne(c.options, rng).theme, now, rng, true);
            changed = true;
            continue;
          }
          break;
        }
        if (c.k === 'bet') {
          for (const [sid, plan] of Object.entries(c.bots)) {
            if (c.placed[sid] == null && now >= plan.at) {
              c.placed[sid] = plan.amount;
              changed = true;
            }
          }
          if (this.sides.every((s) => c.placed[s.id] != null) || now >= c.deadline) {
            for (const s of this.sides) this.bets[s.id] = c.placed[s.id] != null ? c.placed[s.id] : 0;
            this.cur = null;
            changed = true;
            continue;
          }
          break;
        }
        // question
        if (c.stage === 'reveal') {
          if (now < c.until) break;
          this.cur = null;
          continue;
        }
        for (const [sid, plan] of Object.entries(c.plans)) {
          if (!c.resp[sid] && now >= plan.at && c.stage === 'run') {
            this.record(c, sid, { by: plan.by, ok: plan.ok, given: plan.given, choice: plan.choice, written: plan.written, at: now }, now);
            changed = true;
          }
        }
        if (c.stage === 'run' && now >= c.deadline) {
          this.finishQuestion(now);
          changed = true;
        }
        if (c.stage === 'run') break;
      }
      return changed;
    }

    enterNext(now, rng) {
      this.si++;
      if (this.si >= this.plan.length) {
        if (!this.addTiebreak()) {
          this.finish(now);
          return false;
        }
      }
      const st = this.plan[this.si];
      const prof = { botLevel: this.opts.botLevel || 4 };
      if (st.k === 'intro') {
        this.cur = { k: 'intro', round: st.round, until: now + INTRO_MS };
        this.event('round', { round: st.round });
        return true;
      }
      if (st.k === 'pick') {
        const members = this.players.filter((p) => p.side === st.side);
        const allBots = members.length && members.every((p) => p.isBot);
        this.cur = { k: 'pick', side: st.side, options: st.options.map((o) => ({ theme: o.theme })), deadline: now + PICK_MS, botAt: allBots ? now + 1800 + rng() * 2200 : null };
        return true;
      }
      if (st.k === 'bet') {
        const bots = {};
        const sorted = this.sides.map((s) => this.scores[s.id]).sort((a, b) => b - a);
        for (const s of this.sides) {
          const members = this.players.filter((p) => p.side === s.id);
          if (!members.length || !members.every((p) => p.isBot)) continue;
          const max = Math.max(0, this.scores[s.id]);
          const leading = this.scores[s.id] >= sorted[0];
          const share = leading ? pickOne([0.25, 0.25, 0.5], rng) : pickOne([0.5, 1, 1], rng);
          bots[s.id] = { at: now + 2000 + rng() * 4000, amount: Math.round(max * share) };
        }
        this.cur = { k: 'bet', deadline: now + BET_MS, placed: {}, bots };
        return true;
      }
      // question
      const q = st.q;
      const choices = shuffle([q.a[0], ...q.f], rng);
      const mode = {};
      for (const sid of st.sides) mode[sid] = stepMode(st.round, this.opts.answers, q);
      const anyWritten = Object.values(mode).includes('ecrit');
      const read = Math.min(5000, 800 + q.q.length * 35);
      const dur = ROUNDS[st.round].ms[anyWritten ? 1 : 0] + read;
      const c = {
        k: 'q',
        round: st.round,
        si: this.si,
        q,
        sides: st.sides.slice(),
        mode,
        props: {},
        choices,
        ok: choices.indexOf(q.a[0]),
        t0: now,
        deadline: now + dur,
        dur,
        resp: {},
        plans: {},
        stage: 'run',
        results: null,
        partial: false,
        theme: st.theme || null,
      };
      // le système (et les bots d'une équipe) préparent leur réponse
      for (const sid of c.sides) {
        const members = this.players.filter((p) => p.side === sid);
        const bots = members.filter((p) => p.isBot);
        if (!bots.length) continue;
        const hasHuman = members.some((p) => !p.isBot);
        const L = prof.botLevel;
        const ok = rng() < botAccuracy(L, q.l);
        const fast = c.round === 'sprint' || c.round === 'tiebreak';
        const writtenQ = mode[sid] === 'ecrit';
        let delay = fast ? 1800 + rng() * Math.max(1500, 6000 - L * 300) : writtenQ ? 5000 + rng() * Math.max(3000, 12000 - L * 400) : 2500 + rng() * Math.max(2000, 7000 - L * 300);
        delay += read * 0.6;
        if (hasHuman) delay = Math.max(delay, dur * 0.8); // dans une équipe mixte, l'IA n'aide qu'en dernier recours
        delay = Math.min(delay, dur - 600);
        const wrongIdx = choices.map((_, i) => i).filter((i) => i !== c.ok);
        const choice = ok ? c.ok : pickOne(wrongIdx, rng);
        c.plans[sid] = { at: now + delay, by: pickOne(bots, rng).id, ok, choice, given: choices[choice], written: writtenQ };
      }
      this.cur = c;
      for (const sid of c.sides) this.asked[sid] = (this.asked[sid] || 0) + (c.round === 'rebound' ? 0 : 1);
      return true;
    }

    applyPick(c, themeId, now, rng, timeout = false) {
      const st = this.plan[this.si];
      const opt = st.options.find((o) => o.theme === themeId) || st.options[0];
      const steps = opt.qs.map((q) => ({ k: 'q', round: 'team', q, sides: [st.side], theme: opt.theme }));
      this.plan.splice(this.si + 1, 0, ...steps);
      st.chosen = opt.theme;
      this.event('pick', { side: st.side, theme: opt.theme, timeout });
      this.cur = null;
    }

    // ---------------------------------------------------------------- réponses
    /** Un joueur répond pour son camp : { choice } (QCM) ou { text } (réponse écrite). */
    answer(pid, data, now) {
      const c = this.cur;
      const p = this.player(pid);
      if (!p) throw new GameError('Vous ne participez pas à cette partie.');
      if (!c || c.k !== 'q' || c.stage !== 'run') throw new GameError('Pas de question en cours.');
      const sid = p.side;
      if (!c.sides.includes(sid)) throw new GameError('Ce n’est pas à votre équipe de répondre.');
      if (c.resp[sid]) throw new GameError('Votre équipe a déjà répondu.');
      const mode = c.props[sid] ? 'qcm' : c.mode[sid];
      let r;
      if (mode === 'qcm') {
        const i = Number(data && data.choice);
        if (!Number.isInteger(i) || i < 0 || i >= c.choices.length) throw new GameError('Choisissez une réponse.');
        r = { ok: i === c.ok, given: c.choices[i], choice: i, written: false };
      } else {
        const text = cleanText(data && data.text);
        if (!text) throw new GameError('Écrivez votre réponse.');
        const ok = matchAnswer(text, c.q.a);
        r = { ok, given: text, choice: null, written: true };
      }
      this.record(c, sid, Object.assign({ by: pid, at: now }, r), now);
    }

    /** Le camp demande les 4 propositions (la réponse rapportera les points d'un QCM). */
    askChoices(pid) {
      const c = this.cur;
      const p = this.player(pid);
      if (!p || !c || c.k !== 'q' || c.stage !== 'run') throw new GameError('Pas de question en cours.');
      if (!c.sides.includes(p.side) || c.resp[p.side]) throw new GameError('Votre équipe ne peut plus répondre.');
      if (c.mode[p.side] !== 'ecrit') return;
      c.props[p.side] = pid;
    }

    pickTheme(pid, themeId, now, rng = Math.random) {
      const c = this.cur;
      const p = this.player(pid);
      if (!p || !c || c.k !== 'pick') throw new GameError('Pas de thème à choisir.');
      if (p.side !== c.side) throw new GameError('C’est à l’autre équipe de choisir.');
      if (!c.options.some((o) => o.theme === themeId)) throw new GameError('Thème inconnu.');
      this.applyPick(c, themeId, now, rng);
    }

    placeBet(pid, amount) {
      const c = this.cur;
      const p = this.player(pid);
      if (!p || !c || c.k !== 'bet') throw new GameError('Pas de mise en cours.');
      if (c.placed[p.side] != null) throw new GameError('Votre équipe a déjà misé.');
      const max = Math.max(0, this.scores[p.side]);
      const n = Math.round(Number(amount));
      if (!Number.isFinite(n) || n < 0) throw new GameError('Mise invalide.');
      c.placed[p.side] = Math.min(n, max);
    }

    record(c, sid, r, now) {
      c.resp[sid] = r;
      const fast = c.round === 'sprint' || c.round === 'tiebreak';
      if (fast) {
        if (!r.ok && c.round === 'sprint') this.scores[sid] -= SPRINT_PENALTY; // l'erreur se paie tout de suite
        if (r.ok || c.sides.every((s) => c.resp[s])) this.finishQuestion(now);
        return;
      }
      if (c.sides.every((s) => c.resp[s])) this.finishQuestion(now);
    }

    finishQuestion(now) {
      const c = this.cur;
      const R = ROUNDS[c.round];
      const results = {};
      const okSides = c.sides.filter((s) => c.resp[s] && c.resp[s].ok);
      const fastest = okSides.slice().sort((a, b) => c.resp[a].at - c.resp[b].at)[0];
      for (const sid of c.sides) {
        const a = c.resp[sid] || null;
        const written = !!(a && a.written);
        let pts = 0;
        if (c.round === 'final') {
          const bet = this.bets[sid] || 0;
          pts = a && a.ok ? bet + (written ? FINAL_WRITTEN_BONUS : 0) : -bet;
          this.scores[sid] += pts;
        } else if (c.round === 'sprint' || c.round === 'tiebreak') {
          if (a && a.ok) {
            pts = R.base * (written ? 2 : 1);
            this.scores[sid] += pts;
          } else if (a && c.round === 'sprint') pts = -SPRINT_PENALTY; // déjà retiré
        } else if (a && a.ok) {
          pts = R.base * (written ? 2 : 1);
          if ((c.round === 'warmup' || c.round === 'image') && c.sides.length > 1 && sid === fastest) pts += FAST_BONUS;
          this.scores[sid] += pts;
        }
        if (a && a.ok) this.good[sid] = (this.good[sid] || 0) + 1;
        results[sid] = { ok: a ? a.ok : null, given: a ? a.given : null, by: a ? a.by : null, pts, written, props: !!c.props[sid], fast: sid === fastest && pts > R.base * (written ? 2 : 1) };
      }
      // Équipe qui se trompe : la question rebondit chez les autres (sans révéler la réponse)
      const others = this.sides.map((s) => s.id).filter((s) => !c.sides.includes(s));
      const partial = c.round === 'team' && !okSides.length && others.length > 0;
      if (partial) this.plan.splice(this.si + 1, 0, { k: 'q', round: 'rebound', q: c.q, sides: others, theme: c.theme });
      c.stage = 'reveal';
      c.until = now + (partial ? PARTIAL_MS : REVEAL_MS);
      c.partial = partial;
      c.results = results;
      if (!partial) {
        const chain = c.round === 'rebound' ? this.history.pop() : null;
        const res = Object.assign({}, chain ? chain.res : {});
        for (const [sid, r] of Object.entries(results)) res[sid] = r.ok;
        this.history.push({ round: chain ? chain.round : c.round, q: c.q.q, answer: c.q.a[0], theme: c.q.t, img: c.q.m || null, res });
      } else this.history.push({ round: c.round, q: c.q.q, answer: c.q.a[0], theme: c.q.t, img: c.q.m || null, res: Object.fromEntries(Object.entries(results).map(([s, r]) => [s, r.ok])) });
      for (const [sid, r] of Object.entries(results)) {
        this.event(r.ok ? 'correct' : r.ok === false ? 'wrong' : 'silent', { side: sid, round: c.round, by: r.by, pts: r.pts, partial });
      }
    }

    addTiebreak() {
      if (this.sides.length < 2 || this.tiebreaks >= 2 || !this.reserve.length) return false;
      const top = Math.max(...this.sides.map((s) => this.scores[s.id]));
      const tied = this.sides.filter((s) => this.scores[s.id] === top).map((s) => s.id);
      if (tied.length < 2) return false;
      this.tiebreaks++;
      this.plan.push({ k: 'intro', round: 'tiebreak' }, { k: 'q', round: 'tiebreak', q: this.reserve.shift(), sides: tied });
      return true;
    }

    finish(now) {
      this.status = 'ended';
      this.cur = null;
      this.endedAt = now;
      const ranked = this.sides.slice().sort((a, b) => this.scores[b.id] - this.scores[a.id]);
      this.ranking = ranked.map((s) => s.id);
      if (this.sides.length > 1) {
        const top = this.scores[ranked[0].id];
        const tied = ranked.filter((s) => this.scores[s.id] === top).map((s) => s.id);
        if (tied.length > 1) {
          this.isDraw = true;
          this.drawSides = tied;
        } else this.winnerSide = ranked[0].id;
      }
      const winners = this.players.filter((p) => p.side === this.winnerSide);
      this.winnerId = winners.length === 1 ? winners[0].id : null;
      this.event(this.isDraw ? 'draw' : 'end', { side: this.winnerSide });
    }

    /** Résultat d'un joueur : 'win' | 'loss' | 'draw' | 'solo' (entraînement sans adversaire). */
    outcomeFor(pid) {
      const p = this.player(pid);
      if (!p || this.status !== 'ended') return null;
      if (this.sides.length === 1) return 'solo';
      if (this.winnerSide === p.side) return 'win';
      return this.drawSides.includes(p.side) ? 'draw' : 'loss';
    }
    opponentsFor(pid) {
      const p = this.player(pid);
      return p ? this.sides.filter((s) => s.id !== p.side).length : 0;
    }
    /** Pendant une question (et le choix du thème, la mise), chaque camp n'entend que ses membres. */
    privateAudio() {
      const c = this.cur;
      if (this.status !== 'playing' || this.sides.length < 2 || !c) return false;
      return c.k === 'pick' || c.k === 'bet' || (c.k === 'q' && c.stage === 'run');
    }

    // ---------------------------------------------------------------- vue envoyée à un joueur
    viewFor(pid) {
      const me = this.player(pid);
      const mySide = me ? me.side : null;
      const c = this.cur;
      const sides = this.sides.map((s) => ({
        id: s.id,
        name: s.name,
        icon: s.icon,
        color: s.color,
        score: this.scores[s.id],
        good: this.good[s.id] || 0,
        asked: this.asked[s.id] || 0,
        members: this.players.filter((p) => p.side === s.id).map((p) => p.id),
        mine: s.id === mySide,
      }));
      const v = {
        id: this.id,
        kind: 'genie',
        status: this.status,
        opts: { level: this.opts.level, theme: this.opts.theme, format: this.opts.format, answers: this.opts.answers },
        players: this.players.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, isBot: p.isBot, side: p.side })),
        sides,
        mySide,
        stage: null,
        round: null,
        deadline: null,
        dur: null,
        privateAudio: this.privateAudio(),
        progress: { step: Math.max(0, this.si), total: this.plan.length },
        events: this.events.slice(-12),
        winnerId: this.winnerId,
        isDraw: this.isDraw,
        turnSeq: this.si,
      };
      if (this.status === 'ended') {
        Object.assign(v, { stage: 'ended', ranking: this.ranking, winnerSide: this.winnerSide, drawSides: this.drawSides, history: this.history });
        return v;
      }
      if (!c) return v;
      if (c.k === 'intro') {
        const R = ROUNDS[c.round];
        Object.assign(v, { stage: 'intro', round: c.round, deadline: c.until, dur: INTRO_MS, intro: { round: c.round, title: R.title, icon: R.icon, sub: R.sub } });
        return v;
      }
      if (c.k === 'pick') {
        Object.assign(v, { stage: 'pick', round: 'team', deadline: c.deadline, dur: PICK_MS, pick: { side: c.side, mine: c.side === mySide, options: c.options.map((o) => o.theme) } });
        return v;
      }
      if (c.k === 'bet') {
        const placed = Object.fromEntries(this.sides.map((s) => [s.id, c.placed[s.id] != null]));
        Object.assign(v, { stage: 'bet', round: 'final', deadline: c.deadline, dur: BET_MS, bet: { max: mySide ? Math.max(0, this.scores[mySide]) : 0, mine: mySide && c.placed[mySide] != null ? c.placed[mySide] : null, placed } });
        return v;
      }
      // question
      const myTurn = !!mySide && c.sides.includes(mySide);
      const sideMode = (sid) => (c.props[sid] ? 'qcm' : c.mode[sid]);
      const myMode = myTurn ? sideMode(mySide) : c.sides.some((s) => sideMode(s) === 'qcm') ? 'qcm' : 'ecrit';
      const reveal = c.stage === 'reveal';
      const counted = this.plan.filter((s) => s.k === 'q' && s.round === c.round);
      const n = counted.indexOf(this.plan[c.si]) + 1;
      const R = ROUNDS[c.round];
      v.stage = reveal ? 'reveal' : 'question';
      v.round = c.round;
      v.deadline = c.deadline;
      v.dur = c.dur;
      v.question = {
        key: `${this.id}:${c.si}`,
        round: c.round,
        n,
        of: counted.length,
        text: c.q.q,
        theme: c.q.t,
        level: c.q.l,
        img: c.q.m || null,
        sides: c.sides,
        myTurn,
        mode: myMode,
        choices: myMode === 'qcm' || (reveal && !c.partial) ? c.choices : null,
        canAsk: myTurn && !reveal && !c.resp[mySide] && c.mode[mySide] === 'ecrit' && !c.props[mySide],
        canAnswer: myTurn && !reveal && !c.resp[mySide],
        points: c.round === 'final' ? null : R.base,
        bet: c.round === 'final' && mySide ? this.bets[mySide] || 0 : null,
        asked: c.props[mySide] || null,
      };
      const mine = mySide && c.resp[mySide];
      v.answers = {
        mine: mine ? { by: mine.by, given: mine.given, choice: mine.choice } : null,
        done: Object.fromEntries(c.sides.map((s) => [s, !!c.resp[s]])),
        // au sprint, une erreur se voit tout de suite (comme un buzzer)
        wrong: c.round === 'sprint' || c.round === 'tiebreak' ? c.sides.filter((s) => c.resp[s] && !c.resp[s].ok) : [],
      };
      if (reveal) {
        v.deadline = c.until;
        v.dur = c.partial ? PARTIAL_MS : REVEAL_MS;
        v.reveal = { partial: c.partial, answer: c.partial ? null : c.q.a[0], ok: c.partial ? null : c.ok, results: c.results };
      }
      return v;
    }
  }

  return {
    THEMES,
    THEME,
    TEAM_STYLE,
    SOLO_COLORS,
    ROUNDS,
    GenieGame,
    profile,
    botAccuracy,
    normalize,
    matchAnswer,
    levenshtein,
    cleanText,
    shuffle,
  };
});
