// Rhythm and melody generators shared by the genre recipes.
// All times are in 16th-note steps from the start of the loop.

const PROB = { x: 1, X: 1, '-': 1, '+': 0.75, o: 0.5, ':': 0.25 };

// Turn a 16-step pattern string (or several, cycled per bar) into notes.
// x = hit, X = accent, - = ghost, + = 75%, o = 50%, : = 25%, . = rest
export function grid(R, pat, { bars, vel = 1, velLow = 0.8, jitter = 0, step = 16 }) {
  const pats = Array.isArray(pat) ? pat : [pat];
  const out = [];
  for (let bar = 0; bar < bars; bar++) {
    const p = pats[bar % pats.length];
    for (let s = 0; s < step; s++) {
      const c = p[s % p.length];
      const pr = PROB[c];
      if (!pr || R() > pr) continue;
      const v = c === 'X' ? 1 : c === '-' ? 0.25 + R() * 0.12 : velLow + R() * (1 - velLow);
      out.push({ t: bar * step + s + (R() - 0.5) * 2 * jitter, d: 1, v: v * vel });
    }
  }
  return out;
}

// `n` evenly spaced hits across `span` steps with a velocity ramp.
export function roll(R, t0, span, n, { v0 = 0.4, v1 = 1, jitter = 0 } = {}) {
  const out = [];
  for (let k = 0; k < n; k++) {
    out.push({
      t: t0 + (span * k) / n + (R() - 0.5) * 2 * jitter,
      d: span / n,
      v: v0 + (v1 - v0) * (n > 1 ? k / (n - 1) : 1),
    });
  }
  return out;
}

export const sortByTime = (notes) => notes.sort((a, b) => a.t - b.t);

// Add a fill-in hit only if nothing is already playing within `gap` steps of it.
export function extra(notes, t, v, gap = 1) {
  if (notes.some((n) => Math.abs(n.t - t) < gap)) return false;
  notes.push({ t, d: 1, v });
  return true;
}

// Pick `n` distinct steps, favouring steps with higher weight.
export function pickSteps(R, weights, n) {
  const pool = weights.map((w, s) => ({ s, w })).filter((e) => e.w > 0);
  const chosen = [];
  while (chosen.length < n && pool.length) {
    let total = 0;
    for (const e of pool) total += e.w;
    let r = R() * total;
    let idx = 0;
    for (let i = 0; i < pool.length; i++) {
      r -= pool[i].w;
      if (r <= 0) {
        idx = i;
        break;
      }
    }
    chosen.push(pool[idx].s);
    pool.splice(idx, 1);
  }
  return chosen.sort((a, b) => a - b);
}

const STRONG = [0, 4, 8, 12];

