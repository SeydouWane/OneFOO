'use strict';
/**
 * Génère public/data/genie/cartes.json : cartes SVG simplifiées pour les questions sur image du Génie en herbe.
 *   node tools/genie/cartes.js <dossier>
 * <dossier> contient :
 *   countries-50m.json, countries-110m.json  (https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/ — Natural Earth, domaine public)
 *   sen-adm1.geojson                          (https://www.geoboundaries.org — régions du Sénégal, CC BY 3.0 IGO)
 */
const fs = require('fs');
const path = require('path');

const dir = process.argv[2];
if (!dir) throw new Error('Usage : node tools/genie/cartes.js <dossier des données>');
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));

// ------------------------------------------------------------------ TopoJSON -> polygones [lon, lat]
function topoFeatures(topo) {
  const { scale, translate } = topo.transform;
  const arcs = topo.arcs.map((arc) => {
    let x = 0;
    let y = 0;
    return arc.map(([dx, dy]) => [(x += dx) * scale[0] + translate[0], (y += dy) * scale[1] + translate[1]]);
  });
  const ring = (ids) => {
    const pts = [];
    for (const id of ids) {
      const a = id < 0 ? arcs[~id].slice().reverse() : arcs[id];
      pts.push(...(pts.length ? a.slice(1) : a));
    }
    return pts;
  };
  return topo.objects.countries.geometries.map((g) => {
    let polys = [];
    if (g.type === 'Polygon') polys = [g.arcs.map(ring)];
    else if (g.type === 'MultiPolygon') polys = g.arcs.map((p) => p.map(ring));
    return { id: g.id, name: g.properties.name, polys };
  });
}
const geoFeatures = (gj) =>
  gj.features.map((f) => ({
    name: f.properties.shapeName,
    polys: f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates,
  }));

