// UK garage / 2-step: shuffled, skipping drums, bouncy sub, chopped stabs.
import { PROGRESSIONS } from '../../theory.js';

export default {
  id: 'garage',
  label: 'Garage',
  tags: ['2step', 'ukg', 'shuffle'],
  bpm: [130, 136],
  bars: [4, 4, 8],
  swing: [0.08, 0.12],
  jitter: 0.004,
  scales: ['minor', 'dorian', 'major'],
  root: [45, 57],
  shapes: ['seventh', 'add9', 'triad'],
  voicing: [-5, 17],
  scenes: { scope: 2, wall: 2, rings: 2, liquid: 1 },
  kit: { kick: 'punch', snare: 'trap', hat: 'metal' },
  sidechain: { depth: 0.35, release: 0.12 },
  build(R, b, H) {
    const bars = b.bars;
    const kick = H.grid(R, R.pick(['x.........x.....', 'x......x........', 'x....x........x.', 'x..........x..x.']), { bars, vel: 1, jitter: 0.4 });
    const snare = H.grid(R, R.pick(['....x..-....x..-', '....x.......x.-.', '....x.-.....x..-', '....x.......x..:']), { bars, jitter: 0.6 });
    const hat = H.grid(R, R.pick(['x..x..x.x.x..x..', 'x.x..x..x.x..xx.', 'x..x.xx..x.x..x.', 'xx..x..x.x.x..x.']), { bars, vel: 0.7, velLow: 0.5, jitter: 0.7 });
    const perc = H.grid(R, R.pick(['......x.......x.', '..x.......x.....', '.........x....x.']), { bars, vel: 0.6, jitter: 0.6 });

    const bass = H.bassPluck(R, b, {
      patterns: [R.pick(['x..x..x...x..x..', 'x....x..x..x....', '..x..x...x...x..', 'x..x....x..x.x..'])],
      gate: 0.8,
      passing: 0.3,
      jitter: 0.4,
    });
    const bassSynth = R.chance(0.6)
      ? { type: 'sub', drive: R.range(1.5, 3), wave: 'triangle', release: 0.06, glide: 0.05 }
      : { type: 'organ', click: 0.2, vibrato: 0.2, sub: true };

    const chords = H.comp(R, b, {
      patterns: [R.pick(['x..x..x...x..x..', 'x....x..x..x....', '..x..x...x...x..', 'x.....x....x....'])],
      gate: [1, 2],
      vel: 0.8,
      jitter: 0.4,
      voices: 4,
    });
    const chordSynth = R.pick([
      { type: 'stab', cutoff: R.range(700, 1800), envAmt: R.range(3, 6), decay: R.range(0.15, 0.3), detune: R.range(8, 14) },
      { type: 'organ', click: 0.4, vibrato: 0.6 },
      { type: 'epiano', index: R.range(1, 2), tine: 0.4, decay: R.range(0.6, 1.2) },
    ]);

    const lead = R.chance(0.7)
      ? R.chance(0.5)
        ? H.motif(R, b, { lo: b.root + 14, hi: b.root + 34, density: [3, 6], rhythm: [2, 0, 1, 2, 0, 1, 2, 1, 0, 2, 1, 2, 0, 1, 2, 2], vary: 0.25, gate: 0.6, maxDur: 2 })
        : H.arp(R, b, { lo: b.root + 12, hi: b.root + 36, mask: 'x.x.x.x.x.x.x.x.', gate: 0.8, vel: 0.6, octaves: 2 })
      : [];
    const leadSynth = R.pick([
      { type: 'pluck', wave: 'saw', cutoff: R.range(900, 2200), envAmt: 6, decay: R.range(0.12, 0.25), res: 2, sustain: 0.2 },
      { type: 'bell', ratio: R.pick([2, 3]), index: R.range(1, 2.5), decay: R.range(0.3, 0.8) },
      { type: 'string', damp: R.range(0.994, 0.998), bright: R.range(0.4, 0.8), decay: R.range(0.6, 1.2) },
    ]);

    H.lane(b, 'kick', 'KICK', { drum: 'kick' }, kick);
    H.lane(b, 'snare', 'SNARE', { drum: 'snare' }, snare);
    H.lane(b, 'hat', 'HATS', { drum: 'hat' }, hat);
    H.lane(b, 'perc', 'RIM', { drum: 'rim' }, perc);
    H.lane(b, 'bass', 'SUB', { synth: bassSynth }, bass);
    H.lane(b, 'chords', 'STAB', { synth: chordSynth }, chords, { dly: 0.2 });
    H.lane(b, 'lead', 'LEAD', { synth: leadSynth }, lead, { dly: 0.3 });
  },
};
