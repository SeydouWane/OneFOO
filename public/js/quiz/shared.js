/**
 * Quiz Éclair — règles communes (navigateur + serveur) : forme d'un quiz, validation, calcul des points.
 * Une question : { type: 'qcm' | 'vf' | 'ecrit', text, choices?: [2 à 4], correct?: [indices], answers?: [réponses acceptées],
 *                  time: secondes, points: 0 | 1 | 2, img?: lien https, m?: image du Génie en herbe (« drapeau:SN », « carte:af:ML »…) }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QuizShared = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LIMITS = { questions: 50, title: 70, desc: 200, text: 220, choice: 80, answers: 6, answer: 60, url: 500, name: 18 };
  const TIMES = [5, 10, 15, 20, 30, 45, 60, 90, 120];
  const POINTS = [
    { value: 1, label: 'Normal' },
    { value: 2, label: 'Double' },
    { value: 0, label: 'Sans points' },
  ];
  const TYPES = [
    { id: 'qcm', label: 'Choix multiple', icon: '🔠' },
    { id: 'vf', label: 'Vrai ou faux', icon: '⚖️' },
    { id: 'ecrit', label: 'Réponse à écrire', icon: '✍️' },
  ];
  const VF = ['Vrai', 'Faux'];
  const LETTERS = ['A', 'B', 'C', 'D'];
  const COVERS = ['⚡', '🧠', '🎯', '🏆', '🌍', '🇸🇳', '📚', '🔬', '⚽', '🎵', '🎬', '💼', '🧩', '🚀', '🍀', '🎉'];
  const REACTIONS = ['👏', '🔥', '😂', '😮', '🤯', '❤️', '😅', '🎉'];
  const AVATARS = ['😎', '🦁', '🐯', '🦊', '🐼', '🐸', '🦉', '🐙', '👽', '🤠', '🦄', '🐵', '🐧', '🐨', '🦖', '👑'];

  const BASE_POINTS = 1000;
  const STREAK_STEP = 50; // bonus de série : +50 par bonne réponse consécutive (à partir de la 2e)
  const STREAK_MAX = 250;

  const clean = (s, max) =>
    String(s == null ? '' : s)
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);
  const cleanImg = (u) => {
    const s = String(u || '').trim();
    return /^https:\/\/[^\s"'<>]{4,}$/i.test(s) && s.length <= LIMITS.url ? s : '';
  };
  const cleanName = (s) => clean(s, LIMITS.name).replace(/[<>]/g, '');

  /** Une question propre, ou une erreur claire (n = numéro de la question pour le message). */
  function cleanQuestion(q, n) {
    q = q || {};
    const where = n ? `Question ${n} : ` : '';
    const type = TYPES.some((t) => t.id === q.type) ? q.type : 'qcm';
    const text = clean(q.text, LIMITS.text);
    if (!text) throw new Error(where + 'écrivez la question.');
    const time = TIMES.includes(Number(q.time)) ? Number(q.time) : 20;
    const points = [0, 1, 2].includes(Number(q.points)) ? Number(q.points) : 1;
    const out = { type, text, time, points };
    const img = cleanImg(q.img);
    if (img) out.img = img;
    if (typeof q.m === 'string' && /^(drapeau|carte|ville):[A-Za-z0-9:_-]{1,40}$/.test(q.m)) out.m = q.m;
    if (type === 'vf') {
      out.choices = VF.slice();
      const c = Array.isArray(q.correct) ? Number(q.correct[0]) : Number(q.correct);
      out.correct = [c === 1 ? 1 : 0];
    } else if (type === 'qcm') {
      const raw = Array.isArray(q.choices) ? q.choices.slice(0, 4) : [];
      const correct = new Set((Array.isArray(q.correct) ? q.correct : [q.correct]).map(Number));
      const choices = [];
      const good = [];
      raw.forEach((c, i) => {
        const t = clean(c, LIMITS.choice);
        if (!t) return;
        if (correct.has(i)) good.push(choices.length);
        choices.push(t);
      });
      if (choices.length < 2) throw new Error(where + 'il faut au moins 2 réponses proposées.');
      if (new Set(choices.map((c) => c.toLowerCase())).size !== choices.length) throw new Error(where + 'deux réponses proposées sont identiques.');
      if (!good.length) throw new Error(where + 'cochez la bonne réponse.');
      out.choices = choices;
      out.correct = good;
    } else {
      const list = (Array.isArray(q.answers) ? q.answers : String(q.answers || '').split(/[\n;|]/))
        .map((a) => clean(a, LIMITS.answer))
        .filter(Boolean)
        .slice(0, LIMITS.answers);
      if (!list.length) throw new Error(where + 'indiquez la bonne réponse.');
      out.answers = [...new Set(list)];
    }
    return out;
  }

  /** Un quiz complet et propre (lève une erreur lisible sinon). */
  function cleanQuiz(q) {
    q = q || {};
    const title = clean(q.title, LIMITS.title);
    if (!title) throw new Error('Donnez un titre à votre quiz.');
    const list = Array.isArray(q.questions) ? q.questions : [];
    if (!list.length) throw new Error('Ajoutez au moins une question.');
    if (list.length > LIMITS.questions) throw new Error(`${LIMITS.questions} questions au maximum.`);
    return {
      title,
      desc: clean(q.desc, LIMITS.desc),
      cover: COVERS.includes(q.cover) ? q.cover : '⚡',
      questions: list.map((x, i) => cleanQuestion(x, i + 1)),
    };
  }

  /** La question telle que les joueurs la voient (sans la bonne réponse). */
  function publicQuestion(q) {
    const out = { type: q.type, text: q.text, time: q.time, points: q.points };
    if (q.choices) out.choices = q.choices.slice();
    if (q.img) out.img = q.img;
    if (q.m) out.m = q.m;
    return out;
  }

  /**
   * Points d'une réponse : 1 000 (×2 si question double) pour une réponse immédiate, 500 au dernier moment,
   * plus le bonus de série. Une mauvaise réponse ou une question « sans points » : 0.
   */
  function points(ok, elapsedMs, timeSec, mult, streak) {
    if (!ok || !mult) return 0;
    const f = Math.min(1, Math.max(0, elapsedMs / (timeSec * 1000)));
    const base = Math.round((BASE_POINTS * mult * (1 - f / 2)) / 10) * 10;
    const bonus = Math.min(STREAK_MAX, Math.max(0, (streak - 1) * STREAK_STEP));
    return base + bonus;
  }

  /** Classement : score décroissant, puis bonnes réponses, puis ordre d'arrivée. */
  function rank(list) {
    const sorted = list.slice().sort((a, b) => b.s - a.s || (b.ok || 0) - (a.ok || 0) || (a.j || 0) - (b.j || 0));
    sorted.forEach((p, i) => (p.r = i > 0 && sorted[i - 1].s === p.s && (sorted[i - 1].ok || 0) === (p.ok || 0) ? sorted[i - 1].r : i + 1));
    return sorted;
  }

  const ordinal = (n) => (n === 1 ? '1er' : `${n}e`);
  const fmtPoints = (n) => String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const plural = (n, w, ws) => `${n} ${n > 1 ? ws || w + 's' : w}`;

  return {
    LIMITS,
    TIMES,
    POINTS,
    TYPES,
    VF,
    LETTERS,
    COVERS,
    REACTIONS,
    AVATARS,
    BASE_POINTS,
    clean,
    cleanImg,
    cleanName,
    cleanQuestion,
    cleanQuiz,
    publicQuestion,
    points,
    rank,
    ordinal,
    fmtPoints,
    plural,
  };
});
