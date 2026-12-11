// Live Web Audio instruments. Every note builds a short-lived voice (a few
// oscillators, a filter and a gain) that is scheduled to stop by itself, so
// nothing needs to be tracked or freed while the beat plays.
import { midiToFreq } from '../theory.js';

const curves = new Map();

// tanh soft clip, normalised so the ends of the curve land on -1 and 1
export function driveCurve(amount) {
  const key = Math.round(amount * 20);
  if (!curves.has(key)) {
    const n = 1024;
    const curve = new Float32Array(n);
    const norm = Math.tanh(key / 20);
    for (let i = 0; i < n; i++) curve[i] = Math.tanh(((i / (n - 1)) * 2 - 1) * (key / 20)) / norm;
    curves.set(key, curve);
  }
  return curves.get(key);
}

const noiseBuffers = new WeakMap();
function noise(ctx) {
  let buf = noiseBuffers.get(ctx);
  if (!buf) {
    const n = Math.round(ctx.sampleRate * 0.1);
    buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let s = 88675123;
    for (let i = 0; i < n; i++) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      d[i] = (s >>> 0) / 2147483648 - 1;
    }
    noiseBuffers.set(ctx, buf);
  }
  return buf;
}

const tone = (ctx, type, freq, t, end, detune = 0) => {
  const o = ctx.createOscillator();
  o.start(t);
  o.stop(end);
  o.type = type;
  o.frequency.value = freq;
  if (detune) o.detune.value = detune;
  return o;
};

const filt = (ctx, type, freq, q) => {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
};

// Schedule an ADSR on a gain AudioParam.
function envelope(p, t, dur, e) {
  const a = e.a;
  const r = e.r;
  p.setValueAtTime(0, t);
  p.linearRampToValueAtTime(e.peak, t + a);
  p.setTargetAtTime(e.peak * Math.max(e.s, 0.0005), t + a, e.d / 3);
  p.setTargetAtTime(0, t + Math.max(dur, a), Math.max(0.004, r / 4));
}

// How long a voice needs before it is silent and can be stopped.
const voiceEnd = (t, dur, a, r) => t + Math.max(dur, a) + r * 1.3 + 0.03;

// A short filtered noise burst: attacks, clicks, mallets.
function burst(ctx, out, t, freq, q, decay, peak) {
  const end = t + decay * 5 + 0.01;
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx);
  src.start(t);
  src.stop(end);
  const f = filt(ctx, 'bandpass', freq, q);
  const g = ctx.createGain();
  envelope(g.gain, t, 0.001, { a: 0.0005, d: decay, s: 0, r: decay, peak });
  src.connect(f);
  f.connect(g);
  g.connect(out);
}

