import { CIRCLE, CIRCLE_RATIO, COMPACT, GRID_SIZE, LABEL_COLOR, LABEL_SIZE, FONT, BUFFER_ALPHA, PLAYHEAD, PLAYHEAD_ERASE, PLAYHEAD_RECORD, EDITHEAD, KEY_HIGHLIGHT, ROW_LINE_WIDTH, METER_W, METER_H, INACTIVE_ALPHA, RATES } from '../config.js';
import { state } from '../state.js';
import { home } from '../keyboard.js';
import { ctx, view } from './canvas.js';
import { colOf } from './geometry.js';
import { capsule, dot, drawNotes } from './glyphs.js';
import { drawMeter, drawMaster, drawPicker, drawLabels, drawPatternProps, drawSliderPill } from './panels.js';
import { drawGenie } from './genie.js';
import { meter, patchControls } from '../engine.js';
import { endOf, localPos, patternOf, rowOf } from '../pattern.js';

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

export function drawMain(t, x0, w, oy, cell, r, erasing) {
  const p = patternOf(t), steps = p.steps;
  const S = cell * 16, ox = x0 + (w - S) / 2;
  const nc = t.sound.kind === 'kit' ? t.sound.n : home.length, off = (16 - nc) / 2;
  // Dimmed grid: pattern-property focus or the control overlay — one flag
  // drives both the alpha and the suppression of the row/root lines.
  const dimmed = state.patProp >= 0 || state.ctrlOverlay;
  const gridA = dimmed ? 0.5 : 1;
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

const envelopes = new WeakMap();

function noteIntensity(note, active, now) {
  let env = envelopes.get(note);
  if (!env && !active) return 0;
  if (!env || env.active !== active) {
    env = { active, start: now, from: env?.value ?? 0 };
    envelopes.set(note, env);
  }
  const t = Math.min(1, (now - env.start) / (active ? 20 : 180));
  env.value = env.from + ((active ? 1 : 0) - env.from) * t;
  if (!active && t === 1) envelopes.delete(note);
  return env.value;
}

export function drawCompact(t, x0, oy, cell) {
  const { steps, rate } = patternOf(t), pos = localPos(t), now = performance.now();
  const head = oy + pos * cell;
  const color = state.previewColors[t.colorIndex];
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.32;
  for (let k = 0; k < steps; k += 4) {
    ctx.fillRect(x0, oy + k * cell, 2.5, 1);
  }

  for (const [list, alpha] of [[t.buffer, BUFFER_ALPHA], [t.notes, 1]]) {
    for (const n of list) {
      const end = Math.min(steps, endOf(list, n, t.sound.kind === 'mono'));
      if (end <= n.start) continue;
      const active = state.playing && pos >= n.start && pos < end;
      const fade = noteIntensity(n, active, now);
      const elapsed = (pos - n.start) * 60000 / (state.bpm * rate);
      const pulse = active ? Math.exp(-elapsed / 85) : 0;
      const col = Math.max(0, Math.min(15, colOf(t, n.deg)));
      const cx = x0 + COMPACT / 2 + col - 7.5;
      const short = end - n.start <= 1;
      const h = (end - n.start) * cell;
      const gap = short ? h / 4 : Math.min(1.5, h * 0.1);
      const width = 3 + pulse * 1.25;
      const top = oy + n.start * cell + gap;
      ctx.fillStyle = color;
      ctx.globalAlpha = alpha * 0.46;
      ctx.beginPath();
      ctx.roundRect(cx - width / 2, top, width, h - 2 * gap, width / 2);
      ctx.fill();
      if (!fade) continue;
      ctx.save();
      ctx.clip();
      ctx.fillStyle = state.activePreviewColors[t.colorIndex];
      ctx.globalAlpha = alpha * fade;
      const fill = active && !short ? Math.max(width, head - top) : h;
      ctx.fillRect(cx - width / 2, top, width, fill);
      ctx.restore();
      if (active && head >= top && head <= top + h - 2 * gap) {
        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#fff';
        ctx.fillRect(cx - width / 2 - 1, head - 0.9, width + 2, 1.8);
      }
    }
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = state.recording ? PLAYHEAD_RECORD : 'rgba(255,255,255,0.73)';
  ctx.fillRect(x0, head - 0.5, COMPACT, 1);
}
export function draw() {
  const W = innerWidth, H = innerHeight;
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  const cw = Math.max(COMPACT, W - COMPACT * (state.tracks.length - 1));
  const S = Math.min(cw, H) * GRID_SIZE, cell = S / 16, r = cell * CIRCLE_RATIO, oy = (H - S) / 2;
  const erasing = (state.eHeld && state.meta) || state.bs;
  const margin = 8;
  let x = 0;
  state.tracks.forEach((t, i) => {
    const w = i === state.cur ? cw : COMPACT;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, 0, w, H);
    ctx.clip();
    const folded = i !== state.cur;
    const preview = folded && !t.master;
    ctx.fillStyle = t.color;
    ctx.fillRect(x, 0, w, H);
    if (preview && !t.notes.length && !t.buffer.length) {
      ctx.fillStyle = 'rgba(255,255,255,0.26)';
      ctx.fillRect(x, 0, w, H);
    }
    if (i > 0) {
      ctx.fillStyle = 'rgba(0,0,0,0.065)';
      ctx.fillRect(x, 0, 1, H);
    }
    if (t.master) {
      if (i === state.cur) drawMaster(x, w, oy, cell, r);
    } else if (i === state.cur) {
      if (!t.sound || t.picking) drawPicker(t, x, w, cell);
      else drawMain(t, x, w, oy, cell, r, erasing);
    } else if (t.sound) drawCompact(t, x, oy, cell);
    ctx.fillStyle = preview ? state.previewColors[t.colorIndex] : LABEL_COLOR;
    ctx.font = cell * LABEL_SIZE + 'px ' + FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.globalAlpha = state.mode === 0 ? 1 : preview ? 0.62 + 0.32 * (t.level || 0) : INACTIVE_ALPHA;
    const label = String(i);
    const top = margin + ctx.measureText(label).actualBoundingBoxAscent;
    ctx.fillText(label, x + COMPACT / 2, top);
    ctx.globalAlpha = 1;
    drawMeter(x + w - 6 - METER_W, H - 6 - METER_H, t.master ? meter.level : t.level || 0);
    ctx.restore();
    x += w;
  });
  if (state.genie) drawGenie(state.genie.track);
}
