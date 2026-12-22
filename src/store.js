'use strict';
/**
 * Stockage des salons "entre amis".
 *  - UpstashStore : Redis Upstash (API REST), utilisé sur Vercel. Variables d'environnement ajoutées
 *    automatiquement par l'intégration Upstash du Marketplace Vercel (KV_REST_API_URL / KV_REST_API_TOKEN)
 *    ou UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN.
 *  - MemoryStore  : en mémoire, pour le développement local et les tests.
 *
 * Chaque salon est un hash Redis { v: version, d: JSON }. L'écriture est un "compare-and-set" atomique
 * (script Lua) : si deux joueurs agissent en même temps, l'un des deux recommence avec l'état à jour.
 */
const { parseRoom } = require('./games');

const PREFIX = 'onefoo:room:';
const TTL_SECONDS = 2 * 60 * 60; // un salon inactif disparaît après 2 h

const CAS_SCRIPT = [
  "local cur = redis.call('HGET', KEYS[1], 'v')",
  "if (cur or '0') ~= ARGV[1] then return 0 end",
  "redis.call('HSET', KEYS[1], 'v', ARGV[2], 'd', ARGV[3])",
  "redis.call('EXPIRE', KEYS[1], tonumber(ARGV[4]))",
  'return 1',
].join('\n');

// Messages de mise en relation audio (WebRTC) : une petite file par destinataire, qui expire vite.
const SIG_PREFIX = 'onefoo:sig:';
const SIG_TTL_SECONDS = 90;
const SIG_PUSH_SCRIPT = ["redis.call('RPUSH', KEYS[1], ARGV[1])", "redis.call('EXPIRE', KEYS[1], tonumber(ARGV[2]))", 'return 1'].join('\n');
const SIG_TAKE_SCRIPT = ["local v = redis.call('LRANGE', KEYS[1], 0, -1)", "redis.call('DEL', KEYS[1])", 'return v'].join('\n');
const sigKey = (code, to) => `${SIG_PREFIX}${code}:${to}`;

const serialize = (room) => JSON.stringify(room);
function deserialize(v, d) {
  const room = parseRoom(d);
  room.version = Number(v);
  return room;
}

/**
 * Mini Redis en mémoire (développement local et tests) : juste les commandes utilisées par les comptes,
 * classements et statistiques. Mêmes formats de réponse qu'Upstash.
 */