// One-bar melodic motif, repeated over the loop and transposed diatonically to
// follow each bar's chord, with small mutations. Returns notes with `p` (midi).
export function motif(R, b, opts) {
  const {
    lo,
    hi,
    density, // number of notes per bar, or [min, max]
    rhythm, // 16 weights
    vary = 0.2, // mutation probability per note per bar
    gate = 0.85, // fraction of the gap until the next note that is held
    minDur = 1,
    maxDur = 6,
    maxLeap = 2,
    vel = 0.9,
  } = opts;
  const bars = b.bars;
  const n = Array.isArray(density) ? R.int(density[0], density[1]) : density;
  const steps = pickSteps(R, rhythm, n);
  if (!steps.length) return [];
  // guarantee a downbeat anchor most of the time
  if (!steps.some((s) => STRONG.includes(s)) && R.chance(0.7)) steps[0] = 0;

  const scale = b.scale;
  const len = scale.length;
  const loDeg = b.midiToDeg(lo);
  const hiDeg = b.midiToDeg(hi);
  const clampDeg = (d) => {
    while (d > hiDeg) d -= len;
    while (d < loDeg) d += len;
    return Math.min(hiDeg, Math.max(loDeg, d));
  };
  const chordDegs = (bar) => {
    const c = b.chords[bar % b.chords.length];
    const out = [];
    for (let k = 0; k < 3; k++) for (let o = -2; o <= 2; o++) out.push(c.deg + k * 2 + o * len);
    return out;
  };
  const snap = (d, bar) => {
    let best = d;
    let bestDist = Infinity;
    for (const c of chordDegs(bar)) {
      const dist = Math.abs(c - d);
      if (dist < bestDist) {
        bestDist = dist;
        best = c;
      }
    }
    return clampDeg(best);
  };

  // bar 0: random walk starting on a chord tone near the middle of the range
  const midDeg = clampDeg(Math.round((loDeg + hiDeg) / 2));
  let d = snap(midDeg + R.int(-2, 2), 0);
  const motifDegs = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (i > 0) {
      let leap = R.pick([-maxLeap, -2, -1, -1, -1, 1, 1, 1, 2, maxLeap]);
      if (R.chance(0.25)) leap = -Math.sign(leap) * R.int(1, 2); // change direction sometimes
      d = clampDeg(d + leap);
      // avoid repeating the same degree three times in a row
      if (i >= 2 && d === motifDegs[i - 1] && d === motifDegs[i - 2]) d = clampDeg(d + (R.chance(0.5) ? 1 : -1));
    }
    motifDegs.push(STRONG.includes(s) ? snap(d, 0) : d);
  }

  // repeat over bars: transpose with the chord, then mutate
  const root0 = b.chords[0].deg;
  const notes = [];
  for (let bar = 0; bar < bars; bar++) {
    const shift = b.chords[bar % b.chords.length].deg - root0;
    const last = bar === bars - 1;
    for (let i = 0; i < steps.length; i++) {
      if (bar > 0 && R.chance(vary * 0.5)) continue; // drop
      let deg = clampDeg(motifDegs[i] + shift);
      if (bar > 0 && R.chance(vary)) deg = clampDeg(deg + R.pick([-1, 1]));
      if (last && i === steps.length - 1) deg = snap(deg, bar); // land on a chord tone at the end
      const s = steps[i];
      if (STRONG.includes(s)) deg = snap(deg, bar);
      const next = i + 1 < steps.length ? steps[i + 1] : 16;
      const gap = Math.min(next - s, maxDur);
      const dur = Math.max(minDur, Math.min(maxDur, gap * gate));
      notes.push({ t: bar * 16 + s, d: dur, p: b.degToMidi(deg), v: vel * (STRONG.includes(s) ? 1 : 0.78 + R() * 0.12) });
    }
  }
  return notes;
}

// Arpeggio over the chord tones of each bar (its voicing, raised by octaves into range).
export function arp(R, b, opts) {
  const { lo, hi, mask, gate = 0.9, vel = 0.85, octaves = 2 } = opts;
  const patternName = opts.pattern || R.pick(['up', 'up', 'updown', 'down', 'bounce']);
  const out = [];
  let idx = 0;
  for (let bar = 0; bar < b.bars; bar++) {
    const c = b.chords[bar % b.chords.length];
    let shift = 0;
    while (Math.max(...c.notes) + shift < lo) shift += 12;
    const tones = [];
    for (let o = 0; o < octaves; o++) {
      for (const m of c.notes) {
        const p = m + shift + 12 * o;
        if (p >= lo && p <= hi) tones.push(p);
      }
    }
    if (!tones.length) continue;
    for (let s = 0; s < 16; s++) {
      if (mask[s % mask.length] !== 'x') continue;
      let i;
      if (patternName === 'up') i = idx % tones.length;
      else if (patternName === 'down') i = tones.length - 1 - (idx % tones.length);
      else if (patternName === 'bounce') i = idx % 2 === 0 ? 0 : (Math.floor(idx / 2) % (tones.length - 1)) + 1;
      else {
        i = Math.abs(((idx % (2 * tones.length - 2)) + 2 * tones.length - 2) % (2 * tones.length - 2));
        if (i >= tones.length) i = 2 * tones.length - 2 - i;
      }
      idx++;
      out.push({ t: bar * 16 + s, d: gate, p: tones[i], v: vel * (s % 4 === 0 ? 1 : 0.8) });
    }
  }
  return out;
}

