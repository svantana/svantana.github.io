// Trap: half-time snare, busy hats with rolls, gliding 808s, sparse dark melody.
import { PROGRESSIONS } from '../../theory.js';

export default {
  id: 'trap',
  label: 'Trap',
  tags: ['808', 'typebeat', 'dark'],
  bpm: [132, 148],
  bars: [4, 4, 8],
  swing: [0, 0.02],
  jitter: 0.004,
  scales: ['minor', 'minor', 'harmMinor', 'phrygian'],
  progs: PROGRESSIONS.minor,
  root: [43, 53],
  shapes: ['triad', 'triad', 'seventh', 'power'],
  voicing: [-6, 14],
  scenes: { wall: 3, tunnel: 2, aurora: 1, kaleido: 1, warp: 1 },
  kit: { kick: 'knock', snare: 'trap', hat: 'metal' },
  sidechain: { depth: 0.5, release: 0.18 },
  build(R, b, H) {
    const bars = b.bars;
    const kickPat = R.pick([
      'x.........o.....',
      'x....o....o.....',
      'x..o......x.....',
      'x.......o..o....',
      'x....x.....o....',
      'x.........x..o..',
    ]);
    const kick = H.grid(R, kickPat, { bars, jitter: 0.3 });
    for (let bar = 0; bar < bars; bar++) {
      if (R.chance(0.55)) kick.push({ t: bar * 16 + R.pick([3, 6, 7, 10, 11, 13, 14]), d: 1, v: 0.7 + R() * 0.25 });
    }

    const snare = H.grid(R, '........x.......', { bars, vel: 1, jitter: 0.25 });
    if (R.chance(0.6)) snare.push(...H.roll(R, (bars - 1) * 16 + 12, 4, R.pick([4, 6, 8]), { v0: 0.3, v1: 0.8 }));
    if (R.chance(0.35)) snare.push(...H.roll(R, (bars - 1) * 16 + 7, 1, 2, { v0: 0.25, v1: 0.4 }));

    const hat = H.trapHats(R, bars, { rollP: R.range(0.2, 0.45) });
    const ohat = H.grid(R, '..:...:...:...:.', { bars, vel: 0.6 });

    const bass = H.bass808(R, b, kick, { slide: R.range(0.3, 0.6), move: R.range(0.2, 0.4) });

    const chords = R.chance(0.6)
      ? H.sustained(R, b, { hold: 16, vel: 0.7, voices: 4 })
      : H.comp(R, b, { patterns: [R.pick(['x.....x...x.....', 'x.......x.....x.', 'x..x......x.....'])], gate: [2, 6], vel: 0.75 });
    const chordSynth = R.chance(0.5)
      ? { type: 'keys', cutoff: R.range(600, 1400), detune: R.range(5, 12), sub: 0.2, attack: 0.01, release: 0.3 }
      : { type: 'pad', cutoff: R.range(500, 1400), detune: R.range(7, 14), attack: R.range(0.1, 0.5), release: 0.6 };

    const lead = H.motif(R, b, {
      lo: b.root + 10,
      hi: b.root + 31,
      density: [4, 7],
      rhythm: [3, 0, 2, 2, 1, 0, 2, 1, 2, 0, 2, 2, 1, 0, 2, 1],
      vary: 0.2,
      gate: 0.7,
      maxDur: 3,
    });
    const leadSynth = R.pick([
      { type: 'bell', ratio: R.pick([2, 3, 3.5, 4.2]), index: R.range(1.2, 3), decay: R.range(0.4, 1.0) },
      { type: 'pluck', wave: 'saw', cutoff: R.range(700, 1800), envAmt: 5, decay: R.range(0.15, 0.35), res: 2, sustain: 0.2 },
      { type: 'epiano', index: R.range(1, 2), tine: 0.3, decay: R.range(1, 2) },
    ]);

    H.lane(b, 'kick', 'KICK', { drum: 'kick' }, kick);
    H.lane(b, 'snare', 'SNARE', { drum: 'snare' }, snare);
    H.lane(b, 'hat', 'HATS', { drum: 'hat' }, hat);
    H.lane(b, 'ohat', 'OPEN', { drum: 'ohat' }, ohat);
    H.lane(b, 'bass', '808', { synth: { type: 'sub', drive: R.range(1.5, 3), wave: 'sine', release: R.range(0.05, 0.12), glide: R.range(0.04, 0.1) } }, bass);
    H.lane(b, 'chords', 'KEYS', { synth: chordSynth }, chords);
    H.lane(b, 'lead', 'LEAD', { synth: leadSynth }, lead);
  },
};
