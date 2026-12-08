// Amapiano: soft four-on-the-floor, shaker, and a melodic log-drum bassline.
import { PROGRESSIONS } from '../../theory.js';

const CONGA = 52; // E3, base pitch of the conga sample

export default {
  id: 'amapiano',
  label: 'Amapiano',
  tags: ['logdrum', 'afrohouse', '3step'],
  bpm: [108, 115],
  bars: [4, 4, 8],
  swing: [0.03, 0.06],
  jitter: 0.003,
  scales: ['dorian', 'major', 'minor', 'mixolydian'],
  root: [46, 58],
  shapes: ['seventh', 'add9', 'seventh', 'triad'],
  voicing: [-4, 17],
  scenes: { caustics: 2, lava: 2, silk: 2, aurora: 1 },
  kit: { kick: 'soft', snare: 'rim', hat: 'noise' },
  sidechain: { depth: 0.3, release: 0.15 },
  build(R, b, H) {
    const bars = b.bars;
    const kick = H.grid(R, R.pick(['x...x...x...x...', 'x...x....o..x...', 'x...x...x....o..']), { bars, vel: 0.9 });
    const rim = H.grid(R, R.pick(['....x.......x...', '....x.......x.-.', '........x.......']), { bars, vel: 0.8, jitter: 0.4 });
    const shaker = H.grid(R, 'xXxXxXxXxXxXxXxX', { bars, vel: 0.7, jitter: 0.5 });
    const perc = H.grid(R, R.pick(['..x....x..x..x..', 'x..x..x....x....', '....x..x..x....x', '...x..x..x..x...']), { bars, vel: 0.7, jitter: 0.5 }).map((n) => ({ ...n, p: CONGA + R.pick([0, 2, 4, 7]) }));

    const bass = H.bassPluck(R, b, {
      patterns: [R.pick(['x..x..x...x..x..', 'x.....x..x....x.', 'x..x....x..x..x.', 'x.x..x....x..x..', 'x...x..x...x.x..'])],
      gate: 0.9,
      passing: 0.5,
      jitter: 0.4,
      oct: 1,
    });
    const bassSynth = { type: 'log', bend: R.range(1.3, 2), bendTime: R.range(0.006, 0.03), decay: R.range(0.2, 0.45), drive: R.range(1.5, 3) };

    const chords = H.comp(R, b, {
      patterns: [R.pick(['x.........x.....', 'x......x........', 'x...x.......x...', 'x...............'])],
      gate: [4, 10],
      vel: 0.8,
      jitter: 0.4,
      strum: 0.01,
    });
    const chordSynth = R.chance(0.6)
      ? { type: 'epiano', index: R.range(0.8, 1.8), tine: R.range(0.2, 0.5), decay: R.range(1.4, 2.4) }
      : { type: 'keys', cutoff: R.range(800, 2000), detune: R.range(6, 12), sub: 0.1, attack: 0.01, release: 0.35 };

    const lead = R.chance(0.65)
      ? H.motif(R, b, { lo: b.root + 12, hi: b.root + 34, density: [3, 6], rhythm: [2, 0, 1, 2, 0, 1, 2, 1, 0, 2, 1, 2, 0, 1, 2, 1], vary: 0.25, gate: 0.7, maxDur: 3 })
      : [];
    const leadSynth = R.pick([
      { type: 'marimba', decay: R.range(0.4, 0.9), hard: 0.4 },
      { type: 'pluck', wave: 'triangle', cutoff: R.range(1200, 2800), envAmt: 5, decay: R.range(0.15, 0.3), res: 2, sustain: 0.2 },
      { type: 'bell', ratio: R.pick([2, 3.5]), index: R.range(1, 2), decay: R.range(0.5, 1.2) },
    ]);

    H.lane(b, 'kick', 'KICK', { drum: 'kick' }, kick);
    H.lane(b, 'snare', 'RIM', { drum: 'rim' }, rim, { gain: 0.5, rev: 0.3 });
    H.lane(b, 'shaker', 'SHKR', { drum: 'shaker' }, shaker);
    H.lane(b, 'perc', 'PERC', { drum: 'conga' }, perc);
    H.lane(b, 'bass', 'LOG', { synth: bassSynth }, bass, { gain: 0.95 });
    H.lane(b, 'chords', 'KEYS', { synth: chordSynth }, chords);
    H.lane(b, 'lead', 'LEAD', { synth: leadSynth }, lead, { dly: 0.2 });
  },
};