// Chord stabs / comping: each hit plays the bar's voicing.
export function comp(R, b, opts) {
  const { patterns, gate = 2, vel = 0.9, jitter = 0, voices = 0, strum = 0 } = opts;
  const out = [];
  for (let bar = 0; bar < b.bars; bar++) {
    const c = b.chords[bar % b.chords.length];
    const p = patterns[bar % patterns.length];
    for (let s = 0; s < 16; s++) {
      const ch = p[s];
      const pr = PROB[ch];
      if (!pr || R() > pr) continue;
      let ps = c.notes;
      if (voices > 0 && ps.length > voices) ps = ps.slice(ps.length - voices);
      const next = nextHit(p, s);
      const dur = typeof gate === 'number' ? gate : Math.max(1, Math.min(next - s, R.range(gate[0], gate[1])));
      out.push({
        t: bar * 16 + s + (R() - 0.5) * 2 * jitter,
        d: dur,
        ps: ps.slice(),
        strum,
        v: vel * (ch === 'X' || s % 8 === 0 ? 1 : 0.8 + R() * 0.1),
      });
    }
  }
  return out;
}

function nextHit(p, s) {
  for (let k = s + 1; k < 16; k++) if (p[k] !== '.') return k;
  return 16;
}

// Sustained chord per bar (pads). Re-struck every `split` steps when given.
export function sustained(R, b, { hold = 16, vel = 0.8, every = 1, voices = 0, split = 0 } = {}) {
  const out = [];
  for (let bar = 0; bar < b.bars; bar += every) {
    const c = b.chords[bar % b.chords.length];
    let ps = c.notes;
    if (voices > 0 && ps.length > voices) ps = ps.slice(ps.length - voices);
    const hits = split ? Math.ceil(hold / split) : 1;
    for (let h = 0; h < hits; h++) {
      out.push({ t: bar * 16 + h * split, d: Math.min(split || hold, hold - h * split), ps: ps.slice(), v: vel * (h ? 0.85 : 1) });
    }
  }
  return out;
}

// 808-style sub bass that follows the kick, tuned to the chord root, with slides.
export function bass808(R, b, kicks, opts = {}) {
  const { slide = 0.35, move = 0.3, follow = 0.92, short = 0.3 } = opts;
  const notes = [];
  const sorted = sortByTime(kicks.slice());
  for (let i = 0; i < sorted.length; i++) {
    const k = sorted[i];
    if (i > 0 && k.t - sorted[i - 1].t < 1) continue; // doubled kick: one note is enough
    if (R() > follow) continue;
    // jitter can push a downbeat hit a hair below zero
    const bar = Math.min(b.bars - 1, Math.max(0, Math.floor(k.t / 16)));
    const c = b.chords[bar];
    let deg = c.deg;
    if (R.chance(move)) deg += R.pick([6, 4, 2, -1]); // b7, 5th, b3, leading tone
    const t = Math.round(k.t * 2) / 2;
    const next = i + 1 < sorted.length ? sorted[i + 1].t : b.bars * 16;
    const gap = Math.max(1, next - t);
    const p = b.bassPitch(deg);
    const prev = notes[notes.length - 1];
    const slides = !!prev && R.chance(slide) && prev.p !== p && t - prev.t < 8;
    const dur = R.chance(short) ? Math.min(gap, 2) : Math.max(1.5, Math.min(gap * 0.95, 8));
    if (slides) prev.d = Math.max(prev.d, t - prev.t + 0.5); // hold the previous note into this one
    notes.push({ t, d: dur, p, v: 0.85 + R() * 0.15, slide: slides });
  }
  return notes;
}

