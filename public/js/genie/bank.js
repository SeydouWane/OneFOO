/**
 * Génie en herbe — banque de questions (5 niveaux), partagée navigateur + serveur.
 * Données : public/data/genie/niveau-1.json … niveau-5.json, générées par tools/genie/build.js
 * Une question : { i: identifiant, t: thème, l: niveau, q: texte, a: [bonne réponse, autres orthographes…],
 *                  f: [3 mauvaises réponses], m?: image (« drapeau:SN », « carte:af:ML », « ville:Touba »), c?: 1 (QCM seulement) }
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory([
      require('../../data/genie/niveau-1.json'),
      require('../../data/genie/niveau-2.json'),
      require('../../data/genie/niveau-3.json'),
      require('../../data/genie/niveau-4.json'),
      require('../../data/genie/niveau-5.json'),
    ]);
  } else root.GenieBank = factory(null);
})(typeof self !== 'undefined' ? self : this, function (levels) {
  'use strict';
  const LEVELS = [1, 2, 3, 4, 5];
  const byLevel = {};
  let loading = null;

  function load(n, list) {
    byLevel[n] = Array.isArray(list) ? list : [];
  }
  if (levels) levels.forEach((list, i) => load(i + 1, list));

  const ready = () => LEVELS.every((n) => byLevel[n]);

  /** Navigateur : charge les 5 niveaux (une fois). */
  function ensure() {
    if (ready()) return Promise.resolve(true);
    if (!loading) {
      loading = Promise.all(
        LEVELS.map((n) =>
          byLevel[n]
            ? null
            : fetch(`/data/genie/niveau-${n}.json`)
                .then((r) => {
                  if (!r.ok) throw new Error('niveau ' + n);
                  return r.json();
                })
                .then((list) => load(n, list))
        )
      )
        .then(() => true)
        .catch((err) => {
          loading = null;
          throw err;
        });
    }
    return loading;
  }

  function shuffle(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  /** Mélange en alternant les thèmes (pas deux questions du même thème d'affilée si possible). */
  function interleave(list, rng) {
    const seen = {};
    return shuffle(list, rng)
      .map((q, k) => ({ q, rank: (seen[q.t] = (seen[q.t] || 0) + 1), k }))
      .sort((a, b) => a.rank - b.rank || a.k - b.k)
      .map((x) => x.q);
  }
  const asSet = (s) => (s instanceof Set ? s : new Set(s || []));

  /**
   * Tire n questions : niveau demandé d'abord, puis les niveaux voisins ; questions pas vues récemment d'abord.
   * @param {object} o { level, theme?, image? (true/false), written? (exclut les QCM seulement), n, used (Set), recent (Set|array), rng, strict? }
   */
  function draw(o) {
    const rng = o.rng || Math.random;
    const n = o.n || 1;
    const used = asSet(o.used);
    const recent = asSet(o.recent);
    const L = Math.max(1, Math.min(5, o.level || 1));
    const order = (o.strict ? [L, L - 1, L + 1] : [L, L - 1, L + 1, L - 2, L + 2, L - 3, L + 3, L - 4, L + 4]).filter((x) => x >= 1 && x <= 5);
    const out = [];
    const taken = new Set();
    const fits = (q) => (!o.theme || q.t === o.theme) && (o.image == null || !!q.m === !!o.image) && (!o.written || !q.c) && !used.has(q.i) && !taken.has(q.i);
    for (const fresh of [true, false]) {
      for (const lv of order) {
        if (out.length >= n) return out;
        const pool = (byLevel[lv] || []).filter((q) => fits(q) && (!fresh || !recent.has(q.i)));
        for (const q of interleave(pool, rng)) {
          if (out.length >= n) break;
          out.push(q);
          taken.add(q.i);
        }
      }
    }
    return out;
  }

  function count(filter = {}) {
    let total = 0;
    for (const n of LEVELS) for (const q of byLevel[n] || []) if ((!filter.theme || q.t === filter.theme) && (filter.image == null || !!q.m === filter.image)) total++;
    return total;
  }

  return { LEVELS, load, ensure, ready, draw, count, byLevel };
});
