/* OneFOO — Quiz Éclair : accueil, éditeur de quiz, lancement, partie en direct (animateur et joueurs), défi à son rythme. */
(() => {
  'use strict';
  const S = window.QuizShared;
  const Sound = window.QuizSound;
  const Speech = window.QuizSpeech;
  const LEAD_MS = 5000;
  const COLORS = ['c0', 'c1', 'c2', 'c3'];

  // ================================================================ outils
  const $ = (s, el = document) => el.querySelector(s);
  function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'value') el.value = v;
      else if (k === 'style') el.setAttribute('style', v);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children.flat()) {
      if (c == null || c === false) continue;
      el.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem(k);
        return v === null ? d : JSON.parse(v);
      } catch {
        return d;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch {}
    },
    del(k) {
      try {
        localStorage.removeItem(k);
      } catch {}
    },
  };
  function toast(text, kind = '') {
    const box = $('#toasts');
    const el = h('div', { class: 'toast ' + kind, text });
    box.append(el);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(() => {
      el.classList.add('out');
      setTimeout(() => el.remove(), 300);
    }, 3400);
  }
  const shake = (el) => {
    el.classList.remove('shake');
    void el.offsetWidth;
    el.classList.add('shake');
  };
  const vibrate = (p) => {
    try {
      if (navigator.vibrate) navigator.vibrate(p);
    } catch {}
  };
  const { plural, ordinal, fmtPoints: pts } = S;
  const flag = (cc) => String(cc || '').toUpperCase().replace(/[A-Z]/g, (c) => String.fromCodePoint(127397 + c.charCodeAt(0)));
  function fmtLeft(ms) {
    if (ms <= 0) return 'terminé';
    const m = Math.floor(ms / 60000);
    const hh = Math.floor(m / 60);
    const d = Math.floor(hh / 24);
    if (d >= 1) return `${d} j ${hh % 24} h`;
    if (hh >= 1) return `${hh} h ${String(m % 60).padStart(2, '0')}`;
    if (m >= 1) return `${m} min`;
    return `${Math.ceil(ms / 1000)} s`;
  }
  const fmtDate = (t) => new Date(t).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const fmtPin = (p) => `${String(p).slice(0, 3)} ${String(p).slice(3)}`;
  const medal = (r) => (r === 1 ? '🥇' : r === 2 ? '🥈' : r === 3 ? '🥉' : String(r));

  // ================================================================ identité de l'appareil (la même que les autres jeux OneFOO)
  function newSecret() {
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  let secret = store.get('onefoo.id', null);
  if (typeof secret !== 'string' || !/^[a-f0-9]{24,64}$/i.test(secret)) {
    secret = newSecret();
    store.set('onefoo.id', secret);
  }
  const me = { name: String(store.get('onefoo.name', '') || ''), avatar: store.get('onefoo.avatar', null) };
  if (!S.AVATARS.includes(me.avatar)) {
    me.avatar = S.AVATARS[Math.floor(Math.random() * S.AVATARS.length)];
    store.set('onefoo.avatar', me.avatar);
  }
  const saveMe = () => {
    store.set('onefoo.name', me.name);
    store.set('onefoo.avatar', me.avatar);
  };
  const keys = store.get('onefoo.quiz.keys', {}); // liens de modification reçus par e-mail : { id: jeton }

  // ================================================================ état et réseau
  const view = $('#view');
  const float = $('#qzFloat');
  const setView = (...nodes) => {
    view.replaceChildren(...nodes.flat().filter(Boolean));
  };
  const pathPin = location.pathname.match(/^\/quiz\/(\d{6})\/?$/);
  const st = {
    pin: pathPin ? pathPin[1] : null,
    me: null,
    role: null,
    joined: false,
    game: null,
    run: null,
    dq: null,
    cfg: null,
    cfgP: null,
    offset: 0,
    rtt: 1e9,
    clockAt: 0,
    timer: null,
    key: '',
    sub: '',
    dyn: null,
    answered: null,
    rxSeen: new Set(),
    voice: null,
    talking: new Set(),
    lastCount: 0,
    tickSec: -1,
  };
  const now = () => Date.now() + st.offset;

  function clock(serverNow, t0, t1) {
    if (!serverNow) return;
    const rtt = t1 - t0;
    if (rtt <= st.rtt + 40 || Date.now() - st.clockAt > 30000) {
      st.rtt = rtt;
      st.offset = serverNow + rtt / 2 - t1;
      st.clockAt = Date.now();
    }
  }
  async function api(body) {
    const t0 = Date.now();
    try {
      const r = await fetch('/api/quiz', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-OneFOO-Key': secret },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      clock(j.serverNow, t0, Date.now());
      return j;
    } catch {
      return { ok: false, error: 'Connexion impossible. Vérifiez votre réseau.' };
    }
  }
  async function apiGet(q, auth = false) {
    try {
      const r = await fetch('/api/quiz' + q, auth ? { headers: { 'X-OneFOO-Key': secret } } : {});
      return await r.json();
    } catch {
      return { ok: false, error: 'Connexion impossible. Vérifiez votre réseau.' };
    }
  }
  async function syncClock() {
    for (let i = 0; i < 2; i++) {
      const t0 = Date.now();
      const r = await apiGet('?time=1&r=' + Math.random().toString(36).slice(2));
      if (r && r.serverNow) clock(r.serverNow, t0, Date.now());
    }
  }
  function cfg() {
    if (!st.cfgP) st.cfgP = apiGet('?cfg=1').then((r) => (st.cfg = r && r.ok ? r : { sfu: false, mail: false, lib: [] }));
    return st.cfgP;
  }

  // ================================================================ son : préférences par appareil
  const audio = Object.assign({ sfx: true, music: null, read: null }, store.get('onefoo.quiz.audio', {}));
  function audioPrefs() {
    const g = st.game;
    const host = st.role === 'host';
    const defi = g && g.kind === 'defi';
    const o = (g && g.opts) || {};
    const music = audio.music === null ? (host ? o.music !== false : defi) : audio.music;
    const read = audio.read === null ? (host ? o.read !== false : defi) : audio.read;
    return { sfx: audio.sfx, music, read };
  }
  function applyAudio() {
    const p = audioPrefs();
    Sound.setPrefs({ sfx: p.sfx, music: p.music });
    Speech.on = p.read;
    if (!p.read) Speech.stop();
  }
  function audioBar() {
    const p = audioPrefs();
    const g = st.game;
    const bar = h('div', { class: 'qz-audio', role: 'group', 'aria-label': 'Son' });
    const mk = (k, icon, label) =>
      h('button', {
        class: 'qz-ab' + (p[k] ? ' on' : ''),
        'aria-pressed': String(!!p[k]),
        title: label,
        'aria-label': label,
        text: icon,
        onclick: () => {
          audio[k] = !p[k];
          store.set('onefoo.quiz.audio', audio);
          applyAudio();
          Sound.unlock();
          if (k === 'music' && audio.music) musicFor(st.game, true);
          bar.replaceWith(audioBar());
          toast(`${label} : ${audio[k] ? 'activé' : 'coupé'}`);
        },
      });
    bar.append(mk('sfx', p.sfx ? '🔊' : '🔈', 'Effets sonores'), mk('music', '🎵', 'Musique'), mk('read', '🗣️', 'Lecture des questions'));
    if (micAllowed(g)) {
      const v = st.voice;
      const on = !!(v && v.micOn);
      bar.append(
        h('button', {
          class: 'qz-ab mic' + (on ? ' on live' : '') + (v && v.busy ? ' busy' : '') + (st.talking.has('me') ? ' talking' : ''),
          id: 'qzMic',
          'aria-pressed': String(on),
          title: on ? 'Couper mon micro' : 'Parler au micro',
          'aria-label': on ? 'Couper mon micro' : 'Parler au micro',
          text: on ? '🎙️' : '🎤',
          onclick: () => voiceNow().toggle(),
        })
      );
    }
    return bar;
  }
  const refreshAudioBar = () => {
    const old = $('.qz-audio');
    if (old) old.replaceWith(audioBar());
  };
  /** La bonne musique selon l'écran (si l'option 🎵 est activée). */
  function musicFor(g, force) {
    if (!g) return Sound.loop(null);
    if (g.kind === 'live') {
      if (g.phase === 'lobby' || g.phase === 'board') return Sound.loop('lobby', force);
      if (g.phase === 'question' && now() >= g.startAt && now() < g.endAt) return Sound.loop('think', force);
      if (g.phase === 'end' && st.podiumDone) return Sound.loop('lobby', force);
      return Sound.loop(null);
    }
    if (st.dq && !st.dqDone && now() >= st.dq.openAt) return Sound.loop('think', force);
    return Sound.loop(null);
  }

  // ================================================================ audio en direct (micro de l'animateur, micros des joueurs)
  const micAllowed = (g) => !!(st.cfg && st.cfg.sfu && g && g.kind === 'live' && g.status !== 'end' && (st.role === 'host' || (st.joined && g.opts.mics)));
  const questionOpen = (g) => g && g.kind === 'live' && g.phase === 'question' && now() >= g.startAt - 300 && now() < g.endAt + 500;
  function voiceNow() {
    if (!st.voice) {
      st.voice = window.QuizVoice.create({
        call: (op, data) => api(Object.assign({ action: 'sfu', pin: st.pin, op }, data)),
        announce: (on, track) => api({ action: 'voice', pin: st.pin, on, track }).then((r) => {
          if (r && r.state) apply(r.state);
          return r;
        }),
        toast,
        onChange: refreshAudioBar,
        onTalk: (set) => {
          const was = st.talking;
          st.talking = set;
          if (set.has('me') !== was.has('me')) refreshAudioBar();
          document.querySelectorAll('[data-pid]').forEach((el) => el.classList.toggle('talking', set.has(el.dataset.pid)));
          const hostTalk = $('#qzHostTalk');
          if (hostTalk) hostTalk.classList.toggle('hidden', !(st.game && set.has(st.game.host)));
        },
      });
    }
    return st.voice;
  }
  function syncVoice(g) {
    const mics = (g && g.mics) || {};
    const any = Object.keys(mics).some((id) => id !== st.me);
    if (!st.voice && !any) return;
    if (!st.cfg || !st.cfg.sfu) return;
    const v = voiceNow();
    if (v.micOn && st.role !== 'host' && !g.opts.mics) {
      v.toggle();
      toast('L’animateur a fermé les micros des joueurs.');
    }
    const open = questionOpen(g);
    v.setGate((pid) => pid === g.host || !open);
    v.setSending(st.role === 'host' || !open);
    v.sync(mics, st.me);
  }

  // ================================================================ morceaux d'écran communs
  function topBar(back, title, extra) {
    return h(
      'header',
      { class: 'qz-top' },
      back,
      h('div', { class: 'qz-top-title' }, title),
      extra || null
    );
  }
  const homeLink = () => h('a', { class: 'icon-btn', href: '/', 'aria-label': 'Accueil OneFOO' }, '←');
  const logo = () => h('a', { class: 'logo small', href: '/', 'aria-label': 'OneFOO, accueil' }, 'One', h('span', { text: 'FOO' }));
  const brand = (sub) => h('div', { class: 'qz-brand' }, h('h1', { class: 'qz-hero-title' }, 'QUIZ ', h('span', { text: 'ÉCLAIR' }), ' ⚡'), sub ? h('p', { text: sub }) : null);
  function chips(list, cur, onPick, cls = '') {
    const box = h('div', { class: 'qz-chips ' + cls, role: 'radiogroup' });
    for (const o of list) {
      box.append(
        h(
          'button',
          {
            type: 'button',
            class: 'qz-chip' + (o.value === cur ? ' sel' : ''),
            role: 'radio',
            'aria-checked': String(o.value === cur),
            onclick: () => {
              box.querySelectorAll('.qz-chip').forEach((b) => {
                b.classList.remove('sel');
                b.setAttribute('aria-checked', 'false');
              });
              const b = box.children[list.indexOf(o)];
              b.classList.add('sel');
              b.setAttribute('aria-checked', 'true');
              onPick(o.value);
            },
          },
          h('b', { text: o.label }),
          o.sub ? h('small', { text: o.sub }) : null
        )
      );
    }
    return box;
  }
  function switchEl(label, sub, checked, onChange) {
    const input = h('input', { type: 'checkbox' });
    input.checked = !!checked;
    input.addEventListener('change', () => onChange(input.checked));
    return h('label', { class: 'qz-switch' }, input, h('span', { class: 'sw', 'aria-hidden': 'true' }), h('span', { class: 'sw-text' }, h('b', { text: label }), sub ? h('small', { text: sub }) : null));
  }
  function avatarPicker() {
    const box = h('div', { class: 'qz-avatars', role: 'radiogroup', 'aria-label': 'Avatar' });
    for (const a of S.AVATARS) {
      box.append(
        h('button', {
          type: 'button',
          class: 'qz-av' + (a === me.avatar ? ' sel' : ''),
          text: a,
          'aria-label': 'Avatar ' + a,
          onclick: () => {
            me.avatar = a;
            saveMe();
            box.querySelectorAll('.qz-av').forEach((b) => b.classList.toggle('sel', b.textContent === a));
          },
        })
      );
    }
    return box;
  }
  function nameInput() {
    const input = h('input', { maxlength: S.LIMITS.name, value: me.name, placeholder: 'Votre pseudo', autocomplete: 'nickname', enterkeyhint: 'go', 'aria-label': 'Votre pseudo' });
    input.addEventListener('input', () => {
      me.name = input.value;
      saveMe();
    });
    return input;
  }

  // ---------------------------------------------------------------- images des questions (lien, drapeau, carte)
  let maps = null;
  let mapsP = null;
  const loadMaps = () =>
    mapsP ||
    (mapsP = fetch('/data/genie/cartes.json')
      .then((r) => r.json())
      .then((d) => (maps = d))
      .catch(() => (mapsP = null)));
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
  function mediaEl(q) {
    if (q.img) return h('div', { class: 'qz-media' }, h('img', { src: q.img, alt: '', loading: 'eager', referrerpolicy: 'no-referrer', onerror: (e) => e.target.parentNode.remove() }));
    if (!q.m) return null;
    const box = h('div', { class: 'qz-media gn-img' });
    const [kind, a, b] = q.m.split(':');
    if (kind === 'drapeau') {
      box.append(h('div', { class: 'gn-flag', text: flag(a) }));
      return box;
    }
    const draw = () => {
      if (!maps) return false;
      if (kind === 'carte' && maps[a]) box.innerHTML = mapSVG(maps[a], b, '', a === 'sn' ? maps.sn.gm : '');
      else if (kind === 'ville' && maps.sn && maps.sn.villes[a]) {
        const [x, y] = maps.sn.villes[a];
        box.innerHTML = mapSVG(maps.sn, null, `<circle class="dot-ring" cx="${x}" cy="${y}" r="16"/><circle class="dot" cx="${x}" cy="${y}" r="7"/>`, maps.sn.gm);
      }
      box.classList.toggle('wide', a === 'monde');
      return true;
    };
    if (!draw()) {
      box.append(h('p', { class: 'hint', text: 'Chargement de la carte…' }));
      loadMaps().then(draw);
    }
    return box;
  }

  // ---------------------------------------------------------------- minuteurs (mis à jour 5 fois par seconde)
  function timerEl(endAt, totalMs) {
    const left = Math.max(0, endAt - now());
    const el = h('div', { class: 'qz-timer', 'data-end': endAt, 'data-total': totalMs, role: 'timer', 'aria-label': 'Temps restant' }, h('b', { text: String(Math.ceil(left / 1000)) }));
    el.style.setProperty('--p', String(Math.max(0, Math.min(1, left / (totalMs || 1)))));
    return el;
  }
  function leadEl(startAt) {
    return h('div', { class: 'qz-leadbar', 'data-start': startAt }, h('i'), h('span'));
  }
  function tick() {
    const t = now();
    document.querySelectorAll('.qz-timer[data-end]').forEach((el) => {
      const left = Math.max(0, Number(el.dataset.end) - t);
      const total = Number(el.dataset.total) || 1;
      el.style.setProperty('--p', String(Math.max(0, Math.min(1, left / total))));
      el.firstChild.textContent = String(Math.ceil(left / 1000));
      el.classList.toggle('urgent', left < 5500 && left > 0);
    });
    document.querySelectorAll('.qz-leadbar[data-start]').forEach((el) => {
      const left = Math.max(0, Number(el.dataset.start) - t);
      el.style.setProperty('--p', String(1 - Math.min(1, left / LEAD_MS)));
      el.lastChild.textContent = left > 0 ? `Les réponses arrivent dans ${Math.ceil(left / 1000)}…` : 'C’est parti !';
    });
    document.querySelectorAll('[data-left]').forEach((el) => (el.textContent = fmtLeft(Number(el.dataset.left) - t)));
    const g = st.game;
    // passage de « lisez la question » à « répondez » : on redessine
    if (g && g.kind === 'live' && g.phase === 'question') {
      const sub = t >= g.startAt ? (t >= g.endAt ? 'over' : 'open') : 'lead';
      if (sub !== st.sub) {
        const was = st.sub;
        st.sub = sub;
        if (sub === 'open' && was === 'lead') {
          Sound.play('go');
          vibrate(30);
        }
        if (sub === 'over') Sound.play('timeup');
        render(true);
        syncVoice(g);
      }
      urgencyTick(g.endAt, t);
    } else if (g && g.kind === 'defi' && st.dq && !st.dqDone) {
      const sub = t >= st.dq.openAt ? (t >= st.dq.endAt ? 'over' : 'open') : 'lead';
      if (sub !== st.sub) {
        const was = st.sub;
        st.sub = sub;
        if (sub === 'open' && was === 'lead') Sound.play('go');
        if (sub === 'over') defiTimeout();
        else renderDefiQuestion();
      }
      urgencyTick(st.dq.endAt, t);
    } else Sound.setUrgent(false);
  }
  function urgencyTick(endAt, t) {
    const left = endAt - t;
    const sec = Math.ceil(left / 1000);
    Sound.setUrgent(left > 0 && left < 5500);
    if (left > 0 && sec <= 5 && sec !== st.tickSec) {
      st.tickSec = sec;
      Sound.play('tick');
    }
    if (left <= 0) st.tickSec = -1;
    musicFor(st.game);
  }
  setInterval(tick, 200);

  // ================================================================ ACCUEIL /quiz
  async function renderHome() {
    stopPolling();
    Sound.loop(null);
    st.game = null;
    const pinIn = h('input', { class: 'qz-pin-in', inputmode: 'numeric', autocomplete: 'off', maxlength: 7, placeholder: '123 456', 'aria-label': 'Code de la partie (6 chiffres)', enterkeyhint: 'go' });
    pinIn.addEventListener('input', () => {
      const d = pinIn.value.replace(/\D/g, '').slice(0, 6);
      pinIn.value = d.length > 3 ? `${d.slice(0, 3)} ${d.slice(3)}` : d;
    });
    const join = h(
      'form',
      {
        class: 'panel qz-joinbox',
        novalidate: true,
        onsubmit: (e) => {
          e.preventDefault();
          const d = pinIn.value.replace(/\D/g, '');
          if (d.length !== 6) {
            shake(pinIn);
            return toast('Le code de la partie a 6 chiffres.');
          }
          location.href = '/quiz/' + d;
        },
      },
      h('label', { text: 'Vous avez un code ?' }),
      h('div', { class: 'qz-join-row' }, pinIn, h('button', { class: 'btn primary', type: 'submit', text: 'Jouer' }))
    );
    const lib = h('div', { class: 'qz-lib' }, h('p', { class: 'hint', text: 'Chargement…' }));
    const mine = h('div', { class: 'qz-mine' }, h('p', { class: 'hint', text: 'Chargement…' }));
    const hosted = hostedEl();
    setView(
      topBar(homeLink(), logo()),
      brand('Le quiz en direct : un code, des téléphones, et le plus rapide gagne !'),
      join,
      hosted,
      h(
        'section',
        { class: 'qz-sec' },
        h('div', { class: 'qz-sec-head' }, h('h2', { text: 'Mes quiz' }), h('button', { class: 'btn primary small', text: '✏️ Créer un quiz', onclick: () => go(() => renderEditor(null)) })),
        mine
      ),
      h(
        'section',
        { class: 'qz-sec' },
        h('div', { class: 'qz-sec-head' }, h('h2', { text: 'Quiz prêts à jouer' }), h('span', { text: '2 000 questions du Génie en herbe' })),
        lib
      ),
      howTo()
    );
    const c = await cfg();
    lib.replaceChildren(
      ...(c.lib || []).map((t) =>
        h(
          'button',
          { class: 'qz-lib-card', onclick: () => go(() => renderLaunch({ bank: { theme: t.id }, title: t.name, cover: t.icon })) },
          h('span', { class: 'ico', text: t.icon }),
          h('b', { text: t.name }),
          h('small', { text: t.sub || plural(t.count, 'question') })
        )
      )
    );
    loadMine(mine);
  }
  function howTo() {
    const steps = [
      ['🎯', 'Choisissez un quiz', 'Un quiz prêt à jouer, ou le vôtre : questions à choix, vrai ou faux, réponses à écrire, images.'],
      ['📲', 'Partagez le code', 'Chacun rejoint sur son téléphone avec le code à 6 chiffres. Pas de compte, pas d’application à installer.'],
      ['⚡', 'Répondez vite', 'Plus vous répondez vite, plus vous gagnez de points, avec un bonus pour les séries. Podium à la fin !'],
      ['🎙️', 'En direct ou en défi', 'En direct, l’animateur parle au micro et la musique monte. En défi, chacun joue quand il veut jusqu’à la date limite.'],
    ];
    return h(
      'section',
      { class: 'qz-sec' },
      h('div', { class: 'qz-sec-head' }, h('h2', { text: 'Comment ça marche ?' })),
      h('ol', { class: 'qz-how' }, ...steps.map(([i, t, d]) => h('li', {}, h('span', { class: 'ico', text: i }), h('div', {}, h('b', { text: t }), h('p', { text: d })))))
    );
  }
  /** Parties lancées depuis cet appareil (pour revenir à un défi en cours ou à ses résultats). */
  function hostedEl() {
    const list = store.get('onefoo.quiz.hosted', []).filter((x) => x.until > Date.now());
    store.set('onefoo.quiz.hosted', list);
    if (!list.length) return null;
    return h(
      'section',
      { class: 'qz-sec' },
      h('div', { class: 'qz-sec-head' }, h('h2', { text: 'Mes parties en cours' })),
      h(
        'ul',
        { class: 'qz-list' },
        ...list
          .slice(-6)
          .reverse()
          .map((x) =>
            h(
              'li',
              {},
              h('a', { href: '/quiz/' + x.pin, class: 'qz-row' }, h('span', { class: 'ico', text: x.cover || '⚡' }), h('span', { class: 'grow' }, h('b', { text: x.title }), h('small', { text: `${x.kind === 'defi' ? '🏁 Défi' : '🎤 En direct'} · code ${fmtPin(x.pin)}` })), h('span', { class: 'go', text: '➜' }))
            )
          )
      )
    );
  }
  async function loadMine(box) {
    const r = await apiGet('?mine=1', true);
    const linked = store.get('onefoo.quiz.linked', []);
    const list = r.ok ? r.quizzes : [];
    const all = [...list, ...linked.filter((l) => keys[l.id] && !list.some((q) => q.id === l.id)).map((l) => Object.assign({ linked: true }, l))];
    if (!all.length) {
      box.replaceChildren(h('p', { class: 'hint', text: 'Vous n’avez pas encore de quiz. Créez le vôtre en quelques minutes : vos questions, vos réponses, vos images.' }));
      return;
    }
    box.replaceChildren(
      h(
        'ul',
        { class: 'qz-list' },
        ...all.map((q) =>
          h(
            'li',
            { class: 'qz-row' },
            h('span', { class: 'ico', text: q.cover || '⚡' }),
            h('span', { class: 'grow' }, h('b', { text: q.title }), h('small', { text: `${q.count ? plural(q.count, 'question') : ''}${q.linked ? ' · 🔗 lien e-mail' : ''}` })),
            h('button', { class: 'btn primary small', text: '▶ Lancer', onclick: () => go(() => renderLaunch({ quizId: q.id, key: keys[q.id], title: q.title, cover: q.cover, count: q.count })) }),
            h('button', { class: 'icon-btn', 'aria-label': 'Modifier ' + q.title, title: 'Modifier', text: '✏️', onclick: () => go(() => renderEditor(q.id)) }),
            q.linked
              ? null
              : h('button', {
                  class: 'icon-btn',
                  'aria-label': 'Supprimer ' + q.title,
                  title: 'Supprimer',
                  text: '🗑️',
                  onclick: async () => {
                    if (!confirm(`Supprimer le quiz « ${q.title} » ? Cette action est définitive.`)) return;
                    const d = await api({ action: 'delete', id: q.id });
                    if (!d.ok) return toast(d.error, 'bad');
                    toast('Quiz supprimé');
                    loadMine(box);
                  },
                })
          )
        )
      )
    );
  }

  // ---------------------------------------------------------------- navigation interne (bouton « retour » du téléphone)
  function go(fn) {
    history.pushState({ qz: 1 }, '', location.pathname);
    fn();
    window.scrollTo(0, 0);
  }
  window.addEventListener('popstate', () => {
    if (!st.pin) renderHome();
  });

  // ================================================================ LANCER UNE PARTIE
  function renderLaunch(src) {
    const isBank = !!src.bank;
    const f = {
      level: 0,
      n: 10,
      kind: 'live',
      hostPlays: isBank,
      auto: false,
      music: true,
      read: true,
      mics: false,
      hours: 24,
      email: store.get('onefoo.quiz.email', ''),
    };
    const opts = h('div', { class: 'qz-opts' });
    const emailIn = h('input', { type: 'email', value: f.email, placeholder: 'vous@exemple.com', autocomplete: 'email', 'aria-label': 'E-mail (facultatif)' });
    emailIn.addEventListener('input', () => (f.email = emailIn.value.trim()));
    const emailBox = h('div', { class: 'qz-field' });
    function drawOpts() {
      opts.replaceChildren();
      if (f.kind === 'live') {
        opts.append(
          switchEl('Je joue aussi', 'Vous répondez sur cet écran en plus de l’animer', f.hostPlays, (v) => (f.hostPlays = v)),
          switchEl('Enchaînement automatique', 'Les questions défilent seules (sinon, vous les faites avancer)', f.auto, (v) => (f.auto = v)),
          switchEl('Musique', 'Musique d’ambiance et compte à rebours sur cet écran', f.music, (v) => (f.music = v)),
          switchEl('Lire les questions à voix haute', 'Sur cet écran', f.read, (v) => (f.read = v))
        );
        if (st.cfg && st.cfg.sfu) opts.append(switchEl('Micros des joueurs', 'Ils peuvent parler entre les questions (6 à la fois). Votre micro d’animateur est toujours disponible.', f.mics, (v) => (f.mics = v)));
      } else if (f.kind === 'defi') {
        opts.append(
          h('p', { class: 'qz-label', text: 'Durée du défi' }),
          chips(
            [
              { value: 1, label: '1 h' },
              { value: 24, label: '24 h' },
              { value: 72, label: '3 jours' },
              { value: 168, label: '7 jours' },
            ],
            f.hours,
            (v) => (f.hours = v)
          )
        );
      } else opts.append(h('p', { class: 'hint', text: 'Vous jouez seul, à votre rythme. À la fin, partagez le lien : vos amis ont 24 h pour battre votre score.' }));
      emailBox.replaceChildren();
      if (st.cfg && st.cfg.mail && f.kind !== 'solo') {
        emailBox.append(
          h('label', { text: f.kind === 'defi' ? '📬 Votre e-mail (facultatif) : le lien du défi, puis le classement final' : '📬 Votre e-mail (facultatif) : le compte rendu à la fin (classement, réussite par question)' }),
          emailIn
        );
      }
    }
    const kindCards = h(
      'div',
      { class: 'qz-kinds', role: 'radiogroup', 'aria-label': 'Mode de jeu' },
      ...[
        ['live', '🎤', 'En direct', 'Tout le monde joue en même temps, avec le code. Idéal en réunion, en classe ou à distance avec le micro.'],
        ['defi', '🏁', 'Défi', 'Chacun joue quand il veut sur son téléphone, jusqu’à la date limite. Classement en temps réel.'],
        ['solo', '🎯', 'Seul', 'Entraînez-vous maintenant, puis défiez vos amis sur le même quiz.'],
      ].map(([k, icon, t, d]) =>
        h(
          'button',
          {
            type: 'button',
            class: 'qz-kind' + (k === f.kind ? ' sel' : ''),
            role: 'radio',
            'aria-checked': String(k === f.kind),
            onclick: (e) => {
              f.kind = k;
              kindCards.querySelectorAll('.qz-kind').forEach((b) => {
                b.classList.toggle('sel', b === e.currentTarget);
                b.setAttribute('aria-checked', String(b === e.currentTarget));
              });
              drawOpts();
            },
          },
          h('span', { class: 'ico', text: icon }),
          h('b', { text: t }),
          h('small', { text: d })
        )
      )
    );
    const launchBtn = h('button', { class: 'btn primary big', text: '⚡ Lancer' });
    launchBtn.addEventListener('click', async () => {
      if (!me.name.trim()) {
        shake(nameBox);
        return toast('Choisissez votre pseudo.');
      }
      if (f.email && !/^\S+@\S+\.\S+$/.test(f.email)) {
        shake(emailIn);
        return toast('Cette adresse e-mail semble incorrecte.');
      }
      if (f.email) store.set('onefoo.quiz.email', f.email);
      launchBtn.disabled = true;
      launchBtn.textContent = 'Préparation…';
      const solo = f.kind === 'solo';
      const r = await api({
        action: 'host',
        quizId: src.quizId,
        key: src.key,
        bank: isBank ? { theme: src.bank.theme, level: f.level, n: f.n } : undefined,
        kind: solo ? 'defi' : f.kind,
        hours: solo ? 24 : f.hours,
        join: solo,
        opts: { hostPlays: f.hostPlays, auto: f.auto, music: f.music, read: f.read, mics: f.mics },
        name: me.name,
        avatar: me.avatar,
        email: solo ? '' : f.email,
      });
      if (!r.ok) {
        launchBtn.disabled = false;
        launchBtn.textContent = '⚡ Lancer';
        return toast(r.error, 'bad');
      }
      if (r.mailFailed) store.set('onefoo.quiz.flash', 'L’e-mail n’a pas pu partir, mais le défi est bien lancé.');
      const list = store.get('onefoo.quiz.hosted', []);
      list.push({ pin: r.pin, title: r.state.title, cover: r.state.cover, kind: r.state.kind, until: r.state.kind === 'defi' ? r.state.deadline + 7 * 86400e3 : Date.now() + 8 * 3600e3 });
      store.set('onefoo.quiz.hosted', list.slice(-20));
      location.href = '/quiz/' + r.pin;
    });
    const nameBox = h('div', { class: 'qz-field' }, h('label', { text: 'Votre pseudo' }), nameInput());
    setView(
      topBar(h('button', { class: 'icon-btn', 'aria-label': 'Retour', text: '←', onclick: () => history.back() }), h('span', { text: 'Lancer une partie' })),
      h('div', { class: 'qz-launch-head' }, h('span', { class: 'cover', text: src.cover || '⚡' }), h('div', {}, h('h1', { text: src.title }), src.count ? h('p', { text: plural(src.count, 'question') }) : isBank ? h('p', { text: 'Questions tirées au hasard du Génie en herbe' }) : null)),
      isBank
        ? h(
            'section',
            { class: 'panel qz-form' },
            h('p', { class: 'qz-label', text: 'Niveau' }),
            chips(
              [
                { value: 0, label: 'Progressif', sub: '1 → 5' },
                { value: 1, label: '1', sub: 'facile' },
                { value: 2, label: '2' },
                { value: 3, label: '3' },
                { value: 4, label: '4' },
                { value: 5, label: '5', sub: 'expert' },
              ],
              f.level,
              (v) => (f.level = v)
            ),
            h('p', { class: 'qz-label', text: 'Nombre de questions' }),
            chips(
              [5, 10, 15, 20].map((n) => ({ value: n, label: String(n) })),
              f.n,
              (v) => (f.n = v)
            ),
            h('p', { class: 'hint', text: 'La dernière question compte double.' })
          )
        : null,
      h('section', { class: 'panel qz-form' }, h('p', { class: 'qz-label', text: 'Mode de jeu' }), kindCards, opts),
      h('section', { class: 'panel qz-form' }, nameBox, h('p', { class: 'qz-label', text: 'Votre avatar' }), avatarPicker(), emailBox),
      launchBtn
    );
    cfg().then(drawOpts);
    drawOpts();
  }

  // ================================================================ ÉDITEUR DE QUIZ
  const blankQ = (type = 'qcm') => ({ type, text: '', choices: ['', '', '', ''], correct: [0], answers: '', time: 20, points: 1, img: '' });
  /** Quiz enregistré -> forme modifiable (4 cases de réponse, réponses acceptées en texte). */
  function toEditable(q) {
    const e = blankQ(q.type);
    Object.assign(e, { text: q.text, time: q.time, points: q.points, img: q.img || '', m: q.m || '' });
    if (q.type === 'qcm') {
      e.choices = [...q.choices, '', '', '', ''].slice(0, 4);
      e.correct = q.correct.slice();
    } else if (q.type === 'vf') e.correct = q.correct.slice();
    else e.answers = (q.answers || []).join(' ; ');
    return e;
  }
  const toSaved = (e) => ({ type: e.type, text: e.text, choices: e.choices, correct: e.correct, answers: e.answers, time: e.time, points: e.points, img: e.img, m: e.m || undefined });

  async function renderEditor(id) {
    const key = id ? keys[id] : null;
    const draftKey = 'onefoo.quiz.draft.' + (id || 'new');
    let ed = { id, title: '', desc: '', cover: '⚡', questions: [blankQ()] };
    if (id) {
      setView(h('p', { class: 'hint', text: 'Chargement du quiz…' }));
      const r = key ? await api({ action: 'load', id, key }) : await apiGet('?quiz=' + encodeURIComponent(id), true);
      if (!r.ok) {
        toast(r.error, 'bad');
        return renderHome();
      }
      ed = { id, title: r.quiz.title, desc: r.quiz.desc, cover: r.quiz.cover, questions: r.quiz.questions.map(toEditable) };
      if (!r.mine) {
        const linked = store.get('onefoo.quiz.linked', []).filter((x) => x.id !== id);
        linked.push({ id, title: r.quiz.title, cover: r.quiz.cover, count: r.quiz.questions.length });
        store.set('onefoo.quiz.linked', linked.slice(-30));
      }
    }
    const draft = store.get(draftKey, null);
    if (draft && draft.questions && draft.questions.length) {
      ed = Object.assign(ed, draft);
      toast('Brouillon non enregistré restauré.');
    }
    let saveTimer = null;
    const touch = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => store.set(draftKey, { title: ed.title, desc: ed.desc, cover: ed.cover, questions: ed.questions }), 400);
    };

    const list = h('div', { class: 'qz-qlist' });
    function drawQuestions() {
      list.replaceChildren(...ed.questions.map((q, i) => questionCard(q, i)));
    }
    function questionCard(q, i) {
      const card = h('section', { class: 'panel qz-qcard' });
      const move = (d) => {
        const j = i + d;
        if (j < 0 || j >= ed.questions.length) return;
        [ed.questions[i], ed.questions[j]] = [ed.questions[j], ed.questions[i]];
        touch();
        drawQuestions();
      };
      const typeSel = h('select', { 'aria-label': 'Type de question' }, ...S.TYPES.map((t) => h('option', { value: t.id, text: `${t.icon} ${t.label}` })));
      typeSel.value = q.type;
      typeSel.addEventListener('change', () => {
        q.type = typeSel.value;
        if (q.type === 'vf') q.correct = [0];
        if (q.type === 'qcm' && !q.correct.length) q.correct = [0];
        touch();
        drawQuestions();
      });
      const text = h('textarea', { rows: 2, maxlength: S.LIMITS.text, placeholder: 'Écrivez la question…', 'aria-label': `Question ${i + 1}` });
      text.value = q.text;
      text.addEventListener('input', () => {
        q.text = text.value;
        touch();
      });
      const body = h('div', { class: 'qz-qbody' });
      if (q.type === 'qcm') {
        q.choices.forEach((c, k) => {
          const inp = h('input', { maxlength: S.LIMITS.choice, value: c, placeholder: k < 2 ? `Réponse ${S.LETTERS[k]}` : `Réponse ${S.LETTERS[k]} (facultative)`, 'aria-label': `Réponse ${S.LETTERS[k]}` });
          inp.addEventListener('input', () => {
            q.choices[k] = inp.value;
            touch();
          });
          const good = q.correct.includes(k);
          const tog = h('button', {
            type: 'button',
            class: 'qz-good' + (good ? ' on' : ''),
            'aria-pressed': String(good),
            title: good ? 'Bonne réponse' : 'Marquer comme bonne réponse',
            text: good ? '✓' : '',
            onclick: () => {
              q.correct = q.correct.includes(k) ? q.correct.filter((x) => x !== k) : [...q.correct, k];
              touch();
              drawQuestions();
            },
          });
          body.append(h('div', { class: 'qz-crow ' + COLORS[k] }, h('span', { class: 'letter', text: S.LETTERS[k] }), inp, tog));
        });
        body.append(h('p', { class: 'hint', text: 'Touchez ✓ pour indiquer la (ou les) bonne(s) réponse(s).' }));
      } else if (q.type === 'vf') {
        body.append(
          h(
            'div',
            { class: 'qz-vf-edit' },
            ...S.VF.map((label, k) =>
              h('button', {
                type: 'button',
                class: 'qz-vfbtn ' + COLORS[k] + (q.correct[0] === k ? ' on' : ''),
                text: (q.correct[0] === k ? '✓ ' : '') + label,
                onclick: () => {
                  q.correct = [k];
                  touch();
                  drawQuestions();
                },
              })
            )
          ),
          h('p', { class: 'hint', text: 'Touchez la bonne réponse.' })
        );
      } else {
        const ans = h('input', { value: q.answers, maxlength: 300, placeholder: 'Ex : Dakar ; Ndakaaru', 'aria-label': 'Réponses acceptées' });
        ans.addEventListener('input', () => {
          q.answers = ans.value;
          touch();
        });
        body.append(h('label', { class: 'qz-label', text: 'Bonne réponse (et autres orthographes acceptées, séparées par « ; »)' }), ans, h('p', { class: 'hint', text: 'Les petites fautes de frappe, accents et majuscules sont tolérés.' }));
      }
      const img = h('input', { type: 'url', value: q.img, placeholder: 'https://… (lien d’une image, facultatif)', 'aria-label': 'Image (lien)' });
      img.addEventListener('input', () => {
        q.img = img.value.trim();
        touch();
      });
      const time = h('select', { 'aria-label': 'Temps pour répondre' }, ...S.TIMES.map((t) => h('option', { value: t, text: `⏱️ ${t} s` })));
      time.value = String(q.time);
      time.addEventListener('change', () => {
        q.time = Number(time.value);
        touch();
      });
      const points = h('select', { 'aria-label': 'Points' }, ...S.POINTS.map((p) => h('option', { value: p.value, text: `🏅 ${p.label}` })));
      points.value = String(q.points);
      points.addEventListener('change', () => {
        q.points = Number(points.value);
        touch();
      });
      card.append(
        h(
          'div',
          { class: 'qz-qhead' },
          h('b', { text: `Question ${i + 1}` }),
          typeSel,
          h(
            'div',
            { class: 'qz-qtools' },
            h('button', { type: 'button', class: 'icon-btn', title: 'Monter', 'aria-label': 'Monter', text: '↑', disabled: i === 0, onclick: () => move(-1) }),
            h('button', { type: 'button', class: 'icon-btn', title: 'Descendre', 'aria-label': 'Descendre', text: '↓', disabled: i === ed.questions.length - 1, onclick: () => move(1) }),
            h('button', {
              type: 'button',
              class: 'icon-btn',
              title: 'Dupliquer',
              'aria-label': 'Dupliquer',
              text: '⧉',
              onclick: () => {
                if (ed.questions.length >= S.LIMITS.questions) return toast(`${S.LIMITS.questions} questions au maximum.`);
                ed.questions.splice(i + 1, 0, JSON.parse(JSON.stringify(q)));
                touch();
                drawQuestions();
              },
            }),
            h('button', {
              type: 'button',
              class: 'icon-btn',
              title: 'Supprimer',
              'aria-label': 'Supprimer la question',
              text: '🗑️',
              onclick: () => {
                if (ed.questions.length === 1) return toast('Un quiz a au moins une question.');
                ed.questions.splice(i, 1);
                touch();
                drawQuestions();
              },
            })
          )
        ),
        text,
        q.m ? h('p', { class: 'hint', text: '🗺️ Image du Génie en herbe (carte ou drapeau) incluse.' }) : '',
        body,
        h('div', { class: 'qz-qfoot' }, time, points),
        h('details', { class: 'qz-imgbox', open: !!q.img }, h('summary', { text: '🖼️ Ajouter une image' }), img)
      );
      return card;
    }

    const title = h('input', { maxlength: S.LIMITS.title, value: ed.title, placeholder: 'Ex : Réveil du lundi : culture & logique', 'aria-label': 'Titre du quiz' });
    title.addEventListener('input', () => {
      ed.title = title.value;
      touch();
    });
    const desc = h('textarea', { rows: 2, maxlength: S.LIMITS.desc, placeholder: 'Une phrase pour présenter le quiz (facultatif)', 'aria-label': 'Description' });
    desc.value = ed.desc || '';
    desc.addEventListener('input', () => {
      ed.desc = desc.value;
      touch();
    });
    const covers = h(
      'div',
      { class: 'qz-covers', role: 'radiogroup', 'aria-label': 'Image du quiz' },
      ...S.COVERS.map((c) =>
        h('button', {
          type: 'button',
          class: 'qz-av' + (c === ed.cover ? ' sel' : ''),
          text: c,
          onclick: () => {
            ed.cover = c;
            touch();
            covers.querySelectorAll('.qz-av').forEach((b) => b.classList.toggle('sel', b.textContent === c));
          },
        })
      )
    );

    // importer des questions du Génie en herbe (modifiables ensuite)
    const impTheme = h('select', { 'aria-label': 'Thème' });
    const impLevel = h('select', { 'aria-label': 'Niveau' }, h('option', { value: 0, text: 'Progressif' }), ...[1, 2, 3, 4, 5].map((l) => h('option', { value: l, text: `Niveau ${l}` })));
    cfg().then((c) => impTheme.replaceChildren(...(c.lib || []).map((t) => h('option', { value: t.id, text: `${t.icon} ${t.name}` }))));
    const impBtn = h('button', {
      type: 'button',
      class: 'btn secondary small',
      text: '➕ Ajouter 5 questions',
      onclick: async () => {
        if (ed.questions.length + 5 > S.LIMITS.questions) return toast(`${S.LIMITS.questions} questions au maximum.`);
        impBtn.disabled = true;
        const r = await api({ action: 'bank', theme: impTheme.value, level: Number(impLevel.value), n: 5 });
        impBtn.disabled = false;
        if (!r.ok) return toast(r.error, 'bad');
        if (ed.questions.length === 1 && !ed.questions[0].text.trim()) ed.questions = [];
        ed.questions.push(...r.questions.map(toEditable));
        touch();
        drawQuestions();
        toast('5 questions ajoutées : modifiez-les à votre guise', 'good');
      },
    });

    const saveBtn = h('button', { class: 'btn primary big', text: '💾 Enregistrer' });
    const after = h('div', { class: 'qz-after' });
    saveBtn.addEventListener('click', async () => {
      const payload = { title: ed.title, desc: ed.desc, cover: ed.cover, questions: ed.questions.map(toSaved) };
      try {
        S.cleanQuiz(payload);
      } catch (e) {
        return toast(e.message, 'bad');
      }
      saveBtn.disabled = true;
      saveBtn.textContent = 'Enregistrement…';
      const r = await api({ action: 'save', id: ed.id || undefined, key: ed.id ? keys[ed.id] : undefined, quiz: payload });
      saveBtn.disabled = false;
      saveBtn.textContent = '💾 Enregistrer';
      if (!r.ok) return toast(r.error, 'bad');
      store.del(draftKey);
      store.del('onefoo.quiz.draft.' + r.id);
      if (!ed.id) {
        ed.id = r.id;
        history.replaceState({ qz: 1 }, '', location.pathname);
      }
      toast('Quiz enregistré ✅', 'good');
      drawAfter(r.quiz);
    });
    function drawAfter(quiz) {
      const mail = h('input', { type: 'email', placeholder: 'vous@exemple.com', value: store.get('onefoo.quiz.email', ''), 'aria-label': 'Votre e-mail' });
      after.replaceChildren(
        h(
          'div',
          { class: 'panel qz-saved' },
          h('b', { text: '✅ Enregistré sur cet appareil' }),
          h('div', { class: 'qz-row-btns' }, h('button', { class: 'btn primary', text: '▶ Lancer ce quiz', onclick: () => go(() => renderLaunch({ quizId: ed.id, key: keys[ed.id], title: quiz.title, cover: quiz.cover, count: quiz.questions.length })) })),
          st.cfg && st.cfg.mail
            ? h(
                'form',
                {
                  class: 'qz-mailme',
                  onsubmit: async (e) => {
                    e.preventDefault();
                    const email = mail.value.trim();
                    if (!/^\S+@\S+\.\S+$/.test(email)) return shake(mail);
                    store.set('onefoo.quiz.email', email);
                    const r = await api({ action: 'mailLink', id: ed.id, key: keys[ed.id], email });
                    toast(r.ok ? '📬 Lien envoyé : retrouvez votre quiz depuis n’importe quel appareil.' : r.error, r.ok ? 'good' : 'bad');
                  },
                },
                h('label', { text: '📬 Recevoir le lien de ce quiz par e-mail (pour le retrouver sur un autre téléphone ou ordinateur)' }),
                h('div', { class: 'qz-join-row' }, mail, h('button', { class: 'btn secondary', type: 'submit', text: 'Envoyer' }))
              )
            : null
        )
      );
    }

    setView(
      topBar(h('button', { class: 'icon-btn', 'aria-label': 'Retour', text: '←', onclick: () => history.back() }), h('span', { text: id ? 'Modifier le quiz' : 'Nouveau quiz' })),
      h('section', { class: 'panel qz-form' }, h('label', { class: 'qz-label', text: 'Titre' }), title, h('label', { class: 'qz-label', text: 'Description' }), desc, h('p', { class: 'qz-label', text: 'Image du quiz' }), covers),
      list,
      h(
        'div',
        { class: 'qz-addrow' },
        h('button', {
          type: 'button',
          class: 'btn secondary',
          text: '➕ Ajouter une question',
          onclick: () => {
            if (ed.questions.length >= S.LIMITS.questions) return toast(`${S.LIMITS.questions} questions au maximum.`);
            const last = ed.questions[ed.questions.length - 1];
            ed.questions.push(Object.assign(blankQ(last ? last.type : 'qcm'), last ? { time: last.time } : {}));
            touch();
            drawQuestions();
            list.lastChild.querySelector('textarea').focus();
          },
        })
      ),
      h('section', { class: 'panel qz-import' }, h('b', { text: '🧠 Piocher dans le Génie en herbe' }), h('p', { class: 'hint', text: 'Ajoutez des questions toutes prêtes (avec leurs mauvaises réponses), puis modifiez-les.' }), h('div', { class: 'qz-improw' }, impTheme, impLevel, impBtn)),
      saveBtn,
      after
    );
    drawQuestions();
  }

  // ================================================================ PARTIE : ouverture et rafraîchissement
  async function openGame(pin) {
    setView(h('p', { class: 'hint', text: 'Connexion à la partie…' }));
    await Promise.all([syncClock(), cfg()]);
    const r = await api({ action: 'hello', pin });
    if (!r.ok) return renderGone(r.error);
    st.me = r.me;
    st.role = r.role;
    st.joined = !!r.player || !!r.run;
    st.run = r.run || null;
    st.banned = !!r.banned;
    if (r.answered && r.state.kind === 'live') st.answered = { qi: r.state.qi, restored: true };
    const flash = store.get('onefoo.quiz.flash', null);
    if (flash) {
      store.del('onefoo.quiz.flash');
      toast(flash, 'bad');
    }
    apply(r.state);
    schedule();
    if (st.run && !st.run.done && r.state.kind === 'defi' && !r.state.closed) defiNext();
  }
  function renderGone(msg) {
    setView(
      topBar(h('a', { class: 'icon-btn', href: '/quiz', 'aria-label': 'Quiz Éclair', text: '←' }), logo()),
      brand(),
      h('section', { class: 'panel qz-center' }, h('p', { class: 'big-ico', text: '🔎' }), h('h2', { text: msg || 'Aucune partie avec ce code.' }), h('p', { class: 'hint', text: 'Vérifiez le code à 6 chiffres affiché sur l’écran de l’animateur.' }), h('a', { class: 'btn primary', href: '/quiz', text: 'Entrer un autre code' }))
    );
  }
  function stopPolling() {
    clearTimeout(st.timer);
    st.timer = null;
  }
  function pollDelay() {
    const g = st.game;
    if (!g) return 3000;
    if (document.hidden) return 6000;
    if (g.kind === 'defi') return st.dq && !st.dqDone ? 15000 : 5000;
    if (g.phase === 'lobby') return 1800;
    if (g.phase === 'question') return 1000;
    if (g.phase === 'end') return 10000;
    return 1300;
  }
  function schedule() {
    stopPolling();
    st.timer = setTimeout(poll, pollDelay());
  }
  async function poll() {
    if (!st.pin) return;
    const r = await apiGet('?pin=' + st.pin);
    if (r && r.ok) apply(r);
    else if (r && r.gone && st.game) {
      stopPolling();
      return renderGone('Cette partie n’existe plus.');
    }
    schedule();
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && st.pin && st.game) {
      stopPolling();
      poll();
    }
  });
  window.addEventListener('pagehide', () => {
    if (st.voice) st.voice.shutdown();
  });

  /** Nouvel état reçu : sons de transition, puis écran complet (si l'écran change) ou mise à jour légère. */
  function apply(g) {
    const prev = st.game;
    if (prev && prev.kind === 'live' && g.kind === 'live') {
      // une réponse plus ancienne que l'état affiché (cache du CDN) : on l'ignore
      const order = (x) => x.qi * 10 + ['lobby', 'question', 'reveal', 'board', 'end'].indexOf(x.phase);
      if (order(g) < order(prev)) return;
    }
    st.game = g;
    if (g.kind === 'live') {
      const meP = g.players.find((p) => p.id === st.me);
      st.joined = !!meP || (st.role === 'host' && g.opts.hostPlays && st.joined);
      if (meP && !st.role) st.role = 'player';
      transitions(prev, g);
      syncVoice(g);
      showReactions(g);
    }
    applyAudio();
    render(false);
  }
  function transitions(prev, g) {
    const changed = !prev || prev.phase !== g.phase || prev.qi !== g.qi;
    if (g.phase === 'lobby' && prev && g.count > prev.count && st.role === 'host') Sound.play('join');
    if (!changed) return;
    st.sub = '';
    st.tickSec = -1;
    if (g.phase === 'question') {
      Speech.read(g.q && g.q.text);
      if (st.answered && st.answered.qi !== g.qi) st.answered = null;
    } else Speech.stop();
    if (g.phase === 'reveal' && prev) {
      const mine = g.players.find((p) => p.id === st.me);
      if (mine && st.joined) {
        Sound.play(mine.last === 1 ? 'correct' : 'wrong');
        vibrate(mine.last === 1 ? [40, 40, 40] : 160);
      } else Sound.play('reveal');
    }
    if (g.phase === 'end' && prev && prev.phase !== 'end') {
      st.podiumDone = false;
      Sound.loop(null);
      Sound.play('drumroll');
      setTimeout(() => {
        Sound.play('fanfare');
        st.podiumDone = true;
        document.querySelectorAll('.qz-podium').forEach((el) => el.classList.add('shown'));
        musicFor(st.game);
      }, 2600);
    } else if (g.phase === 'end') st.podiumDone = true;
    musicFor(g);
  }
  /** Réactions des joueurs : elles s'envolent sur tous les écrans. */
  function showReactions(g) {
    for (const r of g.rx || []) {
      const k = `${r.t}|${r.n}|${r.e}`;
      if (st.rxSeen.has(k)) continue;
      st.rxSeen.add(k);
      if (now() - r.t > 6000) continue;
      const el = h('div', { class: 'qz-fly', style: `left:${8 + Math.random() * 80}%` }, h('span', { class: 'e', text: r.e }), h('small', { text: r.n }));
      float.append(el);
      setTimeout(() => el.remove(), 3200);
      if (st.role === 'host') Sound.play('pop');
    }
  }
  function render(force) {
    const g = st.game;
    if (!g) return;
    document.body.classList.toggle('qz-host', st.role === 'host' && g.kind === 'live');
    const key = screenKey(g);
    if (!force && key === st.key && st.dyn) return st.dyn(g);
    st.key = key;
    st.dyn = null;
    if (g.kind === 'live') renderLive(g);
    else renderDefi(g);
  }
  function screenKey(g) {
    if (g.kind === 'defi') return `D|${st.role}|${st.joined}|${g.closed}|${st.run ? st.run.done : '-'}|${st.dq ? st.dq.i : '-'}`;
    const t = now();
    const sub = g.phase === 'question' ? (t >= g.startAt ? (t >= g.endAt ? 'over' : 'open') : 'lead') : '';
    st.sub = sub || st.sub;
    const ans = st.answered && st.answered.qi === g.qi ? 'a' : '';
    return `L|${st.role}|${st.joined}|${g.phase}|${g.qi}|${sub}|${ans}|${micAllowed(g)}`;
  }

  // ================================================================ QR CODE D'INVITATION
  // en local (localhost), les liens et QR codes visent l'adresse Wi-Fi de l'ordinateur, joignable par les téléphones
  let shareOrigin = location.origin;
  if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
    fetch('/api/lan')
      .then((r) => r.json())
      .then((d) => {
        const ip = d && Array.isArray(d.addresses) && d.addresses[0];
        if (!ip) return;
        shareOrigin = `${location.protocol}//${ip}:${location.port || d.port}`;
        if (st.game) render(true);
      })
      .catch(() => {});
  }
  const joinLink = (g) => `${shareOrigin}/quiz/${g.pin}`;
  const qrOpts = (g) => ({ title: g.kind === 'defi' ? `Relevez le défi « ${g.title} »` : `Rejoignez le quiz « ${g.title} »`, code: fmtPin(g.pin) });
  function qrEl(g) {
    return window.OneQR ? h('div', { class: 'qz-pinqr' }, OneQR.card(joinLink(g), Object.assign({ caption: '📷 Scannez pour rejoindre' }, qrOpts(g)))) : null;
  }
  function showQr(g) {
    if (window.OneQR) OneQR.show(joinLink(g), qrOpts(g));
  }

  // ================================================================ PARTIE EN DIRECT
  function gameTop(g) {
    const leave = async () => {
      if (st.role === 'host') {
        if (g.status !== 'end' && !confirm('Quitter l’écran de l’animateur ? La partie reste ouverte : revenez avec « Mes parties en cours ».')) return;
      } else if (st.joined && g.status !== 'end') {
        if (!confirm('Quitter la partie ?')) return;
        await api({ action: 'leave', pin: st.pin });
      }
      if (st.voice) st.voice.shutdown();
      location.href = '/quiz';
    };
    const prog = g.qi >= 0 && g.phase !== 'lobby' && g.phase !== 'end' ? h('span', { class: 'qz-prog', text: `${g.qi + 1}/${g.total}` }) : null;
    // pendant la partie : le code et son QR code restent à portée (on peut rejoindre en cours de route)
    const chip = g.status !== 'end' && !(st.role === 'host' && g.phase === 'lobby') && window.OneQR ? h('button', { class: 'qz-codechip', title: 'Code et QR code pour rejoindre', 'aria-label': `Code ${fmtPin(g.pin)} : afficher le QR code`, onclick: () => showQr(g) }, '📷', h('span', { text: fmtPin(g.pin) })) : null;
    return topBar(h('button', { class: 'icon-btn', 'aria-label': 'Quitter', text: '←', onclick: leave }), h('span', { class: 'qz-gtitle' }, h('span', { text: `${g.cover || '⚡'} ${g.title}` }), prog, chip), audioBar());
  }
  function hostTalkEl(g) {
    return h('div', { class: 'qz-hosttalk hidden', id: 'qzHostTalk' }, `🎙️ ${g.hostName} vous parle`);
  }
  function renderLive(g) {
    const host = st.role === 'host';
    if (!host && !st.joined) return g.status === 'end' ? liveEnd(g) : liveJoin(g);
    switch (g.phase) {
      case 'lobby':
        return host ? hostLobby(g) : playerLobby(g);
      case 'question':
        return liveQuestion(g);
      case 'reveal':
        return liveReveal(g);
      case 'board':
        return liveBoard(g);
      default:
        return liveEnd(g);
    }
  }

  // ---------------------------------------------------------------- rejoindre
  function liveJoin(g) {
    if (st.banned) return renderGone('L’animateur vous a retiré de cette partie.');
    const name = nameInput();
    const btn = h('button', { class: 'btn primary big', type: 'submit', text: '⚡ Rejoindre la partie' });
    const form = h(
      'form',
      {
        class: 'panel qz-form',
        novalidate: true,
        onsubmit: async (e) => {
          e.preventDefault();
          if (!me.name.trim()) {
            shake(name);
            return toast('Choisissez un pseudo.');
          }
          btn.disabled = true;
          Sound.unlock();
          const r = await api({ action: 'join', pin: st.pin, name: me.name, avatar: me.avatar });
          btn.disabled = false;
          if (!r.ok) return toast(r.error, 'bad');
          st.joined = true;
          st.role = r.role;
          vibrate(30);
          apply(r.state);
        },
      },
      h('label', { class: 'qz-label', text: 'Votre pseudo' }),
      name,
      h('p', { class: 'qz-label', text: 'Votre avatar' }),
      avatarPicker(),
      btn
    );
    setView(
      gameTop(g),
      h('div', { class: 'qz-joinhead' }, h('span', { class: 'cover', text: g.cover || '⚡' }), h('h1', { text: g.title }), h('p', { text: `Animé par ${g.hostName} · ${plural(g.total, 'question')} · ${plural(g.count, 'joueur')}` })),
      g.status === 'play' ? h('p', { class: 'hint center', text: 'La partie a déjà commencé : vous pouvez la rejoindre en cours de route.' }) : null,
      form
    );
  }

  // ---------------------------------------------------------------- salle d'attente
  function playersCloud(g, kick) {
    const box = h('div', { class: 'qz-cloud' });
    const draw = (gg) => {
      const list = gg.players.slice().sort((a, b) => (a.j || 0) - (b.j || 0));
      box.replaceChildren(
        ...list.map((p) =>
          h(
            kick && p.id !== st.me ? 'button' : 'span',
            {
              class: 'qz-pchip' + (p.id === st.me ? ' me' : '') + (gg.mics && gg.mics[p.id] ? ' mic' : ''),
              'data-pid': p.id,
              title: kick && p.id !== st.me ? `Retirer ${p.n}` : p.n,
              onclick:
                kick && p.id !== st.me
                  ? async () => {
                      if (!confirm(`Retirer ${p.n} de la partie ?`)) return;
                      const r = await api({ action: 'kick', pin: st.pin, pid: p.id });
                      if (r.ok) apply(r.state);
                      else toast(r.error, 'bad');
                    }
                  : null,
            },
            h('span', { class: 'av', text: p.a }),
            h('span', { text: p.n })
          )
        )
      );
      if (!list.length) box.append(h('p', { class: 'hint', text: 'En attente des joueurs…' }));
    };
    draw(g);
    box.update = draw;
    return box;
  }
  function hostLobby(g) {
    const link = joinLink(g);
    const count = h('b', { text: plural(g.count, 'joueur') });
    const cloud = playersCloud(g, true);
    const startBtn = h('button', {
      class: 'btn primary big',
      text: '▶ Lancer le quiz',
      disabled: !g.count,
      onclick: async () => {
        startBtn.disabled = true;
        Sound.unlock();
        const r = await api({ action: 'start', pin: st.pin });
        if (!r.ok) {
          startBtn.disabled = false;
          return toast(r.error, 'bad');
        }
        apply(r.state);
      },
    });
    const share = async () => {
      const text = `⚡ Rejoins mon quiz « ${g.title} » sur OneFOO ! Code : ${fmtPin(g.pin)}`;
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Quiz Éclair', text, url: link });
          return;
        } catch {}
      }
      window.open('https://wa.me/?text=' + encodeURIComponent(`${text}\n${link}`), '_blank', 'noopener');
    };
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(link);
        toast('Lien copié ✅', 'good');
      } catch {
        prompt('Copiez ce lien :', link);
      }
    };
    setView(
      gameTop(g),
      h(
        'section',
        { class: 'qz-pinbox has-qr' },
        h(
          'div',
          { class: 'qz-pinmain' },
          h('p', { text: 'Rejoignez sur ' }, h('b', { text: shareOrigin.replace(/^https?:\/\//, '') + '/quiz' }), ' avec le code'),
          h('div', { class: 'qz-pin', 'aria-label': 'Code ' + g.pin, text: fmtPin(g.pin) }),
          h('div', { class: 'qz-row-btns' }, h('button', { class: 'btn secondary small', text: '📤 Partager', onclick: share }), h('button', { class: 'btn secondary small', text: '🔗 Copier le lien', onclick: copy }))
        ),
        qrEl(g)
      ),
      h('section', { class: 'panel' }, h('div', { class: 'qz-sec-head' }, h('h2', {}, '👥 ', count), h('span', { text: 'Touchez un joueur pour le retirer' })), cloud),
      hostOptions(g),
      startBtn,
      g.opts.hostPlays ? h('p', { class: 'hint center', text: 'Vous jouez aussi : vos réponses se donnent sur cet écran.' }) : null,
      micAllowed(g) ? h('p', { class: 'hint center', text: '🎤 Touchez le micro en haut pour parler à tous les joueurs.' }) : null
    );
    st.dyn = (gg) => {
      count.textContent = plural(gg.count, 'joueur');
      cloud.update(gg);
      startBtn.disabled = !gg.count;
    };
  }
  function hostOptions(g) {
    const set = async (k, v) => {
      const r = await api({ action: 'opts', pin: st.pin, opts: { [k]: v } });
      if (!r.ok) return toast(r.error, 'bad');
      apply(r.state);
    };
    return h(
      'details',
      { class: 'panel qz-hostopts' },
      h('summary', { text: '⚙️ Réglages de la partie' }),
      switchEl('Enchaînement automatique', 'Les questions défilent seules', g.opts.auto, (v) => set('auto', v)),
      st.cfg && st.cfg.sfu ? switchEl('Micros des joueurs', 'Ils parlent entre les questions (coupés pendant les questions)', g.opts.mics, (v) => set('mics', v)) : null
    );
  }
  function playerLobby(g) {
    const mine = g.players.find((p) => p.id === st.me) || { n: me.name, a: me.avatar };
    const count = h('span', { text: plural(g.count, 'joueur') });
    setView(
      gameTop(g),
      hostTalkEl(g),
      h(
        'section',
        { class: 'qz-ready' },
        h('div', { class: 'qz-bigav', text: mine.a }),
        h('h1', { text: mine.n }),
        h('p', { class: 'ok', text: '✅ Vous êtes dans la partie !' }),
        h('p', { class: 'hint' }, `En attente du lancement par ${g.hostName}… `, count, ' connectés.')
      ),
      reactBar(),
      g.opts.mics && micAllowed(g) ? h('p', { class: 'hint center', text: '🎤 Les micros sont ouverts : touchez le micro en haut pour parler (il se coupe pendant les questions).' }) : null
    );
    st.dyn = (gg) => (count.textContent = plural(gg.count, 'joueur'));
  }
  function reactBar() {
    return h(
      'div',
      { class: 'qz-react', role: 'group', 'aria-label': 'Réagir' },
      ...S.REACTIONS.map((e) =>
        h('button', {
          type: 'button',
          text: e,
          'aria-label': 'Réagir ' + e,
          onclick: async (ev) => {
            const b = ev.currentTarget;
            b.classList.remove('pop');
            void b.offsetWidth;
            b.classList.add('pop');
            const r = await api({ action: 'react', pin: st.pin, e });
            if (!r.ok) toast(r.error, 'bad');
          },
        })
      )
    );
  }

  // ---------------------------------------------------------------- question
  const iPlay = (g) => st.joined && !!g.players.find((p) => p.id === st.me);
  function questionHead(g, q, timer) {
    return h(
      'div',
      { class: 'qz-qtop' },
      h('span', { class: 'qz-qnum', text: `Question ${g.qi + 1} sur ${g.total}` }),
      q.points === 2 ? h('span', { class: 'qz-badge double', text: '×2 points' }) : q.points === 0 ? h('span', { class: 'qz-badge', text: 'sans points' }) : null,
      timer
    );
  }
  function choicesEl(q, onPick, opt = {}) {
    if (q.type === 'ecrit') {
      if (!onPick) return h('div', { class: 'qz-typed-wait', text: '✍️ Les joueurs écrivent leur réponse…' });
      const inp = h('input', { class: 'qz-typed', maxlength: S.LIMITS.answer, placeholder: 'Votre réponse', autocomplete: 'off', autocapitalize: 'sentences', enterkeyhint: 'send', 'aria-label': 'Votre réponse' });
      setTimeout(() => inp.focus(), 50);
      return h(
        'form',
        {
          class: 'qz-typed-form',
          onsubmit: (e) => {
            e.preventDefault();
            if (!inp.value.trim()) return shake(inp);
            onPick({ x: inp.value.trim() });
          },
        },
        inp,
        h('button', { class: 'btn primary', type: 'submit', text: 'Envoyer' })
      );
    }
    return h(
      'div',
      { class: 'qz-choices n' + q.choices.length + (q.type === 'vf' ? ' vf' : '') + (opt.big ? ' big' : '') },
      ...q.choices.map((c, i) =>
        h(
          onPick ? 'button' : 'div',
          {
            class: 'qz-choice ' + COLORS[i] + (opt.picked === i ? ' picked' : '') + (opt.correct ? (opt.correct.includes(i) ? ' good' : ' bad') : ''),
            type: onPick ? 'button' : null,
            onclick: onPick ? () => onPick({ c: i }) : null,
          },
          h('span', { class: 'letter', text: q.type === 'vf' ? (i === 0 ? '✔' : '✘') : S.LETTERS[i] }),
          h('span', { class: 'txt', text: c }),
          opt.counts ? h('span', { class: 'cnt', text: String(opt.counts[i] || 0) }) : null
        )
      )
    );
  }
  async function sendAnswer(g, a) {
    if (st.answered && st.answered.qi === g.qi) return;
    st.answered = Object.assign({ qi: g.qi }, a);
    Sound.play('click');
    vibrate(25);
    render(true);
    const r = await api(Object.assign({ action: 'answer', pin: st.pin, q: g.qi }, a));
    if (!r.ok) {
      toast(r.error, 'bad');
      if (/pas encore/.test(r.error || '')) {
        st.answered = null;
        render(true);
      }
      return;
    }
    if (r.already) toast('Réponse déjà enregistrée.');
    if (r.state) apply(r.state);
    else if (st.game && st.game.phase === 'question' && typeof r.answered === 'number') {
      st.game.answered = Math.max(st.game.answered || 0, r.answered);
      if (st.dyn) st.dyn(st.game);
    }
  }
  function liveQuestion(g) {
    const q = g.q;
    const t = now();
    const host = st.role === 'host';
    const lead = t < g.startAt;
    const mine = st.answered && st.answered.qi === g.qi ? st.answered : null;
    const canPlay = iPlay(g) && !lead && t < g.endAt + 500 && !mine;
    const answered = h('b', { text: String(g.answered || 0) });
    const parts = [gameTop(g), hostTalkEl(g)];
    const timer = lead ? null : timerEl(g.endAt, q.time * 1000);
    parts.push(questionHead(g, q, timer));
    parts.push(h('h2', { class: 'qz-qtext' + (host ? ' host' : '') + (lead ? '' : ' still'), text: q.text }));
    const media = mediaEl(q);
    if (media) parts.push(media);
    if (lead) parts.push(leadEl(g.startAt));
    else if (mine) {
      const pick = mine.c !== undefined ? mine.c : null;
      parts.push(q.type === 'ecrit' ? h('div', { class: 'qz-sent' }, h('span', { text: '✍️ Vous avez répondu :' }), h('b', { text: mine.x || '…' })) : choicesEl(q, null, { picked: pick }));
      parts.push(h('div', { class: 'qz-wait' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), mine.restored ? 'Réponse déjà envoyée. Voyons si c’est juste…' : 'Réponse envoyée ⚡ Voyons si c’est juste…'));
    } else if (canPlay) parts.push(choicesEl(q, (a) => sendAnswer(g, a), { big: !host }));
    else parts.push(choicesEl(q, null, {}));
    if (host) {
      parts.push(
        h(
          'div',
          { class: 'qz-hostbar' },
          h('span', { class: 'qz-count' }, answered, ` / ${g.count} réponses`),
          h('button', {
            class: 'btn secondary',
            text: lead ? '⏩ Ouvrir les réponses' : '⏭ Terminer la question',
            onclick: async (e) => {
              e.currentTarget.disabled = true;
              const r = await api({ action: 'next', pin: st.pin });
              if (!r.ok) toast(r.error, 'bad');
              else apply(r.state);
            },
          })
        )
      );
    } else if (!lead) parts.push(h('p', { class: 'qz-count center' }, answered, ` / ${g.count} ont répondu`));
    setView(...parts);
    st.dyn = (gg) => (answered.textContent = String(gg.answered || 0));
  }

  // ---------------------------------------------------------------- réponse dévoilée
  /** Le joueur juste devant (score strictement supérieur), et « de Moussa » / « d’Awa ». */
  const aheadOf = (g, p) => g.players.filter((x) => x.s > p.s).pop() || null;
  const deName = (n) => (/^[aeiouyàâäéèêëîïôöûü]/i.test(n) ? 'd’' : 'de ') + n;
  function myResult(g) {
    const p = g.players.find((x) => x.id === st.me);
    if (!p || !st.joined) return null;
    const good = p.last === 1;
    const none = p.last === null;
    const behind = aheadOf(g, p);
    return h(
      'section',
      { class: 'qz-result ' + (good ? 'good' : none ? 'none' : 'bad') },
      h('div', { class: 'big', text: good ? '✅' : none ? '⏰' : '❌' }),
      h('h2', { text: good ? 'Bonne réponse !' : none ? 'Pas de réponse' : 'Raté !' }),
      good ? h('p', { class: 'gain', text: `+${pts(p.d)} points` }) : null,
      good && p.st >= 2 ? h('p', { class: 'streak', text: `🔥 Série de ${p.st} bonnes réponses` }) : null,
      h('p', { class: 'pos' }, h('b', { text: ordinal(p.r) }), ` sur ${g.count} · ${pts(p.s)} pts`),
      behind ? h('p', { class: 'hint', text: `À ${pts(behind.s - p.s)} points ${deName(behind.n)}` }) : null
    );
  }
  function correctText(g) {
    const q = g.q;
    const r = g.res;
    if (q.type === 'ecrit') return (r.answers || []).join(' / ');
    return (r.correct || []).map((i) => q.choices[i]).join(' / ');
  }
  function nextBtn(g, label) {
    return h('button', {
      class: 'btn primary big',
      text: label,
      onclick: async (e) => {
        e.currentTarget.disabled = true;
        const r = await api({ action: 'next', pin: st.pin });
        if (!r.ok) {
          e.currentTarget.disabled = false;
          return toast(r.error, 'bad');
        }
        apply(r.state);
      },
    });
  }
  function autoNote(g) {
    return g.opts.auto && g.until ? h('p', { class: 'hint center' }, '⏩ Suite automatique dans ', h('span', { 'data-left': g.until }), '') : null;
  }
  function liveReveal(g) {
    const q = g.q;
    const r = g.res;
    const host = st.role === 'host';
    const last = g.qi >= g.total - 1;
    const pct = r.n ? Math.round((100 * r.ok) / r.n) : 0;
    const parts = [gameTop(g), hostTalkEl(g), questionHead(g, q, null), h('h2', { class: 'qz-qtext small' + (host ? ' host' : ''), text: q.text })];
    if (host || !st.joined) {
      const media = mediaEl(q);
      if (media && host) parts.push(media);
    }
    if (q.type === 'ecrit') parts.push(h('div', { class: 'qz-answer' }, h('span', { text: 'Bonne réponse' }), h('b', { text: correctText(g) })));
    else parts.push(choicesEl(q, null, { correct: r.correct, counts: r.counts, picked: st.answered && st.answered.qi === g.qi ? st.answered.c : null }));
    parts.push(h('p', { class: 'qz-stat center', text: `${r.ok} sur ${r.n} ${r.n > 1 ? 'ont' : 'a'} trouvé (${pct} %)` }));
    const res = myResult(g);
    if (res) parts.push(res);
    if (host) parts.push(nextBtn(g, last ? '🏆 Voir le podium' : '📊 Classement'));
    parts.push(autoNote(g));
    if (!host) parts.push(reactBar());
    setView(...parts);
  }
  function rankRows(list, max, opt = {}) {
    return h(
      'ol',
      { class: 'qz-rank' },
      ...list.slice(0, max).map((p) => {
        const move = opt.moves && p.pr && p.pr !== p.r ? (p.pr > p.r ? `↑${p.pr - p.r}` : `↓${p.r - p.pr}`) : '';
        return h(
          'li',
          { class: (p.id === st.me ? 'me ' : '') + (p.r <= 3 ? 'top' : ''), 'data-pid': p.id },
          h('span', { class: 'r', text: medal(p.r) }),
          h('span', { class: 'av', text: p.a }),
          h('span', { class: 'n' }, h('b', { text: p.n }), move ? h('small', { class: move[0] === '↑' ? 'up' : 'down', text: move }) : null, opt.streak && p.st >= 3 ? h('small', { class: 'fire', text: `🔥${p.st}` }) : null),
          opt.delta && p.d ? h('span', { class: 'd', text: `+${pts(p.d)}` }) : null,
          h('span', { class: 's', text: pts(p.s) })
        );
      })
    );
  }
  function liveBoard(g) {
    const host = st.role === 'host';
    const parts = [gameTop(g), hostTalkEl(g), h('h1', { class: 'qz-h1', text: '📊 Classement' })];
    const mine = g.players.find((p) => p.id === st.me);
    if (mine && st.joined && !host) {
      const ahead = aheadOf(g, mine);
      parts.push(h('section', { class: 'qz-mypos' }, h('span', { class: 'av', text: mine.a }), h('div', {}, h('b', { text: `Vous êtes ${ordinal(mine.r)} sur ${g.count}` }), h('small', { text: ahead ? `À ${pts(ahead.s - mine.s)} points ${deName(ahead.n)} : on accélère !` : mine.s ? 'Vous êtes en tête : tenez bon !' : 'Tout reste à jouer !' })), h('span', { class: 's', text: pts(mine.s) })));
    }
    parts.push(rankRows(g.players, host ? 8 : 5, { moves: true, delta: true, streak: true }));
    if (host) parts.push(nextBtn(g, `➜ Question ${g.qi + 2}`));
    parts.push(autoNote(g));
    if (!host) parts.push(reactBar());
    setView(...parts);
  }

  // ---------------------------------------------------------------- fin : podium, trophées, résultats
  function podium(list) {
    const [a, b, c] = list;
    const col = (p, place) =>
      p
        ? h('div', { class: 'col p' + place, 'data-pid': p.id }, h('span', { class: 'av', text: p.a }), h('b', { class: 'n', text: p.n }), h('span', { class: 's', text: `${pts(p.s)} pts` }), h('div', { class: 'step' }, h('span', { text: medal(place) })))
        : h('div', { class: 'col p' + place + ' empty' });
    return h('section', { class: 'qz-podium' + (st.podiumDone ? ' shown' : '') }, col(b, 2), col(a, 1), col(c, 3));
  }
  function trophies(info) {
    const t = [];
    if (info.total && info.ok === info.total) t.push(['🎯', 'Sans faute']);
    else if (info.total && info.ok >= Math.ceil(info.total / 2)) t.push(['💪', 'Plus de la moitié']);
    if (info.bestStreak >= 3) t.push(['🔥', `Série de ${info.bestStreak}`]);
    if (info.fast) t.push(['⚡', 'Réponse éclair']);
    if (info.r && info.r <= 3 && info.ok > 0) t.push(['🏅', 'Podium']);
    if (!t.length) t.push(['🌱', 'Première participation']);
    return h('section', { class: 'qz-trophies' }, h('p', { class: 'qz-label', text: 'Trophées' }), h('div', { class: 'row' }, ...t.map(([i, l]) => h('span', { class: 'tro' }, h('b', { text: i }), l))));
  }
  function streakOf(hist) {
    let best = 0;
    let cur = 0;
    for (const x of hist || []) {
      if (x != null && x >= 0) best = Math.max(best, ++cur);
      else cur = 0;
    }
    return best;
  }
  async function downloadCsv() {
    const r = await api({ action: 'results', pin: st.pin });
    if (!r.ok) return toast(r.error, 'bad');
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const head = ['Rang', 'Joueur', 'Points', 'Bonnes réponses', ...r.questions.map((q, i) => `Q${i + 1}`)];
    const rows = r.players.map((p) => [p.r, p.n, p.s, p.ok, ...r.questions.map((q, i) => (p.h[i] == null ? '' : p.h[i] >= 0 ? 'juste' : 'faux'))]);
    const qrows = [[], ['Question', 'Bonne réponse', 'Réussite'], ...r.stats.map((s) => [s.text, s.answer, s.n ? `${Math.round((100 * s.ok) / s.n)} %` : '—'])];
    const csv = '\ufeff' + [head, ...rows, ...qrows].map((l) => l.map(esc).join(';')).join('\r\n');
    const a = h('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: `quiz-${st.pin}-resultats.csv` });
    document.body.append(a);
    a.click();
    a.remove();
  }
  function liveEnd(g) {
    const host = st.role === 'host';
    const mine = g.players.find((p) => p.id === st.me);
    const parts = [gameTop(g), h('h1', { class: 'qz-h1', text: '🏆 Podium' }), podium(g.players)];
    if (mine && st.joined) {
      parts.push(
        h('section', { class: 'qz-final' }, h('p', { class: 'place', text: `${medal(mine.r)} ${ordinal(mine.r)} sur ${g.count}` }), h('p', { class: 'score', text: `${pts(mine.s)} points` }), h('p', { class: 'hint', text: `${plural(mine.ok, 'bonne réponse', 'bonnes réponses')} sur ${g.total}` }))
      );
      parts.push(trophies({ total: g.total, ok: mine.ok, bestStreak: mine.st, fast: false, r: mine.r }));
    }
    parts.push(h('section', { class: 'panel' }, h('div', { class: 'qz-sec-head' }, h('h2', { text: 'Classement complet' }), h('span', { text: plural(g.count, 'joueur') })), rankRows(g.players, 200, {})));
    if (host) {
      parts.push(
        h(
          'div',
          { class: 'qz-row-btns' },
          h('button', { class: 'btn secondary', text: '📊 Résultats (Excel)', onclick: downloadCsv }),
          h('a', { class: 'btn primary', href: '/quiz', text: '🔁 Nouvelle partie' })
        )
      );
    } else {
      parts.push(reactBar());
      parts.push(h('div', { class: 'qz-row-btns' }, h('a', { class: 'btn primary', href: '/quiz', text: '⚡ Créer mon quiz' })));
    }
    setView(...parts);
  }

  // ================================================================ DÉFI (chacun à son rythme)
  function renderDefi(g) {
    const host = st.role === 'host';
    const run = st.run;
    if (run && !run.done && !g.closed) return st.dq ? renderDefiQuestion() : setView(gameTopDefi(g), h('p', { class: 'hint center', text: 'Chargement de la question…' }));
    if (host) return defiHost(g);
    if (run) return defiDone(g);
    if (g.closed) return defiClosed(g);
    return defiIntro(g);
  }
  function gameTopDefi(g) {
    const i = st.dq ? st.dq.i : st.run ? st.run.i : 0;
    const prog = st.run && !st.run.done ? h('span', { class: 'qz-prog', text: `${Math.min(i + 1, g.total)}/${g.total}` }) : null;
    return topBar(h('a', { class: 'icon-btn', href: '/quiz', 'aria-label': 'Quiz Éclair', text: '←' }), h('span', { class: 'qz-gtitle' }, h('span', { text: `${g.cover || '⚡'} ${g.title}` }), prog), audioBar());
  }
  function deadlineEl(g) {
    return g.closed ? h('span', { text: 'Défi terminé' }) : h('span', {}, '⏳ Se termine dans ', h('b', { 'data-left': g.deadline, text: fmtLeft(g.deadline - now()) }));
  }
  function defiIntro(g) {
    const name = nameInput();
    const email = h('input', { type: 'email', placeholder: 'vous@exemple.com (facultatif)', value: store.get('onefoo.quiz.email', ''), autocomplete: 'email', 'aria-label': 'E-mail (facultatif)' });
    const btn = h('button', { class: 'btn primary big', type: 'submit', text: '🏁 Commencer le défi' });
    const form = h(
      'form',
      {
        class: 'panel qz-form',
        novalidate: true,
        onsubmit: async (e) => {
          e.preventDefault();
          if (!me.name.trim()) {
            shake(name);
            return toast('Choisissez un pseudo.');
          }
          const mail = st.cfg && st.cfg.mail ? email.value.trim() : '';
          if (mail && !/^\S+@\S+\.\S+$/.test(mail)) return shake(email);
          if (mail) store.set('onefoo.quiz.email', mail);
          btn.disabled = true;
          Sound.unlock();
          const r = await api({ action: 'join', pin: st.pin, name: me.name, avatar: me.avatar, email: mail });
          btn.disabled = false;
          if (!r.ok) return toast(r.error, 'bad');
          st.joined = true;
          st.role = st.role || r.role;
          st.run = r.run;
          st.game = r.state;
          defiNext();
        },
      },
      h('label', { class: 'qz-label', text: 'Votre pseudo' }),
      name,
      h('p', { class: 'qz-label', text: 'Votre avatar' }),
      avatarPicker(),
      st.cfg && st.cfg.mail ? h('label', { class: 'qz-label', text: '📬 Recevoir le classement final par e-mail' }) : null,
      st.cfg && st.cfg.mail ? email : null,
      h('p', { class: 'hint', text: `${plural(g.total, 'question')} · plus vous répondez vite, plus vous marquez. Une seule partie par personne : concentrez-vous !` }),
      btn
    );
    setView(
      gameTopDefi(g),
      h('div', { class: 'qz-joinhead' }, h('span', { class: 'cover', text: g.cover || '⚡' }), h('h1', { text: g.title }), h('p', { text: `Défi lancé par ${g.hostName}` }), h('p', { class: 'qz-deadline' }, deadlineEl(g), ` · ${plural(g.count, 'joueur')}`)),
      g.top.length ? h('section', { class: 'panel' }, h('div', { class: 'qz-sec-head' }, h('h2', { text: 'À battre' })), rankRows(g.top, 3, {})) : null,
      form
    );
  }
  async function defiNext() {
    st.dqDone = false;
    const r = await api({ action: 'dnext', pin: st.pin });
    if (!r.ok) {
      toast(r.error, 'bad');
      st.dq = null;
      if (st.run) st.run.done = true;
      return render(true);
    }
    st.run = r.run;
    st.rank = r.rank;
    st.rankOf = r.count;
    if (r.run.done) {
      st.dq = null;
      Sound.loop(null);
      Sound.play('fanfare');
      poll();
      return render(true);
    }
    st.dq = { q: r.q, i: r.run.i, openAt: r.openAt, endAt: r.endAt };
    st.sub = now() >= r.openAt ? 'open' : 'lead';
    st.key = '';
    Speech.read(r.q.text);
    render(true);
  }
  function renderDefiQuestion() {
    const g = st.game;
    const d = st.dq;
    if (!d) return;
    const q = d.q;
    const t = now();
    const lead = t < d.openAt;
    st.key = screenKey(g);
    const parts = [gameTopDefi(g)];
    parts.push(
      h(
        'div',
        { class: 'qz-qtop' },
        h('span', { class: 'qz-qnum', text: `Question ${d.i + 1} sur ${g.total}` }),
        q.points === 2 ? h('span', { class: 'qz-badge double', text: '×2 points' }) : null,
        h('span', { class: 'qz-myscore', text: `${pts(st.run.s)} pts` }),
        lead ? null : timerEl(d.endAt, q.time * 1000)
      )
    );
    parts.push(h('h2', { class: 'qz-qtext' + (lead ? '' : ' still'), text: q.text }));
    const media = mediaEl(q);
    if (media) parts.push(media);
    if (st.dqDone) parts.push(st.dqFeedback);
    else if (lead) parts.push(leadEl(d.openAt));
    else parts.push(choicesEl(q, (a) => defiAnswer(a), { big: true }));
    setView(...parts);
    st.dyn = () => {};
  }
  async function defiAnswer(a) {
    const d = st.dq;
    if (!d || st.dqDone) return;
    st.dqDone = true;
    Sound.play('click');
    st.dqFeedback = h('div', { class: 'qz-wait' }, h('span', { class: 'spin' }), 'Vérification…');
    renderDefiQuestion();
    const r = await api(Object.assign({ action: 'danswer', pin: st.pin, i: d.i }, a));
    if (!r.ok) {
      toast(r.error, 'bad');
      return defiNext();
    }
    st.run = r.run;
    feedback(d.q, a, r);
  }
  function defiTimeout() {
    if (!st.dq || st.dqDone) return;
    st.dqDone = true;
    Sound.play('timeup');
    feedback(st.dq.q, null, { good: false, late: true, correct: null, answers: null, run: st.run, pts: 0 });
  }
  function feedback(q, a, r) {
    Sound.loop(null);
    Sound.play(r.good ? 'correct' : 'wrong');
    vibrate(r.good ? [40, 40, 40] : 160);
    const right = r.correct ? r.correct.map((i) => q.choices[i]).join(' / ') : r.answers ? r.answers.join(' / ') : null;
    const btn = h('button', { class: 'btn primary big', text: st.run.i >= st.game.total ? '🏁 Voir mon résultat' : '➜ Question suivante', onclick: () => defiNext() });
    st.dqFeedback = h(
      'section',
      { class: 'qz-result ' + (r.good ? 'good' : r.late ? 'none' : 'bad') },
      h('div', { class: 'big', text: r.good ? '✅' : r.late ? '⏰' : '❌' }),
      h('h2', { text: r.good ? 'Bonne réponse !' : r.late ? 'Temps écoulé' : 'Raté !' }),
      r.good ? h('p', { class: 'gain', text: `+${pts(r.pts)} points` }) : right ? h('p', { class: 'hint' }, 'Il fallait répondre : ', h('b', { text: right })) : null,
      r.good && st.run.st >= 2 ? h('p', { class: 'streak', text: `🔥 Série de ${st.run.st}` }) : null,
      r.rank ? h('p', { class: 'pos' }, 'Pour l’instant : ', h('b', { text: ordinal(r.rank) }), ` sur ${r.count}`) : null,
      btn
    );
    renderDefiQuestion();
    if (r.late && !r.rank) setTimeout(() => st.dq && st.dqDone && defiNext(), 1800);
  }
  function defiDone(g) {
    const run = st.run;
    const mine = g.top.find((p) => p.id === st.me);
    const r = mine ? mine.r : st.rank;
    const link = joinLink(g);
    const share = async () => {
      const text = `⚡ J’ai fait ${pts(run.s)} points au défi « ${g.title} » sur OneFOO. Tu fais mieux ? Code : ${fmtPin(g.pin)}`;
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Défi Quiz Éclair', text, url: link });
          return;
        } catch {}
      }
      window.open('https://wa.me/?text=' + encodeURIComponent(`${text}\n${link}`), '_blank', 'noopener');
    };
    setView(
      gameTopDefi(g),
      h(
        'section',
        { class: 'qz-final' },
        h('div', { class: 'qz-bigav', text: run.a }),
        h('p', { class: 'score', text: `${pts(run.s)} points` }),
        r ? h('p', { class: 'place', text: `${medal(r)} ${ordinal(r)} sur ${g.count}${g.closed ? '' : ' pour l’instant'}` }) : null,
        h('p', { class: 'hint', text: `${plural(run.ok, 'bonne réponse', 'bonnes réponses')} sur ${g.total}` }),
        h('p', { class: 'qz-deadline' }, deadlineEl(g))
      ),
      trophies({ total: g.total, ok: run.ok, bestStreak: streakOf(run.h), fast: (run.h || []).some((x) => x >= 950), r: g.closed ? r : null }),
      g.closed ? null : h('button', { class: 'btn primary big', text: '📤 Défier mes amis', onclick: share }),
      h('section', { class: 'panel' }, h('div', { class: 'qz-sec-head' }, h('h2', { text: g.closed ? 'Classement final' : 'Classement en direct' }), h('span', { text: plural(g.count, 'joueur') })), rankRows(g.top, 50, {})),
      h('div', { class: 'qz-row-btns' }, g.closed || !window.OneQR ? null : h('button', { class: 'btn secondary', text: '📷 QR code du défi', onclick: () => showQr(g) }), h('a', { class: 'btn secondary', href: '/quiz', text: '⚡ Autres quiz' }))
    );
    st.dyn = (gg) => {
      if (gg.top.length !== g.top.length || JSON.stringify(gg.top) !== JSON.stringify(g.top) || gg.closed !== g.closed) render(true);
    };
  }
  function defiClosed(g) {
    setView(
      gameTopDefi(g),
      h('div', { class: 'qz-joinhead' }, h('span', { class: 'cover', text: g.cover || '⚡' }), h('h1', { text: g.title }), h('p', { text: `Défi terminé · ${plural(g.count, 'joueur')}` })),
      podium(g.top),
      h('section', { class: 'panel' }, h('div', { class: 'qz-sec-head' }, h('h2', { text: 'Classement final' })), rankRows(g.top, 50, {})),
      h('div', { class: 'qz-row-btns' }, h('a', { class: 'btn primary', href: '/quiz', text: '⚡ Jouer à un autre quiz' }))
    );
    st.podiumDone = true;
    document.querySelectorAll('.qz-podium').forEach((el) => el.classList.add('shown'));
  }
  function defiHost(g) {
    const link = joinLink(g);
    const share = async () => {
      const text = `🏁 Relève mon défi « ${g.title} » sur OneFOO ! Code : ${fmtPin(g.pin)}`;
      if (navigator.share) {
        try {
          await navigator.share({ title: 'Défi Quiz Éclair', text, url: link });
          return;
        } catch {}
      }
      window.open('https://wa.me/?text=' + encodeURIComponent(`${text}\n${link}`), '_blank', 'noopener');
    };
    const run = st.run;
    setView(
      gameTopDefi(g),
      h('div', { class: 'qz-joinhead' }, h('span', { class: 'cover', text: g.cover || '⚡' }), h('h1', { text: g.title }), h('p', { class: 'qz-deadline' }, deadlineEl(g), ` · jusqu’au ${fmtDate(g.deadline)}`)),
      g.closed
        ? null
        : h(
            'section',
            { class: 'qz-pinbox has-qr' },
            h(
              'div',
              { class: 'qz-pinmain' },
              h('p', { text: 'Code du défi' }),
              h('div', { class: 'qz-pin', text: fmtPin(g.pin) }),
              h('p', { class: 'hint', text: 'Partagez le lien ou faites scanner le QR code : chacun joue quand il veut, sur son téléphone.' }),
              h('div', { class: 'qz-row-btns' }, h('button', { class: 'btn primary small', text: '📤 Partager', onclick: share }), h('button', { class: 'btn secondary small', text: '🔗 Copier le lien', onclick: () => navigator.clipboard.writeText(link).then(() => toast('Lien copié ✅', 'good'), () => prompt('Copiez ce lien :', link)) }))
            ),
            qrEl(g)
          ),
      run ? h('section', { class: 'qz-mypos' }, h('span', { class: 'av', text: run.a }), h('div', {}, h('b', { text: `Votre score : ${pts(run.s)} points` }), h('small', { text: `${plural(run.ok, 'bonne réponse', 'bonnes réponses')} sur ${g.total}` }))) : null,
      g.closed ? podium(g.top) : null,
      h('section', { class: 'panel' }, h('div', { class: 'qz-sec-head' }, h('h2', { text: g.closed ? 'Classement final' : 'Classement en direct' }), h('span', { text: plural(g.count, 'joueur') })), g.top.length ? rankRows(g.top, 50, {}) : h('p', { class: 'hint', text: 'Personne n’a encore joué.' })),
      h(
        'div',
        { class: 'qz-row-btns' },
        run || g.closed ? null : h('button', { class: 'btn secondary', text: '🎯 Jouer moi aussi', onclick: () => defiIntro(g) }),
        h('button', { class: 'btn secondary', text: '📊 Résultats (Excel)', onclick: downloadCsv }),
        g.closed
          ? null
          : h('button', {
              class: 'btn secondary',
              text: '⏹ Terminer maintenant',
              onclick: async () => {
                if (!confirm('Terminer le défi maintenant ? Plus personne ne pourra jouer, et le classement final sera envoyé.')) return;
                const r = await api({ action: 'close', pin: st.pin });
                if (!r.ok) return toast(r.error, 'bad');
                apply(r.state);
              },
            })
      )
    );
    st.podiumDone = true;
    document.querySelectorAll('.qz-podium').forEach((el) => el.classList.add('shown'));
    st.dyn = (gg) => {
      if (JSON.stringify(gg.top) !== JSON.stringify(g.top) || gg.closed !== g.closed || gg.count !== g.count) render(true);
    };
  }

  // ================================================================ démarrage
  async function boot() {
    const m = location.hash.match(/^#e=([A-Za-z0-9_-]{10,16})\.([A-Za-z0-9_-]{10,40})$/);
    cfg();
    if (m) {
      keys[m[1]] = m[2];
      store.set('onefoo.quiz.keys', keys);
      history.replaceState(null, '', '/quiz');
      renderHome();
      return go(() => renderEditor(m[1]));
    }
    if (st.pin) return openGame(st.pin);
    renderHome();
  }
  boot();
})();
