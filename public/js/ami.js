/* OneFOO — Ami invisible (entreprises) : création, connexion par code e-mail, organisateur, espace participant. */
(() => {
  'use strict';
  const S = window.AmiShared;
  const $ = (s, el = document) => el.querySelector(s);
  function h(tag, props = {}, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'value') el.value = v;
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

  const view = $('#view');
  const setView = (...nodes) => view.replaceChildren(...nodes.flat().filter(Boolean));
  const match = location.pathname.match(/^\/ami\/([A-Za-z0-9_-]{8,24})\/?$/);
  const params = new URLSearchParams(location.search);
  const st = { id: match ? match[1] : null, data: null, offset: 0, tab: 'org', codeFor: null, poll: null, qTick: null, lastJson: '' };
  const tokenKey = (id) => `onefoo.ami.${id}`;
  const nowServer = () => Date.now() + st.offset;
  const plural = (n, w, ws) => `${n} ${n > 1 ? ws || w + 's' : w}`;
  const when = (t) => new Date(t).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  function remember(ev) {
    const list = store.get('onefoo.ami.list', []).filter((x) => x.id !== ev.id);
    list.unshift({ id: ev.id, name: ev.name, company: ev.company });
    store.set('onefoo.ami.list', list.slice(0, 10));
  }

  async function call(method, body, query = '', quiet = false) {
    const headers = { 'Content-Type': 'application/json' };
    const token = st.id && store.get(tokenKey(st.id), null);
    if (token) headers['X-Ami-Token'] = token;
    let res;
    try {
      res = await fetch('/api/ami' + query, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store' });
    } catch {
      if (!quiet) toast('Pas de connexion au serveur…', 'bad');
      return { ok: false };
    }
    let j;
    try {
      j = await res.json();
    } catch {
      j = { ok: false, error: `Le serveur ne répond pas correctement (${res.status}).` };
    }
    if (res.status === 401 && st.id) store.del(tokenKey(st.id));
    if (!j.ok && j.error && !quiet) toast(j.error, 'bad');
    if (j.serverNow) st.offset = j.serverNow - Date.now();
    return j;
  }
  const sig = (r) => JSON.stringify(Object.assign({}, r, { serverNow: 0 }));
  const accept = (r) => {
    if (r && r.ok && r.event) {
      st.data = r;
      st.lastJson = sig(r);
      remember(r.event);
      render();
    }
    return r;
  };
  const act = async (action, data = {}) => accept(await call('POST', Object.assign({ action, id: st.id }, data)));
  async function refresh(quiet = false) {
    const p = params.get('p');
    const r = await call('GET', null, `?id=${encodeURIComponent(st.id)}${p ? '&p=' + encodeURIComponent(p) : ''}`, quiet);
    if (!r.ok) {
      if (!quiet) renderMissing(r.error);
      return;
    }
    const json = sig(r);
    if (quiet && json === st.lastJson) return;
    // on ne redessine pas pendant que la personne écrit
    const active = document.activeElement;
    if (quiet && active && /INPUT|TEXTAREA|SELECT/.test(active.tagName) && view.contains(active)) return;
    st.data = r;
    st.lastJson = json;
    remember(r.event);
    render();
  }
  async function busy(btn, fn) {
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      return await fn();
    } finally {
      btn.disabled = false;
    }
  }

  // ---------------------------------------------------------------- morceaux communs
  const field = (label, input, hint) => h('label', { class: 'fld' }, label, input, hint ? h('small', { text: hint }) : null);
  const steps = (ev) =>
    h(
      'ol',
      { class: 'ami-steps' },
      ...S.principle(ev).map((s) => h('li', {}, h('span', { class: 'ico', text: s.icon }), h('div', {}, h('b', { text: s.title }), ' : ', s.text)))
    );
  function header(ev) {
    return h(
      'header',
      { class: 'ami-head' },
      h('a', { class: 'icon-btn', href: '/ami', 'aria-label': 'Retour' }, '←'),
      h('div', { class: 'ami-title' }, h('h1', { text: `🎁 ${ev.name}` }), ev.company ? h('p', { text: ev.company }) : null)
    );
  }
  function infoLine(ev) {
    return h(
      'div',
      { class: 'ami-info' },
      h('span', {}, '🗓️ ', h('b', { text: S.fmtDate(ev.dateJ) })),
      h('span', {}, '💰 ', S.budgetText(ev)),
      h('span', {}, '👤 ', `Organisé par ${ev.organizer}`)
    );
  }
  const statusChip = (ev) =>
    h('span', { class: 'chip st-' + ev.status, text: { draft: 'En préparation', open: 'Inscriptions ouvertes', drawn: 'Tirage effectué', revealed: 'Terminé' }[ev.status] || ev.status });

  function chat(list, mineKey, emptyText) {
    if (!list.length) return h('p', { class: 'hint left', text: emptyText });
    return h(
      'ul',
      { class: 'ami-chat' },
      ...list.map((m) => h('li', { class: m.w === mineKey ? 'mine' : '' }, h('p', { text: m.t }), h('small', { text: when(m.at) })))
    );
  }
  function composer(placeholder, action, label) {
    const ta = h('textarea', { rows: 2, maxlength: 300, placeholder });
    const btn = h('button', { class: 'btn primary', text: label });
    btn.addEventListener('click', () =>
      busy(btn, async () => {
        const text = ta.value.trim();
        if (!text) return ta.focus();
        const r = await act(action, { text });
        if (r && r.ok) toast('Petit mot envoyé 💌', 'good');
      })
    );
    return h('div', { class: 'ami-compose' }, ta, btn);
  }

  // ---------------------------------------------------------------- état de l'envoi d'e-mails
  async function mailBanner() {
    let r;
    try {
      r = await (await fetch('/api/ami?mailcheck=1', { cache: 'no-store' })).json();
    } catch {
      return;
    }
    if (!r || !r.mail || r.mail.ok || !view.firstChild) return;
    view.querySelector('.mail-alert')?.remove();
    view.firstChild.after(h('div', { class: 'panel mail-alert', role: 'alert' }, h('b', { text: '⚠️ Les e-mails ne partent pas pour le moment' }), h('p', { text: r.mail.message })));
  }

  // ---------------------------------------------------------------- accueil /ami
  function renderLanding() {
    document.title = 'Ami invisible · OneFOO';
    const mine = store.get('onefoo.ami.list', []);
    const demo = { budget: 5000, quiz: true };
    setView(
      h('header', { class: 'ami-head' }, h('a', { class: 'icon-btn', href: '/', 'aria-label': 'Accueil OneFOO' }, '←'), h('div', { class: 'ami-title' }, h('h1', { text: '🎁 Ami invisible' }), h('p', { text: 'Le jeu de fin d’année de votre entreprise' }))),
      h(
        'section',
        { class: 'panel ami-hero' },
        h('p', { class: 'lead', text: 'Inscrivez vos collègues, OneFOO s’occupe du reste : confirmation par e-mail, tirage au sort secret, petits mots anonymes… et un jeu du détective avec les questions du Génie en herbe.' }),
        steps(demo),
        h('button', { class: 'btn primary big', text: '✨ Organiser un Ami invisible', onclick: renderCreate })
      ),
      mine.length
        ? h(
            'section',
            { class: 'panel' },
            h('h2', { class: 'ami-h2', text: 'Mes Amis invisibles' }),
            h('ul', { class: 'ami-links' }, ...mine.map((e) => h('li', {}, h('a', { href: `/ami/${e.id}` }, h('b', { text: e.name }), e.company ? h('small', { text: e.company }) : null))))
          )
        : null,
      h('p', { class: 'hint', text: 'Vous êtes invité(e) ? Ouvrez le lien reçu par e-mail : il vous mène directement à votre espace.' })
    );
    mailBanner();
  }

  function nextDate() {
    const d = new Date();
    d.setDate(d.getDate() + 14);
    return d.toISOString().slice(0, 10);
  }

  function renderCreate() {
    const f = {
      name: h('input', { value: 'Ami invisible de fin d’année', maxlength: 80 }),
      company: h('input', { maxlength: 80, placeholder: 'Ex. : Société Teranga SARL' }),
      dateJ: h('input', { type: 'date', value: nextDate() }),
      budget: h('input', { type: 'number', min: 0, step: 500, value: 5000, inputmode: 'numeric' }),
      budgetMax: h('input', { type: 'number', min: 0, step: 500, placeholder: 'facultatif', inputmode: 'numeric' }),
      message: h('textarea', { rows: 4, maxlength: 1500 }),
      quiz: h('input', { type: 'checkbox', checked: true }),
      prenom: h('input', { maxlength: 40, autocomplete: 'given-name' }),
      nom: h('input', { maxlength: 40, autocomplete: 'family-name' }),
      email: h('input', { type: 'email', autocomplete: 'email', inputmode: 'email', placeholder: 'vous@entreprise.sn' }),
      join: h('input', { type: 'checkbox', checked: true }),
    };
    f.message.value = S.DEFAULT_MESSAGE;
    const btn = h('button', { class: 'btn primary big', type: 'submit', text: 'Créer et recevoir mon code' });
    const form = h(
      'form',
      { class: 'panel ami-form' },
      h('h2', { class: 'ami-h2', text: 'L’événement' }),
      field('Nom', f.name),
      field('Entreprise ou équipe', f.company),
      field('Jour J (échange des cadeaux)', f.dateJ),
      h('div', { class: 'row2' }, field('Budget minimum (F CFA)', f.budget), field('Budget maximum', f.budgetMax)),
      field('Message d’invitation', f.message, 'Il ouvre l’e-mail envoyé à chaque participant, suivi du principe du jeu.'),
      h('label', { class: 'check' }, f.quiz, h('span', {}, h('b', { text: 'Jeu du détective avec le Génie en herbe' }), h('small', { text: 'Chacun débloque des indices sur la personne qui le gâte en répondant à des questions de niveau expert.' }))),
      h('h2', { class: 'ami-h2', text: 'Vous, l’organisateur' }),
      h('div', { class: 'row2' }, field('Prénom', f.prenom), field('Nom', f.nom)),
      field('E-mail', f.email, 'Vous y recevrez un code pour confirmer que c’est bien vous.'),
      h('label', { class: 'check' }, f.join, h('span', {}, h('b', { text: 'Je participe aussi au tirage' }), h('small', { text: 'Rassurez-vous : même en tant qu’organisateur, vous ne verrez pas les paires.' }))),
      btn
    );
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      busy(btn, async () => {
        const r = await call('POST', {
          action: 'create',
          name: f.name.value,
          company: f.company.value,
          dateJ: f.dateJ.value,
          budget: f.budget.value,
          budgetMax: f.budgetMax.value,
          message: f.message.value,
          quiz: f.quiz.checked,
          prenom: f.prenom.value,
          nom: f.nom.value,
          email: f.email.value,
          join: f.join.checked,
        });
        if (!r.ok) return;
        st.id = r.id;
        st.codeFor = r.email;
        history.pushState(null, '', `/ami/${r.id}`);
        toast(`Code envoyé à ${r.email}`, 'good');
        refresh();
      });
    });
    setView(h('header', { class: 'ami-head' }, h('button', { class: 'icon-btn', 'aria-label': 'Retour', onclick: renderLanding }, '←'), h('div', { class: 'ami-title' }, h('h1', { text: 'Organiser un Ami invisible' }))), form);
    window.scrollTo(0, 0);
    mailBanner();
  }

  // ---------------------------------------------------------------- connexion (code e-mail)
  function renderMissing(error) {
    setView(h('section', { class: 'panel ami-hero' }, h('h1', { text: '🎁 Ami invisible' }), h('p', { text: error || 'Cet Ami invisible est introuvable.' }), h('a', { class: 'btn secondary big', href: '/ami' }, 'Organiser un Ami invisible')));
  }

  function renderLogin(d) {
    const ev = d.event;
    const pid = params.get('p');
    const greet = d.greet;
    const emailIn = h('input', { type: 'email', autocomplete: 'email', inputmode: 'email', placeholder: 'vous@entreprise.sn', value: st.codeFor || '' });
    const codeIn = h('input', { class: 'code-in', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, placeholder: '••••••' });
    const askingCode = !!(greet || st.codeFor);
    const verifyBtn = h('button', { class: 'btn primary big', text: greet && !greet.confirmed ? 'Confirmer ma participation' : 'Valider le code' });
    const sendBtn = h('button', { class: askingCode ? 'link-btn' : 'btn primary big', text: askingCode ? 'Je n’ai pas reçu de code : en recevoir un nouveau' : 'Recevoir un code par e-mail' });
    const who = () => (pid && greet ? { pid } : { email: emailIn.value.trim() || st.codeFor });
    verifyBtn.addEventListener('click', () =>
      busy(verifyBtn, async () => {
        const code = codeIn.value.replace(/\D/g, '');
        if (code.length !== 6) return toast('Le code contient 6 chiffres.', 'bad');
        const r = await call('POST', Object.assign({ action: 'verify', id: st.id, code }, who()));
        if (!r.ok) return;
        store.set(tokenKey(st.id), r.token);
        st.codeFor = null;
        history.replaceState(null, '', `/ami/${st.id}`);
        params.delete('p');
        toast(r.role === 'org' ? 'Bienvenue dans votre espace organisateur !' : 'Participation confirmée, bienvenue ! 🎉', 'good');
        accept(r);
      })
    );
    sendBtn.addEventListener('click', () =>
      busy(sendBtn, async () => {
        const target = who();
        if (!target.pid && !target.email) return toast('Saisissez votre e-mail.', 'bad');
        const r = await call('POST', Object.assign({ action: 'code', id: st.id }, target));
        if (!r.ok) return;
        st.codeFor = target.email || st.codeFor || 'pid';
        toast('Code envoyé ! Regardez votre boîte e-mail (et les courriers indésirables).', 'good');
        render();
      })
    );
    const intro = greet
      ? h('p', { class: 'lead' }, `Bonjour ${greet.prenom} 👋 `, greet.confirmed ? 'Saisissez un code reçu par e-mail pour retrouver votre espace.' : 'Saisissez le code à 6 chiffres reçu par e-mail pour confirmer que c’est bien vous.')
      : h('p', { class: 'lead', text: st.codeFor ? `Saisissez le code à 6 chiffres envoyé à ${st.codeFor === 'pid' ? 'votre adresse' : st.codeFor}.` : 'Saisissez l’e-mail avec lequel vous avez été inscrit(e) : vous recevrez un code de connexion.' });
    setView(
      header(ev),
      infoLine(ev),
      h(
        'section',
        { class: 'panel ami-login' },
        intro,
        greet ? null : field('E-mail', emailIn),
        askingCode ? field('Code reçu par e-mail', codeIn) : null,
        askingCode ? verifyBtn : null,
        sendBtn
      ),
      h('section', { class: 'panel' }, h('p', { class: 'quote', text: ev.message }), steps(ev))
    );
    if (askingCode) setTimeout(() => codeIn.focus(), 50);
  }

  // ---------------------------------------------------------------- organisateur
  function parseList(text) {
    const people = [];
    for (const raw of String(text).split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      const angle = line.match(/^(.*?)<([^>]+)>\s*(?:[;,\t]\s*(.*))?$/);
      if (angle) {
        const names = angle[1].replace(/[;,"]/g, ' ').trim().split(/\s+/);
        people.push({ prenom: names[0] || '', nom: names.slice(1).join(' '), email: angle[2].trim(), service: (angle[3] || '').trim() });
        continue;
      }
      const parts = line.split(/[;,\t]/).map((s) => s.trim());
      const ei = parts.findIndex((s) => s.includes('@'));
      if (ei === -1) {
        people.push({ prenom: line, nom: '', email: '' });
        continue;
      }
      const email = parts.splice(ei, 1)[0];
      let [prenom = '', nom = '', service = ''] = parts;
      if (!nom && prenom.includes(' ')) [prenom, ...nom] = prenom.split(/\s+/), (nom = nom.join(' '));
      people.push({ prenom, nom, email, service });
    }
    return people;
  }

  async function addPeople(btn, people) {
    if (!people.length) return toast('Personne à ajouter.', 'bad');
    // par paquets de 20 : chaque paquet = 20 e-mails d'invitation envoyés par le serveur
    const r = { ok: true, added: 0, skipped: [], mailFailed: [] };
    for (let i = 0; i < people.length; i += 20) {
      if (people.length > 20) btn.textContent = `Envoi des invitations… ${Math.min(people.length, i + 20)}/${people.length}`;
      const part = await act('add', { people: people.slice(i, i + 20) });
      if (!part || !part.ok) {
        if (!r.added) return null;
        break;
      }
      r.added += part.added;
      r.skipped.push(...part.skipped);
      r.mailFailed.push(...(part.mailFailed || []));
      if (part.mailError) r.mailError = part.mailError;
    }
    toast(`${plural(r.added, 'invitation envoyée', 'invitations envoyées')}${r.skipped.length ? ` · ${r.skipped.length} ignorée(s)` : ''}`, r.added ? 'good' : '');
    if (r.skipped.length) setTimeout(() => toast(r.skipped.slice(0, 3).join(' — '), 'bad'), 400);
    if (r.mailError) setTimeout(() => toast(r.mailError, 'bad'), 800);
    else if (r.mailFailed && r.mailFailed.length) setTimeout(() => toast(`E-mail non parti : ${r.mailFailed.slice(0, 3).join(', ')}`, 'bad'), 800);
    return r;
  }

  function renderOrg(d) {
    const ev = d.event;
    const o = d.org;
    const confirmed = o.participants.filter((p) => p.confirmed);
    const pending = o.participants.filter((p) => !p.confirmed);
    const parts = [];

    // État
    const progress = h(
      'ol',
      { class: 'ami-progress' },
      ...[['open', 'Inscriptions'], ['drawn', 'Tirage & enquête'], ['revealed', 'Jour J']].map(([k, label], i) => {
        const order = { draft: -1, open: 0, drawn: 1, revealed: 2 };
        return h('li', { class: order[ev.status] > i ? 'done' : order[ev.status] === i ? 'now' : '' }, label);
      })
    );
    let stateText = `${plural(o.participants.length, 'inscrit')} · ${plural(confirmed.length, 'confirmé')}. Chaque personne reçoit un e-mail avec un code pour confirmer que c’est bien elle.`;
    if (ev.status === 'drawn') stateText = `Tirage effectué le ${when(ev.drawnAt)} entre ${plural(o.stats.players, 'participant')}. Personne, pas même vous, ne voit les paires avant le jour J.`;
    if (ev.status === 'revealed') stateText = `Ami invisible terminé le ${when(ev.revealedAt)}. Merci à tous !`;
    parts.push(h('section', { class: 'panel' }, h('div', { class: 'row-between' }, h('h2', { class: 'ami-h2', text: 'Organisation' }), statusChip(ev)), progress, h('p', { class: 'hint left', text: stateText })));

    // Ajout des participants
    if (ev.status === 'open') {
      const f = { prenom: h('input', { maxlength: 40, placeholder: 'Prénom' }), nom: h('input', { maxlength: 40, placeholder: 'Nom' }), email: h('input', { type: 'email', inputmode: 'email', placeholder: 'prenom.nom@entreprise.sn' }), service: h('input', { maxlength: 60, placeholder: 'Service (facultatif)' }) };
      const addBtn = h('button', { class: 'btn primary', text: '＋ Inscrire et inviter' });
      addBtn.addEventListener('click', () =>
        busy(addBtn, async () => {
          const r = await addPeople(addBtn, [{ prenom: f.prenom.value, nom: f.nom.value, email: f.email.value, service: f.service.value }]);
          if (r && r.added) for (const k of Object.keys(f)) f[k].value = '';
        })
      );
      const bulk = h('textarea', { rows: 5, placeholder: 'Awa ; Ndiaye ; awa.ndiaye@entreprise.sn ; Comptabilité\nMoussa Diop <moussa.diop@entreprise.sn>' });
      const bulkBtn = h('button', { class: 'btn secondary', text: 'Inscrire toute la liste' });
      bulkBtn.addEventListener('click', () =>
        busy(bulkBtn, async () => {
          const r = await addPeople(bulkBtn, parseList(bulk.value));
          if (r && r.added) bulk.value = '';
        })
      );
      parts.push(
        h(
          'section',
          { class: 'panel ami-form' },
          h('h2', { class: 'ami-h2', text: 'Inscrire des collègues' }),
          h('div', { class: 'row2' }, f.prenom, f.nom),
          f.email,
          f.service,
          addBtn,
          h('details', { class: 'ami-bulk' }, h('summary', { text: '📋 Coller une liste (une personne par ligne)' }), h('p', { class: 'hint left', text: 'Prénom ; Nom ; e-mail ; service — ou « Prénom Nom <e-mail> ». Copiez directement depuis un tableur.' }), bulk, bulkBtn)
        )
      );
    }

    // Liste
    const rows = o.participants.map((p) =>
      h(
        'li',
        { class: p.confirmed ? 'ok' : '' },
        h('div', { class: 'who' }, h('b', { text: `${p.prenom} ${p.nom}` }), h('small', { text: [p.email, p.service].filter(Boolean).join(' · ') })),
        h(
          'div',
          { class: 'tags' },
          h('span', { class: 'chip ' + (p.confirmed ? 'ok' : 'wait'), text: p.confirmed ? '✔ confirmé' : '⏳ invité' }),
          p.confirmed ? h('span', { class: 'chip', title: 'Indices écrits', text: `💡 ${p.clues}/3` }) : null,
          p.wishes ? h('span', { class: 'chip', text: '🎁 envies' }) : null,
          ev.status !== 'open' && !p.inGame ? h('span', { class: 'chip wait', text: 'hors tirage' }) : null
        ),
        ev.status === 'open'
          ? h(
              'div',
              { class: 'acts' },
              p.confirmed ? null : h('button', { class: 'mini-btn', title: 'Renvoyer l’invitation', text: '↻', onclick: (e) => busy(e.currentTarget, async () => (await act('invite', { pid: p.id })).ok && toast(`Invitation renvoyée à ${p.prenom}`, 'good')) }),
              h('button', { class: 'mini-btn', title: 'Retirer', text: '✕', onclick: (e) => confirm(`Retirer ${p.prenom} ${p.nom} ?`) && busy(e.currentTarget, () => act('remove', { pid: p.id })) })
            )
          : null
      )
    );
    parts.push(
      h(
        'section',
        { class: 'panel' },
        h('div', { class: 'row-between' }, h('h2', { class: 'ami-h2', text: `Participants (${o.participants.length})` }), h('span', { class: 'hint', text: plural(confirmed.length, 'confirmé') })),
        rows.length ? h('ul', { class: 'ami-people' }, ...rows) : h('p', { class: 'hint left', text: 'Personne pour l’instant : inscrivez vos collègues ci-dessus.' }),
        ev.status === 'open' && pending.length
          ? h('button', { class: 'btn secondary', text: `📨 Relancer les ${plural(pending.length, 'personne')} qui n’ont pas confirmé`, onclick: (e) => busy(e.currentTarget, async () => (await act('remind')).ok && toast('Relance envoyée', 'good')) })
          : null
      )
    );

    // Tirage
    if (ev.status === 'open') {
      const withClues = confirmed.filter((p) => p.clues > 0).length;
      const drawBtn = h('button', { class: 'btn primary big', disabled: confirmed.length < 3, text: confirmed.length < 3 ? `Il faut au moins 3 confirmés (${confirmed.length})` : `🎲 Lancer le tirage (${confirmed.length} participants)` });
      drawBtn.addEventListener('click', () => {
        const extra = pending.length ? `\n\n${plural(pending.length, 'personne n’a', 'personnes n’ont')} pas confirmé et ne participera pas.` : '';
        if (!confirm(`Lancer le tirage entre ${confirmed.length} participants ? Chacun recevra par e-mail le nom de la personne qu’il va gâter. Ensuite, on ne peut plus ajouter personne.${extra}`)) return;
        busy(drawBtn, async () => (await act('draw')).ok && toast('Tirage effectué : chacun a reçu son e-mail 🎲', 'good'));
      });
      parts.push(
        h(
          'section',
          { class: 'panel' },
          h('h2', { class: 'ami-h2', text: 'Le tirage au sort' }),
          h('p', { class: 'hint left', text: `Un seul grand cercle : personne ne se tire lui-même et jamais deux personnes ne se tirent l’une l’autre. ${ev.quiz ? `Indices écrits : ${withClues}/${confirmed.length}. Ils sont figés au moment du tirage : prévenez vos collègues !` : ''}` }),
          drawBtn
        )
      );
    }

    // Suivi et jour J
    if (ev.status === 'drawn' || ev.status === 'revealed') {
      parts.push(
        h(
          'section',
          { class: 'panel' },
          h('h2', { class: 'ami-h2', text: 'Suivi du jeu' }),
          h('div', { class: 'ami-kpis' }, h('div', {}, h('b', { text: o.stats.messages }), 'petits mots'), h('div', {}, h('b', { text: o.stats.unlocked }), 'indices débloqués'), h('div', {}, h('b', { text: `${o.stats.found}/${o.stats.players}` }), 'détectives')),
          rankingEl(o.ranking, ev.status === 'revealed')
        )
      );
    }
    if (ev.status === 'drawn') {
      const revealBtn = h('button', { class: 'btn primary big', text: '🎉 Révéler tous les amis invisibles' });
      revealBtn.addEventListener('click', () => {
        if (!confirm('Révéler maintenant ? Chacun recevra un e-mail avec le nom de son ami invisible, et le jeu se termine.')) return;
        busy(revealBtn, async () => (await act('reveal')).ok && toast('C’est la fête ! Révélation envoyée 🎉', 'good'));
      });
      parts.push(h('section', { class: 'panel' }, h('h2', { class: 'ami-h2', text: `Le jour J : ${S.fmtDate(ev.dateJ)}` }), h('p', { class: 'hint left', text: 'Au moment de l’échange des cadeaux, révélez les paires : les amis restés invisibles gagnent un bonus de discrétion.' }), revealBtn));
    }
    if (o.pairs) parts.push(pairsEl(o.pairs));

    // Réglages
    if (ev.status !== 'revealed') parts.push(settingsEl(ev));
    return parts;
  }

  function settingsEl(ev) {
    const f = {
      name: h('input', { value: ev.name, maxlength: 80 }),
      company: h('input', { value: ev.company || '', maxlength: 80 }),
      dateJ: h('input', { type: 'date', value: ev.dateJ }),
      budget: h('input', { type: 'number', min: 0, step: 500, value: ev.budget }),
      budgetMax: h('input', { type: 'number', min: 0, step: 500, value: ev.budgetMax || '' }),
      message: h('textarea', { rows: 4, maxlength: 1500 }),
      quiz: h('input', { type: 'checkbox', checked: ev.quiz }),
    };
    f.message.value = ev.message;
    const btn = h('button', { class: 'btn secondary', text: 'Enregistrer' });
    btn.addEventListener('click', () =>
      busy(btn, async () => {
        const r = await act('settings', { name: f.name.value, company: f.company.value, dateJ: f.dateJ.value, budget: f.budget.value, budgetMax: f.budgetMax.value, message: f.message.value, quiz: f.quiz.checked });
        if (r && r.ok) toast('Réglages enregistrés', 'good');
      })
    );
    return h(
      'details',
      { class: 'panel ami-form ami-settings' },
      h('summary', { text: '⚙️ Réglages de l’événement' }),
      field('Nom', f.name),
      field('Entreprise ou équipe', f.company),
      field('Jour J', f.dateJ),
      h('div', { class: 'row2' }, field('Budget minimum (F CFA)', f.budget), field('Budget maximum', f.budgetMax)),
      field('Message d’invitation', f.message),
      h('label', { class: 'check' }, f.quiz, h('span', {}, h('b', { text: 'Jeu du détective avec le Génie en herbe' }))),
      btn
    );
  }

  function rankingEl(list, final) {
    if (!list || !list.length) return h('p', { class: 'hint left', text: final ? '' : 'Aucun détective n’a encore démasqué son ami invisible.' });
    return h(
      'ol',
      { class: 'ami-rank' },
      ...list.map((r, i) =>
        h(
          'li',
          {},
          h('span', { class: 'r', text: ['🥇', '🥈', '🥉'][i] || `${i + 1}.` }),
          h('span', { class: 'n', text: r.name }),
          h('span', { class: 'b' }, r.found ? h('i', { title: 'A démasqué son ami invisible', text: '🕵️' }) : null, r.discreet ? h('i', { title: 'Resté invisible jusqu’au bout', text: '🎭' }) : null),
          h('b', { class: 'p', text: `${r.total} pts` })
        )
      )
    );
  }
  function pairsEl(pairs) {
    return h('section', { class: 'panel' }, h('h2', { class: 'ami-h2', text: '🎉 Qui gâtait qui ?' }), h('ul', { class: 'ami-pairs' }, ...pairs.map((p) => h('li', {}, h('b', { text: p.from }), h('span', { text: '🎁 →' }), h('b', { text: p.to })))));
  }

  // ---------------------------------------------------------------- participant
  function profileEl(ev, me, cluesOpen) {
    const wishes = h('textarea', { rows: 3, maxlength: 500, placeholder: 'Ex. : un bon livre, du thé, un tissu wax, des chocolats…' });
    wishes.value = me.wishes;
    const dislikes = h('input', { maxlength: 300, placeholder: 'Ex. : pas de parfum, allergique aux arachides…', value: me.dislikes });
    const clues = [0, 1, 2].map((i) => h('input', { maxlength: 140, placeholder: ['Ex. : Je bois mon café sans sucre.', 'Ex. : Je suis arrivé(e) dans l’entreprise en 2019.', 'Ex. : Je supporte le Jaraaf.'][i], value: me.clues[i] || '', disabled: !cluesOpen }));
    const btn = h('button', { class: 'btn primary', text: 'Enregistrer' });
    btn.addEventListener('click', () =>
      busy(btn, async () => {
        const data = { wishes: wishes.value, dislikes: dislikes.value };
        if (cluesOpen) data.clues = clues.map((c) => c.value);
        const r = await act('profile', data);
        if (r && r.ok) toast('C’est noté ✔', 'good');
      })
    );
    return h(
      'section',
      { class: 'panel ami-form' },
      h('h2', { class: 'ami-h2', text: '📝 Mes envies et mes indices' }),
      field('Mes envies (pour guider la personne qui me gâte)', wishes),
      field('À éviter', dislikes),
      ev.quiz
        ? h(
            'div',
            { class: 'fld' },
            h('span', { text: '💡 Mes 3 indices sur moi' }),
            h('small', { text: cluesOpen ? 'La personne que vous allez gâter les débloquera un à un en répondant aux questions du Génie en herbe. Soyez malin : du plus flou au plus précis !' : 'Vos indices sont figés depuis le tirage.' }),
            ...clues
          )
        : null,
      btn
    );
  }

  function questionEl(m) {
    const q = m.question;
    const bar = h('div', { class: 'ami-timer' }, h('i'));
    const secs = h('span', { class: 'secs' });
    const tick = () => {
      const left = Math.max(0, q.exp - nowServer());
      bar.firstChild.style.transform = `scaleX(${left / 45000})`;
      secs.textContent = `${Math.ceil(left / 1000)} s`;
    };
    clearInterval(st.qTick);
    st.qTick = setInterval(tick, 250);
    tick();
    let sent = false;
    const grid = h(
      'div',
      { class: 'gn-choices' },
      ...q.choices.map((c, i) =>
        h(
          'button',
          {
            class: 'gn-choice',
            onclick: async (e) => {
              if (sent) return;
              sent = true;
              e.currentTarget.classList.add('sel');
              clearInterval(st.qTick);
              const r = await act('answer', { choice: i });
              const res = r && r.result;
              if (!res) return;
              if (res.correct) toast(`Bonne réponse ! Nouvel indice : ${res.clue}`, 'good');
              else toast(`${res.late ? 'Temps écoulé' : 'Raté'} : la réponse était « ${res.answer} ». Nouvelle question dans 15 min.`, 'bad');
            },
          },
          h('i', { text: 'ABCD'[i] }),
          h('span', { text: c })
        )
      )
    );
    return h('div', { class: 'ami-question' }, h('div', { class: 'row-between' }, h('span', { class: 'chip', text: `${q.theme} · niveau expert` }), secs), bar, h('p', { class: 'q', text: q.text }), grid);
  }

  function mysteryEl(ev, p) {
    const m = p.mystery;
    const kids = [h('h2', { class: 'ami-h2', text: '🕵️ Qui me gâte ?' })];
    if (m.giver) kids.push(h('div', { class: 'ami-found' }, m.found ? `Bravo, vous l’avez démasqué(e) : ${m.giver} ! +${m.points} points` : `Votre ami invisible était : ${m.giver}`));
    kids.push(h('h3', { class: 'ami-h3', text: 'Ses petits mots' }), chat(m.chat, 'r', 'Pas encore de petit mot… patience !'));
    if (ev.status === 'drawn') kids.push(composer('Répondre à mon ami invisible…', 'reply', 'Répondre'));
    if (ev.quiz) {
      kids.push(h('h3', { class: 'ami-h3', text: `Indices (${m.unlocked}/${m.total})` }));
      kids.push(
        h(
          'ul',
          { class: 'ami-clues' },
          ...m.clues.map((c) => h('li', { class: c.perso ? 'perso' : '' }, h('span', { text: c.perso ? '💬' : '🔎' }), h('p', { text: c.t }))),
          ...(ev.status === 'revealed' ? [] : Array.from({ length: m.total - m.unlocked }, () => h('li', { class: 'locked' }, h('span', { text: '🔒' }), h('p', { text: 'Indice verrouillé' }))))
        )
      );
      if (ev.status === 'drawn' && !m.found && m.unlocked < m.total) {
        if (m.question) kids.push(questionEl(m));
        else if (m.lockUntil) kids.push(h('p', { class: 'hint left', text: `⏳ Prochaine question à ${new Date(m.lockUntil - st.offset).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.` }));
        else kids.push(h('button', { class: 'btn primary', text: '🧠 Débloquer un indice (question du Génie en herbe)', onclick: (e) => busy(e.currentTarget, () => act('question')) }), h('small', { class: 'hint left', text: 'Question de niveau expert, 45 secondes, 4 propositions. Raté : nouvelle chance dans 15 minutes.' }));
      }
    }
    if (ev.status === 'drawn' && !m.found) {
      if (m.guessesLeft > 0) {
        const sel = h('select', { class: 'select' }, h('option', { value: '', text: 'Choisir un collègue…' }), ...p.people.map((x) => h('option', { value: x.id, text: x.service ? `${x.name} (${x.service})` : x.name })));
        const btn = h('button', { class: 'btn secondary', text: 'C’est cette personne !' });
        btn.addEventListener('click', () =>
          busy(btn, async () => {
            if (!sel.value) return toast('Choisissez un collègue.', 'bad');
            const name = sel.options[sel.selectedIndex].text;
            if (!confirm(`Proposer ${name} ? Il vous reste ${plural(m.guessesLeft, 'essai')}.`)) return;
            const r = await act('guess', { pid: sel.value });
            const res = r && r.result;
            if (!res) return;
            if (res.found) toast(`🎉 Trouvé ! +${res.points} points`, 'good');
            else toast(res.left ? `Ce n’est pas ${name}. Encore ${plural(res.left, 'essai')}.` : 'Raté… réponse le jour J !', 'bad');
          })
        );
        kids.push(h('h3', { class: 'ami-h3', text: `Démasquer mon ami invisible (${plural(m.guessesLeft, 'essai')})` }), h('div', { class: 'ami-guess' }, sel, btn), m.guesses.length ? h('p', { class: 'hint left', text: `Déjà proposé : ${m.guesses.join(', ')}` }) : null, h('small', { class: 'hint left', text: 'Moins vous utilisez d’indices et d’essais, plus vous marquez de points (100 au départ, −10 par indice, −25 par mauvais essai).' }));
      } else kids.push(h('p', { class: 'hint left', text: `Plus d’essais (${m.guesses.join(', ')}). Réponse le jour J !` }));
    }
    return h('section', { class: 'panel ami-card' }, ...kids);
  }

  function protegeEl(ev, p) {
    const pr = p.protege;
    const status = pr.found ? '🕵️ Il ou elle vous a démasqué(e) !' : ev.quiz ? `Il ou elle a débloqué ${pr.unlocked} indice${pr.unlocked > 1 ? 's' : ''} sur ${pr.totalClues} et utilisé ${pr.guesses}/3 essais.` : `${pr.guesses}/3 essais utilisés pour vous trouver.`;
    return h(
      'section',
      { class: 'panel ami-card gift' },
      h('h2', { class: 'ami-h2', text: ev.status === 'revealed' ? '🎁 J’ai gâté en secret' : '🎁 Je gâte en secret' }),
      h('p', { class: 'ami-big', text: pr.name }),
      pr.service ? h('p', { class: 'hint', text: pr.service }) : null,
      h('div', { class: 'ami-wish' }, h('b', { text: 'Ses envies : ' }), pr.wishes || 'pas encore notées.', pr.dislikes ? h('div', {}, h('b', { text: 'À éviter : ' }), pr.dislikes) : null),
      h('p', { class: 'hint left', text: status }),
      h('h3', { class: 'ami-h3', text: 'Nos échanges (vous restez anonyme)' }),
      chat(pr.chat, 'g', 'Envoyez-lui un premier petit mot !'),
      ev.status === 'drawn' ? composer(`Un petit mot anonyme pour ${pr.prenom}…`, 'write', 'Envoyer') : null
    );
  }

  function renderParticipant(d) {
    const ev = d.event;
    const p = d.participant;
    const parts = [];
    if (ev.status === 'open' || ev.status === 'draft') {
      parts.push(h('section', { class: 'panel ami-card' }, h('h2', { class: 'ami-h2', text: `✔ Vous participez, ${p.me.prenom} !` }), h('p', { class: 'hint left', text: 'Le tirage aura lieu bientôt : vous recevrez par e-mail le nom de la personne que vous allez gâter. En attendant, notez vos envies et vos indices.' })));
      parts.push(profileEl(ev, p.me, true));
    } else if (!p.protege) {
      parts.push(h('section', { class: 'panel' }, h('p', { text: 'Vous n’étiez pas confirmé(e) au moment du tirage : vous ne participez pas à cette édition.' })));
    } else {
      if (ev.status === 'revealed') parts.push(h('section', { class: 'panel ami-card reveal' }, h('h2', { class: 'ami-h2', text: '🎉 C’est le jour J !' }), h('p', { class: 'ami-big', text: p.mystery.giver || '—' }), h('p', { class: 'hint', text: 'était votre ami invisible' })));
      parts.push(protegeEl(ev, p));
      parts.push(mysteryEl(ev, p));
      parts.push(h('section', { class: 'panel' }, h('h2', { class: 'ami-h2', text: ev.status === 'revealed' ? '🏆 Classement final' : '🏆 Les détectives' }), rankingEl(p.ranking, ev.status === 'revealed')));
      if (p.pairs) parts.push(pairsEl(p.pairs));
      if (ev.status === 'drawn') parts.push(profileEl(ev, p.me, false));
    }
    return parts;
  }

  // ---------------------------------------------------------------- page de l'événement
  function render() {
    const d = st.data;
    if (!d) return;
    const ev = d.event;
    document.title = `${ev.name} · Ami invisible`;
    clearInterval(st.qTick);
    if (!d.role) return renderLogin(d);
    const both = d.org && d.participant;
    if (!both) st.tab = d.org ? 'org' : 'me';
    const tabs = both
      ? h(
          'div',
          { class: 'seg two ami-tabs' },
          h('button', { class: st.tab === 'org' ? 'sel' : '', onclick: () => ((st.tab = 'org'), render()) }, '🗂️ Organisation'),
          h('button', { class: st.tab === 'me' ? 'sel' : '', onclick: () => ((st.tab = 'me'), render()) }, '🎁 Mon espace')
        )
      : null;
    const body = st.tab === 'org' && d.org ? renderOrg(d) : renderParticipant(d);
    setView(
      header(ev),
      infoLine(ev),
      tabs,
      ...body,
      h('details', { class: 'panel ami-rules' }, h('summary', { text: '📜 Le principe du jeu' }), h('p', { class: 'quote', text: ev.message }), steps(ev)),
      h('button', {
        class: 'link-btn',
        text: 'Se déconnecter de cet appareil',
        onclick: () => {
          store.del(tokenKey(st.id));
          location.reload();
        },
      })
    );
  }

  window.addEventListener('popstate', () => location.reload());
  if (!st.id) renderLanding();
  else {
    refresh();
    st.poll = setInterval(() => !document.hidden && st.data && st.data.role && refresh(true), 20000);
  }
})();
