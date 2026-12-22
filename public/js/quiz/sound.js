/**
 * Quiz Éclair — sons : musiques et effets fabriqués en direct (Web Audio, aucune musique enregistrée),
 * et lecture des questions à voix haute (synthèse vocale du téléphone).
 *  QuizSound.loop('lobby' | 'think' | null), QuizSound.play('correct'…), QuizSound.setUrgent(true)
 *  QuizSpeech.read(texte)
 */
(function () {
  'use strict';
  const AC = window.AudioContext || window.webkitAudioContext;
  const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);

  // ---------------------------------------------------------------- morceaux (pas de 1/16e de mesure)
  const TRACKS = {
    // ambiance de salle d'attente : légère, en majeur
    lobby: {
      bpm: 112,
      vol: 0.9,
      chords: [
        { bass: 36, notes: [60, 64, 67, 72] },
        { bass: 45, notes: [57, 60, 64, 69] },
        { bass: 41, notes: [57, 60, 65, 69] },
        { bass: 43, notes: [55, 59, 62, 67] },
      ],
      bass: [[0, 0], [3, 0], [6, 12], [8, 0], [10, 7], [14, 0]],
      arp: [[0, 0], [2, 1], [4, 2], [7, 3], [8, 2], [10, 1], [12, 2], [14, 3]],
      kick: [0, 8, 11],
      clap: [4, 12],
      hat: [2, 6, 10, 14],
    },
    // réflexion : pulsation en mineur, plus tendue
    think: {
      bpm: 124,
      vol: 0.85,
      chords: [
        { bass: 38, notes: [62, 65, 69, 74] },
        { bass: 34, notes: [62, 65, 70, 74] },
        { bass: 36, notes: [60, 64, 67, 72] },
        { bass: 33, notes: [61, 64, 69, 73] },
      ],
      bass: [[0, 0], [2, 0], [4, 12], [6, 0], [8, 0], [10, 0], [12, 12], [14, 7]],
      arp: [[0, 3], [3, 2], [6, 1], [10, 2], [12, 3]],
      kick: [0, 8],
      clap: [],
      hat: [0, 2, 4, 6, 8, 10, 12, 14],
    },
  };

  const Sound = {
    ctx: null,
    master: null,
    musicBus: null,
    sfxBus: null,
    noiseBuf: null,
    prefs: { sfx: true, music: false },
    track: null,
    trackName: null,
    step: 0,
    bar: 0,
    nextTime: 0,
    timer: null,
    urgent: false,

    /** Le téléphone n'autorise le son qu'après un premier toucher. */
    unlock() {
      if (!AC) return;
      if (!this.ctx) {
        try {
          this.ctx = new AC();
        } catch {
          return;
        }
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.85;
        const comp = this.ctx.createDynamicsCompressor();
        this.master.connect(comp).connect(this.ctx.destination);
        this.musicBus = this.ctx.createGain();
        this.musicBus.gain.value = this.prefs.music ? 0.26 : 0;
        this.musicBus.connect(this.master);
        this.sfxBus = this.ctx.createGain();
        this.sfxBus.gain.value = 0.7;
        this.sfxBus.connect(this.master);
        const len = this.ctx.sampleRate;
        this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = this.noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      if (this.wantLoop && !this.timer) this.loop(this.wantLoop, true);
    },
    ready() {
      return !!this.ctx && this.ctx.state === 'running';
    },
    setPrefs(p) {
      Object.assign(this.prefs, p);
      if (this.musicBus) this.musicBus.gain.setTargetAtTime(this.prefs.music ? 0.26 : 0, this.ctx.currentTime, 0.15);
      if (this.prefs.music && this.wantLoop && !this.timer) this.loop(this.wantLoop, true);
      if (!this.prefs.music) this.stopScheduler();
    },

    // ------------------------------------------------------------ instruments
    tone(type, freq, t, dur, gain, dest, o = {}) {
      const c = this.ctx;
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + (o.slide || dur));
      if (o.detune) osc.detune.value = o.detune;
      const a = o.attack || 0.005;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gain, t + a);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      let out = g;
      if (o.lp) {
        const f = c.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = o.lp;
        g.connect(f);
        out = f;
      }
      osc.connect(g);
      out.connect(dest);
      osc.start(t);
      osc.stop(t + dur + 0.05);
    },
    noise(t, dur, gain, dest, type = 'highpass', freq = 7000, q = 0.8) {
      const c = this.ctx;
      const src = c.createBufferSource();
      src.buffer = this.noiseBuf;
      const f = c.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = c.createGain();
      g.gain.setValueAtTime(gain, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(f).connect(g).connect(dest);
      src.start(t, Math.random() * 0.5);
      src.stop(t + dur + 0.02);
    },
    kick(t, dest, v = 0.9) {
      const c = this.ctx;
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.frequency.setValueAtTime(150, t);
      osc.frequency.exponentialRampToValueAtTime(42, t + 0.13);
      g.gain.setValueAtTime(v, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      osc.connect(g).connect(dest);
      osc.start(t);
      osc.stop(t + 0.25);
    },

    // ------------------------------------------------------------ boucles musicales
    /** Change de musique (null : silence). La musique ne joue que si l'option 🎵 est activée. */
    loop(name, force) {
      this.wantLoop = name;
      if (!name) return this.stopScheduler();
      if (!force && this.trackName === name && this.timer) return;
      this.stopScheduler();
      if (!this.ctx || !this.prefs.music) return;
      this.track = TRACKS[name];
      this.trackName = name;
      this.step = 0;
      this.bar = 0;
      this.nextTime = this.ctx.currentTime + 0.08;
      this.timer = setInterval(() => this.schedule(), 25);
    },
    stopScheduler() {
      clearInterval(this.timer);
      this.timer = null;
      this.trackName = null;
    },
    setUrgent(on) {
      this.urgent = !!on;
    },
    schedule() {
      if (!this.ctx || this.ctx.state !== 'running') return;
      const tr = this.track;
      const speed = this.urgent && this.trackName === 'think' ? 1.12 : 1;
      const stepDur = 60 / (tr.bpm * speed) / 4;
      while (this.nextTime < this.ctx.currentTime + 0.12) {
        this.playStep(tr, this.step, this.nextTime, stepDur);
        this.nextTime += stepDur;
        this.step = (this.step + 1) % 16;
        if (this.step === 0) this.bar = (this.bar + 1) % tr.chords.length;
      }
    },
    playStep(tr, s, t, d) {
      const bus = this.musicBus;
      const ch = tr.chords[this.bar];
      const v = tr.vol;
      for (const [k, off] of tr.bass) if (k === s) this.tone('sawtooth', midi(ch.bass + off), t, d * 1.8, 0.32 * v, bus, { lp: 420 });
      for (const [k, i] of tr.arp) if (k === s) this.tone('triangle', midi(ch.notes[i]), t, d * 2.2, 0.16 * v, bus);
      if (tr.kick.includes(s)) this.kick(t, bus, 0.75 * v);
      if (tr.clap.includes(s)) {
        this.noise(t, 0.09, 0.32 * v, bus, 'bandpass', 1600, 0.9);
        this.noise(t + 0.012, 0.07, 0.22 * v, bus, 'bandpass', 1300, 0.9);
      }
      if (tr.hat.includes(s)) this.noise(t, 0.035, (s % 4 === 2 ? 0.16 : 0.08) * v, bus);
      if (this.urgent && this.trackName === 'think' && s % 4 === 0) this.tone('square', 1760, t, 0.05, 0.05, bus);
    },

    // ------------------------------------------------------------ effets
    play(name) {
      if (!this.prefs.sfx || !this.ctx || this.ctx.state !== 'running') return;
      const t = this.ctx.currentTime + 0.01;
      const b = this.sfxBus;
      switch (name) {
        case 'join':
          this.tone('sine', 660, t, 0.09, 0.35, b);
          this.tone('sine', 990, t + 0.07, 0.12, 0.3, b);
          break;
        case 'click':
          this.tone('triangle', 1200, t, 0.05, 0.25, b);
          break;
        case 'tick':
          this.tone('sine', 1850, t, 0.04, 0.3, b);
          this.tone('triangle', 920, t, 0.05, 0.12, b);
          break;
        case 'go':
          this.tone('sawtooth', 320, t, 0.4, 0.18, b, { to: 1280, slide: 0.35, lp: 3000 });
          this.noise(t + 0.3, 0.25, 0.2, b, 'highpass', 5000);
          break;
        case 'timeup':
          [110, 165, 220, 277].forEach((f, i) => this.tone('sine', f, t, 1.6, 0.22 / (i + 1), b, { attack: 0.01 }));
          this.noise(t, 0.4, 0.15, b, 'lowpass', 900);
          break;
        case 'correct':
          [72, 76, 79, 84].forEach((m, i) => this.tone('triangle', midi(m), t + i * 0.07, 0.32, 0.3, b));
          this.tone('sine', midi(96), t + 0.28, 0.4, 0.08, b);
          break;
        case 'wrong':
          this.tone('sawtooth', 233, t, 0.22, 0.22, b, { to: 196, lp: 1200 });
          this.tone('sawtooth', 185, t + 0.2, 0.45, 0.22, b, { to: 131, lp: 1000 });
          break;
        case 'reveal':
          this.kick(t, b, 0.8);
          [60, 64, 67, 72].forEach((m) => this.tone('sawtooth', midi(m), t, 0.5, 0.07, b, { lp: 2200 }));
          break;
        case 'pop':
          this.tone('sine', 520, t, 0.07, 0.2, b, { to: 940 });
          break;
        case 'drumroll': {
          const c = this.ctx;
          const src = c.createBufferSource();
          src.buffer = this.noiseBuf;
          src.loop = true;
          const f = c.createBiquadFilter();
          f.type = 'bandpass';
          f.frequency.value = 900;
          const g = c.createGain();
          g.gain.setValueAtTime(0.02, t);
          g.gain.exponentialRampToValueAtTime(0.4, t + 2.4);
          g.gain.exponentialRampToValueAtTime(0.0001, t + 2.6);
          const trem = c.createGain();
          const lfo = c.createOscillator();
          lfo.frequency.value = 18;
          const depth = c.createGain();
          depth.gain.value = 0.5;
          lfo.connect(depth).connect(trem.gain);
          trem.gain.value = 0.5;
          src.connect(f).connect(trem).connect(g).connect(b);
          src.start(t);
          src.stop(t + 2.7);
          lfo.start(t);
          lfo.stop(t + 2.7);
          this.noise(t + 2.55, 1.2, 0.35, b, 'highpass', 4000);
          this.kick(t + 2.55, b, 1);
          break;
        }
        case 'fanfare':
          [
            [0, [67, 72, 76], 0.16],
            [0.18, [67, 72, 76], 0.12],
            [0.32, [72, 76, 79], 0.9],
          ].forEach(([dt, ms, dur]) => ms.forEach((m) => this.tone('sawtooth', midi(m), t + dt, dur, 0.09, b, { lp: 2600, attack: 0.02 })));
          [84, 88, 91].forEach((m, i) => this.tone('triangle', midi(m), t + 0.5 + i * 0.08, 0.5, 0.08, b));
          break;
      }
    },
  };

  // ---------------------------------------------------------------- lecture à voix haute
  function voiceScore(v) {
    let s = /^fr[-_]fr/i.test(v.lang) ? 4 : 2;
    if (/natural|neural|online/i.test(v.name)) s += 12;
    if (/premium|enhanced|am[ée]lior/i.test(v.name)) s += 9;
    if (/google/i.test(v.name)) s += 7;
    if (!v.localService) s += 2;
    if (/compact|espeak/i.test(v.name)) s -= 8;
    if (/microsoft/i.test(v.name) && !/online|natural/i.test(v.name)) s -= 3;
    return s;
  }
  const Speech = {
    ok: 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined',
    voices: [],
    on: false,
    init() {
      if (!this.ok) return;
      const load = () => {
        this.voices = speechSynthesis
          .getVoices()
          .filter((v) => /^fr/i.test(v.lang))
          .sort((a, b) => voiceScore(b) - voiceScore(a));
      };
      load();
      if (speechSynthesis.addEventListener) speechSynthesis.addEventListener('voiceschanged', load);
    },
    /** iPhone : la voix doit être « débloquée » par un toucher. */
    unlock() {
      if (!this.ok || this.unlocked) return;
      this.unlocked = true;
      try {
        const u = new SpeechSynthesisUtterance(' ');
        u.volume = 0;
        speechSynthesis.speak(u);
      } catch {}
    },
    read(text) {
      if (!this.ok || !this.on || !text) return;
      try {
        const clean = String(text)
          .replace(/\p{Extended_Pictographic}/gu, '')
          .replace(/_{2,}/g, ' blanc ')
          .replace(/\s+/g, ' ')
          .trim();
        const u = new SpeechSynthesisUtterance(clean);
        const voice = this.voices[0];
        if (voice) {
          u.voice = voice;
          u.lang = voice.lang;
        } else u.lang = 'fr-FR';
        u.rate = voice && /natural|neural|online/i.test(voice.name) ? 1.03 : 1;
        speechSynthesis.cancel();
        speechSynthesis.speak(u);
      } catch {}
    },
    stop() {
      if (!this.ok) return;
      try {
        speechSynthesis.cancel();
      } catch {}
    },
  };
  Speech.init();

  const unlockAll = () => {
    Sound.unlock();
    Speech.unlock();
  };
  window.addEventListener('pointerdown', unlockAll, true);
  window.addEventListener('keydown', unlockAll, true);

  window.QuizSound = Sound;
  window.QuizSpeech = Speech;
})();