const VOICES = {
  // Picked string / synth pluck: filter sweep plus a decaying envelope.
  pluck(ctx, out, t, fr, dur, vel, s) {
    const r = s.release ?? 0.08;
    const end = voiceEnd(t, dur, 0.003, r);
    const g = ctx.createGain();
    const f = filt(ctx, 'lowpass', s.cutoff, s.res);
    f.frequency.setValueAtTime(Math.min(16000, s.cutoff * s.envAmt), t);
    f.frequency.setTargetAtTime(s.cutoff, t, s.decay / 3);
    tone(ctx, s.wave, fr, t, end, -6).connect(f);
    tone(ctx, s.wave, fr, t, end, 7).connect(f);
    f.connect(g);
    g.connect(out);
    envelope(g.gain, t, dur, { a: 0.003, d: s.decay, s: s.sustain, r, peak: 0.3 * vel });
  },

  // Two-operator FM bell.
  bell(ctx, out, t, fr, dur, vel, s) {
    const r = 0.25;
    const end = voiceEnd(t, dur, 0.002, r);
    const car = tone(ctx, 'sine', fr, t, end);
    const mod = tone(ctx, 'sine', fr * s.ratio, t, end);
    const mg = ctx.createGain();
    mg.gain.setValueAtTime(fr * s.index * (0.5 + 0.5 * vel), t);
    mg.gain.setTargetAtTime(fr * s.index * 0.01, t, s.decay / 4);
    mod.connect(mg);
    mg.connect(car.frequency);
    const g = ctx.createGain();
    car.connect(g);
    g.connect(out);
    envelope(g.gain, t, dur, { a: 0.002, d: s.decay, s: 0, r, peak: 0.22 * vel });
  },

  // FM electric piano: a rounded body plus a brief high "tine".
  epiano(ctx, out, t, fr, dur, vel, s) {
    const r = 0.18;
    const end = voiceEnd(t, dur, 0.003, r);
    const car = tone(ctx, 'sine', fr, t, end);
    const body = tone(ctx, 'sine', fr, t, end);
    const bg = ctx.createGain();
    bg.gain.setValueAtTime(fr * s.index * (0.6 + 0.6 * vel), t);
    bg.gain.setTargetAtTime(fr * s.index * 0.02, t, 0.25);
    body.connect(bg);
    bg.connect(car.frequency);
    const tine = tone(ctx, 'sine', fr * 14, t, end);
    const tg = ctx.createGain();
    tg.gain.setValueAtTime(fr * 1.5 * s.tine, t);
    tg.gain.setTargetAtTime(0.001, t, 0.04);
    tine.connect(tg);
    tg.connect(car.frequency);
    const g = ctx.createGain();
    car.connect(g);
    g.connect(out);
    envelope(g.gain, t, dur, { a: 0.003, d: s.decay, s: 0.12, r, peak: 0.16 * vel });
  },

  // Detuned saws through a lowpass: soft synth keys.
  keys(ctx, out, t, fr, dur, vel, s) {
    const end = voiceEnd(t, dur, s.attack, s.release);
    const f = filt(ctx, 'lowpass', s.cutoff * Math.pow(fr / 261, 0.4), 0.8);
    const g = ctx.createGain();
    tone(ctx, 'sawtooth', fr, t, end, -s.detune).connect(f);
    tone(ctx, 'sawtooth', fr, t, end, s.detune).connect(f);
    if (s.sub > 0) {
      const sg = ctx.createGain();
      sg.gain.value = s.sub;
      tone(ctx, 'sine', fr / 2, t, end).connect(sg);
      sg.connect(f);
    }
    f.connect(g);
    g.connect(out);
    envelope(g.gain, t, dur, { a: s.attack, d: 0.3, s: 0.6, r: s.release, peak: 0.13 * vel });
  },

  // Wide, slow saw pad with a gently breathing filter.
  pad(ctx, out, t, fr, dur, vel, s) {
    const end = voiceEnd(t, dur, s.attack, s.release);
    const f = filt(ctx, 'lowpass', s.cutoff, 1);
    const lfo = tone(ctx, 'sine', 0.13, t, end);
    const depth = ctx.createGain();
    depth.gain.value = s.cutoff * 0.25;
    lfo.connect(depth);
    depth.connect(f.frequency);
    const g = ctx.createGain();
    for (const c of [-s.detune, 0, s.detune]) tone(ctx, 'sawtooth', fr, t, end, c).connect(f);
    f.connect(g);
    g.connect(out);
    envelope(g.gain, t, dur, { a: s.attack, d: 1, s: 0.85, r: s.release, peak: 0.11 * vel });
  },

  // House / garage chord stab: bright filter hit that closes quickly.
  stab(ctx, out, t, fr, dur, vel, s) {
    const r = 0.07;
    const end = voiceEnd(t, dur, 0.003, r);
    const f = filt(ctx, 'lowpass', s.cutoff, 2.5);
    f.frequency.setValueAtTime(Math.min(16000, s.cutoff * s.envAmt), t);
    f.frequency.setTargetAtTime(s.cutoff, t, s.decay / 3);
    const g = ctx.createGain();
    for (const c of [-s.detune, 0, s.detune]) tone(ctx, 'sawtooth', fr, t, end, c).connect(f);
    f.connect(g);
    g.connect(out);
    envelope(g.gain, t, dur, { a: 0.003, d: s.decay, s: 0.2, r, peak: 0.14 * vel });
  },

  // Five stacked saws for arpeggios.
  super(ctx, out, t, fr, dur, vel, s) {
    const r = 0.1;
    const end = voiceEnd(t, dur, 0.005, r);
    const f = filt(ctx, 'lowpass', s.cutoff, 1);
    const g = ctx.createGain();
    for (let k = -2; k <= 2; k++) tone(ctx, 'sawtooth', fr, t, end, k * (s.spread / 2)).connect(f);
    f.connect(g);
    g.connect(out);
    envelope(g.gain, t, dur, { a: 0.005, d: 0.25, s: s.sustain, r, peak: 0.07 * vel });
  },

  // Drawbar-ish additive organ with a key click.
  organ(ctx, out, t, fr, dur, vel, s) {
    const r = 0.05;
    const end = voiceEnd(t, dur, 0.004, r);
    const f = filt(ctx, 'lowpass', 6000, 0.7);
    const g = ctx.createGain();
    const lfo = tone(ctx, 'sine', 5.5, t, end);
    const depth = ctx.createGain();
    depth.gain.value = 6 * s.vibrato;
    lfo.connect(depth);
    const partials = [[1, 1], [2, 0.8], [3, 0.5], [4, 0.3]];
    if (s.sub) partials.push([0.5, 0.9]);
    for (const [ratio, amp] of partials) {
      const o = tone(ctx, 'sine', fr * ratio, t, end);
      depth.connect(o.detune);
      const pg = ctx.createGain();
      pg.gain.value = amp;
      o.connect(pg);
      pg.connect(f);
    }
    f.connect(g);
    g.connect(out);
    envelope(g.gain, t, dur, { a: 0.004, d: 0.05, s: 0.95, r, peak: 0.11 * vel });
    if (s.click > 0) burst(ctx, out, t, 1800, 0.8, 0.008, 0.5 * s.click * vel);
  },

  // Struck bar: three partials that die at different rates.
  marimba(ctx, out, t, fr, dur, vel, s) {
    const r = 0.06;
    const end = voiceEnd(t, dur, 0.002, r + s.decay);
    const g = ctx.createGain();
    g.connect(out);
    const partials = [
      [1, 1, 1],
      [4, 0.2 + 0.3 * s.hard, 0.35],
      [9.2, 0.1, 0.15],
    ];
    for (const [ratio, amp, rate] of partials) {
      const o = tone(ctx, 'sine', fr * ratio, t, end);
      const pg = ctx.createGain();
      pg.gain.setValueAtTime(0, t);
      pg.gain.linearRampToValueAtTime(0.3 * amp * vel, t + 0.002);
      pg.gain.setTargetAtTime(0, t + 0.002, (s.decay * rate) / 3);
      o.connect(pg);
      pg.connect(g);
    }
    // the bar rings for its decay, or for as long as the key is held if that is longer
    envelope(g.gain, t, Math.max(dur, s.decay * 1.2), { a: 0.002, d: 0.1, s: 1, r, peak: 1 });
    if (s.hard > 0) burst(ctx, out, t, 2500, 1, 0.003, 0.25 * s.hard * vel);
  },

  // Amapiano log drum: a sine that bends into pitch, with a knock.
  log(ctx, out, t, fr, dur, vel, s) {
    const r = 0.03;
    const end = voiceEnd(t, dur, 0.002, r + s.decay);
    const o = tone(ctx, 'sine', fr * s.bend, t, end);
    o.frequency.setValueAtTime(fr * s.bend, t);
    o.frequency.exponentialRampToValueAtTime(fr, t + s.bendTime);
    const shaper = ctx.createWaveShaper();
    shaper.curve = driveCurve(s.drive);
    const g = ctx.createGain();
    o.connect(shaper);
    shaper.connect(g);
    g.connect(out);
    envelope(g.gain, t, dur, { a: 0.002, d: s.decay, s: 0, r, peak: 0.85 * vel });
    burst(ctx, out, t, 3000, 1.2, 0.003, 0.5 * vel);
  },

  // Drum & bass reese: two saws beating against each other, lowpassed.
  reese(ctx, out, t, fr, dur, vel, s) {
    const r = 0.12;
    const end = voiceEnd(t, dur, 0.015, r);
    const f = filt(ctx, 'lowpass', s.cutoff, 2.5);
    const lfo = tone(ctx, 'sine', s.lfo, t, end);
    const depth = ctx.createGain();
    depth.gain.value = s.lfoDepth;
    lfo.connect(depth);
    depth.connect(f.frequency);
    const shaper = ctx.createWaveShaper();
    shaper.curve = driveCurve(2);
    const g = ctx.createGain();
    tone(ctx, 'sawtooth', fr, t, end, -s.detune).connect(f);
    tone(ctx, 'sawtooth', fr, t, end, s.detune).connect(f);
    tone(ctx, 'sine', fr / 2, t, end).connect(f);
    f.connect(shaper);
    shaper.connect(g);
    g.connect(out);
    envelope(g.gain, t, dur, { a: 0.015, d: 0.25, s: 0.85, r, peak: 0.2 * vel });
  },
};

