/* Génie en herbe — affichage (module enregistré auprès de l'application OneFOO : window.OneFOOGenie). */
(function () {
  'use strict';
  const E = window.GenieEngine;
  const THEME = E.THEME;
  const ROUND = E.ROUNDS;
  const LEVELS = [
    { value: 0, label: 'Progressif', sub: '1 → 5' },
    { value: 1, label: '1', sub: 'facile' },
    { value: 2, label: '2' },
    { value: 3, label: '3' },
    { value: 4, label: '4' },
    { value: 5, label: '5', sub: 'expert' },
  ];
  const stars = (l) => '★'.repeat(l) + '☆'.repeat(5 - l);
  const themeLabel = (id) => (THEME[id] ? `${THEME[id].icon} ${THEME[id].name}` : '🧠 Culture générale');

  // ---------------------------------------------------------------- cartes (chargées à la demande)
  let maps = null;
  let mapsP = null;
  function loadMaps() {
    if (!mapsP) {
      mapsP = fetch('/data/genie/cartes.json')
        .then((r) => r.json())
        .then((d) => (maps = d))
        .catch(() => {
          mapsP = null;
        });
    }
    return mapsP;
  }

  function mapSVG(m, hlKey, extra = '', gm = '') {
    let paths = '';
    let hl = '';
    let ring = '';
    for (const [k, v] of Object.entries(m.c)) {
      if (k === hlKey) {
        hl = `<path class="hl" d="${v.d}"/>`;
        if (v.s < 16 || v.a < 80) ring = `<circle class="ring" cx="${v.x}" cy="${v.y}" r="${Math.max(11, v.s)}"/>`;
      } else paths += `<path d="${v.d}"/>`;
    }
    return `<svg class="gn-map" viewBox="0 0 ${m.w} ${m.h}" role="img" aria-label="Carte"><path class="ctx" d="${m.ctx}"/>${gm ? `<path class="gm" d="${gm}"/>` : ''}${paths}${hl}${ring}${extra}</svg>`;
  }

  /** Image d'une question : drapeau (emoji), pays ou région en surbrillance, ou ville marquée d'un point. */
  function imageEl(ctx, img, onReady) {
    const box = ctx.h('div', { class: 'gn-img' });
    const [kind, a, b] = String(img).split(':');
    if (kind === 'drapeau') {
      box.append(ctx.h('div', { class: 'gn-flag', text: ctx.flag(a) }));
      return box;
    }
    const draw = () => {
      if (!maps) return false;
      if (kind === 'carte' && maps[a]) box.innerHTML = mapSVG(maps[a], b, '', a === 'sn' ? maps.sn.gm : '');
      else if (kind === 'ville' && maps.sn.villes[a]) {
        const [x, y] = maps.sn.villes[a];
        box.innerHTML = mapSVG(maps.sn, null, `<circle class="dot-ring" cx="${x}" cy="${y}" r="16"/><circle class="dot" cx="${x}" cy="${y}" r="7"/>`, maps.sn.gm);
      }
      box.classList.toggle('wide', a === 'monde');
      return true;
    };
    if (!draw()) {
      box.append(ctx.h('div', { class: 'gn-loading', text: 'Chargement de la carte…' }));
      loadMaps().then(() => {
        draw();
        if (onReady) onReady();
      });
    }
    return box;
  }

  // ---------------------------------------------------------------- outils
  const sideOf = (g, id) => g.sides.find((s) => s.id === id) || null;
  const nameList = (g, ids) => ids.map((id) => (sideOf(g, id) || {}).name).filter(Boolean).join(', ');
  const playerName = (g, id, me) => (id === me ? 'vous' : ((g.players.find((p) => p.id === id) || {}).name || ''));
  const pointsText = (q) => {
    if (q.round === 'final') return q.bet != null ? `Mise : ${q.bet} pt${q.bet > 1 ? 's' : ''}` : '';
    if (q.round === 'sprint') return `${q.mode === 'ecrit' ? q.points * 2 : q.points} pts · erreur −5`;
    if (q.mode === 'ecrit') return `✍️ ${q.points * 2} pts · avec propositions ${q.points}`;
    return `${q.points} pts`;
  };

  const UI = {
    name: 'Génie en herbe',
    invite: 'Viens jouer au Génie en herbe avec moi sur OneFOO 🧠 Équipe contre équipe, micro privé pour se concerter !',
    rules: [
      '<b>But :</b> marquer le plus de points en répondant aux questions. 4 000 questions, 5 niveaux, 13 thèmes (dont plus de 450 sur le Sénégal et 300 sur l’Afrique), avec des cartes et des drapeaux.',
      '<b>Les questions</b> s’affichent et sont lues à voix haute (🔊 pour couper). La bonne réponse s’affiche par écrit.',
      '<b>Manche 1 — Échauffement :</b> tout le monde répond en même temps (4 propositions). 10 points, +3 pour l’équipe la plus rapide.',
      '<b>Manche 2 — Questions d’équipe :</b> chaque équipe choisit un thème. Concertez-vous au micro (l’autre équipe ne vous entend pas), puis <b>écrivez</b> la réponse : 20 points. Vous pouvez demander les 4 propositions (10 points). Mauvaise réponse : la question <b>rebondit</b> chez l’adversaire.',
      '<b>Manche 3 — Cartes & drapeaux :</b> reconnaissez le pays, la région ou la ville.',
      '<b>Manche 4 — Sprint :</b> la première équipe qui trouve marque 15 points. Une erreur coûte 5 points.',
      '<b>Finale :</b> chaque équipe mise une partie de ses points sur une dernière question écrite. Gagné : la mise (+10 si réponse écrite). Perdu : la mise est retirée.',
      '<b>Égalité :</b> question de départage, le premier qui trouve gagne.',
      '<b>Réponses écrites :</b> les accents, majuscules et petites fautes de frappe sont tolérés (« Sengor » est accepté pour Senghor).',
      '<b>Micro :</b> pendant une question, le choix du thème et la mise, chaque équipe n’entend que ses membres. Entre les questions, tout le monde s’entend.',
      '<b>Contre le système :</b> à chaque victoire, il monte d’un niveau, avec des questions plus dures et une équipe plus forte. <b>Entraînement :</b> seul, au niveau et sur le thème de votre choix.',
    ],
    challenge(lv) {
      const p = E.profile(lv);
      return `questions de niveau ${p.questionLevel}/5, ${p.bots} adversaire${p.bots > 1 ? 's' : ''}`;
    },
    levelUpExtra(prev, lv) {
      const a = E.profile(prev);
      const b = E.profile(lv);
      if (b.questionLevel > a.questionLevel) return ` Les questions passent au niveau ${b.questionLevel} !`;
      if (b.bots > a.bots) return ' Un adversaire de plus dans son équipe !';
      return ' Son équipe sera plus rapide…';
    },
    preload: loadMaps,

    // ---------------------------------------------------------------- accueil du jeu (hub)
    hub(ctx, el, sysLevel) {
      const prefs = ctx.prefs();
      const theme = THEME[prefs.theme] ? prefs.theme : 'all';
      const lvl = Number(prefs.level) || 1;
      const sel = ctx.h(
        'select',
        { class: 'select', 'aria-label': 'Thème', onchange: (e) => ctx.savePrefs({ theme: e.target.value }) },
        ctx.h('option', { value: 'all', text: '🧠 Culture générale (tous les thèmes)' }),
        ...E.THEMES.map((t) => ctx.h('option', { value: t.id, text: `${t.icon} ${t.name}` }))
      );
      sel.value = theme;
      const seg = ctx.h(
        'div',
        { class: 'seg many' },
        ...[1, 2, 3, 4, 5].map((n) =>
          ctx.h('button', { class: n === lvl ? 'sel' : '', onclick: () => (ctx.savePrefs({ level: n }), UI.hub(ctx, el, sysLevel)) }, String(n), ctx.h('small', { text: stars(n).slice(0, n) }))
        )
      );
      el.replaceChildren(
        ctx.h('label', { class: 'gn-lab', text: 'Thème des questions' }),
        sel,
        ctx.h('div', { class: 'gn-lab', text: '🎯 Entraînement seul : choisissez le niveau' }),
        seg,
        ctx.h('button', { class: 'btn secondary big', text: `🎯 S'entraîner · niveau ${lvl}`, onclick: () => ctx.startPractice(lvl, sel.value) }),
        ctx.h('p', { class: 'hint', text: `Contre le système : ${UI.challenge(sysLevel)}. Entre amis : équipe contre équipe, avec micro privé pour se concerter.` })
      );
    },

    // ---------------------------------------------------------------- salon
    lobby(ctx, el, room, isHost) {
      const o = room.options || {};
      const opt = (key, value) => ctx.send('options', { [key]: value });
      const seg = (key, choices) =>
        ctx.h(
          'div',
          { class: 'seg' + (choices.length === 2 ? ' two' : choices.length === 5 ? ' many' : '') },
          ...choices.map((c) => ctx.h('button', { class: o[key] === c.value ? 'sel' : '', disabled: !isHost, onclick: () => opt(key, c.value) }, c.label, c.sub ? ctx.h('small', { text: c.sub }) : null))
        );
      const themeSel = ctx.h(
        'select',
        { class: 'select', disabled: !isHost, onchange: (e) => opt('theme', e.target.value) },
        ctx.h('option', { value: 'all', text: '🧠 Culture générale (tous les thèmes)' }),
        ...E.THEMES.map((t) => ctx.h('option', { value: t.id, text: `${t.icon} ${t.name}` }))
      );
      themeSel.value = o.theme || 'all';
      const opts = ctx.h(
        'div',
        { class: 'panel gn-opts' },
        ctx.h('div', { class: 'gn-lab', text: 'Mode' }),
        seg('teams', [{ value: true, label: '👥 Équipes', sub: 'Lions contre Baobabs' }, { value: false, label: '🙋 Chacun pour soi' }]),
        ctx.h('div', { class: 'gn-lab', text: 'Durée' }),
        seg('format', [{ value: 'court', label: 'Rapide', sub: '≈ 6 min' }, { value: 'complet', label: 'Complète', sub: '≈ 12 min' }]),
        ctx.h('div', { class: 'gn-lab', text: 'Niveau des questions' }),
        seg('level', LEVELS),
        ctx.h('div', { class: 'gn-lab', text: 'Thème' }),
        themeSel,
        ctx.h('div', { class: 'gn-lab', text: 'Réponses' }),
        seg('answers', [{ value: 'mixte', label: 'Écrites + QCM' }, { value: 'ecrit', label: 'Toutes écrites' }, { value: 'qcm', label: 'QCM seulement' }]),
        isHost ? null : ctx.h('p', { class: 'hint', text: 'Seul l’hôte choisit les réglages.' })
      );
      const me = ctx.me();
      const row = (p) =>
        ctx.h(
          'li',
          {},
          ctx.h('span', { class: 'pl-av', text: p.avatar }),
          ctx.h('span', { class: 'pl-name', text: p.name }),
          ctx.h(
            'span',
            { class: 'pl-tags' },
            p.id === room.hostId ? ctx.h('span', { class: 'tag host', text: '👑' }) : null,
            p.id === me ? ctx.h('span', { class: 'tag me', text: 'Vous' }) : null,
            p.isBot ? ctx.h('span', { class: 'tag', text: 'IA' }) : null,
            p.mic ? ctx.h('span', { class: 'tag mic', text: '🎙️' }) : null,
            !p.isBot && !p.connected ? ctx.h('span', { class: 'tag off', text: 'hors ligne' }) : null
          ),
          p.wins ? ctx.h('span', { class: 'pl-wins', text: `🏆 ${p.wins}` }) : null,
          isHost && p.isBot ? ctx.h('button', { class: 'pl-remove', 'aria-label': 'Retirer ' + p.name, text: '✕', onclick: () => ctx.send('removeBot', { id: p.id }) }) : null
        );
      const full = room.players.length >= room.maxPlayers;
      let people;
      if (o.teams !== false) {
        const team = (id) => {
          const st = E.TEAM_STYLE[id];
          const members = room.players.filter((p) => ((room.teams || {})[p.id] === 'B' ? 'B' : 'A') === id);
          const mine = members.some((p) => p.id === me);
          return ctx.h(
            'div',
            { class: 'gn-team' + (mine ? ' mine' : ''), style: `--tc:${st.color}` },
            ctx.h('div', { class: 'gn-team-head' }, ctx.h('b', { text: `${st.icon} ${st.name}` }), ctx.h('span', { text: `${members.length}` })),
            ctx.h('ul', { class: 'player-list' }, ...members.map(row)),
            members.length ? null : ctx.h('p', { class: 'hint', text: 'Équipe vide' }),
            ctx.h(
              'div',
              { class: 'gn-team-btns' },
              mine ? null : ctx.h('button', { class: 'btn secondary', text: 'Rejoindre', onclick: () => ctx.send('team', { side: id }) }),
              isHost ? ctx.h('button', { class: 'btn secondary', text: '＋ Bot', disabled: full, onclick: () => ctx.send('addBot', { side: id }) }) : null
            )
          );
        };
        people = ctx.h('div', { class: 'gn-teams' }, team('A'), team('B'));
      } else {
        people = ctx.h(
          'div',
          { class: 'gn-ffa' },
          ctx.h('ul', { class: 'player-list' }, ...room.players.map(row)),
          isHost ? ctx.h('button', { class: 'btn secondary', text: '＋ Ajouter un bot', disabled: full, onclick: () => ctx.send('addBot') }) : null
        );
      }
      el.replaceChildren(opts, ctx.h('h2', { class: 'section-title', text: `Joueurs (${room.players.length}/${room.maxPlayers})` }), people);
    },

    // ---------------------------------------------------------------- partie
    st: null,
    render(ctx, el, room, g) {
      let S = this.st;
      if (!S || S.gameId !== g.id || !el.contains(S.board)) {
        S = this.st = { gameId: g.id, key: null, update: null, deadline: null, dur: 1, lastResult: null };
        S.sides = ctx.h('div', { class: 'gn-sides' });
        S.head = ctx.h('div', { class: 'gn-head' });
        S.timer = ctx.h('div', { class: 'gn-timer' }, ctx.h('i'));
        S.secs = ctx.h('span', { class: 'gn-secs' });
        S.stage = ctx.h('div', { class: 'gn-stage' });
        S.priv = ctx.h('div', { class: 'gn-private hidden', text: '🔒 Concertation : seuls vos coéquipiers vous entendent' });
        S.board = ctx.h('div', { class: 'gn-board' }, S.sides, S.head, S.timer, S.priv, S.stage);
        el.replaceChildren(S.board);
        if (!UI.ticker) UI.ticker = setInterval(() => UI.tick(ctx), 200);
      }
      S.ctx = ctx;
      S.room = room;
      S.g = g;
      this.renderSides(ctx, S, room, g);
      // en-tête : manche et progression
      const R = g.round && ROUND[g.round];
      const q = g.question;
      S.head.replaceChildren(
        ctx.h('span', { class: 'gn-round', text: g.stage === 'ended' ? '🏁 Résultats' : R ? `${R.icon} ${R.title}` : '' }),
        ctx.h('span', { class: 'gn-step', text: q && q.of ? `Question ${q.n}/${q.of}` : '' }),
        S.secs
      );
      S.deadline = g.deadline;
      S.dur = g.dur || 1;
      S.timer.classList.toggle('on', !!g.deadline && g.stage !== 'ended');
      S.priv.classList.toggle('hidden', !(g.privateAudio && room.mode === 'friends' && ctx.voiceOn()));
      const key = `${g.stage}:${q ? q.key : g.progress.step}`;
      if (key !== S.key) {
        S.key = key;
        S.update = this.buildStage(ctx, S, room, g);
      }
      if (S.update) S.update(g);
      UI.tick(ctx);
    },

    tick(ctx) {
      const S = UI.st;
      if (!S || !S.deadline || !S.timer.isConnected) return;
      const left = Math.max(0, S.deadline - (S.ctx || ctx).now());
      S.timer.firstChild.style.transform = `scaleX(${Math.max(0, Math.min(1, left / S.dur))})`;
      S.timer.classList.toggle('low', left < 5000 && S.g && S.g.stage === 'question');
      S.secs.textContent = S.g && ['question', 'pick', 'bet'].includes(S.g.stage) ? `${Math.ceil(left / 1000)} s` : '';
    },

    renderSides(ctx, S, room, g) {
      ctx.clearChips();
      const done = (g.answers && g.answers.done) || {};
      const wrong = new Set((g.answers && g.answers.wrong) || []);
      const placed = (g.bet && g.bet.placed) || {};
      const lead = g.stage === 'ended' && g.ranking ? g.ranking[0] : null;
      S.sides.replaceChildren(
        ...g.sides.map((s) => {
          const members = g.players.filter((p) => p.side === s.id);
          const rp = (id) => room.players.find((x) => x.id === id) || {};
          let badge = '';
          if (g.stage === 'question' && s.id in done) badge = wrong.has(s.id) ? '✗' : done[s.id] ? '✔' : '…';
          if (g.stage === 'bet') badge = placed[s.id] ? '✔' : '…';
          if (g.stage === 'pick' && g.pick && g.pick.side === s.id) badge = '🎯';
          const chips = members.map((p) => {
            const chip = ctx.h('span', { class: 'gn-mem' + (room.mode === 'friends' && rp(p.id).connected === false && !p.isBot ? ' off' : ''), title: p.name }, ctx.h('span', { class: 'gn-mem-av', text: p.avatar }), rp(p.id).mic ? ctx.h('i', { class: 'gn-mic', text: '🎙️' }) : null);
            ctx.chip(p.id, chip);
            return chip;
          });
          return ctx.h(
            'div',
            { class: 'gn-side' + (s.mine ? ' mine' : '') + (lead === s.id && !g.isDraw ? ' lead' : ''), style: `--tc:${s.color}` },
            ctx.h('div', { class: 'gn-side-top' }, ctx.h('span', { class: 'gn-side-name', text: `${s.icon} ${s.name}` }), badge ? ctx.h('span', { class: 'gn-badge', text: badge }) : null),
            ctx.h('div', { class: 'gn-score', text: String(s.score) }),
            g.sides.length > 1 || members.length > 1 ? ctx.h('div', { class: 'gn-mems' }, ...chips) : null
          );
        })
      );
    },

    buildStage(ctx, S, room, g) {
      const h = ctx.h;
      const box = S.stage;
      const me = ctx.me();
      box.className = 'gn-stage st-' + g.stage;
      // ----- intermède
      if (g.stage === 'intro') {
        const it = g.intro;
        const sub = g.sides.length === 1 && it.round === 'team' ? 'Choisissez un thème, puis écrivez la réponse.' : it.sub;
        box.replaceChildren(h('div', { class: 'gn-intro' }, h('div', { class: 'gn-intro-ico', text: it.icon }), h('h2', { text: it.title }), h('p', { text: sub })));
        ctx.read(`${it.title}. ${sub}`);
        ctx.sfx('turn');
        return null;
      }
      // ----- choix du thème
      if (g.stage === 'pick') {
        const side = sideOf(g, g.pick.side);
        if (g.pick.mine) {
          let sent = false;
          const btns = g.pick.options.map((t) =>
            h('button', {
              class: 'gn-theme-btn',
              onclick: (e) => {
                if (sent) return;
                sent = true;
                e.currentTarget.classList.add('sel');
                ctx.send('pick', { theme: t });
              },
            }, h('span', { class: 'ico', text: THEME[t].icon }), h('b', { text: THEME[t].name }))
          );
          box.replaceChildren(h('h2', { class: 'gn-title', text: 'Choisissez un thème' }), h('p', { class: 'hint', text: 'Deux questions dans ce thème pour votre équipe. Concertez-vous !' }), h('div', { class: 'gn-themes' }, ...btns));
          ctx.read('Choisissez un thème.');
          ctx.sfx('turn');
          ctx.vibrate(25);
        } else {
          box.replaceChildren(
            h('h2', { class: 'gn-title', text: `${side.icon} ${side.name} choisit un thème…` }),
            h('div', { class: 'gn-themes' }, ...g.pick.options.map((t) => h('div', { class: 'gn-theme-btn dim' }, h('span', { class: 'ico', text: THEME[t].icon }), h('b', { text: THEME[t].name }))))
          );
        }
        return null;
      }
      // ----- mise de la finale
      if (g.stage === 'bet') {
        const status = h('p', { class: 'gn-wait' });
        const mySide = g.mySide && sideOf(g, g.mySide);
        const max = g.bet.max;
        const amounts = [...new Set([0, Math.round(max / 4), Math.round(max / 2), max])].filter((x, i) => i === 0 || x > 0);
        const btns = h('div', { class: 'gn-bets' });
        const draw = (gg) => {
          const mine = gg.bet.mine;
          if (mine != null) {
            btns.replaceChildren();
            status.textContent = `Votre mise : ${mine} point${mine > 1 ? 's' : ''}. En attente des autres équipes…`;
          } else if (!btns.children.length && mySide) {
            btns.replaceChildren(
              ...amounts.map((a, i) =>
                h('button', { class: 'btn ' + (i === amounts.length - 1 && a > 0 ? 'primary' : 'secondary'), onclick: () => ctx.send('bet', { amount: a }) }, a === max && a > 0 ? `Tout (${a})` : a === 0 ? 'Rien (0)' : `${a} pt${a > 1 ? 's' : ''}`)
              )
            );
            status.textContent = max > 0 ? 'Bonne réponse : vous gagnez la mise. Mauvaise réponse : vous la perdez.' : 'Vous n’avez pas de points à miser : une bonne réponse écrite rapporte quand même 10 points.';
          }
        };
        box.replaceChildren(h('div', { class: 'gn-intro small' }, h('div', { class: 'gn-intro-ico', text: '👑' }), h('h2', { text: 'Combien misez-vous ?' }), h('p', { text: `Votre score : ${max} point${max > 1 ? 's' : ''}` })), btns, status);
        ctx.read('La finale. Combien misez-vous ?');
        return draw;
      }
      // ----- fin de partie
      if (g.stage === 'ended') {
        const medal = (i) => ['🥇', '🥈', '🥉'][i] || `${i + 1}e`;
        const list = h(
          'ol',
          { class: 'gn-rank' },
          ...g.ranking.map((id, i) => {
            const s = sideOf(g, id);
            return h('li', { class: s.mine ? 'mine' : '' }, h('span', { class: 'r', text: g.isDraw && g.drawSides.includes(id) ? '🤝' : medal(i) }), h('span', { class: 'n', text: `${s.icon} ${s.name}` }), h('span', { class: 'p', text: `${s.score} pts` }), h('small', { text: `${s.good} bonne${s.good > 1 ? 's' : ''} réponse${s.good > 1 ? 's' : ''}` }));
          })
        );
        const mine = g.mySide;
        const hist = h(
          'details',
          { class: 'gn-hist' },
          h('summary', { text: `📖 Revoir les ${g.history.length} questions et leurs réponses` }),
          h(
            'ol',
            {},
            ...g.history.map((x) => {
              const r = mine ? x.res[mine] : undefined;
              return h('li', {}, h('span', { class: 'mk', text: r === true ? '✅' : r === false ? '❌' : '·' }), h('div', {}, h('p', { text: x.q + (x.img && x.img.startsWith('drapeau') ? ' ' + ctx.flag(x.img.split(':')[1]) : '') }), h('b', { text: x.answer })));
            })
          )
        );
        box.replaceChildren(list, hist);
        return null;
      }
      // ----- question (et réponse)
      const q = g.question;
      const reveal = g.stage === 'reveal';
      const sideNames = nameList(g, q.sides);
      const card = h('div', { class: 'gn-q' + (reveal ? ' reveal' : '') });
      const meta = h('div', { class: 'gn-meta' }, h('span', { class: 'gn-chip', text: themeLabel(q.theme) }), h('span', { class: 'gn-lvl', text: stars(q.level), title: `Niveau ${q.level}` }), h('span', { class: 'gn-pts', text: pointsText(q) }));
      card.append(meta);
      if (q.img) card.append(imageEl(ctx, q.img));
      card.append(h('p', { class: 'gn-text', text: q.text }));
      const forLine = h('p', { class: 'gn-for' });
      if (q.round === 'rebound') forLine.textContent = q.myTurn ? '↪️ Rebond pour vous ! L’autre équipe s’est trompée.' : `↪️ Rebond pour ${sideNames}`;
      else if (q.round === 'team' && g.sides.length > 1) forLine.textContent = q.myTurn ? (g.players.filter((p) => p.side === g.mySide && !p.isBot).length > 1 ? '🎯 Question pour votre équipe : concertez-vous !' : '🎯 Question pour vous !') : `🎯 Question pour ${sideNames}. Préparez-vous au rebond !`;
      else if (q.round === 'tiebreak') forLine.textContent = q.myTurn ? '⚖️ Départage : le premier qui trouve gagne !' : `⚖️ Départage entre ${sideNames}`;
      else if (q.round === 'sprint' && g.sides.length > 1) forLine.textContent = '⚡ Le premier qui trouve marque !';
      if (forLine.textContent) card.append(forLine);
      const area = h('div', { class: 'gn-area' });
      const status = h('p', { class: 'gn-wait' });
      card.append(area, status);
      box.replaceChildren(card);

      if (reveal) {
        const rv = g.reveal;
        const mineRes = g.mySide && rv.results[g.mySide];
        if (rv.partial) {
          const r = rv.results[q.sides[0]];
          const others = g.sides.filter((s) => !q.sides.includes(s.id)).map((s) => s.name).join(', ');
          area.append(h('div', { class: 'gn-res bad' }, `✗ ${nameList(g, q.sides)} : ${r && r.given ? `« ${r.given} »` : 'pas de réponse'}`), h('div', { class: 'gn-res' }, `↪️ La question rebondit chez ${others} !`));
        } else {
          if (q.choices) {
            area.append(
              h(
                'div',
                { class: 'gn-choices done' },
                ...q.choices.map((c, i) => {
                  const picked = Object.values(rv.results).some((r) => r && r.given === c);
                  return h('div', { class: 'gn-choice' + (i === rv.ok ? ' ok' : picked ? ' ko' : '') }, h('i', { text: 'ABCD'[i] }), h('span', { text: c }));
                })
              )
            );
          }
          area.append(h('div', { class: 'gn-answer' }, 'Bonne réponse : ', h('b', { text: rv.answer })));
          const rows = q.sides.map((sid) => {
            const s = sideOf(g, sid);
            const r = rv.results[sid];
            const who = r && r.by ? ` — ${playerName(g, r.by, me)}` : '';
            const txt = !r || r.ok === null ? 'pas de réponse' : `« ${r.given} »${who}`;
            const pts = r && r.pts ? ` ${r.pts > 0 ? '+' : ''}${r.pts}` : '';
            return h('div', { class: 'gn-res ' + (r && r.ok ? 'good' : r && r.ok === false ? 'bad' : '') }, h('span', { text: `${r && r.ok ? '✓' : r && r.ok === false ? '✗' : '–'} ${s.icon} ${s.name}` }), h('span', { class: 'gv', text: txt }), h('b', { text: pts + (r && r.fast ? ' ⚡' : '') }));
          });
          area.append(h('div', { class: 'gn-results' }, ...rows));
        }
        if (mineRes && mineRes.ok) {
          ctx.sfx('foo');
          ctx.vibrate(30);
        } else if (mineRes && mineRes.ok === false) ctx.sfx('bad');
        return null;
      }

      // question en cours
      if (q.myTurn) {
        ctx.sfx('turn');
        ctx.vibrate(20);
      }
      ctx.read(q.round === 'rebound' ? `Rebond pour ${sideNames}.` : q.text);
      let mode = null;
      let sent = false;
      const buildArea = (gq) => {
        mode = gq.mode;
        if (gq.choices && (gq.mode === 'qcm' || !gq.myTurn)) {
          const grid = h(
            'div',
            { class: 'gn-choices' + (gq.canAnswer ? '' : ' locked') },
            ...gq.choices.map((c, i) =>
              h('button', {
                class: 'gn-choice',
                disabled: !gq.canAnswer,
                onclick: (e) => {
                  if (sent) return;
                  sent = true;
                  e.currentTarget.classList.add('sel');
                  grid.classList.add('locked');
                  ctx.send('answer', { choice: i }).then((r) => {
                    if (!r || !r.ok) {
                      sent = false;
                      grid.classList.remove('locked');
                    }
                  });
                },
              }, h('i', { text: 'ABCD'[i] }), h('span', { text: c }))
            )
          );
          area.replaceChildren(grid);
        } else if (gq.myTurn && gq.canAnswer) {
          const input = h('input', { type: 'text', maxlength: '60', autocomplete: 'off', autocapitalize: 'sentences', spellcheck: 'false', enterkeyhint: 'send', placeholder: 'Écrivez votre réponse…', 'aria-label': 'Votre réponse' });
          const submit = () => {
            const text = input.value.trim();
            if (!text) return ctx.shake(input);
            if (sent) return;
            sent = true;
            input.disabled = true;
            ctx.send('answer', { text }).then((r) => {
              if (!r || !r.ok) {
                sent = false;
                input.disabled = false;
              }
            });
          };
          const form = h('form', { class: 'gn-write', onsubmit: (e) => (e.preventDefault(), submit()) }, input, h('button', { class: 'btn primary', type: 'submit', text: 'Valider' }));
          area.replaceChildren(form);
          if (gq.canAsk) {
            area.append(h('button', { class: 'link-btn gn-ask', type: 'button', text: '🔎 Voir les 4 propositions (moitié des points)', onclick: () => ctx.send('choices') }));
          }
          setTimeout(() => {
            try {
              input.focus({ preventScroll: true });
            } catch {}
          }, 60);
        } else area.replaceChildren();
      };
      buildArea(q);
      return (gg) => {
        const gq = gg.question;
        if (!gq) return;
        if (gq.mode !== mode || (gq.choices && !area.querySelector('.gn-choices') && (gq.mode === 'qcm' || !gq.myTurn))) {
          sent = false;
          buildArea(gq);
        }
        const mine = gg.answers && gg.answers.mine;
        const wrong = (gg.answers && gg.answers.wrong) || [];
        if (mine) {
          const input = area.querySelector('input');
          if (input) area.replaceChildren(h('div', { class: 'gn-sent', text: `✔ Réponse envoyée : « ${mine.given} »` }));
          area.querySelectorAll('.gn-choice').forEach((b, i) => {
            b.disabled = true;
            b.classList.toggle('sel', i === mine.choice);
          });
          const by = mine.by === me ? '' : ` par ${playerName(gg, mine.by, me)}`;
          status.textContent = wrong.includes(gg.mySide) ? '✗ Mauvaise réponse ! −5 points' : `Réponse de votre équipe envoyée${by}. Résultat dans un instant…`;
        } else if (gq.asked && gq.mode === 'qcm' && gq.myTurn) {
          status.textContent = `🔎 Propositions demandées${gq.asked === me ? '' : ' par ' + playerName(gg, gq.asked, me)} : la réponse vaut ${gq.points} points.`;
        } else if (!gq.myTurn) {
          status.textContent = wrong.length ? `✗ ${nameList(gg, wrong)} : erreur (−5)` : '';
        } else {
          status.textContent = wrong.length ? `✗ ${nameList(gg, wrong)} s’est trompé : à vous !` : '';
        }
      };
    },
  };
  window.OneFOOGenie = UI;
})();
