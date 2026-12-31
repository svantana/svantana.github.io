import { MASTER_COLOR, DEFAULT_SHIFT } from './config.js';
import { setGain } from './engine.js';
import { HARMONIES, palette } from './themes.js';

const defaultHue = 40;

export const state = {
  bpm: 100,
  playing: false,
  recording: false,
  meta: false,
  fresh: false,
  eHeld: false,
  eStart: 0,
  bs: false,
  mode: 2, // arrow mode: 0 track-select, 1 pattern-select, 2 pattern-edit
  sel: null, // selected rows in pattern-edit: { a, b }
  edit: null, // detached edit marker row during playback; null = follows playhead
  swing: 0,
  gainPct: 100,
  harmony: 0,
  hue: defaultHue,
  activePreviewColors: palette(HARMONIES[0], defaultHue, 0.4, 1.1),
  previewColors: palette(HARMONIES[0], defaultHue, 0.55, 1.1),
  colors: palette(HARMONIES[0], defaultHue),
  propSel: 0,
  patProp: -1, // focused pattern property: -1 none, 0 steps, 1 rate
  genie: null, // open pattern generator: { track, pattern, original, density, complexity, qd, qc, seed }
  ctrlOverlay: false, // true only while C is held: control-slider overlay over the pattern grid
  beat: 0,
  held: {},
  tracks: [],
  cur: 1
};

function applyTheme() {
  state.activePreviewColors = palette(HARMONIES[state.harmony], state.hue, 0.4, 1.1);
  state.previewColors = palette(HARMONIES[state.harmony], state.hue, 0.55, 1.1);
  state.colors = palette(HARMONIES[state.harmony], state.hue);
  for (const t of state.tracks) {
    if (!t.master) t.color = state.colors[t.colorIndex];
  }
  document.documentElement.style.setProperty('--bg', state.colors[0]);
}

// Global properties, listed on the master track (swing delays every other 16th, up to half a step)
export const PROPS = [
  { name: 'bpm', min: 40, max: 240, step: 1, get: () => state.bpm, set: v => { state.bpm = v; } },
  { name: 'swing', min: 0, max: 100, step: 5, unit: '%', get: () => state.swing, set: v => { state.swing = v; } },
  { name: 'gain', min: 0, max: 100, step: 5, unit: '%', get: () => state.gainPct, set: v => { state.gainPct = v; setGain(v / 100); } },
  { name: 'harmony', min: 0, max: HARMONIES.length - 1, step: 1, wrap: true,
    get: () => state.harmony, format: v => HARMONIES[v], set: v => { state.harmony = v; applyTheme(); } },
  { name: 'hue', min: 0, max: 359, step: 1, shiftStep: 15, wrap: true,
    get: () => state.hue, format: v => v + '°',
    set: v => {
      state.hue = v;
      applyTheme();
    } }
];

export function mkPattern(notes = [], buffer = []) {
  return { notes, buffer, steps: 16, rate: 4 };
}
export function mkTrack(color) {
  return {
    patterns: [mkPattern()], pat: 0,
    get notes() { return this.patterns[this.pat].notes; },
    set notes(v) { this.patterns[this.pat].notes = v; },
    get buffer() { return this.patterns[this.pat].buffer; },
    set buffer(v) { this.patterns[this.pat].buffer = v; },
    oct: 0, sh: DEFAULT_SHIFT, color,
    sound: null, picking: false, pick: { col: 0, row: 0 }, voice: null,
    ctrls: null, ctrlSel: 0 // per-patch control values (by name) + selected slider
  };
}
export function newTrack() {
  // Keep each track's palette slot when other tracks are deleted.
  const free = state.colors.findIndex((_, i) => !state.tracks.some(t => t.colorIndex === i));
  const index = free < 0 ? (state.tracks.length - 1) % state.colors.length : free;
  const track = mkTrack(state.colors[index]);
  track.colorIndex = index;
  state.tracks.push(track);
}
export const master = mkTrack(MASTER_COLOR);
master.master = true; // track 0: no sequencer, shows the main out meter
state.tracks.push(master);
newTrack();