// Karplus-Strong string. Buffers are rendered once per pitch and reused.
class Strings {
  constructor(ctx, out, spec) {
    this.ctx = ctx;
    this.out = out;
    this.spec = spec;
    this.cache = new Map();
  }

  buffer(midi) {
    let buf = this.cache.get(midi);
    if (buf) return buf;
    const sr = this.ctx.sampleRate;
    const s = this.spec;
    const period = Math.max(2, Math.round(sr / midiToFreq(midi)));
    const n = Math.ceil(2 * sr);
    const out = new Float32Array(n);
    const ring = new Float32Array(period);
    let seed = midi * 7919 + 13;
    const rnd = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) / 2147483648 - 1;
    };
    // excitation: noise smoothed according to how bright the string should be
    let lp = 0;
    const soft = 0.18 + (1 - s.bright) * 0.7;
    for (let i = 0; i < period; i++) {
      lp += soft * (rnd() - lp);
      ring[i] = lp;
    }
    // pluck position: comb the excitation against a shifted copy of itself
    const exc = ring.slice();
    const shift = Math.max(1, Math.floor(period * 0.12));
    for (let i = 0; i < period; i++) ring[i] = exc[i] - 0.5 * exc[(i + shift) % period];
    for (let i = 0; i < n; i++) {
      const j = i % period;
      const cur = ring[j];
      ring[j] = s.damp * 0.5 * (cur + ring[(j + 1) % period]);
      out[i] = cur;
    }
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
    if (peak > 0) for (let i = 0; i < n; i++) out[i] *= 0.8 / peak;
    buf = this.ctx.createBuffer(1, n, sr);
    buf.copyToChannel(out, 0);
    this.cache.set(midi, buf);
    return buf;
  }

  note(t, midi, dur, vel) {
    const ctx = this.ctx;
    const s = this.spec;
    const end = voiceEnd(t, dur, 0.002, 0.08);
    const src = ctx.createBufferSource();
    src.buffer = this.buffer(midi);
    const f = filt(ctx, 'lowpass', 1200 + s.bright * 8000, 0.5);
    const g = ctx.createGain();
    src.connect(f);
    f.connect(g);
    g.connect(this.out);
    envelope(g.gain, t, Math.min(dur, s.decay * 1.5), { a: 0.002, d: s.decay, s: 0.35, r: 0.08, peak: 0.6 * vel });
    src.start(t);
    src.stop(end);
  }

  allOff() {}
}

