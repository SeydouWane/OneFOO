/**
 * Génie en herbe — salons (fichier partagé navigateur + serveur), sur le socle commun RoomsCore.
 *  - solo, contre le système : vous contre l'équipe du système (1 à 3 bots selon le niveau) ;
 *  - solo, entraînement      : vous seul, niveau et thème au choix ;
 *  - entre amis              : deux équipes (Lions / Baobabs) ou chacun pour soi, bots possibles.
 * Comme les autres jeux : aucun minuteur, advance(room, now) fait avancer la partie.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'), require('./bank.js'), require('../core/rooms-core.js'));
  else root.GenieRooms = factory(root.GenieEngine, root.GenieBank, root.RoomsCore);
})(typeof self !== 'undefined' ? self : this, function (Engine, Bank, Core) {
  'use strict';
  const { GenieGame, THEME, TEAM_STYLE, SOLO_COLORS } = Engine;
  const { GameError, status, player, emote, pick } = Core;

  const KIND = 'genie';
  const MAX_PLAYERS = 8;
  const SYSTEM_SIDE = { name: 'Le système', icon: '🤖', color: '#a78bfa' };
  const DEFAULTS = { teams: true, format: 'complet', level: 0, theme: 'all', answers: 'mixte' };

  // Le système est taquin ({name} = joueur ou équipe visée)
  const LINES = {
    start: [
      'Révisez vos leçons : le système est prêt !',
      "Aujourd'hui, le génie, c'est moi !",
      '{name}, tu as bien dormi ? Il va falloir réfléchir vite !',
      'Je connais toutes les réponses… enfin presque. Hahaha !',
      'Prêts ? Moi, je suis né prêt !',
    ],
    humanWrong: [
      "Faux ! T'as pas pris de déjeuner ce matin ou quoi ?",
      'Même mon fils savait ça, hahaha !',
      'Aïe… Il faut ouvrir les livres de temps en temps !',
      'Hahaha ! Mauvaise réponse, {name} !',
      "Ce n'est pas grave… enfin si, un peu. Hihihi !",
    ],
    humanSilent: ['Allô ? Il fallait répondre !', 'Temps écoulé ! Tu dormais, {name} ?', 'Pas de réponse ? Le trou de mémoire, hein !'],
    humanCorrect: ['Bon… coup de chance.', 'Pas mal ! Mais la suivante est plus dure.', 'Bien vu, {name}. Je note, je note…', 'Tu as révisé, toi ! Respect.'],
    botCorrect: ['Trop facile ! Question suivante !', 'Je savais ça depuis la maternelle.', 'Et un point de plus pour le système !', 'Vous prenez des notes, au moins ?'],
    botWrong: ['Hein ? Ma mémoire a bugué !', 'Bon, celle-là, je vous la laisse…', "Raté… Personne n'a rien vu, d'accord ?"],
    botSteal: ['Merci pour le rebond ! Hahaha !', 'Je ramasse les points que vous laissez tomber !'],
    humanSteal: ['Ah ! Vous m’avez volé le point au rebond !', 'Rebond réussi… bien joué.'],
    sprint: ['Le sprint ! Je suis le plus rapide du quartier.', 'Attention, ça va aller très vite… pour moi !'],
    final: ['La finale ! Misez tout, si vous êtes courageux !', 'Dernière question… Tu trembles, {name} ?'],
    botWin: ['Je te gagne ! Va réviser et reviens, hahaha !', "Le génie, c'est moi ! On rejoue ?", 'Gagné ! Même mon fils fait mieux que vous, hahaha !'],
    humanWin: [
      'Bravo… Tu es un vrai génie en herbe. Mais je monte de niveau et je reviens !',
      "D'accord, d'accord… Revanche ! Je demande la revanche !",
      'Quoi ?! Tu as triché ? Non… bien joué.',
    ],
    draw: ['Égalité ! On se départage à la prochaine ?'],
  };

  function cleanOptions(o) {
    o = o || {};
    const level = Number(o.level);
    return {
      teams: o.teams !== false && o.teams !== 'false',
      format: o.format === 'court' ? 'court' : 'complet',
      level: [0, 1, 2, 3, 4, 5].includes(level) ? level : 0,
      theme: o.theme === 'all' || THEME[o.theme] ? o.theme : 'all',
      answers: ['mixte', 'ecrit', 'qcm'].includes(o.answers) ? o.answers : 'mixte',
    };
  }

  // ------------------------------------------------------------------ création / membres
  function newRoom(code, mode, host, now, opts = {}) {
    return Core.newRoom(code, KIND, mode, host, now, {
      level: Core.clampLevel(opts.level || 1),
      botLevel: 6,
      options: cleanOptions(Object.assign({}, DEFAULTS, opts.options || {})),
      teams: { [host.id]: 'A' },
      usedQ: [],
    });
  }

  /**
   * Partie seul : contre le système (son niveau fixe celui des questions et la force de son équipe)
   * ou entraînement (opts.practice, niveau de questions opts.qLevel).
   */
  function newSoloRoom(code, host, now, level, opts = {}) {
    const prof = Engine.profile(level);
    const practice = !!opts.practice;
    const room = newRoom(code, 'solo', host, now, {
      level,
      options: { teams: true, format: opts.format || 'complet', level: practice ? Number(opts.qLevel) || 1 : prof.questionLevel, theme: opts.theme || 'all', answers: opts.answers || 'mixte' },
    });
    room.practice = practice;
    room.botLevel = prof.botLevel;
    room.recent = Array.isArray(opts.recent) ? opts.recent.slice(-800) : [];
    if (!practice) {
      for (let i = 0; i < prof.bots; i++) {
        Core.addBot(room);
        room.teams[room.players[room.players.length - 1].id] = 'B';
      }
    }
    return room;
  }

  const teamOf = (room, pid) => (room.teams && room.teams[pid] === 'B' ? 'B' : 'A');
  /** L'équipe la moins nombreuse (on ne compte que les joueurs déjà placés). */
  const smallerTeam = (room) => {
    const placed = room.players.filter((p) => room.teams && room.teams[p.id]);
    const a = placed.filter((p) => room.teams[p.id] === 'A').length;
    return placed.length - a < a ? 'B' : 'A';
  };

  function startGame(room, now, rng = Math.random) {
    if (!Bank.ready()) throw new GameError('Les questions se chargent encore, réessayez dans un instant.');
    const o = room.options;
    const valid = new Set(room.players.map((p) => p.id));
    for (const id of Object.keys(room.teams || {})) if (!valid.has(id)) delete room.teams[id];
    let sides;
    let sideOf;
    if (room.mode === 'solo') {
      const me = room.players.find((p) => !p.isBot) || room.players[0];
      sides = [{ id: 'A', name: me.name, icon: me.avatar, color: SOLO_COLORS[0] }];
      if (!room.practice) sides.push(Object.assign({ id: 'B' }, SYSTEM_SIDE));
      sideOf = (p) => (p.isBot ? 'B' : 'A');
    } else if (o.teams) {
      sides = ['A', 'B'].map((id) => Object.assign({ id }, TEAM_STYLE[id]));
      sideOf = (p) => teamOf(room, p.id);
      for (const s of sides) {
        if (!room.players.some((p) => sideOf(p) === s.id)) throw new GameError(`L'équipe « ${s.name} » est vide : rejoignez-la ou ajoutez-y un bot.`);
      }
    } else {
      sides = room.players.map((p, i) => ({ id: 'S' + i, name: p.name, icon: p.avatar, color: SOLO_COLORS[i % SOLO_COLORS.length] }));
      sideOf = (p) => 'S' + room.players.indexOf(p);
    }
    const players = room.players.map((p) => ({ id: p.id, name: p.name, avatar: p.avatar, isBot: p.isBot, side: sideOf(p) }));
    // Entre amis, la force des bots suit le niveau des questions
    const botLevel = room.mode === 'solo' ? room.botLevel : 2 * (o.level || 3);
    room.game = GenieGame.create({
      players,
      sides,
      opts: { level: o.level, theme: o.theme, format: o.format, answers: o.answers, botLevel },
      bank: Bank,
      rng,
      recent: room.mode === 'solo' ? room.recent : room.usedQ,
    });
    if (room.mode !== 'solo') room.usedQ = [...(room.usedQ || []), ...room.game.usedIds()].slice(-600);
    room.scoredGameId = null;
    room.timerKey = null;
    room.dueAt = null;
    room.turnDeadline = null;
    room.updatedAt = now;
  }

  const join = (room, p, now) => {
    Core.join(room, p, now, MAX_PLAYERS);
    if (!room.teams[p.id]) room.teams[p.id] = smallerTeam(room);
  };
  const leave = (room, pid) => {
    const empty = Core.leave(room, pid);
    if (!room.players.some((p) => p.id === pid) && room.teams) delete room.teams[pid];
    return empty;
  };
  const touch = Core.touch;

  // ------------------------------------------------------------------ actions
  function member(room, pid, now) {
    const p = player(room, pid);
    if (!p || p.isBot) throw new GameError('Vous ne faites pas partie de cette partie.');
    p.lastSeen = now;
    return p;
  }
  function lobbyOnly(room) {
    if (status(room) === 'playing') throw new GameError('Partie en cours.');
  }
  function hostOnly(room, pid) {
    if (room.mode === 'friends' && room.hostId !== pid) throw new GameError("Action réservée à l'hôte.");
  }
  function needGame(room) {
    if (!room.game || room.game.status !== 'playing') throw new GameError('Aucune partie en cours.');
    return room.game;
  }

  function act(room, pid, action, data, now) {
    data = data || {};
    switch (action) {
      case 'addBot': {
        member(room, pid, now);
        hostOnly(room, pid);
        lobbyOnly(room);
        if (room.players.length >= MAX_PLAYERS) throw new GameError('Salon complet.');
        Core.addBot(room);
        const bot = room.players[room.players.length - 1];
        room.teams[bot.id] = data.side === 'A' || data.side === 'B' ? data.side : smallerTeam(room);
        if (room.game) room.game = null;
        return;
      }
      case 'team':
        member(room, pid, now);
        lobbyOnly(room);
        if (data.side !== 'A' && data.side !== 'B') throw new GameError('Équipe inconnue.');
        room.teams[pid] = data.side;
        if (room.game) room.game = null;
        return;
      case 'options':
        member(room, pid, now);
        hostOnly(room, pid);
        lobbyOnly(room);
        room.options = cleanOptions(Object.assign({}, room.options, data.options || data));
        return;
      case 'answer':
        member(room, pid, now);
        needGame(room).answer(pid, data, now);
        return;
      case 'choices':
        member(room, pid, now);
        needGame(room).askChoices(pid);
        return;
      case 'pick':
        member(room, pid, now);
        needGame(room).pickTheme(pid, String(data.theme || ''), now);
        return;
      case 'bet':
        member(room, pid, now);
        needGame(room).placeBet(pid, data.amount);
        return;
      default: {
        const common = Core.actCommon(room, pid, action, data, now, { maxPlayers: MAX_PLAYERS, start: startGame });
        if (common.handled) return common.result;
        throw new GameError('Action inconnue.');
      }
    }
  }

  // ------------------------------------------------------------------ le système taquin
  function banter(room, now, rng) {
    const g = room.game;
    if (!g) return false;
    const botSides = new Set(g.sides.filter((s) => g.players.some((p) => p.side === s.id) && g.players.filter((p) => p.side === s.id).every((p) => p.isBot)).map((s) => s.id));
    const speakers = room.players.filter((p) => p.isBot && !p.replaced && g.player(p.id) && botSides.has(g.player(p.id).side));
    if (!speakers.length) return false;
    let changed = false;
    if (room.banterGame !== g.id) {
      room.banterGame = g.id;
      room.banterSeq = 0;
      changed = true;
    }
    const firstHuman = room.players.find((p) => !p.isBot);
    const targetName = (e) => {
      const p = e.by && g.player(e.by);
      if (p && !p.isBot) return p.name;
      const s = g.side(e.side);
      return s ? s.name : firstHuman ? firstHuman.name : '';
    };
    const anyBot = () => pick(speakers, rng).id;
    const cands = [];
    const add = (key, prio, prob, name, speaker) => {
      if (LINES[key] && rng() < prob) cands.push({ key, speaker: speaker || anyBot(), prio, vars: { name: name || (firstHuman ? firstHuman.name : '') } });
    };
    const fresh = g.events.filter((e) => e.seq > (room.banterSeq || 0));
    if (fresh.length) {
      room.banterSeq = fresh[fresh.length - 1].seq;
      changed = true;
      for (const e of fresh) {
        const botSide = botSides.has(e.side);
        switch (e.type) {
          case 'start':
            add('start', 3, 1);
            break;
          case 'round':
            if (e.round === 'sprint') add('sprint', 2, 0.7);
            if (e.round === 'final') add('final', 2, 0.8);
            break;
          case 'correct':
            if (e.round === 'rebound') add(botSide ? 'botSteal' : 'humanSteal', 2, 0.85, targetName(e), botSide && e.by ? e.by : null);
            else if (botSide) add('botCorrect', 1, 0.45, '', e.by);
            else add('humanCorrect', 1, 0.35, targetName(e));
            break;
          case 'wrong':
            if (botSide) add('botWrong', 1, 0.5, '', e.by);
            else add('humanWrong', 2, 0.6, targetName(e));
            break;
          case 'silent':
            if (!botSide) add('humanSilent', 1, 0.5, targetName(e));
            break;
          case 'end':
            if (botSides.has(e.side)) add('botWin', 4, 1);
            else add('humanWin', 4, 1);
            break;
          case 'draw':
            add('draw', 4, 1);
            break;
        }
      }
    }
    return Core.chooseLine(room, LINES, cands, now, rng) || changed;
  }

  // ------------------------------------------------------------------ le temps qui passe
  function scoreEnded(room, now, rng) {
    const g = room.game;
    room.scoredGameId = g.id;
    if (g.winnerSide) for (const p of g.players) if (p.side === g.winnerSide) room.scores[p.id] = (room.scores[p.id] || 0) + 1;
    room.players = room.players.filter((p) => !p.replaced);
    const winners = room.players.filter((p) => p.isBot && g.player(p.id) && g.player(p.id).side === g.winnerSide);
    if (winners.length && rng() < 0.8) emote(room, winners[0].id, pick(['🎉', '😎', '🔥'], rng), now);
  }

  function advance(room, now, rng = Math.random) {
    let changed = Core.dropAbsent(room, now);
    const g = room.game;
    if (g) {
      if (g.status === 'playing' && g.tick(now, rng)) changed = true;
      if (g.status !== 'playing' && room.scoredGameId !== g.id) {
        scoreEnded(room, now, rng);
        changed = true;
      }
    }
    if (banter(room, now, rng)) changed = true;
    if (changed) room.updatedAt = now;
    return changed;
  }

  // ------------------------------------------------------------------ vue
  function view(room, pid, now) {
    return Core.viewBase(room, pid, now, {
      levelTitle: Core.levelTitle(room.level),
      maxPlayers: MAX_PLAYERS,
      practice: !!room.practice,
      teams: Object.assign({}, room.teams),
      game: room.game ? room.game.viewFor(pid) : null,
    });
  }

  function parse(json) {
    const room = typeof json === 'string' ? JSON.parse(json) : json;
    if (room.game) room.game = GenieGame.fromJSON(room.game);
    room.teams = room.teams || {};
    return room;
  }

  return {
    KIND,
    MAX_PLAYERS,
    LINES,
    cleanOptions,
    newRoom,
    newSoloRoom,
    status,
    startGame,
    join,
    leave,
    touch,
    act,
    advance,
    view,
    parse,
  };
});
