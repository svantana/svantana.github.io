// One-shot drum synthesis into plain Float32Arrays. A whole kit is a few short
// JS loops done once per beat, so playing it back is just BufferSources.
import { rng, hashN } from '../rng.js';

const TAU = Math.PI * 2;

// Base MIDI note of pitched drums; notes are tuned relative to it by playbackRate.
export const DRUM_BASE = { tom: 52, conga: 52 };

// RBJ biquad, applied in place (transposed direct form II).
export function biquad(x, type, f, q, sr) {
  f = Math.min(f, sr * 0.45);
  const w = (TAU * f) / sr;
  const cs = Math.cos(w);
  const al = Math.sin(w) / (2 * q);
  const a0 = 1 + al;
  const a1 = -2 * cs;
  const a2 = 1 - al;
  let b0;
  let b1;
  let b2;
  if (type === 'lp') {
    b0 = (1 - cs) / 2;
    b1 = 1 - cs;
    b2 = b0;
  } else if (type === 'hp') {
    b0 = (1 + cs) / 2;
    b1 = -(1 + cs);
    b2 = b0;
  } else {
    // bandpass with constant skirt gain: peak gain equals q
    b0 = al;
    b1 = 0;
    b2 = -al;
  }
  const n0 = b0 / a0;
  const n1 = b1 / a0;
  const n2 = b2 / a0;
  const m1 = a1 / a0;
  const m2 = a2 / a0;
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = n0 * v + z1;
    z1 = n1 * v - m1 * y + z2;
    z2 = n2 * v - m2 * y;
    x[i] = y;
  }
  return x;
}

// Fast deterministic noise in [-1, 1).
function noiseGen(seed) {
  let s = seed | 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 2147483648 - 1;
  };
}

const white = (n, rnd) => {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = rnd();
  return x;
};

function normalize(x, peak) {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  if (m > 0) {
    const g = peak / m;
    for (let i = 0; i < x.length; i++) x[i] *= g;
  }
  return x;
}

function fadeTail(x, sr, ms) {
  const n = Math.min(x.length, Math.round((sr * ms) / 1000));
  for (let i = 0; i < n; i++) x[x.length - 1 - i] *= i / n;
  return x;
}

const sat = (x, drive) => Math.tanh(x * drive) / Math.tanh(drive);
const pick = (R, range) => R.range(range[0], range[1]);
const seedOf = (R) => R.int(1, 2 ** 31 - 1);

// How many time constants to render before the closing fade. Short hits get
// ~6.5 (-56 dB); long tails stop at ~4.6 (-40 dB), which is plenty in a mix
// and keeps buffers small on phones.
const settle = (tau) => (tau > 0.2 ? 4.6 : 6.5);

const FLAVOUR = {
  kick: {
    knock: { f0: [150, 190], f1: [44, 52], pd: [0.022, 0.035], dec: [0.13, 0.2], click: [0.5, 0.9], drive: [2, 3.5], noise: 0.12 },
    punch: { f0: [170, 230], f1: [50, 58], pd: [0.02, 0.03], dec: [0.09, 0.14], click: [0.9, 1.4], drive: [1.5, 2.5], noise: 0.45 },
    deep: { f0: [105, 135], f1: [40, 46], pd: [0.04, 0.07], dec: [0.3, 0.45], click: [0.15, 0.35], drive: [1.2, 1.8], noise: 0.05 },
    soft: { f0: [95, 120], f1: [46, 54], pd: [0.02, 0.035], dec: [0.14, 0.22], click: [0.05, 0.15], drive: [1.1, 1.5], noise: 0.04, lp: 1500 },
  },
  snare: {
    trap: { tone: [175, 200], tdec: [0.045, 0.07], ndec: [0.1, 0.16], bp: [1700, 2600], hp: [500, 800], body: 0.5, snap: 0.9, drive: [1.4, 2] },
    fat: { tone: [165, 190], tdec: [0.07, 0.1], ndec: [0.14, 0.22], bp: [1200, 1900], hp: [250, 400], body: 0.8, snap: 0.7, drive: [1.3, 1.8], lp: 5200 },
    gated: { tone: [180, 200], tdec: [0.07, 0.1], ndec: [0.1, 0.14], bp: [1500, 2500], hp: [300, 500], body: 0.6, snap: 1.1, drive: [1.4, 1.8], gate: [0.12, 0.2] },
    dnb: { tone: [190, 215], tdec: [0.035, 0.05], ndec: [0.09, 0.14], bp: [2200, 3200], hp: [600, 900], body: 0.45, snap: 1.0, drive: [1.4, 2] },
  },
  clap: {
    tight: { bp: [1100, 1500], tail: [0.08, 0.14] },
    big: { bp: [900, 1300], tail: [0.18, 0.3] },
  },
};

