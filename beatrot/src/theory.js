// Minimal music theory: scales, diatonic chords, voicing.

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// Interval of each scale degree, in scale order.
export const SCALES = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
  harmMinor: [0, 2, 3, 5, 7, 8, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
};

export const SCALE_LABEL = {
  minor: 'minor',
  dorian: 'dorian',
  phrygian: 'phrygian',
  harmMinor: 'harm minor',
  major: 'major',
  mixolydian: 'mixolydian',
};

// Chord progressions as 0-based scale degrees, one entry per bar.
export const PROGRESSIONS = {
  minor: [
    [0, 5, 2, 6], // i VI III VII
    [0, 3, 6, 5], // i iv VII VI
    [0, 5, 0, 6], // i VI i VII
    [0, 6, 5, 6], // i VII VI VII
    [0, 0, 5, 6], // i i VI VII
    [0, 5, 3, 6], // i VI iv VII
    [0, 3, 0, 5], // i iv i VI
    [0, 2, 6, 5], // i III VII VI
    [0, 4, 5, 4], // i v VI v
    [0, 0, 3, 4], // i i iv v
    [5, 6, 0, 0], // VI VII i i
    [0, 6, 3, 5], // i VII iv VI
  ],
  dorian: [
    [0, 3, 0, 3], // i IV i IV
    [0, 3, 6, 0], // i IV VII i
    [0, 0, 3, 4], // i i IV v
    [0, 6, 3, 0], // i VII IV i
    [0, 2, 3, 4], // i III IV v
    [3, 0, 3, 0], // IV i IV i
  ],
  phrygian: [
    [0, 1, 0, 1], // i II i II
    [0, 1, 6, 1], // i II VII II
    [0, 6, 1, 0], // i VII II i
    [0, 5, 1, 0], // i VI II i
    [0, 0, 1, 6], // i i II VII
  ],
  harmMinor: [
    [0, 4, 5, 4], // i V VI V
    [0, 5, 4, 0], // i VI V i
    [0, 0, 5, 4], // i i VI V
    [0, 3, 4, 0], // i iv V i
    [0, 2, 5, 4], // i III VI V
  ],
  major: [
    [0, 4, 5, 3], // I V vi IV
    [5, 3, 0, 4], // vi IV I V
    [0, 3, 5, 4], // I IV vi V
    [0, 5, 3, 4], // I vi IV V
    [5, 4, 3, 4], // vi V IV V
    [0, 3, 0, 4], // I IV I V
    [1, 4, 0, 5], // ii V I vi
    [0, 1, 3, 4], // I ii IV V
  ],
  mixolydian: [
    [0, 6, 3, 0], // I VII IV I
    [0, 3, 6, 0], // I IV VII I
    [0, 6, 0, 3], // I VII I IV
    [0, 4, 6, 0], // I v VII I
    [3, 0, 6, 0], // IV I VII I
  ],
};

export const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
export const noteName = (m) => NOTE_NAMES[mod(m, 12)] + (Math.floor(m / 12) - 1);
export const keyName = (root) => NOTE_NAMES[mod(root, 12)];

export function mod(a, n) {
  return ((a % n) + n) % n;
}

// MIDI note of an absolute scale degree (0 = tonic in the root's octave).
export function degToMidi(root, scale, deg) {
  const n = scale.length;
  return root + 12 * Math.floor(deg / n) + scale[mod(deg, n)];
}

// Nearest scale degree for a MIDI note (searches a small window around it).
export function midiToDeg(root, scale, midi) {
  let best = 0;
  let bestDist = Infinity;
  for (let d = -scale.length; d <= scale.length * 6; d++) {
    const dist = Math.abs(degToMidi(root, scale, d) - midi);
    if (dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  return best;
}

// Chord tones as offsets from the chord's degree. Shapes stack scale steps.
export const CHORD_SHAPES = {
  triad: [0, 2, 4],
  seventh: [0, 2, 4, 6],
  add9: [0, 2, 4, 8],
  sus2: [0, 1, 4],
  power: [0, 4, 7], // root, 5th, octave
};

// Voice a chord close to the previous one (or centred in range when there is none).
export function voiceChord(root, scale, deg, shape, prev, lo, hi) {
  const n = scale.length;
  const size = shape.length;
  let best = null;
  let bestCost = Infinity;
  const center = (lo + hi) / 2;
  for (let inv = 0; inv < size; inv++) {
    const degrees = [];
    for (let k = 0; k < size; k++) {
      const idx = (k + inv) % size;
      degrees.push(deg + shape[idx] + n * Math.floor((k + inv) / size));
    }
    const base = degrees.map((d) => degToMidi(root, scale, d));
    for (let oct = -2; oct <= 2; oct++) {
      const notes = base.map((m) => m + 12 * oct);
      if (Math.min(...notes) < lo || Math.max(...notes) > hi) continue;
      let cost = 0;
      if (prev) {
        for (let k = 0; k < size; k++) {
          const target = prev[Math.min(k, prev.length - 1)];
          let d = Infinity;
          for (const m of notes) d = Math.min(d, Math.abs(m - target));
          cost += d;
        }
      } else {
        for (const m of notes) cost += Math.abs(m - center);
      }
      if (cost < bestCost) {
        bestCost = cost;
        best = notes;
      }
    }
  }
  return best || shape.map((o) => degToMidi(root, scale, deg + o));
}

// Pitch classes (0..11) of a chord built on `deg`.
export function chordPitchClasses(root, scale, deg, shape = CHORD_SHAPES.triad) {
  return shape.map((o) => mod(degToMidi(root, scale, deg + o), 12));
}

export const isChordTone = (midi, pcs) => pcs.includes(mod(midi, 12));

// Nearest chord tone to `midi` inside [lo, hi].
export function nearestChordTone(midi, pcs, lo, hi) {
  let best = midi;
  let bestDist = Infinity;
  for (let m = lo; m <= hi; m++) {
    if (!pcs.includes(mod(m, 12))) continue;
    const d = Math.abs(m - midi);
    if (d < bestDist) {
      bestDist = d;
      best = m;
    }
  }
  return best;
}

// Roman numeral label for a degree, e.g. "VI".
export function roman(deg, upper = true) {
  const numerals = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];
  const r = numerals[mod(deg, 7)];
  return upper ? r : r.toLowerCase();
}