// ------------------------------------------------------------------ projection + simplification
/** Anneau fermé : on le coupe au point le plus éloigné du départ, puis Douglas-Peucker sur chaque moitié. */
function simplifyRing(pts, tol) {
  if (pts.length < 5) return pts;
  let far = 1;
  let best = -1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.hypot(pts[i][0] - pts[0][0], pts[i][1] - pts[0][1]);
    if (d > best) {
      best = d;
      far = i;
    }
  }
  return [...simplify(pts.slice(0, far + 1), tol), ...simplify(pts.slice(far), tol).slice(1)];
}
function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a];
    const [bx, by] = pts[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1;
    let best = -1;
    let bi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / len;
      if (d > best) {
        best = d;
        bi = i;
      }
    }
    if (best > tol) {
      keep[bi] = 1;
      stack.push([a, bi], [bi, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

function makeMap({ lon0, lon1, lat0, lat1, width, tol, minRing, wrap }) {
  const k = Math.cos((((lat0 + lat1) / 2) * Math.PI) / 180);
  const sx = width / ((lon1 - lon0) * k);
  const height = Math.round((lat1 - lat0) * sx);
  // carte du monde : l'extrême-est de la Russie et les Fidji (au-delà de 180°) sont ramenés à droite
  const proj = ([lon, lat]) => [((wrap != null && lon < wrap ? lon + 360 : lon) - lon0) * k * sx, (lat1 - lat) * sx];
  const inView = (pts) => pts.some(([x, y]) => x > -width * 0.05 && x < width * 1.05 && y > -height * 0.05 && y < height * 1.05);
  function toPath(polys) {
    let d = '';
    let box = null;
    let area = 0;
    for (const poly of polys) {
      poly.forEach((r, ri) => {
        let pts = simplifyRing(r.map(proj), tol).map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
        pts = pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);
        if (pts.length < 3 || !inView(pts)) return;
        let a = 0;
        for (let i = 0; i < pts.length; i++) {
          const [x1, y1] = pts[i];
          const [x2, y2] = pts[(i + 1) % pts.length];
          a += x1 * y2 - x2 * y1;
        }
        if (ri === 0 && Math.abs(a / 2) < minRing) return; // îlot minuscule : invisible
        if (ri === 0) area += Math.abs(a / 2);
        for (const [x, y] of pts) {
          if (!box) box = [x, y, x, y];
          box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
        }
        // coordonnées relatives (plus court) : M x y l dx dy ...
        d += `M${pts[0][0]} ${pts[0][1]}l`;
        for (let i = 1; i < pts.length; i++) d += `${+(pts[i][0] - pts[i - 1][0]).toFixed(1)} ${+(pts[i][1] - pts[i - 1][1]).toFixed(1)} `;
        d = d.trimEnd() + 'z';
      });
    }
    return { d, box, area };
  }
  return { width, height, proj, toPath };
}

/** Une carte : pays (ou régions) nommés + fond de contexte. */
function build(features, named, view, extraCtx = []) {
  const m = makeMap(view);
  const out = { w: m.width, h: m.height, ctx: '', c: {} };
  for (const f of [...features, ...extraCtx]) {
    const key = named(f);
    const { d, box, area } = m.toPath(f.polys);
    if (!d) continue;
    if (!key) {
      out.ctx += d;
      continue;
    }
    const prev = out.c[key];
    const b = prev ? [Math.min(prev.b[0], box[0]), Math.min(prev.b[1], box[1]), Math.max(prev.b[2], box[2]), Math.max(prev.b[3], box[3])] : box;
    out.c[key] = { d: (prev ? prev.d : '') + d, b, a: Math.round((prev ? prev.a : 0) + area) };
  }
  for (const v of Object.values(out.c)) {
    // centre et taille : un point repère pour les pays trop petits pour être vus
    v.x = Math.round((v.b[0] + v.b[2]) / 2);
    v.y = Math.round((v.b[1] + v.b[3]) / 2);
    v.s = Math.round(Math.max(v.b[2] - v.b[0], v.b[3] - v.b[1]));
    delete v.b;
  }
  return { out, m };
}

// ------------------------------------------------------------------ Afrique
const AFRICA = {
  '012': 'DZ', '024': 'AO', '204': 'BJ', '072': 'BW', '854': 'BF', '108': 'BI', '132': 'CV', '120': 'CM', '140': 'CF', '148': 'TD',
  '174': 'KM', '178': 'CG', '180': 'CD', '384': 'CI', '262': 'DJ', '818': 'EG', '226': 'GQ', '232': 'ER', '748': 'SZ', '231': 'ET',
  '266': 'GA', '270': 'GM', '288': 'GH', '324': 'GN', '624': 'GW', '404': 'KE', '426': 'LS', '430': 'LR', '434': 'LY', '450': 'MG',
  '454': 'MW', '466': 'ML', '478': 'MR', '480': 'MU', '504': 'MA', '508': 'MZ', '516': 'NA', '562': 'NE', '566': 'NG', '646': 'RW',
  '678': 'ST', '686': 'SN', '690': 'SC', '694': 'SL', '706': 'SO', '710': 'ZA', '728': 'SS', '729': 'SD', '834': 'TZ', '768': 'TG',
  '788': 'TN', '800': 'UG', '894': 'ZM', '716': 'ZW',
};
const w50 = topoFeatures(read('countries-50m.json'));
const africa = build(
  w50.filter((f) => f.name !== 'Antarctica'),
  (f) => AFRICA[f.id] || (f.name === 'Somaliland' ? 'SO' : null),
  { lon0: -26, lon1: 60, lat0: -36, lat1: 38.5, width: 640, tol: 0.55, minRing: 0.25 }
).out;

// ------------------------------------------------------------------ monde
const WORLD = {
  '840': 'US', '124': 'CA', '484': 'MX', '076': 'BR', '032': 'AR', '152': 'CL', '604': 'PE', '170': 'CO', '862': 'VE', '068': 'BO',
  '192': 'CU', '304': 'GL', '250': 'FR', '724': 'ES', '620': 'PT', '380': 'IT', '276': 'DE', '826': 'GB', '372': 'IE', '578': 'NO',
  '752': 'SE', '246': 'FI', '616': 'PL', '804': 'UA', '643': 'RU', '792': 'TR', '300': 'GR', '682': 'SA', '364': 'IR', '368': 'IQ',
  '586': 'PK', '004': 'AF', '356': 'IN', '156': 'CN', '496': 'MN', '392': 'JP', '410': 'KR', '360': 'ID', '608': 'PH', '764': 'TH',
  '704': 'VN', '036': 'AU', '554': 'NZ', '398': 'KZ', '050': 'BD', '104': 'MM', '352': 'IS', '818': 'EG', '566': 'NG', '710': 'ZA',
  '180': 'CD', '012': 'DZ', '450': 'MG', '231': 'ET', '404': 'KE', '686': 'SN', '504': 'MA', '858': 'UY', '218': 'EC', '408': 'KP',
};
const w110 = topoFeatures(read('countries-110m.json'));
const world = build(
  w110.filter((f) => f.name !== 'Antarctica' && f.name !== 'Fr. S. Antarctic Lands'),
  (f) => (f.name === 'Ashmore and Cartier Is.' ? null : WORLD[f.id] || null),
  { lon0: -169, lon1: 191, lat0: -57, lat1: 83.5, width: 720, tol: 0.5, minRing: 0.6, wrap: -169 }
).out;

// ------------------------------------------------------------------ Sénégal (régions) + villes
const REGION = {
  Dakar: 'dakar', Diourbel: 'diourbel', Fatick: 'fatick', Kaffrine: 'kaffrine', Kaolack: 'kaolack', Kolda: 'kolda', Louga: 'louga',
  Matam: 'matam', 'Saint Louis': 'saint-louis', Sedhiou: 'sedhiou', Tambacounda: 'tambacounda', Thies: 'thies', Ziguinchor: 'ziguinchor',
  Kedougou: 'kedougou',
};
const regions = geoFeatures(read('sen-adm1.geojson'));
const neighbours = w50.filter((f) => ['270', '478', '466', '324', '624'].includes(f.id));
const sn = build(regions, (f) => REGION[f.name], { lon0: -17.75, lon1: -11.2, lat0: 12.15, lat1: 16.85, width: 560, tol: 0.7, minRing: 0.5 }, neighbours);
// la Gambie, dessinée à part pour la reconnaître
sn.out.gm = makeMap({ lon0: -17.75, lon1: -11.2, lat0: 12.15, lat1: 16.85, width: 560, tol: 0.7, minRing: 0.5 }).toPath(w50.find((f) => f.id === '270').polys).d;
// coordonnées approximatives des villes (lat, lon)
const CITIES = {
  Dakar: [14.69, -17.44], 'Thiès': [14.79, -16.93], 'Saint-Louis': [16.03, -16.49], Ziguinchor: [12.56, -16.27], Kaolack: [14.15, -16.07],
  Touba: [14.86, -15.88], Tambacounda: [13.77, -13.67], 'Kédougou': [12.56, -12.18], Matam: [15.66, -13.26], Louga: [15.62, -16.22],
  Kolda: [12.89, -14.95], Diourbel: [14.65, -16.23], Fatick: [14.34, -16.41], Mbour: [14.42, -16.96], Podor: [16.65, -14.96],
  'Richard-Toll': [16.46, -15.7], Kaffrine: [14.11, -15.55], 'Sédhiou': [12.71, -15.56], 'Cap Skirring': [12.39, -16.75],
  'Joal-Fadiouth': [14.17, -16.85], Tivaouane: [14.95, -16.82], Bakel: [14.9, -12.46], 'Linguère': [15.39, -15.12], Rufisque: [14.72, -17.27],
};
sn.out.villes = Object.fromEntries(Object.entries(CITIES).map(([n, [lat, lon]]) => [n, sn.m.proj([lon, lat]).map((v) => Math.round(v))]));

const out = {
  credits: 'Fonds de carte : Natural Earth (domaine public) ; régions du Sénégal : geoBoundaries, Gouvernement du Sénégal / OCHA (CC BY 3.0 IGO).',
  af: africa,
  monde: world,
  sn: sn.out,
};
const file = path.join(__dirname, '..', '..', 'public', 'data', 'genie', 'cartes.json');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(out));
const size = (o) => Math.round(JSON.stringify(o).length / 1024);
console.log(`cartes.json : ${size(out)} Ko (Afrique ${size(africa)} Ko, ${Object.keys(africa.c).length} pays ; monde ${size(world)} Ko ; Sénégal ${size(sn.out)} Ko, ${Object.keys(sn.out.c).length} régions)`);
