/**
 * Quiz Éclair — audio en direct par le relais Cloudflare (une seule connexion par téléphone).
 * L'animateur parle à tout le monde ; les joueurs peuvent parler si l'animateur ouvre leurs micros
 * (ils se coupent automatiquement pendant les questions).
 *   const v = QuizVoice.create({ call(op, data), announce(on, track), toast(text, kind), onChange() })
 *   v.toggle() · v.sync({ idJoueur: piste }) · v.setGate(id => audible ?) · v.setSending(bool) · v.shutdown()
 */
(function () {
  'use strict';
  const ICE = [{ urls: ['stun:stun.cloudflare.com:3478'] }, { urls: ['stun:stun.l.google.com:19302'] }];

  function gatherDone(pc, ms = 2500) {
    if (pc.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise((resolve) => {
      let t = null;
      const done = () => {
        clearTimeout(t);
        pc.removeEventListener('icegatheringstatechange', onState);
        pc.removeEventListener('icecandidate', onCand);
        resolve();
      };
      const onState = () => pc.iceGatheringState === 'complete' && done();
      const onCand = (e) => {
        if (!e.candidate) return done();
        if (/ typ (srflx|relay)/.test(e.candidate.candidate || '')) {
          clearTimeout(t);
          t = setTimeout(done, 300);
        }
      };
      pc.addEventListener('icegatheringstatechange', onState);
      pc.addEventListener('icecandidate', onCand);
      t = setTimeout(done, ms);
    });
  }
  function waitConnected(pc, ms) {
    if (pc.connectionState === 'connected') return Promise.resolve(true);
    return new Promise((resolve) => {
      const t = setTimeout(() => resolve(false), ms);
      pc.addEventListener('connectionstatechange', function on() {
        if (pc.connectionState !== 'connected') return;
        clearTimeout(t);
        pc.removeEventListener('connectionstatechange', on);
        resolve(true);
      });
    });
  }
  function rms(an) {
    const buf = new Uint8Array(an.fftSize);
    an.getByteTimeDomainData(buf);
    let s = 0;
    for (const v of buf) {
      const x = (v - 128) / 128;
      s += x * x;
    }
    return Math.sqrt(s / buf.length);
  }

  function create(o) {
    let actx = null;
    const ctx = () => {
      try {
        actx = actx || new (window.AudioContext || window.webkitAudioContext)();
        if (actx.state === 'suspended') actx.resume();
      } catch {}
      return actx;
    };
    const v = {
      micOn: false,
      busy: false,
      stream: null,
      localAn: null,
      s: null,
      retryAt: 0,
      failures: 0,
      sending: true,
      gate: () => true,
      unlockArmed: false,

      track() {
        return this.stream ? this.stream.getAudioTracks()[0] || null : null;
      },
      /** Allume / coupe mon micro. */
      async toggle() {
        if (this.busy) return;
        if (this.micOn) {
          this.stopMic();
          this.unpublish();
          await o.announce(false).catch(() => {});
          o.onChange();
          return;
        }
        if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          return o.toast('Le micro a besoin d’une connexion sécurisée (https) : utilisez onefoo.vercel.app.', 'bad');
        }
        this.busy = true;
        o.onChange();
        try {
          this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
        } catch {
          this.busy = false;
          o.onChange();
          return o.toast('Micro refusé : autorisez le micro pour ce site dans les réglages du navigateur.', 'bad');
        }
        this.micOn = true;
        const c = ctx();
        if (c) {
          this.localAn = c.createAnalyser();
          this.localAn.fftSize = 512;
          c.createMediaStreamSource(this.stream).connect(this.localAn);
        }
        this.applySending();
        this.publish();
        this.busy = false;
        o.onChange();
      },
      stopMic() {
        this.micOn = false;
        if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
        this.stream = null;
        this.localAn = null;
      },
      /** Pendant une question, les micros des joueurs se coupent (piste désactivée, sans renégocier). */
      setSending(on) {
        this.sending = !!on;
        this.applySending();
      },
      applySending() {
        const t = this.track();
        if (t) t.enabled = this.sending;
      },
      setGate(fn) {
        this.gate = fn;
        if (this.s) for (const [pid, r] of this.s.remotes) if (r.audio) r.audio.muted = !fn(pid);
      },

      // ------------------------------------------------------------ connexion au relais
      queue(s, fn) {
        s.queue = s.queue
          .then(() => (this.s === s ? fn() : null))
          .catch((err) => {
            console.warn('[voix]', err && err.message);
            this.fail(s);
          });
        return s.queue;
      },
      start() {
        const pc = new RTCPeerConnection({ iceServers: ICE, bundlePolicy: 'max-bundle' });
        const s = { pc, queue: Promise.resolve(), ready: false, pub: null, publishing: false, announced: 0, remotes: new Map(), mids: new Map(), pending: new Set(), retryAt: new Map(), disc: null };
        this.s = s;
        pc.ontrack = (e) => {
          const pid = s.mids.get(e.transceiver && e.transceiver.mid);
          const r = pid && s.remotes.get(pid);
          if (r) this.attach(pid, r, new MediaStream([e.track]));
        };
        pc.onconnectionstatechange = () => {
          if (this.s !== s) return;
          clearTimeout(s.disc);
          if (pc.connectionState === 'connected') this.failures = 0;
          if (pc.connectionState === 'failed') this.fail(s);
          if (pc.connectionState === 'disconnected') s.disc = setTimeout(() => pc.connectionState === 'disconnected' && this.fail(s), 8000);
        };
        this.queue(s, async () => {
          await this.call('session');
          s.ready = true;
        });
      },
      call(op, data = {}) {
        return o.call(op, data).then((r) => {
          if (!r || !r.ok) throw new Error((r && r.error) || 'relais audio');
          return r;
        });
      },
      fail(s) {
        if (this.s !== s) return;
        this.teardown();
        this.retryAt = Date.now() + 3000;
        this.failures++;
        if (this.failures === 2) o.toast('🎙️ Liaison audio perdue, reconnexion…', 'bad');
      },
      teardown() {
        const s = this.s;
        if (!s) return;
        this.s = null;
        clearTimeout(s.disc);
        for (const [, r] of s.remotes) if (r.audio) r.audio.remove();
        try {
          s.pc.close();
        } catch {}
      },
      publish() {
        if (!this.s) {
          if (Date.now() < this.retryAt) return;
          this.start();
        }
        const s = this.s;
        if (s.publishing || s.pub) return;
        s.publishing = true;
        this.queue(s, async () => {
          const track = this.track();
          if (!s.ready || !track || !this.micOn) return;
          const name = 'q' + Math.random().toString(36).slice(2, 12);
          const tr = s.pc.addTransceiver(track, { direction: 'sendonly' });
          await s.pc.setLocalDescription(await s.pc.createOffer());
          await gatherDone(s.pc);
          const r = await this.call('push', { sdp: s.pc.localDescription.sdp, mid: tr.mid, track: name });
          await s.pc.setRemoteDescription({ type: 'answer', sdp: r.sdp });
          s.pub = { tr, name };
          await waitConnected(s.pc, 8000);
          if (this.s === s && this.micOn) {
            s.announced = Date.now();
            const a = await o.announce(true, name);
            if (a && !a.ok) {
              o.toast(a.error || 'Micro refusé.', 'bad');
              this.stopMic();
              this.unpublish();
              o.onChange();
            }
          }
        }).finally(() => (s.publishing = false));
      },
      unpublish() {
        const s = this.s;
        if (!s) return;
        this.queue(s, async () => {
          const pub = s.pub;
          s.pub = null;
          if (!pub) return;
          await pub.tr.sender.replaceTrack(null).catch(() => {});
          await this.call('close', { mids: [pub.tr.mid] }).catch(() => {});
        });
      },
      /** À chaque état reçu : on écoute les micros allumés des autres (et on republie le mien si besoin). */
      sync(mics, me) {
        const want = new Map(Object.entries(mics || {}).filter(([pid]) => pid !== me));
        if (!want.size && !this.micOn) {
          if (this.s && !this.s.pub) this.teardown();
          return this.meter(false);
        }
        if (!this.s) {
          if (Date.now() < this.retryAt) return;
          this.start();
        }
        const s = this.s;
        if (this.micOn && !s.pub && !s.publishing) this.publish();
        if (this.micOn && s.pub && mics[me] !== s.pub.name && Date.now() - s.announced > 5000) {
          s.announced = Date.now();
          o.announce(true, s.pub.name).catch(() => {});
        }
        for (const [pid, r] of [...s.remotes]) if (want.get(pid) !== r.key) this.unpull(pid);
        const now = Date.now();
        for (const [pid] of want) if (!s.remotes.has(pid) && !s.pending.has(pid) && now >= (s.retryAt.get(pid) || 0)) this.pull(pid);
        this.meter(true);
      },
      pull(pid) {
        const s = this.s;
        s.pending.add(pid);
        this.queue(s, async () => {
          if (!s.ready) return;
          let r;
          try {
            r = await this.call('pull', { from: pid });
          } catch {
            s.retryAt.set(pid, Date.now() + 6000);
            return;
          }
          s.mids.set(r.mid, pid);
          s.remotes.set(pid, { key: r.track, mid: r.mid, audio: null, an: null });
          if (r.sdp && r.type === 'offer') {
            await s.pc.setRemoteDescription({ type: 'offer', sdp: r.sdp });
            await s.pc.setLocalDescription(await s.pc.createAnswer());
            await gatherDone(s.pc);
            await this.call('answer', { sdp: s.pc.localDescription.sdp });
          }
        }).finally(() => s.pending.delete(pid));
      },
      unpull(pid) {
        const s = this.s;
        const r = s.remotes.get(pid);
        if (!r) return;
        s.remotes.delete(pid);
        s.mids.delete(r.mid);
        if (r.audio) r.audio.remove();
        this.queue(s, async () => {
          if (s.ready) await this.call('close', { mids: [r.mid] }).catch(() => {});
        });
      },
      attach(pid, r, stream) {
        if (!r.audio) {
          r.audio = document.createElement('audio');
          r.audio.autoplay = true;
          r.audio.setAttribute('playsinline', '');
          document.body.append(r.audio);
        }
        r.audio.srcObject = stream;
        r.audio.muted = !this.gate(pid);
        r.audio.play().catch(() => this.unlockLater());
        const c = ctx();
        if (c && !r.an) {
          try {
            r.an = c.createAnalyser();
            r.an.fftSize = 512;
            c.createMediaStreamSource(stream).connect(r.an);
          } catch {
            r.an = null;
          }
        }
      },
      unlockLater() {
        if (this.unlockArmed) return;
        this.unlockArmed = true;
        o.toast('Touchez l’écran pour entendre l’animateur');
        const unlock = () => {
          this.unlockArmed = false;
          window.removeEventListener('pointerdown', unlock, true);
          if (this.s) for (const [, r] of this.s.remotes) if (r.audio && r.audio.paused) r.audio.play().catch(() => {});
        };
        window.addEventListener('pointerdown', unlock, true);
      },
      /** Qui parle en ce moment (pour allumer les pastilles) : appelé ~6 fois par seconde. */
      talking() {
        const out = new Set();
        if (this.s) for (const [pid, r] of this.s.remotes) if (r.an && rms(r.an) > 0.035 && this.gate(pid)) out.add(pid);
        if (this.localAn && this.sending && rms(this.localAn) > 0.035) out.add('me');
        return out;
      },
      meter(on) {
        if (on && !this.meterTimer) this.meterTimer = setInterval(() => o.onTalk && o.onTalk(this.talking()), 170);
        if (!on && this.meterTimer && !this.micOn) {
          clearInterval(this.meterTimer);
          this.meterTimer = null;
        }
      },
      shutdown() {
        if (this.micOn) {
          this.stopMic();
          o.announce(false).catch(() => {});
        }
        this.teardown();
        clearInterval(this.meterTimer);
        this.meterTimer = null;
      },
    };
    return v;
  }

  window.QuizVoice = { create };
})();