// Syncopated plucked bass from step patterns.
export function bassPluck(R, b, opts) {
  const { patterns, gate = 0.6, vel = 0.9, passing = 0.3, jitter = 0, oct = 0 } = opts;
  const out = [];
  for (let bar = 0; bar < b.bars; bar++) {
    const c = b.chords[bar % b.chords.length];
    const p = patterns[bar % patterns.length];
    for (let s = 0; s < 16; s++) {
      const ch = p[s];
      const pr = PROB[ch];
      if (!pr || R() > pr) continue;
      let deg = c.deg;
      const r = R();
      if (ch !== 'X' && s % 4 !== 0 && r < passing) deg += R.pick([4, 7, 2, 6, -1]);
      const next = nextHit(p, s);
      out.push({
        t: bar * 16 + s + (R() - 0.5) * 2 * jitter,
        d: Math.max(0.5, (next - s) * gate),
        p: b.bassPitch(deg) + 12 * oct,
        v: vel * (s % 8 === 0 ? 1 : 0.8),
      });
    }
  }
  return out;
}

// Straight 8ths (or 16ths) on the root, synthwave style.
export function bassPulse(R, b, { every = 2, octUp = 0.12, vel = 0.9, gate = 0.8 } = {}) {
  const out = [];
  for (let t = 0; t < b.bars * 16; t += every) {
    const c = b.chords[Math.floor(t / 16) % b.chords.length];
    let p = b.bassPitch(c.deg) + 12;
    if (R.chance(octUp) && t % 16 >= 12) p += 12;
    out.push({ t, d: gate, p, v: vel * (t % 4 === 0 ? 1 : 0.8) });
  }
  return out;
}

// Long held roots (reese / sub drones). One note per `per` bars.
export function bassLong(R, b, { per = 1, vel = 0.9, oct = 0, move = 0.4 } = {}) {
  const out = [];
  for (let bar = 0; bar < b.bars; bar += per) {
    const c = b.chords[bar % b.chords.length];
    const p = b.bassPitch(c.deg) + 12 * oct;
    if (R.chance(move) && per === 1) {
      out.push({ t: bar * 16, d: 8, p, v: vel });
      const alt = R.chance(0.5) ? p + 12 : b.bassPitch(c.deg + R.pick([4, 6, 2])) + 12 * oct;
      out.push({ t: bar * 16 + 8, d: 8, p: alt, v: vel * 0.9 });
    } else {
      out.push({ t: bar * 16, d: 16 * per, p, v: vel });
    }
  }
  return out;
}

// Trap style hats: 8ths with stutters and triplet rolls.
export function trapHats(R, bars, { rollP = 0.3, vel = 0.8, skip = 0.08 } = {}) {
  const notes = [];
  for (let bar = 0; bar < bars; bar++) {
    for (let s = 0; s < 16; s += 2) {
      if (s % 4 !== 0 && R.chance(skip)) continue;
      notes.push({ t: bar * 16 + s, d: 1, v: vel * (s % 4 === 0 ? 0.95 : 0.7) });
      if (R.chance(rollP)) {
        const n = R.pick([2, 3, 3, 4, 6]);
        const span = n >= 4 ? 2 : 1.5;
        for (let k = 1; k < n; k++) {
          notes.push({ t: bar * 16 + s + (span * k) / n, d: span / n, v: vel * (0.45 + 0.08 * k) });
        }
      }
    }
  }
  return notes;
}

// Sparse hats with stutters (drill).
export function drillHats(R, bars, vel = 0.8) {
  const pat = R.pick(['x..x..x...x..x..', 'x.x..x..x..x..x.', '..x..x...x..x.x.', 'x..x...x.x..x...']);
  const notes = grid(R, pat, { bars, vel });
  for (let bar = 0; bar < bars; bar++) {
    if (R.chance(0.6)) {
      const at = bar * 16 + R.pick([3, 7, 11, 14, 15]);
      notes.push(...roll(R, at, R.pick([1, 2]), R.pick([3, 4]), { v0: 0.4, v1: 0.8 }));
    }
  }
  return notes;
}

// Add a lane from inside a recipe. `spec` is either { drum } or { synth } / { fx }.
export function lane(b, id, label, spec, notes, mix) {
  if (!notes || !notes.length) return;
  b.lanes.push({ id, label, ...spec, notes, mix });
}
