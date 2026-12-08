// The "social" layer: generated creators, titles, tags and counts. All of it is
// derived from the beat's index and seed, so it is stable and needs no server.

import { rng, hashN } from './rng.js';
import { keyName, SCALE_LABEL } from './theory.js';

const ADJECTIVES = [
  'neon', 'velvet', 'midnight', 'golden', 'hollow', 'crystal', 'broken', 'liquid', 'electric', 'silent',
  'sugar', 'bitter', 'faded', 'chrome', 'purple', 'hazy', 'lunar', 'solar', 'toxic', 'sacred',
  'plastic', 'ghost', 'digital', 'analog', 'crimson', 'arctic', 'molten', 'savage', 'tender', 'cosmic',
  'dusty', 'glass', 'static', 'wired', 'slow', 'heavy', 'wild', 'royal', 'feral', 'lucid',
  'magnetic', 'paper', 'silver', 'double', 'lost', 'copper', 'violet', 'restless',
];

const NOUNS = [
  'cascade', 'voltage', 'mirage', 'circuit', 'horizon', 'fever', 'echo', 'pulse', 'orbit', 'bloom',
  'ritual', 'signal', 'drift', 'venom', 'honey', 'thunder', 'ember', 'glacier', 'riot', 'blossom',
  'phantom', 'tempo', 'gravity', 'prism', 'shadow', 'wildfire', 'comet', 'siren', 'halo', 'relic',
  'static', 'monsoon', 'velvet', 'mercury', 'lantern', 'fable', 'tide', 'motor', 'cathedral', 'safari',
  'canyon', 'paradox', 'rapture', 'voyage', 'furnace', 'garden', 'novocaine', 'sequel',
];

const PREFIX = ['lil', 'dj', 'prodby', 'its', 'the', 'yung', 'mc', 'not', 'lady', 'sir', 'baby', 'uncle', 'real', 'just', 'im', ''];
const SUFFIX = ['beats', '.wav', '404', '999', 'music', 'sound', 'x', 'xo', '777', 'onthebeat', 'archive', 'club', 'fm', 'lab', ''];

// Which genres a creator is likely to drift into besides their main one.
const AFFINITY = {
  trap: ['drill', 'boombap'],
  drill: ['trap', 'garage'],
  boombap: ['trap', 'amapiano'],
  house: ['garage', 'techno', 'amapiano'],
  techno: ['house', 'dnb'],
  dnb: ['techno', 'garage'],
  synthwave: ['house', 'boombap'],
  amapiano: ['reggaeton', 'house'],
  reggaeton: ['amapiano', 'trap'],
  garage: ['house', 'dnb', 'boombap'],
};

export const ROSTER_SIZE = 256;
const roster = new Map();

const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// Creator profiles are generated once per id and cached.
export function creator(id) {
  let c = roster.get(id);
  if (c) return c;
  const R = rng(hashN('creator', id));
  const a = R.pick(ADJECTIVES);
  const n = R.pick(NOUNS);
  const form = R.int(0, 4);
  let handle;
  if (form === 0) handle = R.pick(PREFIX) + n;
  else if (form === 1) handle = n + R.pick(SUFFIX);
  else if (form === 2) handle = n + '_' + R.int(10, 999);
  else if (form === 3) handle = a + n;
  else handle = R.pick(PREFIX) + a + n;
  const main = R.pick(Object.keys(AFFINITY));
  const styles = [main];
  for (const s of AFFINITY[main]) if (R.chance(0.5)) styles.push(s);
  c = {
    id,
    handle: '@' + handle,
    name: titleCase(a) + ' ' + titleCase(n),
    main,
    styles,
    hue: Math.floor(R.range(0, 360)),
    followers: Math.floor(Math.pow(10, 2.5 + R() * 4)),
  };
  roster.set(id, c);
  return c;
}

// Which creator posted a given feed index.
export function creatorFor(index) {
  return creator(hashN('beatrot', 'v1', index, 'creator') % ROSTER_SIZE);
}

// Indices (ascending, from 0) whose creator is in `ids`. Grows on demand.
export class FollowingIndex {
  constructor(ids) {
    this.ids = new Set(ids);
    this.list = [];
    this.next = 0;
    this.done = false;
  }
  at(pos) {
    while (this.list.length <= pos && !this.done) this.scan(4096);
    return this.list.length ? this.list[pos % this.list.length] : null;
  }
  scan(count) {
    for (let i = 0; i < count; i++) {
      if (this.ids.has(creatorFor(this.next).id)) this.list.push(this.next);
      this.next++;
    }
  }
}

// Title, caption, tags, and the "posted" age for a beat.
export function makeCaption(R, b) {
  const title = R.pick(ADJECTIVES) + ' ' + R.pick(NOUNS);
  const genre = b.label.toLowerCase().replace(/\s+/g, '');
  const tags = ['#' + genre, ...b.recipe.tags.slice(0, 2).map((t) => '#' + t), '#beatrot'];
  const age = R.chance(0.5) ? R.int(1, 23) + 'h' : R.int(1, 29) + 'd';
  const key = keyName(b.root) + ' ' + SCALE_LABEL[b.scaleName];
  const meta = `${b.bpm} BPM · ${key} · ${b.bars} bars`;
  return { title, tags, age, keyName: key, meta };
}

// Plausible looking engagement numbers, log-distributed.
export function baseLikes(seed) {
  const r = (hashN(seed, 'likes') % 100000) / 100000;
  return Math.floor(Math.pow(10, 2 + 4.4 * r));
}

export function baseShares(seed) {
  const r = (hashN(seed, 'shares') % 100000) / 100000;
  return Math.floor(Math.pow(10, 1 + 3.6 * r));
}

export function formatCount(n) {
  if (n >= 1e6) return trimZero((n / 1e6).toFixed(n >= 1e7 ? 0 : 1)) + 'M';
  if (n >= 1e3) return trimZero((n / 1e3).toFixed(n >= 1e4 ? 0 : 1)) + 'K';
  return String(n);
}

function trimZero(s) {
  return s.endsWith('.0') ? s.slice(0, -2) : s;
}
