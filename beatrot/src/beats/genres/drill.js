// Drill: sliding 808s on nearly every note, displaced snares, sparse stuttering hats.
import { PROGRESSIONS } from '../../theory.js';

export default {
  id: 'drill',
  label: 'Drill',
  tags: ['ukdrill', 'nydrill', 'slide'],
  bpm: [140, 147],
  bars: [4, 4, 8],
  swing: [0, 0.01],
  jitter: 0.003,
  scales: ['minor', 'harmMinor', 'phrygian'],
  progs: [PROGRESSIONS.minor[0], PROGRESSIONS.minor[3], PROGRESSIONS.minor[5], PROGRESSIONS.minor[7], PROGRESSIONS.minor[8]],
  root: [41, 50],
  shapes: ['triad', 'power', 'seventh'],
  voicing: [-6, 14],
  scenes: { tunnel: 3, wall: 2, warp: 1, rings: 1 },
  kit: { kick: 'knock', snare: 'trap', hat: 'metal' },
  sidechain: { depth: 0.5, release: 0.15 },
  build(R, b, H) {
    const bars = b.bars;
    const kickPat = R.pick(['x..x....x..x....', 'x.......x..x....', 'x..x.....x.x....', 'x....x....x.....', 'x.....x..x...x..']);
    const kick = H.grid(R, kickPat, { bars, jitter: 0.25 });
    for (let bar = 0; bar < bars; bar++) {
      if (R.chance(0.4)) kick.push({ t: bar * 16 + R.pick([7, 10, 13]), d: 1, v: 0.7 + R() * 0.2 });
    }

    // the snare lands on 3, and sometimes gets pushed late
    const snarePats = [
      ['........x.......', '........x.......', '...........x....', '........x.......'],
      ['........x.......', '.............x..', '........x.......', '........x.......'],
      ['........x.......', '........x.......', '........x.......', '...........x....'],
      ['........x.......', '........x.......', '........x.......', '........x.......'],
    ];
    const snare = [];
    const sp = R.pick(snarePats);
    for (let bar = 0; bar < bars; bar++) {
      const p = sp[bar % sp.length];
      const s = p.indexOf('x');
      snare.push({ t: bar * 16 + s + (R() - 0.5) * 0.5, d: 1, v: 1 });
    }
    if (R.chance(0.5)) snare.push(...H.roll(R, (bars - 1) * 16 + 13, 3, R.pick([3, 4, 6]), { v0: 0.3, v1: 0.75 }));

    const hat = H.drillHats(R, bars);
    const bass = H.bass808(R, b, kick, { slide: R.range(0.6, 0.9), move: R.range(0.4, 0.6), short: 0.4 });

    const chords = R.chance(0.5)
      ? H.sustained(R, b, { hold: 16, vel: 0.65, voices: 4 })
      : H.comp(R, b, { patterns: [R.pick(['x.....x...x.....', 'x.......x.....x.', 'x.....x.....x...'])], gate: [3, 8], vel: 0.7 });
    const chordSynth = R.pick([
      { type: 'keys', cutoff: R.range(500, 1100), detune: R.range(4, 10), sub: 0.15, attack: 0.008, release: 0.35 },
      { type: 'bell', ratio: R.pick([1, 2, 3]), index: R.range(1, 2.2), decay: R.range(0.8, 1.6) },
      { type: 'epiano', index: R.range(1, 1.8), tine: 0.25, decay: R.range(1.2, 2.2) },
    ]);

    const lead = H.motif(R, b, {
      lo: b.root + 12,
      hi: b.root + 30,
      density: [3, 6],
      rhythm: [3, 0, 1, 2, 0, 0, 2, 1, 0, 2, 0, 2, 1, 0, 2, 1],
      vary: 0.25,
      gate: 0.65,
      maxDur: 2,
    });
    const leadSynth = R.pick([
      { type: 'bell', ratio: R.pick([2, 3, 3.5, 5.4]), index: R.range(1.5, 3.5), decay: R.range(0.5, 1.2) },
      { type: 'pluck', wave: 'square', cutoff: R.range(800, 1600), envAmt: 6, decay: R.range(0.1, 0.25), res: 3, sustain: 0.15 },
    ]);

    H.lane(b, 'kick', 'KICK', { drum: 'kick' }, kick);
    H.lane(b, 'snare', 'SNARE', { drum: 'snare' }, snare);
    H.lane(b, 'hat', 'HATS', { drum: 'hat' }, hat);
    H.lane(b, 'bass', '808', { synth: { type: 'sub', drive: R.range(2, 3.5), wave: 'sine', release: R.range(0.04, 0.1), glide: R.range(0.06, 0.14) } }, bass);
    H.lane(b, 'chords', 'KEYS', { synth: chordSynth }, chords);
    H.lane(b, 'lead', 'LEAD', { synth: leadSynth }, lead);
  },
};
