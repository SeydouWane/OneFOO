'use strict';
/**
 * Génère tools/genie/questions/ps.txt : questions psychotechniques (suites, codes, horloges, calendrier, raisonnement,
 * orientation, analogies, intrus…) pour compléter chaque niveau jusqu’à 800 questions, soit 4 000 au total.
 * Les réponses sont calculées par le programme : elles sont donc exactes.
 *   node tools/genie/psycho.js        (puis : node tools/genie/build.js)
 */
const fs = require('fs');
const path = require('path');
const { normalize } = require('../../public/js/genie/engine.js');

const DIR = path.join(__dirname, 'questions');
const TARGET = 800; // questions par niveau, tous thèmes confondus
const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.txt') && x !== 'ps.txt')) {
  for (const line of fs.readFileSync(path.join(DIR, f), 'utf8').split(/\r?\n/)) {
    const m = /^([1-5])\|/.exec(line.trim());
    if (m) counts[m[1]]++;
  }
}

// ------------------------------------------------------------------ hasard reproductible
let seed = 20261129;
function rnd() {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const ri = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const range = (n) => Array.from({ length: n }, (_, i) => i);

// ------------------------------------------------------------------ mise en forme
const fmt = (n) => {
  const [i, d] = String(Math.round(n * 100) / 100).split('.');
  const int = i.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return d ? `${int},${d}` : int;
};
/** Bonne réponse numérique + écritures acceptées (« 1 000 » / « 1000 »). */
const num = (n, unit) => {
  const out = [fmt(n), String(Math.round(n * 100) / 100)];
  if (unit) out.push(`${fmt(n)} ${unit}`);
  return [...new Set(out)];
};
/** Trois mauvaises réponses plausibles : d'abord les erreurs typiques, puis des voisins. */
function wrongNums(ans, hints = [], step = 0) {
  const out = [];
  const seen = new Set([String(ans)]);
  const push = (v) => {
    if (v == null || !Number.isFinite(v)) return;
    v = Math.round(v * 100) / 100;
    if (v < 0 || seen.has(String(v))) return;
    seen.add(String(v));
    out.push(v);
  };
  hints.forEach(push);
  const s = step || Math.max(1, Math.round(Math.abs(ans) * 0.1));
  for (const d of [s, -s, 2 * s, 1, -1, 2, -2, 3 * s, 10, -10, 5]) {
    if (out.length >= 3) break;
    push(ans + d);
  }
  return out.slice(0, 3).map(fmt);
}
const L26 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const letter = (i) => L26[i];
const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const day = (i) => cap(DAYS[((i % 7) + 7) % 7]);
const wrongDays = (i) => [day(i + 1), day(i - 1), day(i + 2)];
const hm = (min) => {
  min = ((min % 1440) + 1440) % 1440;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return { text: `${h} h ${String(m).padStart(2, '0')}`, alts: [`${h}h${String(m).padStart(2, '0')}`, `${h}:${String(m).padStart(2, '0')}`, ...(m ? [`${h} h ${m}`] : [`${h} h`, `${h}h`])] };
};
const NAMES = ['Awa', 'Binta', 'Cheikh', 'Dior', 'Fatou', 'Ibou', 'Khady', 'Lamine', 'Moussa', 'Ndèye', 'Oumar', 'Pape', 'Rokhaya', 'Samba', 'Thierno', 'Yacine'];

// ------------------------------------------------------------------ générateurs : chacun renvoie { q, a, w, c? }
const G = {};
G.seqArith = (L) => {
  const d = L === 1 ? ri(2, 5) : ri(6, 15) * (rnd() < 0.4 ? -1 : 1);
  const a = d > 0 ? ri(1, 30) : ri(90, 160);
  const t = range(5).map((i) => a + i * d);
  const next = a + 5 * d;
  return { q: `Quel nombre continue la suite : ${t.join(', ')}, … ?`, a: num(next), w: wrongNums(next, [next + d, next - 1, next + 1], Math.abs(d)) };
};
G.seqGeom = (L) => {
  const r = L <= 2 ? 2 : L === 3 ? pick([2, 3]) : pick([3, 4]);
  const a = ri(1, L <= 2 ? 6 : 4);
  const n = L <= 2 ? 5 : 4;
  const t = range(n).map((i) => a * r ** i);
  const next = a * r ** n;
  return { q: `Quel nombre continue la suite : ${t.join(', ')}, … ?`, a: num(next), w: wrongNums(next, [t[n - 1] + (t[n - 1] - t[n - 2]), next + r, next - a]) };
};
G.seqSquares = (L) => {
  const kind = L <= 3 ? 'sq' : L === 4 ? pick(['cube', 'sq1']) : pick(['sqm1', 'nn1', 'sq1', 'cube']);
  const f = { sq: (n) => n * n, cube: (n) => n ** 3, sq1: (n) => n * n + 1, sqm1: (n) => n * n - 1, nn1: (n) => n * (n + 1) }[kind];
  const s = ri(1, kind === 'cube' ? 2 : 5);
  const t = range(4).map((i) => f(s + i));
  const next = f(s + 4);
  return { q: `Quel nombre continue la suite : ${t.join(', ')}, … ?`, a: num(next), w: wrongNums(next, [t[3] + (t[3] - t[2]), next + 1, next - 2]) };
};
G.seqDiffInc = (L) => {
  const a = ri(1, 20);
  const t = [a];
  let diff;
  if (L <= 3) {
    const d = ri(1, 3);
    for (let i = 0; i < 4; i++) t.push(t[t.length - 1] + d + i * (L === 3 && rnd() < 0.5 ? 2 : 1));
    diff = t[4] - t[3] + (t[4] - t[3] - (t[3] - t[2]));
  } else if (L === 4) {
    let d = 1;
    for (let i = 0; i < 4; i++, d *= 2) t.push(t[t.length - 1] + d);
    diff = d;
  } else {
    let d = 1;
    for (let i = 0; i < 4; i++, d *= 3) t.push(t[t.length - 1] + d);
    diff = d;
  }
  const next = t[4] + diff;
  return { q: `Quel nombre continue la suite : ${t.join(', ')}, … ?`, a: num(next), w: wrongNums(next, [t[4] + (t[4] - t[3]), next + 1, next - 2]) };
};
G.seqMissing = (L) => {
  const d = ri(L === 2 ? 3 : 6, L === 2 ? 9 : 17);
  const a = ri(1, 40);
  const t = range(5).map((i) => a + i * d);
  const k = ri(1, 3);
  const ans = t[k];
  const shown = t.map((x, i) => (i === k ? '?' : x));
  return { q: `Quel nombre manque dans la suite : ${shown.join(', ')} ?`, a: num(ans), w: wrongNums(ans, [ans + 1, ans - 1, ans + d], d) };
};
G.seqAlt = (L) => {
  const ops = L === 4 ? [pick([['+', ri(2, 5)], ['+', ri(6, 9)]]), ['×', 2]] : [['×', 3], ['−', ri(1, 4)]];
  const ap = (x, [o, v]) => (o === '+' ? x + v : o === '×' ? x * v : x - v);
  const t = [ri(1, 6)];
  for (let i = 0; i < 5; i++) t.push(ap(t[i], ops[i % 2]));
  const next = ap(t[5], ops[1]);
  if (next > 5000) return null;
  return { q: `Quel nombre continue la suite : ${t.join(', ')}, … ?`, a: num(next), w: wrongNums(next, [ap(t[5], ops[0]), next + 1, t[5] + (t[5] - t[4])]) };
};
G.seqInterleave = (L) => {
  const a = ri(1, 9);
  const b = ri(20, 60);
  const da = ri(1, 4);
  const db = L === 4 ? ri(5, 10) : -ri(3, 7);
  const t = [];
  for (let i = 0; i < 3; i++) t.push(a + i * da, b + i * db);
  const next = a + 3 * da;
  return { q: `Quel nombre continue la suite : ${t.join(', ')}, … ?`, a: num(next), w: wrongNums(next, [b + 3 * db, t[5] + db, next + 1]) };
};
G.seqFibo = (L) => {
  const t = [ri(1, L === 4 ? 4 : 9), ri(1, L === 4 ? 5 : 9)];
  if (L === 5 && rnd() < 0.5) {
    t.push(ri(1, 5));
    while (t.length < 6) t.push(t[t.length - 1] + t[t.length - 2] + t[t.length - 3]);
    const next = t[5] + t[4] + t[3];
    return { q: `Chaque nombre est la somme des trois précédents. Quel nombre suit : ${t.join(', ')}, … ?`, a: num(next), w: wrongNums(next, [t[5] + t[4], next + 1, next - 3]) };
  }
  while (t.length < 6) t.push(t[t.length - 1] + t[t.length - 2]);
  const next = t[5] + t[4];
  return { q: `Quel nombre continue la suite : ${t.join(', ')}, … ?`, a: num(next), w: wrongNums(next, [t[5] + (t[5] - t[4]), next + 1, next - 1]) };
};
G.seqDouble = () => {
  const [m, k] = pick([[2, 1], [2, -1], [3, -1], [3, 1], [2, 2]]);
  const t = [ri(1, 4)];
  for (let i = 0; i < 4; i++) t.push(t[i] * m + k);
  const next = t[4] * m + k;
  if (t[1] <= t[0]) return null;
  return { q: `Quel nombre continue la suite : ${t.join(', ')}, … ?`, a: num(next), w: wrongNums(next, [t[4] * m, next + 2, t[4] + (t[4] - t[3])]) };
};
G.letterSeq = (L) => {
  let steps;
  if (L === 2) steps = [2, 2, 2, 2];
  else if (L === 3) steps = [3, 3, 3, 3];
  else if (L === 4) steps = pick([[1, 2, 1, 2], [-2, -2, -2, -2], [2, 1, 2, 1]]);
  else steps = pick([[1, 2, 3, 4], [-1, -2, -3, -4], [2, 3, 4, 5]]);
  const next = L <= 4 ? steps[0] : steps[3] + (steps[3] - steps[2]);
  const total = steps.reduce((s, x) => s + x, 0) + next;
  let i = total > 0 ? ri(0, 25 - total) : ri(-total, 25);
  const t = [i];
  for (const s of steps) t.push((i += s));
  const ans = i + next;
  if (t.some((x) => x < 0 || x > 25) || ans < 0 || ans > 25) return null;
  const w = [ans + 1, ans - 1, ans + (next > 0 ? 1 : -1) * 2].filter((x) => x >= 0 && x <= 25 && x !== ans).map(letter);
  if (w.length < 3) return null;
  return { q: `Quelle lettre continue la suite : ${t.map(letter).join(', ')}, … ?`, a: [letter(ans)], w };
};
G.letterPos = (L) => {
  if (L === 1) {
    const i = ri(1, 24);
    const after = rnd() < 0.6;
    const ans = after ? i + 1 : i - 1;
    return { q: `Quelle lettre vient juste ${after ? 'après' : 'avant'} ${letter(i)} dans l'alphabet ?`, a: [letter(ans)], w: [letter(i), letter(after ? i + 2 : i - 2), letter(after ? i - 1 : i + 1)].filter((x) => x !== letter(ans)) };
  }
  if (L === 2) {
    const n = ri(5, 20);
    return { q: `Quelle est la ${n}e lettre de l'alphabet ?`, a: [letter(n - 1)], w: [letter(n), letter(n - 2), letter(n + 1)] };
  }
  if (L === 3) {
    const k = ri(3, 6);
    const before = rnd() < 0.5;
    const i = before ? ri(k + 1, 25) : ri(0, 25 - k - 1);
    const ans = before ? i - k : i + k;
    return { q: `Quelle lettre se trouve ${k} rangs ${before ? 'avant' : 'après'} ${letter(i)} dans l'alphabet ?`, a: [letter(ans)], w: [letter(ans + 1), letter(ans - 1), letter(before ? ans + 2 : ans - 2)].filter(Boolean) };
  }
  const a = ri(0, 14);
  const b = a + 2 * ri(3, 5);
  if (b > 25) return null;
  const ans = (a + b) / 2;
  return { q: `Quelle lettre se trouve exactement au milieu entre ${letter(a)} et ${letter(b)} ?`, a: [letter(ans)], w: [letter(ans + 1), letter(ans - 1), letter(ans + 2)] };
};
const WORDS = ['CHAT', 'LION', 'KORA', 'DAKAR', 'TOUBA', 'SABAR', 'LOUGA', 'MATAM', 'KOLDA', 'THIES', 'MANGUE', 'BAOBAB', 'LUNE', 'SOLEIL', 'PIROGUE', 'TAMA', 'FLEUVE', 'ECOLE', 'LIVRE', 'PLUIE', 'SAVANE', 'MOUTON', 'JARDIN', 'MARCHE', 'POISSON', 'CIEL', 'FOOT', 'PORTE', 'TABLE', 'SINE', 'NIGER', 'BISSAP', 'RIZ', 'MIL'];
const shiftWord = (w, k) => [...w].map((ch, i) => letter(L26.indexOf(ch) + (typeof k === 'function' ? k(i) : k))).join('');
const okShift = (w, k) => [...w].every((ch, i) => {
  const j = L26.indexOf(ch) + (typeof k === 'function' ? k(i) : k);
  return j >= 0 && j <= 25;
});
G.code = (L) => {
  const kinds = L === 3 ? ['p1', 'rev'] : L === 4 ? ['p2', 'm1', 'p3'] : ['pos', 'swap'];
  const kind = pick(kinds);
  const shifts = { p1: 1, p2: 2, p3: 3, m1: -1, pos: (i) => i + 1 };
  const enc = (w) => (kind === 'rev' ? [...w].reverse().join('') : kind === 'swap' ? w.replace(/(.)(.)/g, '$2$1') : shiftWord(w, shifts[kind]));
  const pool = WORDS.filter((w) => (kind === 'rev' ? w !== [...w].reverse().join('') : kind === 'swap' ? w.length % 2 === 0 : okShift(w, shifts[kind])));
  if (pool.length < 2) return null;
  const [w1, w2] = shuffle(pool);
  const ans = enc(w2);
  const cands = [
    okShift(w2, 1) ? shiftWord(w2, 1) : null,
    okShift(w2, 2) ? shiftWord(w2, 2) : null,
    okShift(w2, -1) ? shiftWord(w2, -1) : null,
    [...ans].reverse().join(''),
    [...w2].reverse().join(''),
    ans.slice(1) + ans[0],
    ans.slice(0, -1) + letter(Math.min(25, L26.indexOf(ans[ans.length - 1]) + 1)),
  ].filter((x) => x && x !== ans && x !== w2);
  const w = [...new Set(cands)].slice(0, 3);
  if (w.length < 3) return null;
  return { q: `Dans un code secret, ${w1} s'écrit ${enc(w1)}. Comment s'écrit ${w2} ?`, a: [ans], w };
};
G.ages = (L) => {
  const [x, y] = shuffle(NAMES);
  if (L === 1) {
    const a = ri(5, 12);
    const d = ri(2, 6);
    return { q: `${x} a ${a} ans. ${y} a ${d} ans de plus que ${x}. Quel âge a ${y} ?`, a: num(a + d), w: wrongNums(a + d, [a - d, a, a + d + 1]) };
  }
  if (L === 2) {
    const a = ri(10, 20);
    const d = ri(2, 6);
    const n = ri(3, 8);
    const ans = a - d + n;
    return { q: `${x} a ${a} ans. ${y} a ${d} ans de moins. Quel âge aura ${y} dans ${n} ans ?`, a: num(ans), w: wrongNums(ans, [a + d + n, a - d, a + n]) };
  }
  if (L === 3) {
    const s = ri(4, 12);
    const k = pick([2, 3, 4]);
    const n = ri(3, 9);
    const ans = s * k + n;
    return { q: `La mère de ${x} a ${k} fois l'âge de ${x}, qui a ${s} ans. Quel âge aura sa mère dans ${n} ans ?`, a: num(ans), w: wrongNums(ans, [(s + n) * k, s * k, ans + n]) };
  }
  if (L === 4) {
    const a = ri(2, 9);
    const ans = 3 * a;
    const boy = pick(['Cheikh', 'Ibou', 'Lamine', 'Moussa', 'Oumar', 'Pape', 'Samba', 'Thierno']);
    return { q: `Dans ${a} ans, ${boy} aura le double de l'âge qu'il avait il y a ${a} ans. Quel âge a ${boy} aujourd'hui ?`, a: num(ans), w: wrongNums(ans, [2 * a, 4 * a, ans + a]) };
  }
  const k = pick([3, 4, 5]);
  const s = ri(5, 13);
  const n = s * (k - 2);
  if (k * s > 65) return null;
  return { q: `Un père a ${k} fois l'âge de son fils. Dans ${n} ans, il n'aura plus que le double de son âge. Quel âge a le fils aujourd'hui ?`, a: num(s), w: wrongNums(s, [k * s, s + n, n]) };
};
G.clock = (L) => {
  const h = ri(1, 11);
  const m = L <= 2 ? 0 : L <= 4 ? 30 : pick([15, 45]);
  let ang = Math.abs(30 * h - 5.5 * m);
  if (ang > 180) ang = 360 - ang;
  const naive = Math.min(Math.abs(30 * h - 6 * m), 360 - Math.abs(30 * h - 6 * m));
  return {
    q: `Quel angle, en degrés, forment les aiguilles d'une montre à ${h} h${m ? ' ' + m : ''} ?`,
    a: num(ang, '°'),
    w: wrongNums(ang, [naive, ang + 15, 360 - ang].filter((x) => x !== ang), 15),
  };
};
G.timeAdd = (L) => {
  if (L <= 3) {
    const start = ri(6, 22) * 60 + 5 * ri(0, 11);
    const add = L === 2 ? 5 * ri(4, 11) : ri(1, 6) * 60 + 5 * ri(1, 11);
    const s = hm(start);
    const r = hm(start + add);
    const addTxt = add >= 60 ? `${Math.floor(add / 60)} h ${String(add % 60).padStart(2, '0')}` : `${add} minutes`;
    return { q: `Il est ${s.text}. Quelle heure sera-t-il dans ${addTxt} ?`, a: [r.text, ...r.alts], w: [hm(start + add + 60).text, hm(start + add - 10).text, hm(start + add + 40).text] };
  }
  const h0 = pick([0, 6, 9, 12, 18]);
  const n = ri(30, 200);
  const ans = (h0 + n) % 24;
  const start = h0 === 0 ? 'minuit' : h0 === 12 ? 'midi' : `${h0} h`;
  return { q: `Il est ${start}. Quelle heure sera-t-il dans ${n} heures ?`, a: [`${ans} h`, `${ans}h`, String(ans), `${ans} h 00`], w: [(ans + 1) % 24, (ans + 23) % 24, (ans + 12) % 24].map((x) => `${x} h`) };
};
G.timeDiff = () => {
  const a = ri(7, 14) * 60 + 5 * ri(0, 11);
  const b = a + ri(1, 5) * 60 + 5 * ri(1, 11);
  const ans = b - a;
  return { q: `Combien de minutes s'écoulent entre ${hm(a).text} et ${hm(b).text} ?`, a: num(ans), w: wrongNums(ans, [ans + 40, ans - 40, ans + 60]) };
};
G.calendar = (L) => {
  const d0 = ri(0, 6);
  if (L === 2) {
    const n = ri(8, 20);
    return { q: `Si nous sommes ${DAYS[d0]}, quel jour serons-nous dans ${n} jours ?`, a: [day(d0 + n)], w: wrongDays(d0 + n) };
  }
  if (L === 3) {
    const a = ri(1, 9);
    const b = ri(15, 30);
    return { q: `Si le ${a === 1 ? '1er' : a} du mois est un ${DAYS[d0]}, quel jour sera le ${b} du même mois ?`, a: [day(d0 + b - a)], w: wrongDays(d0 + b - a) };
  }
  if (L === 4) {
    const n = ri(30, 150);
    return { q: `Si nous sommes ${DAYS[d0]}, quel jour était-on il y a ${n} jours ?`, a: [day(d0 - n)], w: wrongDays(d0 - n) };
  }
  const MONTHS = [['mars', 31], ['avril', 30], ['mai', 31], ['juin', 30], ['juillet', 31], ['août', 31], ['septembre', 30], ['octobre', 31], ['novembre', 30], ['décembre', 31]];
  const i = ri(0, MONTHS.length - 3);
  const j = i + ri(1, 2);
  const d2 = pick([1, 1, 10, 15, 20]);
  let off = d2 - 1;
  for (let k = i; k < j; k++) off += MONTHS[k][1];
  return { q: `Si le 1er ${MONTHS[i][0]} est un ${DAYS[d0]}, quel jour sera le ${d2 === 1 ? '1er' : d2} ${MONTHS[j][0]} ?`, a: [day(d0 + off)], w: wrongDays(d0 + off) };
};
G.missingOp = (L) => {
  if (L === 1) {
    if (rnd() < 0.5) {
      const a = ri(3, 15);
      const x = ri(2, 15);
      return { q: `Quel nombre manque : ${a} + ? = ${a + x}`, a: num(x), w: wrongNums(x, [x + 1, x - 1, a + x]) };
    }
    const a = ri(2, 9);
    const x = ri(2, 9);
    return { q: `Quel nombre manque : ${a} × ? = ${a * x}`, a: num(x), w: wrongNums(x, [x + 1, x - 1, a * x - a]) };
  }
  if (L === 2) {
    const a = ri(11, 49);
    const x = ri(12, 60);
    return rnd() < 0.5
      ? { q: `Quel nombre manque : ? − ${a} = ${x}`, a: num(x + a), w: wrongNums(x + a, [x - a > 0 ? x - a : x + a + 10, x + a + 10, x + a - 1]) }
      : ((m, y) => ({ q: `Quel nombre manque : ${m} × ? = ${m * y}`, a: num(y), w: wrongNums(y, [y + 1, y - 1, m]) }))(ri(6, 12), ri(6, 12));
  }
  if (L === 3) {
    const d = ri(3, 9);
    const r = ri(6, 15);
    return { q: `Quel nombre manque : ? ÷ ${d} = ${r}`, a: num(d * r), w: wrongNums(d * r, [d + r, d * r + d, d * r - d]) };
  }
  if (L === 4) {
    const a = ri(2, 6);
    const x = ri(4, 15);
    const b = ri(1, 12);
    return { q: `Quel nombre manque : ${a} × ? + ${b} = ${a * x + b}`, a: num(x), w: wrongNums(x, [x + 1, (a * x + b) / a > x ? Math.round((a * x + b) / a) + 1 : x + 2, x - 1]) };
  }
  if (rnd() < 0.5) {
    const n = ri(11, 25);
    return { q: `Quel nombre, multiplié par lui-même, donne ${n * n} ?`, a: num(n), w: wrongNums(n, [n + 1, n - 1, n + 2]) };
  }
  const a = ri(3, 7);
  const c = ri(2, a - 1);
  const x = ri(4, 15);
  const b = ri(1, 9);
  const d = (a - c) * x - b;
  if (d <= 0) return null;
  return { q: `Quel nombre x vérifie : ${a} × x − ${b} = ${c} × x + ${d} ?`, a: num(x), w: wrongNums(x, [x + 1, x - 1, x + 2]) };
};
G.ruleOfThree = (L) => {
  if (L === 3) {
    const unit = 50 * ri(5, 16);
    const q1 = ri(2, 5);
    let q2 = ri(3, 9);
    if (q2 === q1) q2++;
    const item = pick([['kg de riz', 'coûtent'], ['litres de lait', 'coûtent'], ['cahiers', 'coûtent'], ['kg de mangues', 'coûtent']]);
    return { q: `${q1} ${item[0]} ${item[1]} ${fmt(unit * q1)} F. Combien coûtent ${q2} ${item[0]}, en francs ?`, a: num(unit * q2, 'F'), w: wrongNums(unit * q2, [unit * q1 + unit, unit * (q2 + 1), unit * (q2 - 1)], unit) };
  }
  if (L === 4) {
    const total = pick([24, 30, 36, 40, 48, 60, 72]);
    const divs = range(total + 1).filter((d) => d >= 2 && d <= 12 && total % d === 0);
    const [w1, w2] = shuffle(divs);
    if (!w2) return null;
    const ans = total / w2;
    return { q: `${w1} ouvriers construisent un mur en ${total / w1} jours. Combien de jours faudrait-il à ${w2} ouvriers, au même rythme ?`, a: num(ans), w: wrongNums(ans, [(total / w1) * (w2 / w1), (total / w1) + (w2 - w1), ans + 1]) };
  }
  const [a, b, ans] = pick([[6, 3, 2], [12, 6, 4], [4, 12, 3], [10, 15, 6], [20, 30, 12], [8, 24, 6], [6, 12, 4], [3, 6, 2], [9, 18, 6], [15, 10, 6]]);
  return { q: `Un robinet remplit une cuve en ${a} heures, un autre en ${b} heures. Ensemble, en combien d'heures la remplissent-ils ?`, a: num(ans, 'h'), w: wrongNums(ans, [(a + b) / 2, Math.abs(a - b), a + b]) };
};
G.speed = (L) => {
  if (L === 3) {
    const v = 10 * ri(4, 9);
    const t = ri(2, 5);
    return { q: `Un car roule à ${v} km/h pendant ${t} heures. Quelle distance parcourt-il, en kilomètres ?`, a: num(v * t, 'km'), w: wrongNums(v * t, [v + t, v * (t + 1), v * t - v]) };
  }
  if (L === 4) {
    const v = 10 * ri(4, 10);
    const t = pick([1.5, 2.5, 3.5, 4.5]);
    const d = v * t;
    const h = Math.floor(t);
    return { q: `Un car parcourt ${d} km à ${v} km/h. Combien de temps dure le trajet ?`, a: [`${h} h 30`, `${h}h30`, `${h} h 30 min`, `${h * 60 + 30} minutes`], w: [`${h} h 50`, `${h + 1} h`, `${h} h`] };
  }
  const [a, b, ans] = pick([[60, 40, 48], [30, 60, 40], [40, 120, 60], [50, 75, 60], [20, 30, 24], [60, 90, 72], [45, 90, 60], [80, 120, 96], [100, 150, 120]]);
  return { q: `Un cycliste fait l'aller à ${a} km/h et le retour, sur la même route, à ${b} km/h. Quelle est sa vitesse moyenne sur l'aller-retour, en km/h ?`, a: num(ans, 'km/h'), w: wrongNums(ans, [(a + b) / 2, ans + 2, Math.max(a, b) - Math.min(a, b)]) };
};
G.percent = (L) => {
  if (L === 3) {
    const p = pick([5, 10, 20, 25, 50, 75]);
    const n = 20 * ri(2, 40);
    const ans = (n * p) / 100;
    if (ans !== Math.round(ans)) return null;
    return { q: `Combien font ${p} % de ${fmt(n)} ?`, a: num(ans), w: wrongNums(ans, [n / p > 1 ? Math.round(n / p) : ans + 3, ans * 2, ans + p]) };
  }
  if (L === 4) {
    const p = pick([10, 20, 50]);
    const base = pick([1000, 2000, 5000, 10000]);
    const ans = base * (1 + p / 100) * (1 - p / 100);
    return { q: `Un prix de ${fmt(base)} F augmente de ${p} %, puis baisse de ${p} %. Quel est le nouveau prix, en francs ?`, a: num(ans, 'F'), w: wrongNums(ans, [base, base * (1 + p / 100), base * (1 - p / 100)]) };
  }
  const p = pick([20, 25, 50]);
  const orig = 100 * ri(2, 20);
  const v = orig * (1 + p / 100);
  return { q: `Après une hausse de ${p} %, un article coûte ${fmt(v)} F. Combien coûtait-il avant la hausse, en francs ?`, a: num(orig, 'F'), w: wrongNums(orig, [v * (1 - p / 100), v - p, orig + 100]) };
};
const RELS = [
  { more: 'court plus vite que', less: 'court moins vite que', top: 'Qui court le plus vite ?', bottom: 'Qui court le moins vite ?', nth: (o) => `Qui est le ${o} plus rapide ?` },
  { more: 'a plus de billes que', less: 'a moins de billes que', top: 'Qui a le plus de billes ?', bottom: 'Qui a le moins de billes ?', nth: (o) => `Qui arrive en ${o} position pour le nombre de billes, du plus au moins ?` },
  { more: "habite plus loin de l'école que", less: "habite plus près de l'école que", top: "Qui habite le plus loin de l'école ?", bottom: "Qui habite le plus près de l'école ?", nth: (o) => `Qui habite le ${o} plus loin de l'école ?` },
  { more: 'a marqué plus de buts que', less: 'a marqué moins de buts que', top: 'Qui a marqué le plus de buts ?', bottom: 'Qui a marqué le moins de buts ?', nth: (o) => `Qui est le ${o} meilleur buteur ?` },
];
G.order = (L) => {
  const n = L <= 2 ? 3 : L <= 4 ? 4 : 5;
  const names = shuffle(NAMES).slice(0, n);
  const rel = pick(RELS);
  const st = shuffle(range(n - 1)).map((i) => (rnd() < 0.5 ? `${names[i]} ${rel.more} ${names[i + 1]}` : `${names[i + 1]} ${rel.less} ${names[i]}`));
  let idx;
  let ask;
  if (L <= 3) [idx, ask] = rnd() < 0.5 ? [0, rel.top] : [n - 1, rel.bottom];
  else if (L === 4) [idx, ask] = [1, rel.nth('deuxième')];
  else [idx, ask] = pick([[1, rel.nth('deuxième')], [2, rel.nth('troisième')]]);
  const others = names.filter((_, i) => i !== idx);
  return { q: `${st.join('. ')}. ${ask}`, a: [names[idx]], w: shuffle(others).slice(0, 3) };
};
const DIRS = ['le nord', "l'est", 'le sud', "l'ouest"];
const dirAns = (i) => {
  const d = DIRS[((i % 4) + 4) % 4];
  return [cap(d), d.replace(/^le |^l'/, '')];
};
G.directions = (L) => {
  if (L <= 4 && rnd() < 0.8) {
    const nt = L === 2 ? 1 : L === 3 ? 2 : 3;
    const turns = range(nt).map(() => (L >= 4 && rnd() < 0.3 ? 2 : pick([1, -1])));
    const s = ri(0, 3);
    const end = s + turns.reduce((a, b) => a + b, 0);
    const txt = turns.map((t) => (t === 1 ? 'à droite' : t === -1 ? 'à gauche' : 'd’un demi-tour')).join(', puis ');
    return { q: `Vous regardez vers ${DIRS[s]}. Vous tournez ${txt}. Vers où regardez-vous maintenant ?`, a: dirAns(end), w: [1, 2, 3].map((k) => cap(DIRS[(((end + k) % 4) + 4) % 4])) };
  }
  if (L === 4) {
    const a = ri(4, 12);
    const b = ri(1, a - 1);
    return { q: `Vous marchez ${a} km vers le nord, puis ${b} km vers le sud. À combien de kilomètres du point de départ êtes-vous ?`, a: num(a - b, 'km'), w: wrongNums(a - b, [a + b, a, b]) };
  }
  const [a, b, c] = pick([[3, 4, 5], [6, 8, 10], [5, 12, 13], [8, 15, 17], [9, 12, 15], [12, 16, 20], [7, 24, 25], [30, 40, 50]]);
  return { q: `Vous marchez ${a} km vers le nord, puis ${b} km vers l'est. À quelle distance à vol d'oiseau êtes-vous du départ, en km ?`, a: num(c, 'km'), w: wrongNums(c, [a + b, Math.abs(b - a), c + 1]) };
};
const FNS = {
  3: [['2n', (n) => 2 * n], ['n+5', (n) => n + 5], ['3n', (n) => 3 * n], ['2n+1', (n) => 2 * n + 1]],
  4: [['n²', (n) => n * n], ['3n−1', (n) => 3 * n - 1], ['4n+2', (n) => 4 * n + 2], ['2n−3', (n) => 2 * n - 3]],
  5: [['n²+1', (n) => n * n + 1], ['n³', (n) => n ** 3], ['n(n+1)', (n) => n * (n + 1)], ['n²−n', (n) => n * n - n], ['2n²', (n) => 2 * n * n]],
};
G.numAnalogy = (L) => {
  const fns = FNS[Math.max(3, L)];
  const [, f] = pick(fns);
  const xs = shuffle(range(8).map((i) => i + 2)).slice(0, 4).sort((a, b) => a - b);
  const [a, b, c, d] = rnd() < 0.5 ? xs : [xs[0], xs[1], xs[3], xs[2]];
  if ([a, b, c, d].some((x) => f(x) < 0)) return null;
  const ans = f(d);
  const others = fns.map(([, g]) => g(d)).filter((v) => v !== ans);
  return { q: `Si ${a} donne ${f(a)}, ${b} donne ${f(b)} et ${c} donne ${f(c)}, que donne ${d} ?`, a: num(ans), w: wrongNums(ans, [...others, ans + 1]) };
};
G.intrus = (L) => {
  let set;
  let odd;
  if (L === 1) {
    set = shuffle(range(20).map((i) => 2 * (i + 1))).slice(0, 3);
    odd = 2 * ri(1, 19) + 1;
  } else if (L === 2) {
    set = shuffle(range(15).map((i) => 5 * (i + 1))).slice(0, 3);
    odd = 5 * ri(1, 14) + ri(1, 4);
  } else if (L === 3) {
    set = shuffle(range(10).map((i) => (i + 2) ** 2)).slice(0, 3);
    odd = pick([18, 27, 30, 40, 45, 50, 60, 72, 80, 90]);
  } else if (L === 4) {
    set = shuffle([7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47]).slice(0, 3);
    odd = pick([21, 27, 33, 39, 49, 51, 57, 63, 77, 91]);
  } else {
    set = shuffle(range(12).map((i) => 7 * (i + 3))).slice(0, 3);
    odd = 7 * ri(3, 14) + ri(1, 6);
  }
  if (set.includes(odd)) return null;
  const all = shuffle([...set, odd]);
  return { q: `Quel nombre est l'intrus : ${all.join(', ')} ?`, a: [String(odd)], w: set.map(String), c: true };
};
const SHAPES = ['rond', 'carré', 'triangle', 'étoile', 'losange', 'cœur'];
G.shapes = (L) => {
  const motif = pick(L === 1 ? [[0, 1], [0, 1, 2]] : [[0, 0, 1], [0, 1, 1], [0, 1, 2], [0, 1, 2, 3]]);
  const map = shuffle(SHAPES).slice(0, 4);
  const item = (k) => map[motif[k % motif.length]];
  if (L <= 2) {
    const shown = motif.length * 2 + (L === 2 ? 1 : 0);
    const ans = item(shown);
    return { q: `Quelle forme continue la suite : ${range(shown).map(item).join(', ')}, … ?`, a: [cap(ans)], w: shuffle(map.filter((x) => x !== ans)).slice(0, 3).map(cap) };
  }
  const n = ri(10, 25);
  const ans = item(n - 1);
  return { q: `La suite « ${range(motif.length * 2).map(item).join(', ')}, … » se répète toujours de la même façon. Quelle est la ${n}e forme ?`, a: [cap(ans)], w: shuffle(map.filter((x) => x !== ans)).slice(0, 3).map(cap) };
};
const ANIMALS = [['chats', 4], ['chiens', 4], ['poules', 2], ['canards', 2], ['moutons', 4], ['araignées', 8], ['fourmis', 6]];
G.legs = (L) => {
  if (L <= 2) {
    const kinds = shuffle(ANIMALS).slice(0, L === 1 ? 2 : 3);
    const ns = kinds.map(() => ri(1, 5));
    const ans = kinds.reduce((s, [, l], i) => s + l * ns[i], 0);
    return { q: `Combien de pattes ont, au total, ${kinds.map(([n], i) => `${ns[i]} ${n}`).join(' et ')} ?`, a: num(ans), w: wrongNums(ans, [ans + 2, ans - 2, ns.reduce((s, x) => s + x, 0) * 4]) };
  }
  const h = ri(8, 30);
  const m = ri(2, h - 2);
  const legs = 2 * (h - m) + 4 * m;
  return { q: `Dans une cour, il y a des poules et des moutons : ${h} têtes et ${legs} pattes en tout. Combien y a-t-il de moutons ?`, a: num(m), w: wrongNums(m, [h - m, legs / 4, m + 2]) };
};
G.counting = (L) => {
  const kind = L === 2 ? pick(['cuts', 'posts']) : L === 3 ? pick(['posts', 'digitsPages']) : L === 4 ? pick(['circle', 'hands', 'lily', 'digitsPages']) : pick(['hands', 'tournament', 'digitCount', 'bottle', 'stairs', 'digitsPages']);
  if (kind === 'cuts') {
    const n = ri(3, 12);
    return { q: `Combien de coups de ciseaux faut-il pour couper une corde en ${n} morceaux ?`, a: num(n - 1), w: wrongNums(n - 1, [n, n + 1, n - 2]) };
  }
  if (kind === 'posts') {
    const s = pick([2, 3, 4, 5, 10]);
    const len = s * ri(4, 15);
    return { q: `On plante un piquet tous les ${s} m le long d'une clôture droite de ${len} m, y compris aux deux bouts. Combien de piquets faut-il ?`, a: num(len / s + 1), w: wrongNums(len / s + 1, [len / s, len / s + 2, len / s - 1]) };
  }
  if (kind === 'circle') {
    const s = pick([3, 4, 5, 6, 8, 10]);
    const len = s * ri(5, 20);
    return { q: `Autour d'un rond-point de ${len} m de tour, on plante un arbre tous les ${s} m. Combien d'arbres faut-il ?`, a: num(len / s), w: wrongNums(len / s, [len / s + 1, len / s - 1, len / s + 2]) };
  }
  if (kind === 'hands') {
    const n = pick([4, 6, 7, 8, 9, 10, 12]);
    return { q: `${n} personnes se serrent toutes la main une fois. Combien de poignées de main y a-t-il ?`, a: num((n * (n - 1)) / 2), w: wrongNums((n * (n - 1)) / 2, [n * (n - 1), n * n, n]) };
  }
  if (kind === 'lily') {
    const dd = ri(12, 60);
    return { q: `Un nénuphar double de surface chaque jour et couvre tout l'étang en ${dd} jours. En combien de jours couvre-t-il la moitié de l'étang ?`, a: num(dd - 1), w: wrongNums(dd - 1, [dd / 2, dd - 2, dd + 1].map(Math.round)) };
  }
  if (kind === 'tournament') {
    const n = pick([8, 16, 24, 32, 48, 64, 128]);
    return { q: `Un tournoi à élimination directe réunit ${n} joueurs. Combien de matchs faut-il jouer pour désigner le vainqueur ?`, a: num(n - 1), w: wrongNums(n - 1, [n / 2, n, Math.log2(n) % 1 === 0 ? Math.log2(n) : n - 2]) };
  }
  if (kind === 'digitsPages') {
    const n = ri(15, 150);
    const digits = Math.min(n, 9) + 2 * Math.max(0, Math.min(n, 99) - 9) + 3 * Math.max(0, n - 99);
    return { q: `Combien de chiffres faut-il écrire pour numéroter les pages d'un livre de 1 à ${n} ?`, a: num(digits), w: wrongNums(digits, [n, 2 * n, digits + 9]) };
  }
  if (kind === 'digitCount') {
    const N = ri(30, 120);
    const d = ri(1, 9);
    let c = 0;
    for (let i = 1; i <= N; i++) for (const ch of String(i)) if (ch === String(d)) c++;
    return { q: `Combien de fois le chiffre ${d} apparaît-il quand on écrit tous les nombres de 1 à ${N} ?`, a: num(c), w: wrongNums(c, [c - 1, c + 1, Math.floor(N / 10)]) };
  }
  if (kind === 'bottle') {
    const dd = 10 * ri(5, 20);
    const small = 5 * ri(1, 6);
    const total = dd + 2 * small;
    return { q: `Une bouteille et son bouchon coûtent ensemble ${fmt(total)} F. La bouteille coûte ${fmt(dd)} F de plus que le bouchon. Combien coûte le bouchon, en francs ?`, a: num(small, 'F'), w: wrongNums(small, [total - dd, small * 2, small + 5]) };
  }
  const f1 = ri(2, 4);
  const s = ri(12, 20);
  const f2 = ri(5, 9);
  return { q: `Pour monter du rez-de-chaussée au ${f1}e étage, on gravit ${f1 * s} marches. Combien de marches faut-il gravir pour monter du rez-de-chaussée au ${f2}e étage ?`, a: num(f2 * s), w: wrongNums(f2 * s, [Math.round(((f1 * s) / (f1 + 1)) * (f2 + 1)), (f2 + 1) * s, f2 * s - s]) };
};

// ------------------------------------------------------------------ questions écrites à la main (raisonnement verbal, parenté, énigmes)
const HAND = [
  [1, '~Pied est à chaussure ce que main est à… ?', 'Gant', ['Bras', 'Doigt', 'Bague']],
  [1, '~Oiseau est à nid ce que abeille est à… ?', 'Ruche', ['Miel', 'Fleur', 'Arbre']],
  [1, '~Chaud est à froid ce que jour est à… ?', 'Nuit', ['Soleil', 'Matin', 'Midi']],
  [1, '~Quel est l’intrus : mangue, papaye, carotte, banane ?', 'Carotte', ['Mangue', 'Papaye', 'Banane']],
  [1, '~Quel est l’intrus : rouge, bleu, chaise, vert ?', 'Chaise', ['Rouge', 'Bleu', 'Vert']],
  [1, '~Quel est l’intrus : lundi, mars, mercredi, vendredi ?', 'Mars', ['Lundi', 'Mercredi', 'Vendredi']],
  [1, '~Quel est l’intrus : kora, djembé, marteau, balafon ?', 'Marteau', ['Kora', 'Djembé', 'Balafon']],
  [1, '~Lait est à vache ce que miel est à… ?', 'Abeille', ['Fleur', 'Ruche', 'Sucre']],
  [1, '~Grand est à petit ce que lourd est à… ?', 'Léger', ['Gros', 'Fort', 'Lent']],
  [1, 'Sur un dé classique, quelle face est opposée au 6 ?', '1;un', ['2', '3', '5']],
  [1, 'Sur un dé classique, quelle face est opposée au 2 ?', '5;cinq', ['3', '4', '6']],
  [2, '~Dakar est au Sénégal ce que Bamako est au… ?', 'Mali', ['Niger', 'Burkina Faso', 'Ghana']],
  [2, '~Œil est à voir ce que oreille est à… ?', 'Entendre', ['Parler', 'Sentir', 'Toucher']],
  [2, '~Plume est à oiseau ce que écaille est à… ?', 'Poisson', ['Chat', 'Mouton', 'Oiseau']],
  [2, '~Lion est à rugir ce que chien est à… ?', 'Aboyer', ['Miauler', 'Bêler', 'Hennir']],
  [2, '~Poule est à poussin ce que vache est à… ?', 'Veau', ['Agneau', 'Poulain', 'Chevreau']],
  [2, '~Médecin est à hôpital ce que professeur est à… ?', 'École', ['Marché', 'Mosquée', 'Stade']],
  [2, '~Quel est l’intrus : triangle, carré, cercle, cube ?', 'Cube', ['Triangle', 'Carré', 'Cercle']],
  [2, '~Quel est l’intrus : fer, cuivre, bois, or ?', 'Bois', ['Fer', 'Cuivre', 'Or']],
  [2, '~Quel est l’intrus : Nil, Niger, Sahara, Congo ?', 'Sahara', ['Nil', 'Niger', 'Congo']],
  [2, '~Quel est l’intrus : Dakar, Thiès, Bamako, Kaolack ?', 'Bamako', ['Dakar', 'Thiès', 'Kaolack']],
  [2, '~Quel est l’intrus : aigle, autruche, pigeon, chauve-souris ?', 'Chauve-souris', ['Aigle', 'Autruche', 'Pigeon']],
  [2, 'Le frère de mon père est mon… ?', 'Oncle;mon oncle', ['Cousin', 'Neveu', 'Grand-père']],
  [2, 'La mère de ma mère est ma… ?', 'Grand-mère;grand mère;mamie', ['Tante', 'Cousine', 'Belle-mère']],
  [2, 'Combien de mois de l’année ont exactement 30 jours ?', '4;quatre', ['5', '6', '7']],
  [3, '~Pinceau est au peintre ce que bistouri est au… ?', 'Chirurgien', ['Boucher', 'Menuisier', 'Couturier']],
  [3, '~Livre est à bibliothèque ce que tableau est à… ?', 'Musée', ['Peintre', 'Mur', 'Cadre']],
  [3, '~Arbre est à forêt ce que soldat est à… ?', 'Armée', ['Fusil', 'Général', 'Guerre']],
  [3, '~Pilote est à avion ce que capitaine est à… ?', 'Navire', ['Équipe', 'Port', 'Mer']],
  [3, '~Cheval est à hennir ce que mouton est à… ?', 'Bêler', ['Meugler', 'Braire', 'Barrir']],
  [3, '~Quel est l’intrus : lion, tigre, guépard, crocodile ?', 'Crocodile', ['Lion', 'Tigre', 'Guépard']],
  [3, '~Quel est l’intrus : Mercure, Mars, Lune, Jupiter ?', 'Lune', ['Mercure', 'Mars', 'Jupiter']],
  [3, '~Quel est l’intrus : baleine, dauphin, requin, phoque ?', 'Requin', ['Baleine', 'Dauphin', 'Phoque']],
  [3, '~Quel est l’intrus : violon, guitare, kora, flûte ?', 'Flûte', ['Violon', 'Guitare', 'Kora']],
  [3, 'La fille de ma sœur est ma… ?', 'Nièce;ma nièce', ['Cousine', 'Tante', 'Petite-fille']],
  [3, 'Le fils de mon oncle est mon… ?', 'Cousin;mon cousin', ['Neveu', 'Frère', 'Oncle']],
  [3, 'Le mari de ma sœur est mon… ?', 'Beau-frère;beau frère', ['Cousin', 'Oncle', 'Gendre']],
  [3, 'Combien de lundis un mois peut-il compter au maximum ?', '5;cinq', ['4', '6', '3']],
  [3, 'Combien de chaussettes faut-il prendre au hasard, dans le noir, dans un tiroir de chaussettes blanches et noires, pour être sûr d’avoir une paire de la même couleur ?', '3;trois', ['2', '4', '5']],
  [3, 'Si 3 chats attrapent 3 souris en 3 minutes, combien de chats faut-il pour attraper 100 souris en 100 minutes ?', '3;trois', ['100', '33', '10']],
  [4, '~Quel est l’intrus : carré, rectangle, losange, triangle ?', 'Triangle', ['Carré', 'Rectangle', 'Losange']],
  [4, '~Quel est l’intrus : sérère, wolof, diola, swahili ?', 'Swahili', ['Sérère', 'Wolof', 'Diola']],
  [4, '~Quel est l’intrus : Gorée, Saint-Louis, Ngor, Carabane ?', 'Saint-Louis', ['Gorée', 'Ngor', 'Carabane']],
  [4, '~Heure est à minute ce que minute est à… ?', 'Seconde', ['Jour', 'Semaine', 'Heure']],
  [4, '~Écrivain est à roman ce que compositeur est à… ?', 'Symphonie', ['Tableau', 'Statue', 'Poème']],
  [4, '~Tous les « bliks » sont des « bloks » et certains « bloks » sont verts. Que peut-on conclure ?', 'On ne peut pas savoir si des bliks sont verts', ['Tous les bliks sont verts', 'Aucun blik n’est vert', 'Tous les bloks sont des bliks']],
  [4, '~Tous les élèves de la classe parlent wolof. Modou est dans la classe. Que peut-on conclure ?', 'Modou parle wolof', ['Modou ne parle que wolof', 'Modou est sénégalais', 'On ne peut rien conclure']],
  [4, 'La mère de mon mari est ma… ?', 'Belle-mère;belle mère', ['Grand-mère', 'Tante', 'Belle-sœur']],
  [4, 'Le père de mon cousin, qui n’est pas le frère de ma mère, est… ?', 'Mon oncle;oncle', ['Mon grand-père', 'Mon père', 'Mon neveu']],
  [4, 'Combien de fois par jour les aiguilles d’une montre forment-elles un angle droit ? (indice : plus de 24)', '44;quarante-quatre', ['24', '48', '22']],
  [4, 'Combien de carrés de toutes tailles compte un quadrillage de 2 cases sur 2 ?', '5;cinq', ['4', '6', '8']],
  [5, 'Combien de carrés de toutes tailles compte un quadrillage de 3 cases sur 3 ?', '14;quatorze', ['9', '10', '13']],
  [5, 'Combien de fois par jour les aiguilles des heures et des minutes se superposent-elles ?', '22;vingt-deux', ['24', '12', '23']],
  [5, 'La sœur de la mère de mon père est ma… ?', 'Grand-tante;grand tante', ['Tante', 'Cousine', 'Arrière-grand-mère']],
  [5, '« Je n’ai ni frère ni sœur, mais le père de cet homme est le fils de mon père. » Qui est cet homme ?', 'Mon fils;fils', ['Moi-même', 'Mon père', 'Mon neveu']],
  [5, '~Certains élèves sont sportifs. Tous les sportifs se lèvent tôt. Que peut-on affirmer ?', 'Certains élèves se lèvent tôt', ['Tous les élèves se lèvent tôt', 'Aucun élève ne se lève tôt', 'Tous ceux qui se lèvent tôt sont sportifs']],
  [3, '~Tous les mammifères respirent de l’air. Les baleines sont des mammifères. Que peut-on conclure ?', 'Les baleines respirent de l’air', ['Les baleines sont des poissons', 'Tous ceux qui respirent de l’air sont des baleines', 'On ne peut rien conclure']],
  [5, '~Si « tous les A sont B » et « aucun B n’est C », alors… ?', 'Aucun A n’est C', ['Tous les C sont A', 'Certains A sont C', 'Tous les B sont A']],
  [5, '~Quel est l’intrus : 2, 3, 5, 9, 11 ?', '9', ['2', '3', '11']],
  [5, '~Quel est l’intrus : octogone, hexagone, pentagone, cylindre ?', 'Cylindre', ['Octogone', 'Hexagone', 'Pentagone']],
  [5, 'Un escargot monte un poteau de 12 m : 4 m le jour, il glisse de 3 m la nuit. En combien de jours atteint-il le sommet ?', '9;neuf;9 jours', ['12', '8', '10']],
  [5, 'Combien d’allumettes faut-il pour former 3 carrés côte à côte, en ligne ?', '10;dix', ['12', '9', '8']],
];

// ------------------------------------------------------------------ pioches par niveau
const POOLS = {
  1: ['seqArith', 'letterPos', 'missingOp', 'ages', 'shapes', 'intrus', 'legs'],
  2: ['seqArith', 'seqGeom', 'seqSquares', 'seqMissing', 'letterSeq', 'letterPos', 'ages', 'clock', 'timeAdd', 'calendar', 'missingOp3', 'order', 'directions', 'intrus', 'shapes', 'counting', 'legs'],
  3: ['seqDiffInc', 'seqGeom', 'seqMissing', 'letterSeq', 'letterPos', 'code', 'ages', 'timeAdd', 'timeDiff', 'calendar', 'missingOp', 'ruleOfThree', 'speed', 'percent', 'order', 'directions', 'numAnalogy', 'intrus', 'shapes', 'legs', 'counting'],
  4: ['seqSquares', 'seqDiffInc', 'seqAlt', 'seqInterleave', 'seqFibo', 'letterSeq', 'letterPos', 'code', 'ages', 'clock', 'timeAdd', 'calendar', 'missingOp', 'ruleOfThree', 'speed', 'percent', 'order', 'directions', 'numAnalogy', 'intrus', 'counting', 'legs'],
  5: ['seqSquares', 'seqDouble', 'seqAlt', 'seqInterleave', 'seqFibo', 'seqDiffInc', 'letterSeq', 'code', 'ages', 'clock', 'calendar', 'missingOp', 'ruleOfThree', 'speed', 'percent', 'order', 'directions', 'numAnalogy', 'intrus', 'counting', 'counting', 'legs'],
};
G.missingOp3 = () => G.missingOp(3);

const clean = (s) => String(s).replace(/[|;]/g, ',').trim();
const lines = ['# Thème : Psychotechnique — généré par tools/genie/psycho.js (ne pas modifier à la main : relancer le script)'];
const seen = new Set();
const summary = {};
for (const L of [1, 2, 3, 4, 5]) {
  const need = Math.max(0, TARGET - counts[L]);
  const out = [];
  for (const [lv, q, a, w] of HAND) {
    if (lv !== L || out.length >= need) continue;
    out.push(`${L}|${q}|${a}|${w.map(clean).join('|')}`);
    seen.add(normalize(q));
  }
  let guard = 0;
  while (out.length < need && guard++ < 20000) {
    const name = pick(POOLS[L]);
    const r = G[name](L);
    if (r && r.w) r.w = r.w.filter((x) => x != null && x !== '' && String(x) !== 'undefined');
    if (!r || !r.a || !r.w || r.w.length < 3) continue;
    const q = clean(r.q);
    if (seen.has(normalize(q))) continue;
    const answers = r.a.map(clean);
    const wrongs = r.w.map(clean);
    const keys = [answers[0], ...wrongs.slice(0, 3)].map(normalize);
    if (wrongs.some((x) => answers.includes(x)) || new Set(wrongs).size < 3 || new Set(keys).size < 4) continue;
    seen.add(normalize(q));
    out.push(`${L}|${r.c ? '~' : ''}${q}|${answers.join(';')}|${wrongs.slice(0, 3).join('|')}`);
  }
  summary[L] = out.length;
  lines.push(...out);
}
fs.writeFileSync(path.join(DIR, 'ps.txt'), lines.join('\n') + '\n');
console.log('Questions psychotechniques par niveau :', summary, '— total', Object.values(summary).reduce((a, b) => a + b, 0));
