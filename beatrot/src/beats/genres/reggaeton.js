// Reggaeton: the dembow — kick on every beat, snares on the tresillo.
import { PROGRESSIONS } from '../../theory.js';

export default {
  id: 'reggaeton',
  label: 'Reggaeton',
  tags: ['dembow', 'perreo', 'latin'],
  bpm: [90, 98],
  bars: [4, 4, 8],
  swing: [0, 0.03],
  jitter: 0.002,
  scales: ['minor', 'dorian', 'phrygian', 'major'],
  root: [45, 57],
  shapes: ['triad', 'triad', 'seventh'],
  voicing: [-5, 17],
  scenes: { kaleido: 2, lava: 2, silk: 1, rings: 1 },
  kit: { kick: 'punch', snare: 'trap', hat: 'noise' },
  sidechain: { depth: 0.3, release: 0.15 },
  build(R, b, H) {
    const bars = b.bars;
    const kick = H.grid(R, 'x...x...x...x...', { bars, velLow: 0.7 }).map((n) => ({ ...n, v: n.t % 16 === 0 || n.t % 16 === 8 ? 1 : 0.7 }));
    const snare = H.grid(R, '...x..x....x..x.', { bars, vel: 0.95, jitter: 0.25 });
    if (R.chance(0.5)) snare.push(...H.roll(R, (bars - 1) * 16 + 14, 2, 3, { v0: 0.4, v1: 0.8 }));
    const hat = H.grid(R, R.pick(['x.x.x.x.x.x.x.x.', 'x.x.x.x.x.x.x.xx', 'x.xxx.x.x.xxx.x.']), { bars, vel: 0.6, velLow: 0.5 });
    const shaker = R.chance(0.4) ? H.grid(R, 'xxxxxxxxxxxxxxxx', { bars, vel: 0.5, velLow: 0.3 }) : [];

    const bass = H.bassPluck(R, b, {
      patterns: [R.pick(['x.....x...x.....', 'x..x......x.....', 'x.......x.x.....', 'x.....x.....x...', 'x....x...x......'])],
      gate: 0.7,
      passing: 0.3,
    });
    const bassSynth = R.chance(0.6)
      ? { type: 'sub', drive: R.range(1, 2), wave: 'triangle', release: 0.08, glide: 0.05 }
      : { type: 'pluck', wave: 'saw', cutoff: R.range(200, 400), envAmt: 3, decay: R.range(0.15, 0.3), res: 2, sustain: 0.2 };

    const chords = H.comp(R, b, {
      patterns: [R.pick(['x.......x.......', 'x.....x.x.......', 'x.......x.....x.', 'x...x.......x...'])],
      gate: [2, 8],
      vel: 0.8,
    });
    const chordSynth = R.pick([
      { type: 'pluck', wave: 'saw', cutoff: R.range(700, 1800), envAmt: 5, decay: R.range(0.15, 0.3), res: 2, sustain: 0.2 },
      { type: 'keys', cutoff: R.range(800, 2000), detune: R.range(6, 12), sub: 0.1, attack: 0.01, release: 0.3 },
      { type: 'stab', cutoff: R.range(700, 1600), envAmt: 4, decay: R.range(0.15, 0.3), detune: R.range(8, 14) },
    ]);

    const lead = H.motif(R, b, {
      lo: b.root + 12,
      hi: b.root + 34,
      density: [5, 8],
      rhythm: [3, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 0, 2, 1],
      vary: 0.2,
      gate: 0.6,
      maxDur: 2,
    });
    const leadSynth = R.pick([
      { type: 'pluck', wave: 'square', cutoff: R.range(1000, 2400), envAmt: 6, decay: R.range(0.12, 0.25), res: 2, sustain: 0.15 },
      { type: 'bell', ratio: R.pick([2, 3]), index: R.range(1, 2.5), decay: R.range(0.3, 0.8) },
      { type: 'marimba', decay: R.range(0.3, 0.7), hard: 0.4 },
    ]);

    H.lane(b, 'kick', 'KICK', { drum: 'kick' }, kick);
    H.lane(b, 'snare', 'SNARE', { drum: 'snare' }, snare, { gain: 0.6, rev: 0.3 });
    H.lane(b, 'hat', 'HATS', { drum: 'hat' }, hat);
    H.lane(b, 'shaker', 'SHKR', { drum: 'shaker' }, shaker);
    H.lane(b, 'bass', 'BASS', { synth: bassSynth }, bass);
    H.lane(b, 'chords', 'KEYS', { synth: chordSynth }, chords);
    H.lane(b, 'lead', 'LEAD', { synth: leadSynth }, lead, { dly: 0.25 });
  },
};