function kick(R, sr, flavour) {
  const F = FLAVOUR.kick[flavour] || FLAVOUR.kick.punch;
  const f0 = pick(R, F.f0);
  const f1 = pick(R, F.f1);
  const pd = pick(R, F.pd);
  const dec = pick(R, F.dec);
  const click = pick(R, F.click);
  const drive = pick(R, F.drive);
  const n = Math.round((dec * settle(dec) + pd) * sr);
  const out = new Float32Array(n);
  const rnd = noiseGen(seedOf(R));
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    ph += (TAU * (f1 + (f0 - f1) * Math.exp(-t / pd))) / sr;
    const body = Math.sin(ph) * Math.exp(-t / dec);
    const atk = rnd() * Math.exp(-t / 0.003) * F.noise + Math.sin(TAU * 1600 * t) * Math.exp(-t / 0.0012) * click * 0.6;
    out[i] = sat(body + atk, drive);
  }
  if (F.lp) biquad(out, 'lp', F.lp, 0.7, sr);
  return normalize(fadeTail(out, sr, 6), 0.95);
}

function snare(R, sr, flavour) {
  const F = FLAVOUR.snare[flavour] || FLAVOUR.snare.trap;
  const tone = pick(R, F.tone);
  const tdec = pick(R, F.tdec);
  const ndec = pick(R, F.ndec);
  const gate = F.gate ? pick(R, F.gate) : 0;
  const drive = pick(R, F.drive);
  const n = Math.round(Math.max(gate + 0.08, ndec * settle(ndec), tdec * settle(tdec)) * sr);
  const out = new Float32Array(n);
  const body = new Float32Array(n);
  const rnd = noiseGen(seedOf(R));
  let p1 = 0;
  let p2 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const f = tone * (1 + 0.35 * Math.exp(-t / 0.012));
    p1 += (TAU * f) / sr;
    p2 += (TAU * f * 1.83) / sr;
    body[i] = Math.sin(p1) * Math.exp(-t / tdec) + Math.sin(p2) * Math.exp(-t / (tdec * 0.6)) * 0.6;
    out[i] = rnd();
  }
  biquad(out, 'bp', pick(R, F.bp), 0.9, sr);
  biquad(out, 'hp', pick(R, F.hp), 0.7, sr);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    // a gated snare holds its noise, then the gate slams shut
    const e = gate ? (t < gate ? 1 : Math.exp(-(t - gate) / 0.012)) : Math.exp(-t / ndec);
    out[i] = sat(body[i] * F.body + out[i] * F.snap * e, drive);
  }
  if (F.lp) biquad(out, 'lp', F.lp, 0.7, sr);
  return normalize(fadeTail(out, sr, 10), 0.85);
}

