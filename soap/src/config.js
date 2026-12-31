// ---- Design parameters ----
export const CIRCLE = '#f4efe0';          // idle circles
export const MASTER_COLOR = '#d9d3bf';    // background of the master track
export const INK = '#242531';
export const DEFAULT_SHIFT = -4;          // default note grid: root note sits on key G (column 4)
export const COMPACT = 24;                // width in px of tracks that are not selected
export const GRID_SIZE = 0.72;            // grid size as a fraction of the shorter side of the current track
export const CIRCLE_RATIO = 0.46;         // circle radius as a fraction of the cell size (0.5 = touching)
export const BUFFER_ALPHA = 0.5;          // opacity of captured, not yet written notes
export const PLAYHEAD = 'rgba(255,255,255,0.55)';   // play marker
export const PLAYHEAD_ERASE = INK + '99';  // play marker while erasing
export const PLAYHEAD_RECORD = INK + 'b3'; // play marker while recording
export const EDITHEAD = INK + '80';           // detached edit marker while playing
export const KEY_HIGHLIGHT = INK + '73';    // grid circle under a held key, while paused
export const LABEL_SIZE = 0.5;            // the one text size everywhere: fraction of the cell size (note-label size)
export const LABEL_COLOR = INK;           // keyboard and meta labels
export const METER_W = 8;                 // px, per-track level meter in the bottom right corner
export const METER_H = 72;                // px
export const INACTIVE_ALPHA = 0.35;       // opacity of the labels of the arrow modes that are not selected
export const CONNECTOR_WIDTH = 0.5;       // shared grid and note line width, as a fraction of the circle radius
export const ROW_LINE_WIDTH = CIRCLE_RATIO * CONNECTOR_WIDTH;
export const FONT = "'Inter', sans-serif"; // bold for headlines, standard weight otherwise; tabular numbers via @font-face in index.html
export const GENIE_STEPS = 16;            // the Genie's density/complexity control is a 16 by 16 grid
export const GENIE_SENSITIVITY = 1 / 700; // share of the density/complexity range per pixel of mouse movement
export const CTRL_SELECT_PX = 40;   // px of horizontal mouse movement per selected control
export const CTRL_VALUE_PX = 600;   // px of vertical mouse movement for a control's full range
export const PROP_SCROLL_PX = 24;   // px of vertical mouse movement per step of a selected property (bpm, steps, …)

// Pattern properties: rows per beat, and the legal rates (steps per beat)
export const RATES = [1 / 8, 1 / 4, 1 / 2, 1, 2, 3, 4, 6, 8];
export const RATE_LABELS = ['1/8', '1/4', '1/2', '1', '2', '3', '4', '6', '8'];
export const rateLabel = v => RATE_LABELS[RATES.indexOf(v)] || String(v);

export const SCALE = [0, 2, 4, 5, 7, 9, 11];
// Middle keyboard row, left to right. Labels and extra keys are learned from the browser's layout map
// where it has one, and from keys the user presses. The two keys after L are assumed to exist,
// and show an empty square until their label is known.
export const MIDDLE = ['KeyA','KeyS','KeyD','KeyF','KeyG','KeyH','KeyJ','KeyK','KeyL','Semicolon','Quote','Backslash'];
export const DEFAULT_LABEL = { Semicolon: '□', Quote: '□', Backslash: '□' };

// Sound presets. `patch` is the AudioVM preset id (soap/presets/<patch>.py,
// compiled to soap/engine/presets/<patch>.json); all DSP runs in the C++
// SoapEngine. Meta tracks are not sound generators; they control other tracks.
export const KINDS = ['mono', 'poly', 'kit', 'meta'];
export const KIND_ID = { mono: 1, poly: 2, kit: 3, meta: 4 };
export const PRESETS = {
  mono: [
    { name: 'Sine', patch: 'mono-sine' },
    { name: 'Saw', patch: 'mono-saw' },
    { name: 'Square', patch: 'mono-square' },
    { name: 'Triangle', patch: 'mono-triangle' }
  ],
  poly: [
    { name: 'Pad', patch: 'poly-pad' },
    { name: 'Strings', patch: 'poly-strings' },
    { name: 'Organ', patch: 'poly-organ' },
    { name: 'Keys', patch: 'poly-keys' }
  ],
  kit: [
    { name: '808', patch: 'kit-808', n: 8 },
    { name: 'Acoustic', patch: 'kit-acoustic', n: 9 },
    { name: 'Lo-fi', patch: 'kit-lofi', n: 5 }
  ],
  meta: [
    { name: 'Transpose', control: 'transpose' }
  ]
};
