import { INK, CONNECTOR_WIDTH, FILLET_RADIUS, OUTER_RADIUS } from '../config.js';
import { ctx } from './canvas.js';
import { colOf } from './geometry.js';
import { cutBy } from '../pattern.js';

import { noteColor } from './noteColor.js';

export function capsule(n, alpha, t, ox, oy, cell, r, color = INK) {
  const x = ox + (colOf(t, n.deg) + 0.5) * cell;
  const y1 = oy + (n.start + 0.5) * cell, y2 = oy + (n.start + n.len - 0.5) * cell;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y1, r, Math.PI, 0);
  ctx.arc(x, y2, r, 0, Math.PI);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
}
export function dot(x, y, r, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}
// Notes of a list; on mono tracks a cut-off note ends where the note that cuts it begins,
// joined to it by a horizontal bar on the boundary between the two rows
export function drawNotes(list, alpha, t, ox, oy, cell, r, steps = 16) {
  const mono = t.sound && t.sound.kind === 'mono';
  for (const n of list) {
    if (n.start >= steps) continue;
    const maxLen = Math.min(n.len, steps - n.start);
    const m = mono ? cutBy(list, n) : null;
    const color = noteColor(t, list, n, Math.min(n.start + maxLen, m?.start ?? steps));
    if (!m || m.start >= n.start + maxLen) { capsule({ ...n, len: maxLen }, alpha, t, ox, oy, cell, r, color); continue; }
    capsule({ deg: n.deg, start: n.start, len: m.start - n.start }, alpha, t, ox, oy, cell, r, color);
    const y = oy + m.start * cell;
    const x1 = ox + (colOf(t, n.deg) + 0.5) * cell, x2 = ox + (colOf(t, m.deg) + 0.5) * cell;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = INK;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1;
    const paint = () => { ctx.fill(); ctx.stroke(); }; // the hairline stroke closes seams between the pieces
    ctx.beginPath();
    const th = r * CONNECTOR_WIDTH;
    ctx.rect(Math.min(x1, x2), y - th / 2, Math.abs(x2 - x1), th);
    paint();
    // concave arcs that blend the bar into the end of the first note and the start of the second
    const s = Math.sign(x2 - x1) || 1, R = r * FILLET_RADIUS, h = th / 2;
    const yA = oy + (m.start - 0.5) * cell, yB = oy + (m.start + 0.5) * cell;
    const dx = Math.sqrt((r + R) ** 2 - (y - h - R - yA) ** 2);
    const fillet = (px, py, cx, cy, baseY) => {
      const a0 = Math.atan2(py - cy, px - cx);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(cx + R * Math.cos(a0), cy + R * Math.sin(a0));
      ctx.arc(cx, cy, R, a0, baseY < cy ? -Math.PI / 2 : Math.PI / 2, s > 0);
      ctx.lineTo(px, baseY);
      ctx.closePath();
      paint();
    };
    fillet(x1, yA, x1 + s * dx, y - h - R, y - h);
    fillet(x2, yB, x2 - s * dx, y + h + R, y + h);
    // outer arcs: the first note's outer edge keeps going and rounds into the underside of the bar,
    // and the top of the bar rounds into the second note's outer edge
    const ro = Math.min(r, r * OUTER_RADIUS), xo1 = x1 - s * r, xo2 = x2 + s * r;
    ctx.beginPath();
    ctx.moveTo(xo1, yA);
    ctx.lineTo(xo1, y + h - ro);
    ctx.arc(xo1 + s * ro, y + h - ro, ro, s > 0 ? Math.PI : 0, Math.PI / 2, s > 0);
    ctx.lineTo(x1, y + h);
    ctx.lineTo(x1, yA);
    ctx.closePath();
    paint();
    ctx.beginPath();
    ctx.moveTo(xo2, yB);
    ctx.lineTo(xo2, y - h + ro);
    ctx.arc(xo2 - s * ro, y - h + ro, ro, s > 0 ? 0 : Math.PI, -Math.PI / 2, s > 0);
    ctx.lineTo(x2, y - h);
    ctx.lineTo(x2, yB);
    ctx.closePath();
    paint();
    ctx.globalAlpha = 1;
  }
}