function clap(R, sr, flavour) {
  const F = FLAVOUR.clap[flavour] || FLAVOUR.clap.tight;
  const tail = pick(R, F.tail);
  const n = Math.round((tail * settle(tail) + 0.06) * sr);
  const out = white(n, noiseGen(seedOf(R)));
  biquad(out, 'bp', pick(R, F.bp), 1.3, sr);
  biquad(out, 'hp', 400, 0.7, sr);
  const gap = R.range(0.009, 0.012);
  const bursts = [0, 1, 2, 3].map((k) => gap * k + (k === 3 ? 0.004 : 0));
  const amps = [1, 0.75, 0.9, 0.8];
  const last = bursts[3];
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    let e = 0;
    for (let k = 0; k < 4; k++) if (t >= bursts[k]) e += Math.exp(-(t - bursts[k]) / 0.006) * amps[k];
    if (t >= last) e += Math.exp(-(t - last) / tail) * 0.9;
    out[i] = sat(out[i] * e * 1.4, 1.4);
  }
  return normalize(fadeTail(out, sr, 10), 0.8);
}

// The 808 hat: six square oscillators at inharmonic ratios, band-passed high up.
function metal(n, sr, base, rnd) {
  const ratios = [1, 1.4199, 1.6023, 1.8034, 2.2323, 3.2122];
  const out = new Float32Array(n);
  const ph = ratios.map(() => rnd() * TAU);
  const step = ratios.map((r) => (TAU * base * r) / sr);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let k = 0; k < 6; k++) {
      ph[k] += step[k];
      v += Math.sin(ph[k]) > 0 ? 1 : -1;
    }
    out[i] = v / 6;
  }
  return out;
}

function hat(R, sr, flavour, open) {
  const dec = open ? R.range(0.18, 0.42) : R.range(0.028, 0.07);
  const n = Math.round(dec * settle(dec) * sr);
  const rnd = noiseGen(seedOf(R));
  let out;
  if (flavour === 'metal') {
    out = metal(n, sr, R.range(250, 275), rnd);
    biquad(out, 'bp', R.range(9000, 10500), R.range(0.8, 1.3), sr);
    biquad(out, 'hp', R.range(6500, 8000), 0.7, sr);
  } else {
    out = white(n, rnd);
    biquad(out, 'hp', R.range(7000, 8500), 0.7, sr);
    biquad(out, 'bp', R.range(8500, 11000), R.range(1.2, 2.5), sr);
  }
  const att = 0.0006;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    out[i] *= Math.exp(-t / dec) * Math.min(1, t / att);
  }
  return normalize(fadeTail(out, sr, 8), 0.8);
}

function shaker(R, sr) {
  const dec = R.range(0.03, 0.06);
  const n = Math.round((dec * settle(dec) + 0.03) * sr);
  const out = white(n, noiseGen(seedOf(R)));
  biquad(out, 'bp', R.range(5500, 7000), R.range(2, 3), sr);
  const att = R.range(0.008, 0.014);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    // two grains a touch apart give the "sh-k" shape
    const grain = Math.exp(-t / dec) * Math.min(1, t / att) + (t > 0.018 ? 0.6 * Math.exp(-(t - 0.018) / dec) : 0);
    out[i] *= grain;
  }
  return normalize(fadeTail(out, sr, 8), 0.75);
}

function ride(R, sr) {
  const dec = R.range(0.45, 0.8);
  const n = Math.round(dec * settle(dec) * sr);
  const out = metal(n, sr, R.range(250, 275), noiseGen(seedOf(R)));
  biquad(out, 'bp', 7000, 0.7, sr);
  biquad(out, 'hp', 4500, 0.7, sr);
  for (let i = 0; i < n; i++) out[i] *= Math.exp(-(i / sr) / dec) * Math.min(1, i / sr / 0.001);
  return normalize(fadeTail(out, sr, 20), 0.6);
}

function rim(R, sr) {
  const n = Math.round(0.16 * sr);
  const out = new Float32Array(n);
  const rnd = noiseGen(seedOf(R));
  const f = R.range(1500, 1900);
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    out[i] = Math.sin(TAU * f * t) * Math.exp(-t / 0.012) + Math.sin((TAU * f * t) / 4) * Math.exp(-t / 0.025) * 0.7 + rnd() * Math.exp(-t / 0.003) * 0.3;
  }
  biquad(out, 'hp', 200, 0.7, sr);
  return normalize(fadeTail(out, sr, 5), 0.7);
}

