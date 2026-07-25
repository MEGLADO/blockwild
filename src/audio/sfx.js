// audio/sfx.js — procedural WebAudio sounds, zero assets. Browser-only.
// The AudioContext is created/resumed on the first user gesture (main.js calls
// ensure() from the pointer-lock click). One shared noise buffer feeds all
// noise voices; every voice is a tiny oscillator/filtered-noise envelope.
// Volume 0-1 and a mute flag drive the master gain (pause-menu settings).

import { reportError } from '../core/errors.js';

export class SFX {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.volume = 0.5;
    this.muted = false;
    this._noiseBuf = null;
    this._wind = null;
    this._failed = false; // audio init failed once; don't retry every click
  }

  // Called from input handlers: a broken/blocked AudioContext must leave the
  // game playable (silent), so failures are reported and audio stays disabled
  // rather than throwing out of the click handler.
  ensure() {
    if (this._failed) return;
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) throw new Error('WebAudio unsupported');
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : this.volume;
        this.master.connect(this.ctx.destination);
        const len = this.ctx.sampleRate;
        this._noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const d = this._noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') {
        const p = this.ctx.resume();
        if (p && typeof p.catch === 'function') {
          p.catch((e) => console.warn('audio resume failed', e));
        }
      }
    } catch (e) {
      this._failed = true;
      this.ctx = null;
      reportError('audio', e, 'Sound is unavailable — playing without audio');
    }
  }

  setVolume(v) {
    this.volume = v;
    if (this.master && !this.muted) this.master.gain.value = v;
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : this.volume;
  }

  // Filtered noise burst. opts: {dur, freq, q, gain, type, slideTo}
  _noise({ dur, freq, q = 1, gain = 0.3, type = 'lowpass', slideTo = null }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuf;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    if (slideTo) f.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  // Oscillator blip. opts: {freq, dur, type, gain, slideTo}
  _blip({ freq, dur, type = 'square', gain = 0.15, slideTo = null }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  // --- game voices -------------------------------------------------------------
  // material: 'stone' | 'dirt' | 'grass' | 'sand' | 'wood' (interaction/main map)
  footstep(mat) {
    const f = { stone: 1400, dirt: 500, grass: 650, sand: 900, wood: 1100 }[mat] || 700;
    this._noise({ dur: 0.07, freq: f, gain: 0.08 });
  }

  breakBlock(mat) {
    const f = { stone: 900, dirt: 400, grass: 550, sand: 750, wood: 650 }[mat] || 600;
    this._noise({ dur: 0.16, freq: f, gain: 0.35 });
    this._blip({ freq: f * 0.5, dur: 0.12, type: 'triangle', gain: 0.12, slideTo: f * 0.2 });
  }

  place() { this._noise({ dur: 0.06, freq: 1200, gain: 0.2 }); }

  toolBreak() {
    this._noise({ dur: 0.05, freq: 2400, type: 'highpass', gain: 0.25 });
    this._blip({ freq: 700, dur: 0.1, type: 'square', gain: 0.1, slideTo: 200 });
  }

  hurt() { this._blip({ freq: 160, dur: 0.18, type: 'square', gain: 0.25, slideTo: 90 }); }

  eat() {
    for (let i = 0; i < 3; i++) {
      setTimeout(() => this._noise({ dur: 0.07, freq: 800, gain: 0.2 }), i * 110);
    }
  }

  levelup() {
    [440, 554, 659, 880].forEach((f, i) => {
      setTimeout(() => this._blip({ freq: f, dur: 0.12, type: 'sine', gain: 0.18 }), i * 90);
    });
  }

  explosion() {
    this._noise({ dur: 0.8, freq: 300, gain: 0.6, slideTo: 40 });
    this._blip({ freq: 60, dur: 0.6, type: 'sine', gain: 0.4, slideTo: 30 });
  }

  splash() { this._noise({ dur: 0.25, freq: 900, gain: 0.3, slideTo: 300 }); }

  mobHurt() { this._blip({ freq: 320, dur: 0.09, type: 'square', gain: 0.12, slideTo: 200 }); }

  arrow() { this._noise({ dur: 0.09, freq: 2200, type: 'bandpass', q: 3, gain: 0.12 }); }

  death() {
    [330, 262, 196, 131].forEach((f, i) => {
      setTimeout(() => this._blip({ freq: f, dur: 0.3, type: 'triangle', gain: 0.2 }), i * 180);
    });
  }

  // Very quiet looped wind; call once after ensure().
  startAmbient() {
    if (!this.ctx || this._wind) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuf;
    src.loop = true;
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 320;
    const g = this.ctx.createGain();
    g.gain.value = 0.035;
    src.connect(f).connect(g).connect(this.master);
    src.start();
    this._wind = src;
  }
}
