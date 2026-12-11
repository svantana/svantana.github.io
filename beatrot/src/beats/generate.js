// Beat generator. A beat is a pure function of (index, seed): same input, same
// loop, on every device. The recipe for a genre decides tempo, feel, harmony
// and which lanes exist; the shared context below provides harmony helpers.

import { rng, hashN, clamp } from '../rng.js';
import { SCALES, PROGRESSIONS, CHORD_SHAPES, voiceChord, degToMidi, midiToDeg, chordPitchClasses } from '../theory.js';
import { makeVisual } from '../visual.js';
import { creatorFor, makeCaption } from '../social.js';
import * as H from './builders.js';
import { GENRES, GENRE_LIST } from './genres/index.js';

export const STEPS_PER_BAR = 16;

// Display order of lanes, top to bottom.
const ORDER = ['lead', 'arp', 'pad', 'chords', 'bass', 'fx', 'crash', 'cowbell', 'tom', 'perc', 'ride', 'ohat', 'shaker', 'hat', 'clap', 'snare', 'kick'];

// Relative height of each lane in the piano roll.
const HEIGHT = { lead: 2.0, arp: 1.8, pad: 1.6, chords: 2.0, bass: 1.7, perc: 1.4, tom: 1.4 };
const DRUM_HEIGHT = { kick: 1.0, snare: 1.0, clap: 1.0 };

// Default mix per lane id: gain, pan (-1..1), reverb and delay sends, sidechain duck.
const MIX = {
  kick: { gain: 1.0, pan: 0, rev: 0.04, dly: 0, duck: false },
  snare: { gain: 0.75, pan: 0.06, rev: 0.22, dly: 0, duck: true },
  clap: { gain: 0.65, pan: -0.06, rev: 0.25, dly: 0, duck: true },
  hat: { gain: 0.38, pan: 0.2, rev: 0.08, dly: 0, duck: true },
  ohat: { gain: 0.32, pan: -0.25, rev: 0.1, dly: 0, duck: true },
  shaker: { gain: 0.28, pan: -0.3, rev: 0.1, dly: 0, duck: true },
  ride: { gain: 0.24, pan: 0.3, rev: 0.15, dly: 0, duck: true },
  perc: { gain: 0.5, pan: -0.15, rev: 0.2, dly: 0.1, duck: true },
  tom: { gain: 0.6, pan: 0.2, rev: 0.3, dly: 0, duck: true },
  cowbell: { gain: 0.42, pan: 0.1, rev: 0.2, dly: 0.15, duck: true },
  crash: { gain: 0.3, pan: -0.1, rev: 0.3, dly: 0, duck: true },
  bass: { gain: 0.9, pan: 0, rev: 0, dly: 0, duck: false },
  chords: { gain: 0.5, pan: -0.1, rev: 0.25, dly: 0.1, duck: true },
  pad: { gain: 0.42, pan: 0, rev: 0.45, dly: 0, duck: true },
  lead: { gain: 0.5, pan: 0.1, rev: 0.3, dly: 0.25, duck: true },
  arp: { gain: 0.38, pan: -0.2, rev: 0.2, dly: 0.3, duck: true },
  fx: { gain: 0.3, pan: 0, rev: 0.3, dly: 0, duck: true },
};

export function seedFor(index) {
  return hashN('beatrot', 'v1', index);
}