// Tuned membrane: toms and congas share this, pitched by playbackRate.
function membrane(R, sr, spec) {
  const rnd = noiseGen(seedOf(R));
  const f0 = pick(R, spec.f);
  const d = pick(R, spec.dec);
  const n = Math.round((d * settle(d) + 0.02) * sr);
  const out = new Float32Array(n);
  let ph = 0;
  let lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    ph += (TAU * f0 * (0.62 + 0.38 * Math.exp(-t / spec.pd))) / sr;
    lp += 0.25 * (rnd() - lp); // softened noise for the hand/stick slap
    out[i] = Math.sin(ph) * Math.exp(-t / d) + lp * Math.exp(-t / 0.006) * spec.slap + Math.sin(ph * 1.6) * Math.exp(-t / (d * 0.4)) * 0.3;
  }
  biquad(out, 'hp', 90, 0.7, sr);
  return normalize(fadeTail(out, sr, 10), 0.85);
}

function crash(R, sr) {
  const dec = R.range(0.4, 0.8);
  const n = Math.round(dec * settle(dec) * sr);
  const out = white(n, noiseGen(seedOf(R)));
  biquad(out, 'hp', 3500, 0.7, sr);
  const shimmer = out.slice();
  biquad(shimmer, 'bp', R.range(7500, 9500), 3, sr);
  for (let i = 0; i < n; i++) out[i] = (out[i] + shimmer[i] * 0.6) * Math.exp(-(i / sr) / dec) * Math.min(1, i / sr / 0.002);
  return normalize(fadeTail(out, sr, 30), 0.55);
}

// Looping bed of hiss and dust for the lofi styles.
function vinyl(R, sr) {
  const n = Math.round(4 * sr);
  const fade = Math.round(0.02 * sr);
  const out = new Float32Array(n + fade);
  const rnd = noiseGen(seedOf(R));
  let lp = 0;
  for (let i = 0; i < n + fade; i++) {
    lp += 0.12 * (rnd() - lp);
    out[i] = lp * 0.5;
    if (rnd() > 0.99975) out[i] += rnd() * R.range(0.4, 1.2); // a pop
  }
  biquad(out, 'bp', R.range(1800, 2600), 1.2, sr);
  // crossfade the overhang into the end so the loop point is seamless
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    out[n - fade + i] = out[n - fade + i] * (1 - k) + out[n + i] * k;
  }
  return out.subarray(0, n);
}

// Each entry takes (rng, sampleRate, kit) and returns a mono buffer.
export const DRUMS = {
  kick: (R, sr, kit) => kick(R, sr, kit.kick),
  snare: (R, sr, kit) => snare(R, sr, kit.snare),
  clap: (R, sr, kit) => clap(R, sr, kit.clap || (kit.snare === 'trap' ? 'tight' : 'big')),
  hat: (R, sr, kit) => hat(R, sr, kit.hat, false),
  ohat: (R, sr, kit) => hat(R, sr, kit.hat, true),
  shaker,
  ride,
  rim,
  tom: (R, sr) => membrane(R, sr, { f: [150, 175], dec: [0.25, 0.4], pd: 0.05, slap: 1.2 }),
  conga: (R, sr) => membrane(R, sr, { f: [210, 250], dec: [0.15, 0.25], pd: 0.03, slap: 0.8 }),
  crash,
  vinyl,
};

// Render every drum a beat needs. Cached on the beat object.
export function renderKit(beat, sr) {
  if (beat.kitBuffers && beat.kitRate === sr) return beat.kitBuffers;
  const R = rng(hashN(beat.seed, 'kit'));
  const used = new Set();
  for (const lane of beat.lanes) {
    if (lane.drum) used.add(lane.drum);
    if (lane.fx === 'vinyl') used.add('vinyl');
  }
  const kit = { buffers: {}, base: DRUM_BASE };
  for (const name of used) kit.buffers[name] = DRUMS[name](R, sr, beat.kit);
  beat.kitBuffers = kit;
  beat.kitRate = sr;
  return kit;
}
