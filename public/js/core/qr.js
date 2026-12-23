/* OneFOO — générateur de QR codes (norme ISO/IEC 18004), sans dépendance ni service extérieur :
 * les liens d'invitation ne quittent jamais le téléphone.
 * Mode octets (UTF-8), versions 1 à 40, correction d'erreurs L / M / Q / H, choix automatique du masque.
 * Partagé navigateur (window.OneQR) + Node (tests).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OneQR = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Niveaux de correction : bits de format et index dans les tables
  const ECL = { L: { i: 0, bits: 1 }, M: { i: 1, bits: 0 }, Q: { i: 2, bits: 3 }, H: { i: 3, bits: 2 } };
  // Octets de correction par bloc, et nombre de blocs, par niveau puis par version (index 0 inutilisé)
  const ECC_PER_BLOCK = [
    [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
    [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
    [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  ];
  const BLOCKS = [
    [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
    [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
    [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
    [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
  ];

  const bit = (x, i) => ((x >>> i) & 1) !== 0;

  function utf8(text) {
    if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(text));
    return Array.from(unescape(encodeURIComponent(text)), (c) => c.charCodeAt(0));
  }

  /** Nombre de modules disponibles pour les données (hors motifs fixes, format et version). */
  function rawModules(ver) {
    let n = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      const a = Math.floor(ver / 7) + 2;
      n -= (25 * a - 10) * a - 55;
      if (ver >= 7) n -= 36;
    }
    return n;
  }
  const dataCodewords = (ver, e) => Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[e.i][ver] * BLOCKS[e.i][ver];

  function alignPositions(ver) {
    if (ver === 1) return [];
    const n = Math.floor(ver / 7) + 2;
    const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
    const out = [6];
    for (let pos = ver * 4 + 17 - 7; out.length < n; pos -= step) out.splice(1, 0, pos);
    return out;
  }

  // ---- Reed-Solomon sur GF(256), polynôme 0x11D
  function gfMul(x, y) {
    let z = 0;
    for (let i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11d);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }
  function rsDivisor(degree) {
    const r = new Array(degree).fill(0);
    r[degree - 1] = 1;
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < r.length; j++) {
        r[j] = gfMul(r[j], root);
        if (j + 1 < r.length) r[j] ^= r[j + 1];
      }
      root = gfMul(root, 0x02);
    }
    return r;
  }
  function rsRemainder(data, div) {
    const r = new Array(div.length).fill(0);
    for (const b of data) {
      const f = b ^ r.shift();
      r.push(0);
      div.forEach((c, i) => (r[i] ^= gfMul(c, f)));
    }
    return r;
  }

  /** Données + correction, découpées en blocs puis entrelacées. */
  function withEcc(data, ver, e) {
    const nBlocks = BLOCKS[e.i][ver];
    const eccLen = ECC_PER_BLOCK[e.i][ver];
    const raw = Math.floor(rawModules(ver) / 8);
    const nShort = nBlocks - (raw % nBlocks);
    const shortLen = Math.floor(raw / nBlocks);
    const div = rsDivisor(eccLen);
    const blocks = [];
    for (let i = 0, k = 0; i < nBlocks; i++) {
      const dat = data.slice(k, k + shortLen - eccLen + (i < nShort ? 0 : 1));
      k += dat.length;
      const ecc = rsRemainder(dat, div);
      if (i < nShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    const out = [];
    for (let i = 0; i < blocks[0].length; i++) {
      blocks.forEach((b, j) => {
        if (i !== shortLen - eccLen || j >= nShort) out.push(b[i]);
      });
    }
    return out;
  }

  /**
   * Encode un texte. Renvoie { size, version, ecl, mask, dark(x, y) }.
   * @param {string} text
   * @param {{ecl?: 'L'|'M'|'Q'|'H', mask?: number, minVersion?: number}} [opts]
   */
  function encode(text, opts = {}) {
    const e = ECL[opts.ecl || 'M'];
    if (!e) throw new Error('Niveau de correction inconnu');
    const bytes = utf8(String(text));
    let ver = Math.max(1, opts.minVersion || 1);
    for (; ; ver++) {
      if (ver > 40) throw new Error('Texte trop long pour un QR code');
      const used = 4 + (ver < 10 ? 8 : 16) + 8 * bytes.length;
      if (used <= dataCodewords(ver, e) * 8) break;
    }
    // flux de bits : mode octets, longueur, données, terminaison, octets de remplissage
    const bits = [];
    const put = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };
    put(0b0100, 4);
    put(bytes.length, ver < 10 ? 8 : 16);
    bytes.forEach((b) => put(b, 8));
    const cap = dataCodewords(ver, e) * 8;
    put(0, Math.min(4, cap - bits.length));
    put(0, (8 - (bits.length % 8)) % 8);
    for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

    const size = ver * 4 + 17;
    const mod = Array.from({ length: size }, () => new Array(size).fill(false));
    const fn = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (x, y, dark) => {
      mod[y][x] = dark;
      fn[y][x] = true;
    };

    // motifs fixes : synchronisation, repères, alignement
    for (let i = 0; i < size; i++) {
      set(6, i, i % 2 === 0);
      set(i, 6, i % 2 === 0);
    }
    const finder = (cx, cy) => {
      for (let dy = -4; dy <= 4; dy++)
        for (let dx = -4; dx <= 4; dx++) {
          const d = Math.max(Math.abs(dx), Math.abs(dy));
          const x = cx + dx;
          const y = cy + dy;
          if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
        }
    };
    finder(3, 3);
    finder(size - 4, 3);
    finder(3, size - 4);
    const al = alignPositions(ver);
    const last = al.length - 1;
    al.forEach((ax, i) =>
      al.forEach((ay, j) => {
        if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      })
    );
    const drawFormat = (mask) => {
      const d = (e.bits << 3) | mask;
      let r = d;
      for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      const b = ((d << 10) | r) ^ 0x5412;
      for (let i = 0; i <= 5; i++) set(8, i, bit(b, i));
      set(8, 7, bit(b, 6));
      set(8, 8, bit(b, 7));
      set(7, 8, bit(b, 8));
      for (let i = 9; i < 15; i++) set(14 - i, 8, bit(b, i));
      for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(b, i));
      for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(b, i));
      set(8, size - 8, true);
    };
    drawFormat(0); // réserve les emplacements
    if (ver >= 7) {
      let r = ver;
      for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
      const b = (ver << 12) | r;
      for (let i = 0; i < 18; i++) {
        const a = size - 11 + (i % 3);
        const c = Math.floor(i / 3);
        set(a, c, bit(b, i));
        set(c, a, bit(b, i));
      }
    }

    // placement des octets en zigzag, de droite à gauche, par colonnes de 2
    const all = withEcc(data, ver, e);
    let k = 0;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let v = 0; v < size; v++)
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const up = ((right + 1) & 2) === 0;
          const y = up ? size - 1 - v : v;
          if (!fn[y][x] && k < all.length * 8) {
            mod[y][x] = bit(all[k >>> 3], 7 - (k & 7));
            k++;
          }
        }
    }

    const MASKS = [
      (x, y) => (x + y) % 2 === 0,
      (x, y) => y % 2 === 0,
      (x) => x % 3 === 0,
      (x, y) => (x + y) % 3 === 0,
      (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
      (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
      (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
      (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
    ];
    const applyMask = (m) => {
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fn[y][x] && MASKS[m](x, y)) mod[y][x] = !mod[y][x];
    };
    let mask = opts.mask;
    if (!(mask >= 0 && mask <= 7)) {
      let best = Infinity;
      for (let m = 0; m < 8; m++) {
        applyMask(m);
        drawFormat(m);
        const p = penalty(mod, size);
        if (p < best) {
          best = p;
          mask = m;
        }
        applyMask(m); // annule
      }
    }
    applyMask(mask);
    drawFormat(mask);
    return { size, version: ver, ecl: opts.ecl || 'M', mask, dark: (x, y) => x >= 0 && y >= 0 && x < size && y < size && mod[y][x] };
  }

  /** Pénalités de la norme (suites, carrés, faux repères, équilibre clair/foncé) : le masque le plus lisible gagne. */
  function penalty(m, n) {
    let p = 0;
    const line = (get) => {
      for (let a = 0; a < n; a++) {
        let run = 1;
        for (let b = 1; b <= n; b++) {
          if (b < n && get(a, b) === get(a, b - 1)) run++;
          else {
            if (run >= 5) p += run - 2;
            run = 1;
          }
        }
        // faux repère 1:1:3:1:1 bordé de 4 modules clairs
        for (let b = 0; b + 11 <= n; b++) {
          const s = [];
          for (let c = 0; c < 11; c++) s.push(get(a, b + c) ? 1 : 0);
          const t = s.join('');
          if (t === '10111010000' || t === '00001011101') p += 40;
        }
      }
    };
    line((a, b) => m[a][b]);
    line((a, b) => m[b][a]);
    let dark = 0;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        if (m[y][x]) dark++;
        if (x < n - 1 && y < n - 1 && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) p += 3;
      }
    const total = n * n;
    p += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
    return p;
  }

  /** Tracé SVG (chemin unique) : modules foncés sur fond clair, marge de 4 modules par défaut. */
  function svgPath(qr, margin = 4) {
    let d = '';
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        if (!qr.dark(x, y)) continue;
        let w = 1;
        while (qr.dark(x + w, y)) w++;
        d += `M${x + margin} ${y + margin}h${w}v1h-${w}z`;
        x += w - 1;
      }
    }
    return d;
  }

  /** Élément <svg> prêt à afficher (navigateur). */
  function element(text, opts = {}) {
    const qr = encode(text, opts);
    const margin = opts.margin == null ? 4 : opts.margin;
    const n = qr.size + margin * 2;
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${n} ${n}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', opts.label || 'QR code');
    const bg = document.createElementNS(NS, 'rect');
    bg.setAttribute('width', n);
    bg.setAttribute('height', n);
    bg.setAttribute('fill', opts.light || '#ffffff');
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', svgPath(qr, margin));
    path.setAttribute('fill', opts.dark || '#111111');
    svg.append(bg, path);
    return svg;
  }

  // ---- affichage (navigateur) : vignette cliquable et plein écran
  function tag(name, cls, text) {
    const el = document.createElement(name);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  }

  /**
   * Vignette QR (touchez-la pour l'agrandir).
   * @param {string} link lien d'invitation
   * @param {{caption?: string, title?: string, code?: string, hint?: string}} [opts]
   */
  function card(link, opts = {}) {
    const btn = tag('button', 'qr-card');
    btn.type = 'button';
    btn.title = 'Agrandir le QR code';
    btn.setAttribute('aria-label', 'Agrandir le QR code pour rejoindre');
    const box = tag('span', 'qr-box');
    box.append(element(link, { label: 'QR code : ' + link }));
    btn.append(box, tag('span', 'qr-cap', opts.caption || '📷 Scannez pour rejoindre'));
    btn.addEventListener('click', () => show(link, opts));
    return btn;
  }

  /** QR code en grand, sur fond blanc (plus facile à scanner de loin ou par plusieurs personnes). */
  function show(link, opts = {}) {
    const prev = document.activeElement;
    const ov = tag('div', 'qr-overlay');
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', opts.title || 'QR code');
    const sheet = tag('div', 'qr-sheet');
    const big = tag('div', 'qr-big');
    big.append(element(link, { label: 'QR code : ' + link, margin: 2 }));
    const close = tag('button', 'btn primary', 'Fermer');
    close.type = 'button';
    sheet.append(
      tag('h2', '', opts.title || 'Scannez pour rejoindre'),
      big,
      opts.code ? tag('div', 'qr-code', opts.code) : '',
      tag('div', 'qr-link', link.replace(/^https?:\/\//, '')),
      tag('p', 'qr-hint', opts.hint || 'Ouvrez l’appareil photo du téléphone et visez le code : la partie s’ouvre directement.'),
      close
    );
    ov.append(sheet);
    const done = () => {
      ov.remove();
      document.removeEventListener('keydown', onKey);
      if (prev && prev.focus) prev.focus();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') done();
    };
    ov.addEventListener('click', (e) => {
      if (e.target === ov) done();
    });
    close.addEventListener('click', done);
    document.addEventListener('keydown', onKey);
    document.body.append(ov);
    close.focus();
    return done;
  }

  return { encode, svgPath, element, card, show };
});
