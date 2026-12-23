'use strict';
/* QR codes d'invitation : conformité à la norme (matrices identiques à une bibliothèque de référence), motifs fixes, limites. */
const assert = require('assert');
const crypto = require('crypto');
const OneQR = require('../public/js/core/qr.js');

const bitsHash = (qr) => {
  let s = '';
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) s += qr.dark(x, y) ? 1 : 0;
  return crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);
};

// Empreintes calculées avec la bibliothèque de référence « qrcode » (mode octets, masque 3)
const REF = [
  ['https://onefoo.vercel.app/quiz/123456', 'M', 3, '8007360369e59d5c'],
  ['https://onefoo.vercel.app/r/ABCDE', 'M', 3, '3e0509d0e0d99dd2'],
  ['Bonjour Sénégal 🇸🇳', 'Q', 3, '10c5032c49dfe403'],
  ['x'.repeat(300), 'L', 11, '6de1e69c83b8a9e0'], // bloc de version (v ≥ 7), plusieurs blocs de correction
  ['OneFOO '.repeat(60), 'H', 22, '7c07088d1771c237'],
];
for (const [text, ecl, version, hash] of REF) {
  const qr = OneQR.encode(text, { ecl, mask: 3 });
  assert.strictEqual(qr.version, version, `version pour ${text.slice(0, 20)}`);
  assert.strictEqual(qr.size, version * 4 + 17);
  assert.strictEqual(bitsHash(qr), hash, `matrice identique à la référence (${ecl}, v${version})`);
}
console.log('✔ conformité : matrices identiques à la bibliothèque de référence (versions 3 à 22, niveaux L, M, Q, H)');

// Motifs fixes : repères dans 3 coins, module foncé obligatoire, lignes de synchronisation
const qr = OneQR.encode('https://onefoo.vercel.app/r/ABCDE');
const n = qr.size;
for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) {
  assert.ok(qr.dark(cx, cy) && qr.dark(cx - 3, cy) && !qr.dark(cx - 2, cy) && qr.dark(cx - 1, cy), 'repère de coin');
}
assert.ok(qr.dark(8, n - 8), 'module foncé');
for (let i = 8; i < n - 8; i++) assert.strictEqual(qr.dark(6, i), i % 2 === 0, 'synchronisation');
assert.ok(qr.mask >= 0 && qr.mask <= 7, 'masque choisi automatiquement');
assert.ok(!qr.dark(-1, 0) && !qr.dark(n, 0), 'hors du code : clair');
console.log('✔ motifs : repères, synchronisation, module foncé, masque automatique');

// Tracé SVG, limites
const d = OneQR.svgPath(qr);
assert.match(d, /^(M\d+ \d+h\d+v1h-\d+z)+$/, 'chemin SVG compact');
assert.throws(() => OneQR.encode('x'.repeat(3000), { ecl: 'H' }), /trop long/);
assert.throws(() => OneQR.encode('x', { ecl: 'Z' }), /inconnu/);
assert.strictEqual(OneQR.encode('https://onefoo.vercel.app/quiz/123456').version, 3, 'lien de partie : petit code (29 × 29), facile à scanner');
console.log('✔ tracé SVG et limites');
console.log('✔ qr tests OK');