class MiniRedis {
  constructor() {
    this.kv = new Map();
    this.z = new Map();
    this.h = new Map(); // hashes (Quiz Éclair : réponses, joueurs d'un défi)
    this.l = new Map(); // listes (réactions)
    this.exp = new Map();
  }
  alive(k) {
    const e = this.exp.get(k);
    if (e && e < Date.now()) {
      this.kv.delete(k);
      this.z.delete(k);
      this.h.delete(k);
      this.l.delete(k);
      this.exp.delete(k);
      return false;
    }
    return this.kv.has(k) || this.z.has(k) || this.h.has(k) || this.l.has(k);
  }
  hash(k, create) {
    if (!this.alive(k)) {
      if (!create) return new Map();
      this.h.set(k, new Map());
    }
    return this.h.get(k) || new Map();
  }
  list(k, create) {
    if (!this.alive(k)) {
      if (!create) return [];
      this.l.set(k, []);
    }
    return this.l.get(k) || [];
  }
  zsorted(k) {
    const z = this.alive(k) ? this.z.get(k) || new Map() : new Map();
    return [...z.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  }
  exec([cmd, ...a]) {
    const fmt = (n) => String(n);
    switch (String(cmd).toUpperCase()) {
      case 'GET':
        return this.alive(a[0]) ? this.kv.get(a[0]) : null;
      case 'SET': {
        const [k, v, ...opts] = a;
        let nx = false;
        let ex = null;
        for (let i = 0; i < opts.length; i++) {
          const o = String(opts[i]).toUpperCase();
          if (o === 'NX') nx = true;
          else if (o === 'EX') ex = Number(opts[++i]);
        }
        if (nx && this.alive(k)) return null;
        this.kv.set(k, String(v));
        if (ex) this.exp.set(k, Date.now() + ex * 1000);
        else this.exp.delete(k);
        return 'OK';
      }
      case 'DEL':
        return a.reduce((n, k) => n + ([this.kv, this.z, this.h, this.l].map((m) => m.delete(k)).some(Boolean) ? 1 : 0), 0);
      case 'HSET': {
        const hm = this.hash(a[0], true);
        let added = 0;
        for (let i = 1; i + 1 < a.length; i += 2) {
          if (!hm.has(a[i])) added++;
          hm.set(a[i], String(a[i + 1]));
        }
        return added;
      }
      case 'HSETNX': {
        const hm = this.hash(a[0], true);
        if (hm.has(a[1])) return 0;
        hm.set(a[1], String(a[2]));
        return 1;
      }
      case 'HGET':
        return this.hash(a[0]).get(a[1]) ?? null;
      case 'HMGET': {
        const hm = this.hash(a[0]);
        return a.slice(1).map((f) => hm.get(f) ?? null);
      }
      case 'HGETALL':
        return [...this.hash(a[0]).entries()].flat();
      case 'HLEN':
        return this.hash(a[0]).size;
      case 'HDEL': {
        const hm = this.hash(a[0]);
        return a.slice(1).reduce((n, f) => n + (hm.delete(f) ? 1 : 0), 0);
      }
      case 'LPUSH': {
        const ls = this.list(a[0], true);
        for (const v of a.slice(1)) ls.unshift(String(v));
        return ls.length;
      }
      case 'LRANGE': {
        const ls = this.list(a[0]);
        const end = Number(a[2]) < 0 ? ls.length + Number(a[2]) : Number(a[2]);
        return ls.slice(Number(a[1]), end + 1);
      }
      case 'LTRIM': {
        const ls = this.list(a[0]);
        const end = Number(a[2]) < 0 ? ls.length + Number(a[2]) : Number(a[2]);
        if (this.l.has(a[0])) this.l.set(a[0], ls.slice(Number(a[1]), end + 1));
        return 'OK';
      }
      case 'ZRANGEBYSCORE': {
        const [k, min, max, ...rest] = a;
        const lo = min === '-inf' ? -Infinity : Number(min);
        const hi = max === '+inf' ? Infinity : Number(max);
        let out = this.zsorted(k)
          .reverse()
          .filter(([, v]) => v >= lo && v <= hi)
          .map(([m]) => m);
        if (String(rest[0] || '').toUpperCase() === 'LIMIT') out = out.slice(Number(rest[1]), Number(rest[1]) + Number(rest[2]));
        return out;
      }
      case 'MGET':
        return a.map((k) => (this.alive(k) ? this.kv.get(k) ?? null : null));
      case 'INCRBY': {
        const v = Number((this.alive(a[0]) && this.kv.get(a[0])) || 0) + Number(a[1]);
        this.kv.set(a[0], String(v));
        return v;
      }
      case 'EXPIRE':
        if (!this.alive(a[0])) return 0;
        this.exp.set(a[0], Date.now() + Number(a[1]) * 1000);
        return 1;
      case 'ZINCRBY': {
        const [k, by, m] = a;
        if (!this.alive(k)) this.z.set(k, new Map());
        const z = this.z.get(k) || new Map();
        z.set(m, (z.get(m) || 0) + Number(by));
        this.z.set(k, z);
        return fmt(z.get(m));
      }
      case 'ZADD': {
        const [k, score, m] = a;
        const z = (this.alive(k) && this.z.get(k)) || new Map();
        const isNew = !z.has(m);
        z.set(m, Number(score));
        this.z.set(k, z);
        return isNew ? 1 : 0;
      }
      case 'ZREM': {
        const z = this.alive(a[0]) && this.z.get(a[0]);
        return z && z.delete(a[1]) ? 1 : 0;
      }
      case 'ZREVRANGE': {
        const [k, start, stop, ws] = a;
        const s = this.zsorted(k);
        const end = Number(stop) < 0 ? s.length + Number(stop) : Number(stop);
        const part = s.slice(Number(start), end + 1);
        return ws ? part.flatMap(([m, v]) => [m, fmt(v)]) : part.map(([m]) => m);
      }
      case 'ZREVRANK': {
        const i = this.zsorted(a[0]).findIndex(([m]) => m === a[1]);
        return i === -1 ? null : i;
      }
      case 'ZSCORE': {
        const z = this.alive(a[0]) && this.z.get(a[0]);
        return z && z.has(a[1]) ? fmt(z.get(a[1])) : null;
      }
      case 'ZCARD':
        return this.alive(a[0]) ? (this.z.get(a[0]) || new Map()).size : 0;
      default:
        throw new Error('MiniRedis : commande non gérée ' + cmd);
    }
  }
}

class MemoryStore {
  constructor() {
    this.map = new Map();
    this.sig = new Map();
    this.mini = new MiniRedis();
    this.kind = 'memory';
  }
  async redis(...args) {
    return this.mini.exec(args.map((x) => (typeof x === 'number' ? String(x) : x)));
  }
  async pipeline(cmds) {
    return cmds.map((c) => this.mini.exec(c.map((x) => (typeof x === 'number' ? String(x) : x))));
  }
  async pushSignal(code, to, msg) {
    const key = sigKey(code, to);
    const list = (this.sig.get(key) || []).filter((e) => e.exp >= Date.now());
    list.push({ msg: JSON.stringify(msg), exp: Date.now() + SIG_TTL_SECONDS * 1000 });
    this.sig.set(key, list);
  }
  async takeSignals(code, to) {
    const key = sigKey(code, to);
    const list = (this.sig.get(key) || []).filter((e) => e.exp >= Date.now());
    this.sig.delete(key);
    return list.map((e) => JSON.parse(e.msg));
  }
  async load(code) {
    const e = this.map.get(code);
    if (!e || e.exp < Date.now()) return null;
    return deserialize(e.v, e.d);
  }
  async save(room, expected) {
    const e = this.map.get(room.code);
    const cur = e && e.exp >= Date.now() ? e.v : '0';
    if (cur !== String(expected)) return false;
    this.map.set(room.code, { v: String(room.version), d: serialize(room), exp: Date.now() + TTL_SECONDS * 1000 });
    return true;
  }
  async remove(code) {
    this.map.delete(code);
  }
  /** Document JSON versionné (Ami invisible) : { v, d } ou null. */
  async loadDoc(key) {
    const e = (this.docs || (this.docs = new Map())).get(key);
    if (!e || e.exp < Date.now()) return null;
    return { v: Number(e.v), d: JSON.parse(e.d) };
  }
  /** Plusieurs documents d'un coup (null pour ceux qui n'existent pas). */
  async loadDocs(keys) {
    return Promise.all(keys.map((k) => this.loadDoc(k)));
  }
  /** Écriture compare-and-set : échoue si la version a changé depuis la lecture. */
  async saveDoc(key, data, version, expected, ttl) {
    const docs = this.docs || (this.docs = new Map());
    const e = docs.get(key);
    const cur = e && e.exp >= Date.now() ? e.v : '0';
    if (cur !== String(expected)) return false;
    docs.set(key, { v: String(version), d: JSON.stringify(data), exp: Date.now() + ttl * 1000 });
    return true;
  }
}

class UpstashStore {
  constructor(url, token, fetchImpl = globalThis.fetch) {
    this.url = url.replace(/\/+$/, '');
    this.token = token;
    this.fetch = fetchImpl;
    this.kind = 'upstash';
  }
  async cmd(args) {
    const res = await this.fetch(this.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    let json = {};
    try {
      json = await res.json();
    } catch (_) {}
    if (!res.ok || json.error) throw new Error(`Upstash ${args[0]} : ${json.error || res.status}`);
    return json.result;
  }
  /** Commande Redis générique (comptes, classements, statistiques). */
  async redis(...args) {
    return this.cmd(args.map((x) => (typeof x === 'number' ? String(x) : x)));
  }
  /** Plusieurs commandes en un seul aller-retour (API pipeline d'Upstash). */
  async pipeline(cmds) {
    if (!cmds.length) return [];
    const res = await this.fetch(this.url + '/pipeline', {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmds.map((c) => c.map((x) => (typeof x === 'number' ? String(x) : x)))),
    });
    let json = [];
    try {
      json = await res.json();
    } catch (_) {}
    if (!res.ok || !Array.isArray(json)) throw new Error(`Upstash pipeline : ${res.status}`);
    return json.map((r) => {
      if (r && r.error) throw new Error('Upstash : ' + r.error);
      return r ? r.result : null;
    });
  }
  async load(code) {
    const [v, d] = (await this.cmd(['HMGET', PREFIX + code, 'v', 'd'])) || [];
    if (!v || !d) return null;
    return deserialize(v, d);
  }
  async save(room, expected) {
    const r = await this.cmd(['EVAL', CAS_SCRIPT, '1', PREFIX + room.code, String(expected), String(room.version), serialize(room), String(TTL_SECONDS)]);
    return Number(r) === 1;
  }
  async remove(code) {
    await this.cmd(['DEL', PREFIX + code]);
  }
  async loadDoc(key) {
    const [v, d] = (await this.cmd(['HMGET', key, 'v', 'd'])) || [];
    if (!v || !d) return null;
    return { v: Number(v), d: JSON.parse(d) };
  }
  async loadDocs(keys) {
    if (!keys.length) return [];
    const rows = await this.pipeline(keys.map((k) => ['HMGET', k, 'v', 'd']));
    return rows.map((r) => (r && r[0] && r[1] ? { v: Number(r[0]), d: JSON.parse(r[1]) } : null));
  }
  async saveDoc(key, data, version, expected, ttl) {
    const r = await this.cmd(['EVAL', CAS_SCRIPT, '1', key, String(expected), String(version), JSON.stringify(data), String(ttl)]);
    return Number(r) === 1;
  }
  async pushSignal(code, to, msg) {
    await this.cmd(['EVAL', SIG_PUSH_SCRIPT, '1', sigKey(code, to), JSON.stringify(msg), String(SIG_TTL_SECONDS)]);
  }
  async takeSignals(code, to) {
    const list = (await this.cmd(['EVAL', SIG_TAKE_SCRIPT, '1', sigKey(code, to)])) || [];
    return list.map((s) => JSON.parse(s));
  }
}

/** Upstash si configuré ; sinon mémoire en local ; null sur Vercel sans base (mode amis indisponible). */
function createStore(env = process.env) {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (url && token) return new UpstashStore(url, token);
  if (env.VERCEL) return null; // la mémoire n'est pas partagée entre les instances Vercel
  return new MemoryStore();
}

module.exports = { createStore, MemoryStore, UpstashStore, MiniRedis, CAS_SCRIPT, SIG_PUSH_SCRIPT, SIG_TAKE_SCRIPT, PREFIX, TTL_SECONDS };
