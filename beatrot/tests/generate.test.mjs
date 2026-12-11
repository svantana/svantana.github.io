// Generator invariants. Run: node tests/generate.test.mjs
import assert from 'node:assert/strict';
import { generate, seedFor } from '../src/beats/generate.js';
import { GENRE_LIST } from '../src/beats/genres/index.js';

const N = 4000;
const stats = {};
const laneCounts = {};
const strong = [0, 4, 8, 12];
let strongLead = 0;
let strongLeadChord = 0;
let bassInRange = 0;
let bassTotal = 0;

for (let i = 0; i < N; i++) {
  const b = generate(i);
  assert.equal(JSON.stringify(b), JSON.stringify(generate(i)), 'deterministic');
  assert.ok(b.lanes.length >= 4, `${i} ${b.style} has ${b.lanes.length} lanes`);
  assert.ok(b.lanes.length <= 8, `${i} ${b.style} has ${b.lanes.length} lanes`);
  assert.ok(b.lanes.some((l) => l.id === 'kick'), `${i} ${b.style} has no kick`);
  assert.ok(b.bpm >= 70 && b.bpm <= 180, `bpm ${b.bpm}`);
  assert.equal(b.chords.length, b.bars);
  for (const c of b.chords) {
    assert.ok(c.notes.length >= 3, 'chord has at least 3 notes');
    for (const m of c.notes) assert.ok(m >= 30 && m <= 90, `chord note range ${m}`);
  }
  for (const lane of b.lanes) {
    assert.ok(lane.notes.length > 0, `${i} ${b.style} ${lane.id} empty`);
    for (let k = 1; k < lane.notes.length; k++) assert.ok(lane.notes[k].t >= lane.notes[k - 1].t, `${i} ${b.style} ${lane.id} not sorted`);
    for (const n of lane.notes) {
      assert.ok(n.t >= 0 && n.t < b.steps, `${i} ${b.style} ${lane.id} t=${n.t} outside loop`);
      assert.ok(n.v > 0 && n.v <= 1.0001, `${i} ${b.style} ${lane.id} v=${n.v}`);
      assert.ok(n.d > 0, `${i} ${b.style} ${lane.id} d=${n.d}`);
      assert.ok(n.t + n.d <= b.steps + 1e-6, `${i} ${b.style} ${lane.id} note overruns loop: ${n.t}+${n.d}`);
      if (n.p != null) {
        assert.ok(n.p >= 12 && n.p <= 110, `${i} ${b.style} ${lane.id} p=${n.p}`);
        if (lane.id === 'bass') {
          bassTotal++;
          if (n.p >= 24 && n.p <= 52) bassInRange++;
        }
      }
      if (n.ps) {
        assert.ok(n.ps.length >= 2, `${i} ${b.style} ${lane.id} chord hit with ${n.ps.length} notes`);
        for (const p of n.ps) assert.ok(p >= 30 && p <= 90);
      }
      if (lane.id === 'lead' && n.p != null && strong.includes(Math.round(n.t) % 16) && Math.abs(n.t - Math.round(n.t)) < 1e-6) {
        strongLead++;
        const c = b.chord(n.t);
        if (c.pcs.includes(((n.p % 12) + 12) % 12)) strongLeadChord++;
      }
    }
    laneCounts[lane.id] = (laneCounts[lane.id] || 0) + 1;
  }
  const s = (stats[b.style] ||= { n: 0, notes: 0, lanes: 0, bars4: 0, bpm: 0 });
  s.n++;
  s.notes += b.lanes.reduce((a, l) => a + l.notes.length, 0);
  s.lanes += b.lanes.length;
  s.bars4 += b.bars === 4 ? 1 : 0;
  s.bpm += b.bpm;
}

for (const g of GENRE_LIST) {
  const s = stats[g.id];
  assert.ok(s, `${g.id} never generated`);
  console.log(
    `${g.id.padEnd(10)} n=${String(s.n).padStart(4)} notes=${(s.notes / s.n).toFixed(0).padStart(4)} lanes=${(s.lanes / s.n).toFixed(1)} 4bars=${((100 * s.bars4) / s.n).toFixed(0)}% bpm=${(s.bpm / s.n).toFixed(0)}`,
  );
}
console.log('lane usage:', Object.entries(laneCounts).map(([k, v]) => `${k}:${v}`).join(' '));
console.log(`lead strong-beat notes that are chord tones: ${((100 * strongLeadChord) / strongLead).toFixed(1)}% of ${strongLead}`);
console.log(`bass notes in 24..52: ${((100 * bassInRange) / bassTotal).toFixed(1)}% of ${bassTotal}`);

// a beat should read the same whatever the process
assert.equal(seedFor(0), seedFor(0));
console.log('ok');
