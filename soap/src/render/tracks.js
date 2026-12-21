import { CIRCLE, CIRCLE_RATIO, COMPACT, GRID_SIZE, LABEL_COLOR, LABEL_SIZE, FONT, BUFFER_ALPHA, PLAYHEAD, PLAYHEAD_ERASE, PLAYHEAD_RECORD, EDITHEAD, KEY_HIGHLIGHT, INK, ROW_LINE_WIDTH, METER_W, METER_H, INACTIVE_ALPHA, RATES } from '../config.js';
import { state } from '../state.js';
import { home } from '../keyboard.js';
import { expansion, reveal, unfoldingNotes } from './transition.js';
import { ctx, view } from './canvas.js';
import { colOf } from './geometry.js';
import { capsule, dot, drawNotes } from './glyphs.js';
import { drawMeter, drawMaster, drawPicker, drawLabels, drawPatternProps, drawSliderPill } from './panels.js';
import { drawGenie } from './genie.js';
import { meter, patchControls } from '../engine.js';
import { patternOf, rowOf } from '../pattern.js';

// Control overlay (shown while C is held): each control is a rounded
// rectangle exactly covering a 1-wide, 4-high column of grid circles,
// aligned to the drawn circle columns (offset by `off`, like the notes)
// on every other column, the group roughly centered both ways. The value
// fill rises from the bottom and exactly fills the rectangle at maximum.
// The control name runs vertically inside, drawn in CIRCLE over the fill
// and INK over the background.
function drawControlOverlay(t, ox, oy, cell, steps, off, nc) {
  if (!t.sound || !t.sound.patch) return;
  const controls = patchControls(t.sound.patch);
  if (!controls || !controls.length) return;
  const n = controls.length;
  const rows = Math.min(4, steps);
  const rectW = cell, rectH = rows * cell;
  const top = oy + Math.round((steps - rows) / 2) * cell;
  const startCol = Math.max(0, Math.round((nc - ((n - 1) * 2 + 1)) / 2));
  const sel = Math.max(0, Math.min(n - 1, t.ctrlSel || 0));
  controls.forEach((c, i) => {
    const x = ox + (off + startCol + i * 2) * cell;
    const raw = t.ctrls && c.name in t.ctrls ? t.ctrls[c.name] : c.default;
    const norm = Math.max(0, Math.min(1, (raw - c.range[0]) / ((c.range[1] - c.range[0]) || 1)));
    drawSliderPill(x, top, rectW, rectH, c.name, norm, i === sel, cell);
  });
}

// Focused pattern property (steps/rate) as a single centered pill, shown
// while C is held instead of the synth controls.
function drawPatternPropSlider(t, p, ox, oy, cell, steps, off, nc, x0, w, r) {
  const rows = Math.min(4, steps);
  const isSteps = state.patProp === 0;
  const norm = isSteps
    ? (p.steps - 1) / 15
    : RATES.indexOf(p.rate) / (RATES.length - 1);
  // Right of the steps/rate number circles (see drawPatternProps geometry).
  const R = r * 2;
  const right = ox + (off + nc - 0.5) * cell + r;
  const x = Math.min(right + 4 * R + Math.round(cell * 0.5), x0 + w - 8 - cell);
  const top = oy + Math.round((steps - rows) / 2) * cell;
  drawSliderPill(x, top, cell, rows * cell, null,
    Math.max(0, Math.min(1, norm)), true, cell);
}

