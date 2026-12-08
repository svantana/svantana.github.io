// Drum & bass: chopped breakbeat, reese bass, airy pads, sparse delayed lead.
import { PROGRESSIONS } from '../../theory.js';

export default {
  id: 'dnb',
  label: 'Drum & Bass',
  tags: ['jungle', 'liquid', 'rollers'],
  bpm: [170, 178],
  bars: [4, 8],
  swing: [0, 0.03],
  jitter: 0.002,
  scales: ['minor', 'dorian', 'phrygian'],
  progs: PROGRESSIONS.minor,
  root: [43, 53],
  shapes: ['seventh', 'add9', 'triad'],
  voicing: [-5, 17],
  scenes: { warp: 3, tunnel: 2, scope: 1, aurora: 1 },
  kit: { kick: 'punch', snare: 'dnb', hat: 'metal' },
  sidechain: { depth: 0.35, release: 0.1 },
  build(R, b, H) {
    const bars = b.bars;
    const kickPat = R.pick([
      ['x.........x.....', 'x.........x.....', 'x......x..x.....', 'x.........x..x..'],
      ['x.........x.....', 'x....x....x.....', 'x.........x.....', 'x......x..x..x..'],
      ['x.........x.....', 'x.........x.....', 'x.........x.....', 'x....x....x..x..'],
    ]);
    const kick = H.grid(R, kickPat, { bars, vel: 1, jitter: 0.2 });
    const snarePat = R.pick([
      ['....x.......x...', '....x.......x...', '....x.......x...', '....x.......x.-.'],
      ['....x.......x...', '....x.......x.-.', '....x.......x...', '....x..-....x..-'],
      ['....x.......x...', '....x.......x...', '....x.......x.-.', '....x.......x...'],
    ]);
    const snare = H.grid(R, snarePat, { bars, vel: 1, jitter: 0.3 });
    const hat = H.grid(R, R.pick(['x.xxx.x.x.xxxxxx', 'xxxxxxxxxxxxxxxx', 'x.x.x.x.x.x.x.x.', 'x.xxxxxxx.xxxxxx']), { bars, vel: 0.6, velLow: 0.4, jitter: 0.3 });
    const shaker = R.chance(0.4) ? H.grid(R, 'xXxXxXxXxXxXxXxX', { bars, vel: 0.6 }) : [];
    const crash = R.chance(0.6) ? [{ t: 0, d: 1, v: 0.8 }] : [];

    const bass = H.bassLong(R, b, { per: 1, vel: 0.9, oct: 0, move: 0.6 });
    const bassSynth = R.chance(0.8)
      ? { type: 'reese', detune: R.range(8, 20), cutoff: R.range(250, 900), lfo: R.range(0.1, 0.5), lfoDepth: R.range(100, 400) }
      : { type: 'sub', drive: R.range(1, 2), wave: 'sine', release: 0.1, glide: 0.05 };

    const chords = H.sustained(R, b, { hold: 16, vel: 0.7, voices: 4 });
    const chordSynth = { type: 'pad', cutoff: R.range(600, 2000), detune: R.range(6, 16), attack: R.range(0.2, 0.8), release: R.range(0.5, 1.2) };

    const lead = R.chance(0.5)
      ? H.motif(R, b, { lo: b.root + 14, hi: b.root + 36, density: [3, 5], rhythm: [3, 0, 1, 1, 2, 0, 1, 1, 2, 0, 1, 2, 1, 0, 2, 1], vary: 0.25, gate: 0.6, maxDur: 3 })
      : H.arp(R, b, { lo: b.root + 12, hi: b.root + 36, mask: 'x.x.x.x.x.x.x.x.', gate: 0.8, vel: 0.6, octaves: 2 });
    const leadSynth = R.pick([
      { type: 'bell', ratio: R.pick([2, 3, 3.5]), index: R.range(1, 2.5), decay: R.range(0.6, 1.4) },
      { type: 'pluck', wave: 'saw', cutoff: R.range(900, 2000), envAmt: 6, decay: R.range(0.15, 0.3), res: 2, sustain: 0.2 },
    ]);

    H.lane(b, 'kick', 'KICK', { drum: 'kick' }, kick);
    H.lane(b, 'snare', 'SNARE', { drum: 'snare' }, snare);
    H.lane(b, 'hat', 'HATS', { drum: 'hat' }, hat);
    H.lane(b, 'shaker', 'SHKR', { drum: 'shaker' }, shaker);
    H.lane(b, 'crash', 'CRASH', { drum: 'crash' }, crash);
    H.lane(b, 'bass', 'REESE', { synth: bassSynth }, bass);
    H.lane(b, 'pad', 'PAD', { synth: chordSynth }, chords);
    H.lane(b, 'lead', 'LEAD', { synth: leadSynth }, lead, { dly: 0.4 });
  },
};
