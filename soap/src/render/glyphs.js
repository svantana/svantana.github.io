import { INK, CONNECTOR_WIDTH } from '../config.js';
import { ctx } from './canvas.js';
import { colOf } from './geometry.js';
import { state } from '../state.js';
import { cutBy, localPos } from '../pattern.js';

export function capsule(n, alpha, t, ox, oy, cell, r) {
  const x = ox + (colOf(t, n.deg) + 0.5) * cell;
  const y1 = oy + (n.start + 0.5) * cell, y2 = oy + (n.start + n.len - 0.5) * cell;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = INK;
  ctx.beginPath();
  const link = r * (2 + (CONNECTOR_WIDTH - 2) * (n.openness ?? 1));
  if (n.len > 1) ctx.rect(x - link / 2, y1, link, y2 - y1);
  for (let i = 0; i < n.len; i++) {
    const y = y1 + i * cell;
    ctx.moveTo(x + r, y);
    ctx.arc(x, y, r, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.globalAlpha = 1;
}
export function dot(x, y, r, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

// Notes of a list; on mono tracks a cut-off note ends where the note that cuts it begins,
// joined to it by a horizontal bar on the boundary between the two rows
export function drawNotes(list, alpha, t, ox, oy, cell, r, steps = 16) {
  const pos = state.playing && list === t.notes && !reducedMotion.matches ? localPos(t) : -1;
  let marker;
  const mono = t.sound && t.sound.kind === 'mono';
  for (const n of list) {
    if (n.start >= steps) continue;
    const maxLen = Math.min(n.len, steps - n.start);
    const m = mono ? cutBy(list, n) : null;
    if (!m || m.start >= n.start + maxLen) { capsule({ ...n, len: maxLen }, alpha, t, ox, oy, cell, r); continue; }
    capsule({ deg: n.deg, start: n.start, len: m.start - n.start }, alpha, t, ox, oy, cell, r);
    const y = oy + m.start * cell;
    const x1 = ox + (colOf(t, n.deg) + 0.5) * cell, x2 = ox + (colOf(t, m.deg) + 0.5) * cell;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = ctx.fillStyle;
    const half = cell / 2;
    const bend = Math.min(r * 0.78, Math.abs(x2 - x1) / 2);
    ctx.lineWidth = r * CONNECTOR_WIDTH;
    const path = new Path2D();
    path.moveTo(x1, y - half);
    if (bend) {
      path.arcTo(x1, y, x2, y, bend);
      path.arcTo(x2, y, x2, y + half, bend);
    }
    path.lineTo(x2, y + half);
    ctx.stroke(path);
    ctx.globalAlpha = 1;
    const phase = pos - m.start;
    if (phase >= 0 && phase < 1) {
      const length = cell + Math.abs(x2 - x1) + (Math.PI - 4) * bend;
      marker = { phase, length, path };
    }
  }
  if (marker) {
    const { phase, length, path } = marker;
    ctx.save();
    ctx.strokeStyle = '#fff';
    ctx.globalAlpha = alpha * Math.sin(Math.PI * phase);
    ctx.lineWidth = r * 0.32;
    ctx.lineCap = 'round';
    ctx.setLineDash([0.01, length + 1]);
    ctx.lineDashOffset = -phase * length;
    ctx.stroke(path);
    ctx.restore();
  }
}