export function drawMain(t, x0, w, oy, cell, r, erasing, progress) {
  const p = patternOf(t), steps = p.steps;
  const S = cell * 16, ox = x0 + (w - S) / 2;
  const nc = t.sound.kind === 'kit' ? t.sound.n : home.length, off = (16 - nc) / 2;
  // Dimmed grid: pattern-property focus or the control overlay — one flag
  // drives both the alpha and the suppression of the row/root lines.
  const dimmed = state.patProp >= 0 || state.ctrlOverlay;
  const gridA = (dimmed ? 0.5 : 1) * reveal(progress, 0.36, 0.9);
  ctx.globalAlpha = gridA;
  if (!dimmed) {
    ctx.strokeStyle = CIRCLE;
    ctx.lineWidth = cell * ROW_LINE_WIDTH;
    for (let y = 0; y < steps; y += 4) {
      ctx.beginPath();
      ctx.moveTo(ox + (off + 0.5) * cell, oy + (y + 0.5) * cell);
      ctx.lineTo(ox + (off + nc - 0.5) * cell, oy + (y + 0.5) * cell);
      ctx.stroke();
    }
    // root notes (C) get a line through their column
    if (t.sound.kind !== 'kit') for (let k = 0; k < nc; k++) {
      if ((((k + 7 * t.oct + t.sh) % 7) + 7) % 7) continue;
      const x = ox + (off + k + 0.5) * cell;
      ctx.beginPath();
      ctx.moveTo(x, oy + 0.5 * cell);
      ctx.lineTo(x, oy + (steps - 0.5) * cell);
      ctx.stroke();
    }
  }
  for (let y = 0; y < steps; y++)
    for (let x = 0; x < nc; x++) dot(ox + (off + x + 0.5) * cell, oy + (y + 0.5) * cell, r, CIRCLE);
  const playRow = rowOf(t);
  ctx.globalAlpha = gridA;
  if (progress < 0.92) {
    unfoldingNotes(t, x0 + w / 2, oy, cell, r, progress / 0.92);
    return;
  }
  for (let x = 0; x < nc; x++) dot(ox + (off + x + 0.5) * cell, oy + (playRow + 0.5) * cell, r, erasing ? PLAYHEAD_ERASE : state.recording ? PLAYHEAD_RECORD : PLAYHEAD);
  drawNotes(t.buffer, BUFFER_ALPHA * gridA, t, ox, oy, cell, r, steps);
  for (const k in state.held) {
    const h = state.held[k];
    if (!h.rec || h.track !== t) continue;
    const s = Math.round(h.onset * p.rate) % steps;
    const l = Math.max(1, Math.min(steps - s, Math.round((performance.now() - h.t0) / 1000 * state.bpm / 60 * p.rate)));
    capsule({ deg: h.deg, start: s, len: l }, BUFFER_ALPHA * gridA, t, ox, oy, cell, r);
  }
  drawNotes(t.notes, gridA, t, ox, oy, cell, r, steps);
  const editing = state.playing && state.edit != null;
  const edit = editing ? Math.max(0, Math.min(steps - 1, state.edit)) : playRow;
  ctx.globalAlpha = gridA;
  if (state.sel && (!state.playing || editing)) {
    const lo = Math.max(0, Math.min(steps - 1, Math.min(state.sel.a, state.sel.b)));
    const hi = Math.max(0, Math.min(steps - 1, Math.max(state.sel.a, state.sel.b)));
    for (let y = lo; y <= hi; y++)
      for (let x = 0; x < nc; x++) dot(ox + (off + x + 0.5) * cell, oy + (y + 0.5) * cell, r, erasing ? PLAYHEAD_ERASE : PLAYHEAD);
  }
  if (editing) for (let x = 0; x < nc; x++)
    dot(ox + (off + x + 0.5) * cell, oy + (edit + 0.5) * cell, r, erasing ? PLAYHEAD_ERASE : EDITHEAD);
  if (!state.playing || editing) for (const k in state.held) {
    const h = state.held[k];
    if (h.track === t) dot(ox + (colOf(t, h.deg) + 0.5) * cell, oy + (edit + 0.5) * cell, r, KEY_HIGHLIGHT);
  }
  ctx.globalAlpha = 1;
  drawLabels(ox, oy + S, cell, nc, off, t.sound.kind !== 'kit');
  if (state.ctrlOverlay && !state.genie) {
    if (state.patProp >= 0) drawPatternPropSlider(t, p, ox, oy, cell, steps, off, nc, x0, w, r);
    else drawControlOverlay(t, ox, oy, cell, steps, off, nc);
  }
  drawPatternProps(p, ox + (off + nc - 0.5) * cell + r, oy, cell, r);
  const pf = cell * LABEL_SIZE, py = oy - cell * 0.5;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = state.mode === 1 ? 1 : INACTIVE_ALPHA;
  t.patterns.forEach((_, i) => {
    const px = ox + (off + i + 0.5) * cell;
    if (i === t.pat) dot(px, py, r, CIRCLE);
    ctx.fillStyle = LABEL_COLOR;
    ctx.font = pf + 'px ' + FONT;
    ctx.fillText(String.fromCharCode(65 + i), px, py);
  });
  ctx.globalAlpha = 1;
  ctx.fillStyle = LABEL_COLOR;
  ctx.font = pf + 'px ' + FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  if (!state.genie) ctx.fillText(t.sound.name, x0 + w / 2, innerHeight - 8);
}
export function drawCompact(t, x0, oy, cell) {
  const p = patternOf(t), steps = p.steps, px = x0 + (COMPACT - 16) / 2;
  const cl = c => Math.max(0, Math.min(15, c));
  for (const [list, a] of [[t.buffer, BUFFER_ALPHA], [t.notes, 1]]) {
    ctx.globalAlpha = a;
    ctx.fillStyle = INK;
    for (const n of list) {
      if (n.start >= steps) continue;
      ctx.fillRect(px + cl(colOf(t, n.deg)), oy + n.start * cell, 2, Math.min(n.len, steps - n.start) * cell);
    }
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = state.recording ? PLAYHEAD_RECORD : PLAYHEAD;
  ctx.fillRect(px, oy + rowOf(t) * cell, 16, cell);
}
function fadeSurface(t, x, w, height, progress, start = 0.25) {
  if (progress >= 1) return;
  ctx.fillStyle = t.color;
  ctx.globalAlpha = 1 - reveal(progress, start, 1);
  ctx.fillRect(x, 0, w, height);
  ctx.globalAlpha = 1;
}

export function draw() {
  const W = innerWidth, H = innerHeight;
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  const cw = Math.max(COMPACT, W - COMPACT * (state.tracks.length - 1));
  const shares = expansion(state.tracks, state.cur, performance.now(), cw - COMPACT);
  let boundary = 0;
  const S = Math.min(cw, H) * GRID_SIZE, cell = S / 16, r = cell * CIRCLE_RATIO, oy = (H - S) / 2;
  const erasing = (state.eHeld && state.meta) || state.bs;
  let x = 0;
  state.tracks.forEach((t, i) => {
    boundary += COMPACT + shares[i] * (cw - COMPACT);
    const w = Math.round(boundary) - x;
    const left = x + (w - cw) / 2;
    const progress = Math.max(0, Math.min(1, shares[i]));
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, 0, w, H);
    ctx.clip();
    ctx.fillStyle = t.color;
    ctx.fillRect(x, 0, w, H);
    if (t.master) {
      if (progress > 0) {
        drawMaster(left, cw, oy, cell, r);
        fadeSurface(t, x, w, H, progress);
      }
    } else if (progress > 0) {
      if (!t.sound || t.picking) {
        drawPicker(t, left, cw, cell);
        fadeSurface(t, x, w, H, progress);
      } else {
        drawMain(t, left, cw, oy, cell, r, erasing, progress);
        if (progress < 1) {
          const columns = t.sound.kind === 'kit' ? t.sound.n : home.length;
          ctx.save();
          ctx.beginPath();
          ctx.rect(x, 0, w, H);
          ctx.rect(x + (w - columns * cell) / 2, oy, columns * cell, S);
          ctx.clip('evenodd');
          fadeSurface(t, x, w, H, progress, 0.92);
          ctx.restore();
        }
      }
    } else if (t.sound) drawCompact(t, x, oy, cell);
    ctx.fillStyle = LABEL_COLOR;
    ctx.font = cell * LABEL_SIZE + 'px ' + FONT;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.globalAlpha = state.mode === 0 ? 1 : INACTIVE_ALPHA;
    ctx.fillText(String(i), x + 6, 6);
    ctx.globalAlpha = 1;
    drawMeter(x + w - 6 - METER_W, H - 6 - METER_H, t.master ? meter.level : t.level || 0);
    ctx.restore();
    x += w;
  });
  if (state.genie) drawGenie(state.genie.track);
}