// 808 sub bass: one oscillator held for the whole beat, gliding between notes.
class Sub {
  constructor(ctx, out, s) {
    this.s = s;
    this.osc = ctx.createOscillator();
    this.osc.type = s.wave === 'triangle' ? 'triangle' : 'sine';
    this.osc.frequency.value = 55;
    const shaper = ctx.createWaveShaper();
    shaper.curve = driveCurve(s.drive);
    shaper.oversample = '2x';
    this.amp = ctx.createGain();
    this.amp.gain.value = 0;
    this.osc.connect(shaper);
    shaper.connect(this.amp);
    this.amp.connect(out);
    this.osc.start();
    this.lastFreq = 0;
  }

  note(t, midi, dur, vel, slide) {
    const f = midiToFreq(midi);
    const p = this.osc.frequency;
    if (slide && this.lastFreq) {
      p.setValueAtTime(this.lastFreq, t);
      p.exponentialRampToValueAtTime(f, t + this.s.glide);
    } else {
      p.cancelScheduledValues(t);
      p.setValueAtTime(f, t);
    }
    this.lastFreq = f;
    const g = this.amp.gain;
    g.setTargetAtTime(0.95 * (0.6 + 0.4 * vel), t, 0.006);
    g.setTargetAtTime(0, t + Math.max(0.05, dur), this.s.release / 4);
  }