export function generate(index, seed = seedFor(index)) {
  const R = rng(hashN(seed, 'gen'));
  const creator = creatorFor(index);
  const genreId = pickGenre(R, creator);
  const recipe = GENRES[genreId];

  const bpm = Math.round(R.range(recipe.bpm[0], recipe.bpm[1]));
  const bars = R.pick(recipe.bars);
  const swing = R.range(recipe.swing[0], recipe.swing[1]);
  const scaleName = R.pick(recipe.scales);
  const scale = SCALES[scaleName];
  const root = R.int(recipe.root[0], recipe.root[1]);
  const prog = R.pick(recipe.progs || PROGRESSIONS[scaleName]);
  const shapeName = R.pick(recipe.shapes);
  const shape = CHORD_SHAPES[shapeName];
  const bassRange = recipe.bassRange || [26, 40];

  const b = {
    index,
    seed,
    style: genreId,
    label: recipe.label,
    creator,
    bpm,
    bars,
    swing,
    jitter: recipe.jitter,
    scaleName,
    scale,
    root,
    prog,
    shapeName,
    shape,
    R,
    lofi: !!recipe.lofi,
    sidechain: recipe.sidechain,
    master: recipe.master || {},
    kit: recipe.kit,
    recipe,
    chords: [],
    lanes: [],
  };

  // harmony: one voicing per bar, led smoothly from the previous chord
  const [vLo, vHi] = [root + recipe.voicing[0], root + recipe.voicing[1]];
  let prev = null;
  for (let bar = 0; bar < bars; bar++) {
    const deg = prog[bar % prog.length];
    const notes = voiceChord(root, scale, deg, shape, prev, vLo, vHi);
    prev = notes;
    b.chords.push({ deg, notes, pcs: chordPitchClasses(root, scale, deg, shape) });
  }

  b.degToMidi = (deg) => degToMidi(root, scale, deg);
  b.midiToDeg = (midi) => midiToDeg(root, scale, midi);
  // bass pitch for a scale degree, folded into the bass range
  b.bassPitch = (deg) => {
    let m = degToMidi(root, scale, deg) - 12;
    while (m > bassRange[1]) m -= 12;
    while (m < bassRange[0]) m += 12;
    return m;
  };
  // chord sounding at time `t` (steps); clamped so jittered notes still resolve
  b.chord = (t) => b.chords[clamp(Math.floor(t / 16), 0, b.chords.length - 1)];
  b.chordTones = (lo, hi, bar = 0, useShape = shape) => {
    const c = b.chords[bar % b.chords.length];
    const out = [];
    for (let m = lo; m <= hi; m++) if (chordPitchClasses(root, scale, c.deg, useShape).includes(((m % 12) + 12) % 12)) out.push(m);
    return out;
  };

  recipe.build(R, b, H);

  finish(b);
  b.visual = makeVisual(rng(hashN(seed, 'visual')), recipe, b.lanes.length);
  Object.assign(b, makeCaption(rng(hashN(seed, 'caption')), b));
  return b;
}

function pickGenre(R, creator) {
  if (!creator || !creator.styles.length) return R.pick(GENRE_LIST).id;
  // creators mostly stick to their main genre
  return R.chance(0.6) ? creator.styles[0] : R.pick(creator.styles);
}

function finish(b) {
  const steps = b.bars * STEPS_PER_BAR;
  b.steps = steps;
  b.stepDur = 60 / b.bpm / 4;
  b.loopDur = steps * b.stepDur;
  for (const lane of b.lanes) {
    lane.mix = { ...(MIX[lane.id] || MIX.perc), ...(lane.mix || {}) };
    lane.notes.sort((a, c) => a.t - c.t);
    // keep notes inside the loop (humanised timing can nudge them past an edge)
    for (const n of lane.notes) {
      n.t = clamp(n.t, 0, steps - 0.01);
      n.d = Math.min(n.d, steps - n.t);
    }
    lane.height = HEIGHT[lane.id] || DRUM_HEIGHT[lane.id] || 1;
    lane.pitched = lane.notes.some((n) => n.p != null);
    if (lane.pitched) {
      let lo = Infinity;
      let hi = -Infinity;
      for (const n of lane.notes) {
        const ps = n.ps || [n.p];
        for (const p of ps) {
          lo = Math.min(lo, p);
          hi = Math.max(hi, p);
        }
      }
      // pad the range a little so notes don't touch the lane edges
      lane.lo = lo - 1;
      lane.hi = hi + 1;
    }
    lane.muted = false;
  }
  b.lanes.sort((a, c) => ORDER.indexOf(a.id) - ORDER.indexOf(c.id));
  // keep the roll readable on a phone: at most MAX_LANES, dropping garnish first
  for (const id of DROP_ORDER) {
    if (b.lanes.length <= MAX_LANES) break;
    const i = b.lanes.findIndex((l) => l.id === id);
    if (i >= 0) b.lanes.splice(i, 1);
  }
  b.lanes.forEach((lane, i) => (lane.index = i));
}

export const MAX_LANES = 8;
const DROP_ORDER = ['ride', 'shaker', 'perc', 'ohat', 'crash', 'fx', 'lead'];

// Add a lane from inside a recipe. `spec` is either { drum } or { synth }.
export function lane(b, id, label, spec, notes, mix) {
  if (!notes || !notes.length) return;
  b.lanes.push({ id, label, ...spec, notes, mix });
}
