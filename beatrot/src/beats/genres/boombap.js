// Boom bap / lofi: swung dusty drums, seventh chords on an e-piano, vinyl crackle.
import { PROGRESSIONS } from '../../theory.js';

export default {
  id: 'boombap',
  label: 'Boom Bap',
  tags: ['lofi', 'chill', 'studybeats'],
  bpm: [78, 94],
  bars: [4, 4, 8],
  swing: [0.07, 0.13],
  jitter: 0.006,
  lofi: true,
  scales: ['dorian', 'minor', 'major', 'mixolydian'],
  root: [46, 58],
  shapes: ['seventh', 'add9', 'seventh', 'triad'],
  voicing: [-4, 16],
  scenes: { liquid: 3, aurora: 2, caustics: 1, lava: 1, silk: 1 },
  kit: { kick: 'soft', snare: 'fat', hat: 'noise' },
  sidechain: { depth: 0.25, release: 0.12 },
  master: { lowpass: 6500 },
  build(R, b, H) {
    const bars = b.bars;
    const kick = H.grid(R, R.pick(['x.....x...x.....', 'x..x.....x......', 'x......x..x..x..', 'x.....x....x....', 'x..x....x...x...', 'x.....x..x......']), { bars, jitter: 0.6, velLow: 0.85 });
    const snare = H.grid(R, R.pick(['....x..-....x..:', '....x.......x.-.', '....x..:....x..-', '....x.-.....x...']), { bars, jitter: 0.7 });
    const hat = H.grid(R, R.pick(['x.x.x.x.x.x.x.x.', 'x.xxx.x.x.x.x.x.', 'x.x.x.x.x.x.x.xx', 'x.x.x.xxx.x.x.x.']), { bars, vel: 0.75, velLow: 0.55, jitter: 0.9 });
    const ohat = H.grid(R, R.chance(0.5) ? '..............x.' : '..............:.', { bars, vel: 0.6, jitter: 0.6 });

    const bass = H.bassPluck(R, b, {
      patterns: [R.pick(['x.....x...x..x..', 'x..x.....x....x.', 'x.......x.x.....', 'X.....x...x.x...', 'x.....x....x..x.'])],
      gate: 0.7,
      passing: 0.4,
      jitter: 0.5,
    });
    const bassSynth = R.pick([
      { type: 'string', damp: R.range(0.99, 0.996), bright: R.range(0.1, 0.3), decay: R.range(0.35, 0.7) },
      { type: 'pluck', wave: 'triangle', cutoff: R.range(250, 500), envAmt: 3, decay: R.range(0.2, 0.4), res: 1, sustain: 0.1 },
    ]);

    const chords = H.comp(R, b, {
      patterns: [R.pick(['x.....x...x.....', 'x..x......x..x..', 'x.......x.....x.', 'x.....x.....x...', 'x...x.......x...'])],
      gate: [3, 8],
      vel: 0.8,
      jitter: 0.6,
      strum: 0.012,
    });
    const chordSynth = R.chance(0.75)
      ? { type: 'epiano', index: R.range(0.8, 2), tine: R.range(0.15, 0.45), decay: R.range(1.2, 2.4) }
      : { type: 'keys', cutoff: R.range(700, 1600), detune: R.range(6, 12), sub: 0.1, attack: 0.01, release: 0.3 };

    const lead = R.chance(0.7)
      ? H.motif(R, b, {
          lo: b.root + 12,
          hi: b.root + 34,
          density: [3, 6],
          rhythm: [2, 0, 1, 2, 1, 0, 2, 1, 1, 0, 2, 1, 2, 0, 1, 2],
          vary: 0.25,
          gate: 0.75,
          maxDur: 4,
        })
      : [];
    const leadSynth = R.pick([
      { type: 'string', damp: R.range(0.994, 0.998), bright: R.range(0.3, 0.7), decay: R.range(0.8, 1.6) },
      { type: 'bell', ratio: R.pick([1, 2, 3.5]), index: R.range(0.8, 2), decay: R.range(0.8, 1.8) },
      { type: 'marimba', decay: R.range(0.4, 0.9), hard: 0.3 },
    ]);

    // vinyl crackle runs the whole loop
    const vinyl = [{ t: 0, d: b.bars * 16, v: 1 }];

    H.lane(b, 'kick', 'KICK', { drum: 'kick' }, kick);
    H.lane(b, 'snare', 'SNARE', { drum: 'snare' }, snare);
    H.lane(b, 'hat', 'HATS', { drum: 'hat' }, hat);
    H.lane(b, 'ohat', 'OPEN', { drum: 'ohat' }, ohat);
    H.lane(b, 'bass', 'BASS', { synth: bassSynth }, bass);
    H.lane(b, 'chords', 'KEYS', { synth: chordSynth }, chords);
    H.lane(b, 'lead', 'LEAD', { synth: leadSynth }, lead, { gain: 0.4 });
    H.lane(b, 'fx', 'VINYL', { fx: 'vinyl' }, vinyl);
  },
};