  allOff(t) {
    this.amp.gain.cancelScheduledValues(t);
    this.amp.gain.setTargetAtTime(0, t, 0.01);
    this.osc.stop(t + 0.15);
  }
}

// Mono acid bass: resonant filter swept by an envelope on every note.
class Acid {
  constructor(ctx, out, s) {
    this.s = s;
    this.osc = ctx.createOscillator();
    this.osc.type = s.wave;
    this.osc.frequency.value = 55;
    this.filter = filt(ctx, 'lowpass', s.cutoff, s.res);
    const shaper = ctx.createWaveShaper();
    shaper.curve = driveCurve(1.8);
    this.amp = ctx.createGain();
    this.amp.gain.value = 0;
    this.osc.connect(this.filter);
    this.filter.connect(shaper);
    shaper.connect(this.amp);
    this.amp.connect(out);
    this.osc.start();
    this.lastFreq = 0;
  }

  note(t, midi, dur, vel, slide) {
    const f = midiToFreq(midi);
    const p = this.osc.frequency;
    if (slide && this.lastFreq) {
      p.setValueAtTime(this.lastFreq, t);
      p.exponentialRampToValueAtTime(f, t + 0.05);
    } else {
      p.cancelScheduledValues(t);
      p.setValueAtTime(f, t);
    }
    this.lastFreq = f;
    const c = this.filter.frequency;
    c.cancelScheduledValues(t);
    c.setValueAtTime(Math.min(16000, this.s.cutoff * this.s.envMod * (0.6 + 0.6 * vel)), t);
    c.setTargetAtTime(this.s.cutoff, t, this.s.decay / 3);
    const g = this.amp.gain;
    g.setTargetAtTime(0.4 * (0.7 + 0.3 * vel), t, 0.003);
    g.setTargetAtTime(0, t + Math.max(0.03, dur), 0.012);
  }

  allOff(t) {
    this.amp.gain.cancelScheduledValues(t);
    this.amp.gain.setTargetAtTime(0, t, 0.01);
    this.osc.stop(t + 0.1);
  }
}

// `note(t, midi, dur, vel, slide)` schedules one note into `out`.
export function createSynth(ctx, out, spec) {
  if (spec.type === 'sub') return new Sub(ctx, out, spec);
  if (spec.type === 'acid') return new Acid(ctx, out, spec);
  if (spec.type === 'string') return new Strings(ctx, out, spec);
  const make = VOICES[spec.type] || VOICES.keys;
  return {
    note(t, midi, dur, vel) {
      make(ctx, out, t, midiToFreq(midi), Math.max(0.02, dur), Math.min(1, vel), spec);
    },
    allOff() {},
  };
}
