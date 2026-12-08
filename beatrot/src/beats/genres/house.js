// House: four on the floor, offbeat bass, filtered stabs, a strong sidechain pump.
import { PROGRESSIONS } from '../../theory.js';

const CONGA = 52; // E3, base pitch of the conga sample

export default {
  id: 'house',
  label: 'House',
  tags: ['deephouse', 'groove', 'dance'],
  bpm: [120, 127],
  bars: [4, 4, 8],
  swing: [0.02, 0.07],
  jitter: 0.002,
  scales: ['minor', 'dorian', 'mixolydian', 'major'],
  root: [45, 57],
  shapes: ['triad', 'seventh', 'add9'],
  voicing: [-5, 17],
  scenes: { lava: 3, kaleido: 2, rings: 2, wall: 1 },
  kit: { kick: 'punch', snare: 'clap', hat: 'noise' },
  sidechain: { depth: 0.6, release: 0.26 },
  build(R, b, H) {
    const bars = b.bars;
    const kick = H.grid(R, 'x...x...x...x...', { bars, vel: 1 });
    const clap = H.grid(R, '....x.......x...', { bars, vel: 0.9, jitter: 0.2 });
    if (R.chance(0.5)) clap.push({ t: (bars - 1) * 16 + 14, d: 1, v: 0.6 });
    const hat = H.grid(R, R.pick(['x.x.x.x.x.x.x.x.', 'x.xxx.x.x.xxxxx.', 'x.x.x.xxx.x.x.x.']), { bars, vel: 0.7, velLow: 0.45, jitter: 0.4 });
    const ohat = H.grid(R, '..x...x...x...x.', { bars, vel: 0.75, jitter: 0.3 });

    const percPat = R.pick(['..x....x..x.....', '...x..x....x..x.', '..x..x....x..x..', '.....x..x.....x.']);
    const perc = H.grid(R, percPat, { bars, vel: 0.7, jitter: 0.5 }).map((n) => ({ ...n, p: CONGA + R.pick([0, 0, 2, 4]) }));

    const bass = R.chance(0.7)
      ? H.grid(R, R.pick(['..x...x...x...x.', '..x...x...x..xx.', '..x..xx...x...x.', '..x...x..xx...x.']), { bars, vel: 0.9, jitter: 0.3 }).map((n) => ({
          ...n,
          d: 0.8,
          p: b.bassPitch(b.chord(n.t).deg + (n.t % 16 >= 12 && R.chance(0.3) ? R.pick([4, 6]) : 0)),
        }))
      : H.bassPluck(R, b, { patterns: ['x..x..x...x..x..', 'x.x..x....x..x..', 'x..x....x.x...x.'], gate: 0.6, passing: 0.3 });
    const bassSynth = R.chance(0.7)
      ? { type: 'pluck', wave: 'saw', cutoff: R.range(220, 500), envAmt: 4, decay: R.range(0.12, 0.25), res: 2, sustain: 0.1 }
      : { type: 'acid', wave: 'saw', cutoff: R.range(200, 400), res: R.range(8, 13), envMod: R.range(5, 10), decay: R.range(0.15, 0.3) };

    const chords = H.comp(R, b, {
      patterns: [R.pick(['..x..x....x..x..', '..x...x...x..x..', '....x.....x..x..', '..x..x..x...x...', 'x.....x....x..x.'])],
      gate: 1.2,
      vel: 0.85,
      jitter: 0.3,
    });
    const chordSynth = R.pick([
      { type: 'stab', cutoff: R.range(600, 1400), envAmt: R.range(3, 7), decay: R.range(0.15, 0.3), detune: R.range(8, 16) },
      { type: 'organ', click: 0.3, vibrato: 0.5 },
      { type: 'epiano', index: R.range(1, 2), tine: 0.4, decay: R.range(0.8, 1.6) },
    ]);

    const lead = R.chance(0.55)
      ? R.chance(0.5)
        ? H.arp(R, b, { lo: b.root + 12, hi: b.root + 36, mask: R.pick(['x.xxx.x.x.xxxxxx', 'x.x.x.x.x.x.x.x.', 'xx.xxx.xxx.xxxxx']), gate: 0.8, vel: 0.7, octaves: 2 })
        : H.motif(R, b, { lo: b.root + 12, hi: b.root + 32, density: [4, 7], rhythm: [2, 0, 2, 1, 2, 0, 2, 1, 2, 0, 2, 1, 2, 0, 2, 2], vary: 0.2, gate: 0.6, maxDur: 2 })
      : [];
    const leadSynth = R.pick([
      { type: 'pluck', wave: 'saw', cutoff: R.range(900, 2200), envAmt: 6, decay: R.range(0.15, 0.3), res: 2, sustain: 0.2 },
      { type: 'bell', ratio: R.pick([2, 3]), index: R.range(1, 2.5), decay: R.range(0.3, 0.8) },
      { type: 'super', cutoff: R.range(1800, 4000), spread: R.range(10, 20), sustain: 0.4 },
    ]);

    H.lane(b, 'kick', 'KICK', { drum: 'kick' }, kick);
    H.lane(b, 'clap', 'CLAP', { drum: 'clap' }, clap);
    H.lane(b, 'hat', 'HATS', { drum: 'hat' }, hat);
    H.lane(b, 'ohat', 'OPEN', { drum: 'ohat' }, ohat);
    H.lane(b, 'perc', 'PERC', { drum: 'conga' }, perc);
    H.lane(b, 'bass', 'BASS', { synth: bassSynth }, bass);
    H.lane(b, 'chords', 'STAB', { synth: chordSynth }, chords);
    H.lane(b, 'lead', 'LEAD', { synth: leadSynth }, lead, { dly: 0.2 });
  },
};
