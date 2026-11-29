'use strict';
/**
 * Génie en herbe : construit la banque de questions à partir des fichiers texte de tools/genie/questions/.
 *   node tools/genie/build.js          (ou : npm run genie)
 *
 * Une ligne = une question :
 *   niveau|question|bonne réponse;autre orthographe acceptée;…|mauvaise 1|mauvaise 2|mauvaise 3|@image
 *  - niveau : 1 (facile) à 5 (expert)
 *  - « ~ » devant la question : QCM seulement (jamais en réponse écrite)
 *  - @image (facultatif) : @drapeau:SN · @carte:af:ML (Afrique) · @carte:monde:BR · @carte:sn:kedougou (régions) · @ville:Touba
 *  - lignes vides et lignes commençant par # ignorées ; le nom du fichier donne le thème (sn.txt = Sénégal…)
 * Sortie : public/data/genie/niveau-1.json … niveau-5.json
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { THEME, normalize, matchAnswer } = require('../../public/js/genie/engine.js');

const SRC = path.join(__dirname, 'questions');
const OUT = path.join(__dirname, '..', '..', 'public', 'data', 'genie');
const maps = JSON.parse(fs.readFileSync(path.join(OUT, 'cartes.json'), 'utf8'));

const errors = [];
const warn = [];
const all = [];
const seen = new Map();
const ids = new Set();

function checkImage(img, where) {
  const [kind, a, b] = img.split(':');
  if (kind === 'drapeau') return /^[A-Z]{2}$/.test(a) || errors.push(`${where} : drapeau « ${a} » invalide`);
  if (kind === 'ville') return (maps.sn.villes && maps.sn.villes[a]) || errors.push(`${where} : ville « ${a} » absente de la carte`);
  if (kind === 'carte') {
    const m = maps[a];
    if (!m) return errors.push(`${where} : carte « ${a} » inconnue`);
    return m.c[b] || errors.push(`${where} : « ${b} » absent de la carte ${a}`);
  }
  errors.push(`${where} : image « ${img} » inconnue`);
}

for (const file of fs.readdirSync(SRC).filter((f) => f.endsWith('.txt')).sort()) {
  const theme = path.basename(file, '.txt');
  if (!THEME[theme]) {
    errors.push(`${file} : thème inconnu (attendu : ${Object.keys(THEME).join(', ')})`);
    continue;
  }
  const lines = fs.readFileSync(path.join(SRC, file), 'utf8').split(/\r?\n/);
  lines.forEach((raw, idx) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const where = `${file}:${idx + 1}`;
    const parts = line.split('|').map((s) => s.trim());
    let img = null;
    if (parts.length === 7 && parts[6].startsWith('@')) img = parts.pop().slice(1);
    if (parts.length !== 6) return errors.push(`${where} : ${parts.length} champs au lieu de 6 (ou 7 avec @image)`);
    const [lvRaw, qRaw, ansRaw, ...wrong] = parts;
    const l = Number(lvRaw);
    if (![1, 2, 3, 4, 5].includes(l)) return errors.push(`${where} : niveau « ${lvRaw} » invalide`);
    const qcmOnly = qRaw.startsWith('~');
    const q = qcmOnly ? qRaw.slice(1).trim() : qRaw;
    const a = ansRaw.split(';').map((s) => s.trim()).filter(Boolean);
    if (!q || !a.length || wrong.some((w) => !w)) return errors.push(`${where} : champ vide`);
    if (img) checkImage(img, where);
    // les mauvaises réponses doivent être différentes entre elles et ne jamais passer pour la bonne
    const choices = [a[0], ...wrong];
    if (new Set(choices.map(normalize)).size !== 4) errors.push(`${where} : propositions en double`);
    if (!qcmOnly) for (const w of wrong) if (matchAnswer(w, a)) errors.push(`${where} : « ${w} » serait accepté comme bonne réponse (ajoutez ~ pour un QCM seulement)`);
    if (!qcmOnly && a[0].length > 45) warn.push(`${where} : réponse longue pour une réponse écrite (ajoutez ~ ?)`);
    const key = normalize(q) + '|' + (img || '');
    if (seen.has(key)) errors.push(`${where} : question en double (déjà en ${seen.get(key)})`);
    seen.set(key, where);
    let id = theme + '-' + crypto.createHash('sha1').update(q + '|' + a[0] + '|' + (img || '')).digest('hex').slice(0, 7);
    if (ids.has(id)) errors.push(`${where} : identifiant en double`);
    ids.add(id);
    const item = { i: id, t: theme, l, q, a, f: wrong };
    if (img) item.m = img;
    if (qcmOnly) item.c = 1;
    all.push(item);
  });
}

// ------------------------------------------------------------------ bilan
const themes = Object.keys(THEME);
const table = themes.map((t) => [t, ...[1, 2, 3, 4, 5].map((l) => all.filter((q) => q.t === t && q.l === l).length)]);
console.log('thème  N1  N2  N3  N4  N5  total  (images)');
for (const [t, ...c] of table) {
  const img = all.filter((q) => q.t === t && q.m).length;
  console.log(`${t.padEnd(5)} ${c.map((x) => String(x).padStart(3)).join(' ')}  ${String(c.reduce((s, x) => s + x, 0)).padStart(5)}  (${img})`);
}
const perLevel = [1, 2, 3, 4, 5].map((l) => all.filter((q) => q.l === l).length);
console.log(`TOTAL ${perLevel.map((x) => String(x).padStart(3)).join(' ')}  ${String(all.length).padStart(5)}  (${all.filter((q) => q.m).length} sur image, ${all.filter((q) => q.c).length} QCM seulement)`);
if (warn.length) console.log('\nRemarques :\n' + warn.join('\n'));
if (errors.length) {
  console.error('\nErreurs :\n' + errors.join('\n'));
  process.exit(1);
}
if (process.argv.includes('--check')) process.exit(0);
fs.mkdirSync(OUT, { recursive: true });
for (const l of [1, 2, 3, 4, 5]) fs.writeFileSync(path.join(OUT, `niveau-${l}.json`), JSON.stringify(all.filter((q) => q.l === l)));
console.log(`\n✔ ${all.length} questions écrites dans public/data/genie/`);
