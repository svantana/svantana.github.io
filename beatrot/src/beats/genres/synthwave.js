// Synthwave: gated snare, driving 8th-note bass, arpeggios, big pads, tom fills.
import { PROGRESSIONS } from '../../theory.js';

const TOM = 52; // starting pitch of the tom fill

export default {
  id: 'synthwave',
  label: 'Synthwave',
  tags: ['retro', 'outrun', '80s'],
  bpm: [96, 116],
  bars: [4, 4, 8],
  swing: [0, 0.02],
  jitter: 0.002,
  scales: ['minor', 'dorian', 'major'],
  root: [45, 55],
  shapes: ['triad', 'triad', 'seventh'],
  voicing: [-5, 17],
  scenes: { grid: 5, tunnel: 1, warp: 1 },
  kit: { kick: 'punch', snare: 'gated', hat: 'noise' },
  sidechain: { depth: 0.4, release: 0.2 },
  build(R, b, H) {
    const bars = b.bars;
    const kick = H.grid(R, R.pick(['x...x...x...x...', 'x...x...x...x...', 'x...x...x...x..x']), { bars, vel: 1 });
    const snare = H.grid(R, '....x.......x...', { bars, vel: 1, jitter: 0.15 });
    const hat = H.grid(R, R.pick(['xxxxxxxxxxxxxxxx', 'x.x.x.x.x.x.x.x.']), { bars, vel: 0.6, velLow: 0.4 });
    const ohat = R.chance(0.4) ? H.grid(R, '..x...x...x...x.', { bars, vel: 0.6 }) : [];
    const crash = [{ t: 0, d: 1, v: 0.9 }];

    // descending toms close the loop
    const toms = [];
    const fillSteps = [8, 10, 12, 13, 14, 15];
    for (let i = 0; i < fillSteps.length; i++) {
      toms.push({ t: (bars - 1) * 16 + fillSteps[i], d: 1, p: TOM - i * 2, v: 0.7 + i * 0.05 });
    }

    const bass = H.bassPulse(R, b, { every: 2, octUp: 0.2, gate: 0.7 });
    const bassSynth = { type: 'pluck', wave: 'saw', cutoff: R.range(300, 900), envAmt: 4, decay: R.range(0.12, 0.25), res: 2, sustain: 0.25 };

    const chords = H.sustained(R, b, { hold: 16, vel: 0.7 });
    const chordSynth = { type: 'pad', cutoff: R.range(800, 2400), detune: R.range(8, 18), attack: R.range(0.1, 0.5), release: R.range(0.4, 1) };

    const arpNotes = H.arp(R, b, {
      lo: b.root + 12,
      hi: b.root + 40,
      mask: R.pick(['xxxxxxxxxxxxxxxx', 'xx.xxx.xxxxxxxx.', 'x.x.x.x.x.x.x.x.']),
      gate: 0.85,
      vel: 0.65,
      octaves: 2,
    });
    const arpSynth = R.pick([
      { type: 'super', cutoff: R.range(1500, 4500), spread: R.range(10, 22), sustain: 0.5 },
      { type: 'pluck', wave: 'square', cutoff: R.range(1200, 3000), envAmt: 5, decay: R.range(0.15, 0.3), res: 2, sustain: 0.3 },
    ]);

    const lead = R.chance(0.45)
      ? H.motif(R, b, { lo: b.root + 19, hi: b.root + 40, density: [4, 7], rhythm: [3, 0, 2, 1, 2, 0, 2, 2, 1, 0, 2, 1, 2, 0, 2, 1], vary: 0.2, gate: 0.8, maxDur: 4 })
      : [];
    const leadSynth = { type: 'keys', cutoff: R.range(1200, 3000), detune: R.range(8, 16), sub: 0, attack: 0.02, release: 0.3 };

    H.lane(b, 'kick', 'KICK', { drum: 'kick' }, kick);
    H.lane(b, 'snare', 'SNARE', { drum: 'snare' }, snare, { rev: 0.5 });
    H.lane(b, 'hat', 'HATS', { drum: 'hat' }, hat);
    H.lane(b, 'ohat', 'OPEN', { drum: 'ohat' }, ohat);
    H.lane(b, 'crash', 'CRASH', { drum: 'crash' }, crash);
    H.lane(b, 'tom', 'TOMS', { drum: 'tom' }, toms);
    H.lane(b, 'bass', 'BASS', { synth: bassSynth }, bass);
    H.lane(b, 'pad', 'PAD', { synth: chordSynth }, chords);
    H.lane(b, 'arp', 'ARP', { synth: arpSynth }, arpNotes, { dly: 0.25 });
    H.lane(b, 'lead', 'LEAD', { synth: leadSynth }, lead, { dly: 0.3 });
  },
};
