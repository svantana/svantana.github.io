// Techno: pounding kick, offbeat hats, a rolling bass, minimal stabs drenched in delay.
import { PROGRESSIONS } from '../../theory.js';

export default {
  id: 'techno',
  label: 'Techno',
  tags: ['warehouse', 'hypnotic', 'rave'],
  bpm: [126, 136],
  bars: [4, 8],
  swing: [0, 0.03],
  jitter: 0.0015,
  scales: ['minor', 'phrygian', 'dorian'],
  progs: [[0, 0, 0, 0], [0, 0, 5, 5], [0, 0, 3, 3], [0, 0, 0, 6], [0, 5, 0, 6], [0, 1, 0, 1]],
  root: [43, 52],
  shapes: ['triad', 'power', 'sus2'],
  voicing: [-5, 14],
  scenes: { rings: 3, scope: 2, tunnel: 2, wall: 1 },
  kit: { kick: 'deep', snare: 'clap', hat: 'noise' },
  sidechain: { depth: 0.7, release: 0.3 },
  build(R, b, H) {
    const bars = b.bars;
    const kick = H.grid(R, 'x...x...x...x...', { bars, vel: 1 });
    const hat = H.grid(R, 'xxxxxxxxxxxxxxxx', { bars, vel: 0.6, velLow: 0.35, jitter: 0.2 });
    const ohat = H.grid(R, '..x...x...x...x.', { bars, vel: 0.8, jitter: 0.2 });
    const clap = H.grid(R, ['................', '....x.......x...', '................', '....x.......x..-'], { bars: bars, vel: 0.85, jitter: 0.2 });
    const ride = R.chance(0.5) ? H.grid(R, 'x...x...x...x...', { bars, vel: 0.7 }) : [];
    const perc = H.grid(R, R.pick(['....x..x....x...', '..x....x....x..x', '.......x.x......', '..x...x....x....']), { bars, vel: 0.6, jitter: 0.3 });

    const bassPat = R.pick(['x.xxx.xxx.xxx.xx', '..x...x...x...x.', 'x.x.x.x.x.x.x.x.', 'xxxxxxxxxxxxxxxx', '..xx..xx..xx..xx']);
    const bass = H.grid(R, bassPat, { bars, vel: 0.8, velLow: 0.5, jitter: 0.2 }).map((n) => ({
      ...n,
      d: 0.7,
      p: b.bassPitch(b.chord(n.t).deg) + (R.chance(0.08) ? 12 : 0),
    }));
    const bassSynth = R.chance(0.6)
      ? { type: 'pluck', wave: 'saw', cutoff: R.range(140, 300), envAmt: 3, decay: R.range(0.08, 0.18), res: 3, sustain: 0.15 }
      : { type: 'sub', drive: R.range(1.5, 3), wave: 'triangle', release: 0.04, glide: 0.05 };

    const chords = H.comp(R, b, {
      patterns: [R.pick(['..x.......x.....', '.....x........x.', '...x....x.......', '..x......x....x.', '........x.......'])],
      gate: 1,
      vel: 0.8,
      voices: 2,
    });
    const chordSynth = { type: 'stab', cutoff: R.range(500, 1200), envAmt: R.range(4, 9), decay: R.range(0.12, 0.25), detune: R.range(10, 20) };

    const lead = R.chance(0.65)
      ? H.arp(R, b, { lo: b.root + 12, hi: b.root + 36, mask: R.pick(['x.xxx.x.x.xxxxxx', 'xxxxxxxxxxxxxxxx', 'x.x.x.xxx.x.x.x.', 'xx.x..xxx.x..xxx']), gate: 0.7, vel: 0.55, octaves: 2 })
      : [];
    const leadSynth = R.pick([
      { type: 'pluck', wave: 'square', cutoff: R.range(600, 1400), envAmt: 5, decay: R.range(0.08, 0.2), res: 4, sustain: 0.1 },
      { type: 'acid', wave: 'square', cutoff: R.range(300, 600), res: R.range(10, 16), envMod: R.range(6, 14), decay: R.range(0.1, 0.2) },
    ]);

    // a noise sweep rises through the last bar of the loop
    const riser = [{ t: (bars - 1) * 16, d: 16, v: 1 }];

    H.lane(b, 'kick', 'KICK', { drum: 'kick' }, kick);
    H.lane(b, 'clap', 'CLAP', { drum: 'clap' }, clap);
    H.lane(b, 'hat', 'HATS', { drum: 'hat' }, hat);
    H.lane(b, 'ohat', 'OPEN', { drum: 'ohat' }, ohat);
    H.lane(b, 'ride', 'RIDE', { drum: 'ride' }, ride);
    H.lane(b, 'perc', 'RIM', { drum: 'rim' }, perc);
    H.lane(b, 'bass', 'BASS', { synth: bassSynth }, bass);
    H.lane(b, 'chords', 'STAB', { synth: chordSynth }, chords, { dly: 0.4, rev: 0.35 });
    H.lane(b, 'lead', 'LEAD', { synth: leadSynth }, lead, { dly: 0.35 });
    H.lane(b, 'fx', 'RISE', { fx: 'riser' }, riser);
  },
};
