import { CIRCLE, CIRCLE_RATIO, LABEL_COLOR, LABEL_SIZE, FONT, INACTIVE_ALPHA, KINDS, PRESETS, METER_W, METER_H, INK, rateLabel } from '../config.js';
import { state, PROPS } from '../state.js';
import { home } from '../keyboard.js';
import { ctx } from './canvas.js';
import { dot } from './glyphs.js';

export function drawMeter(x, y, lv) {
  ctx.beginPath();
  ctx.roundRect(x, y, METER_W, METER_H, METER_W / 2);
  ctx.fillStyle = CIRCLE;
  ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = INK;
  ctx.fillRect(x, y + METER_H * (1 - lv), METER_W, METER_H * lv);
  ctx.restore();
}
// One vertical slider pill: exactly covers its rectangle (1 grid column
// wide, 4 rows high when aligned to the grid), the value fill rises from
// the bottom and exactly fills it at maximum. If a name is given it runs
// vertically inside, CIRCLE over the fill and INK over the background;
// property sliders pass no name (their value is labeled elsewhere).
// Selected gets a red outline.
export function drawSliderPill(x, top, rectW, rectH, name, norm, selected, cell) {
  ctx.save();
  const radius = Math.min(18, rectW * 0.45);
  const fontPx = Math.max(9, Math.round(Math.min(cell * LABEL_SIZE, (rectH - 16) / Math.max(1, (name || '').length * 0.72))));
  const fillTop = top + rectH * (1 - norm);
  ctx.beginPath();
  ctx.roundRect(x, top, rectW, rectH, radius);
  ctx.fillStyle = CIRCLE;
  ctx.globalAlpha = 0.82;
  ctx.fill();
  ctx.globalAlpha = 1;
  if (norm > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, top, rectW, rectH, radius);
    ctx.clip();
    ctx.fillStyle = INK;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(x, fillTop, rectW, top + rectH - fillTop);
    ctx.restore();
  }
  ctx.beginPath();
  ctx.roundRect(x, top, rectW, rectH, radius);
  ctx.strokeStyle = selected ? INK : CIRCLE;
  ctx.lineWidth = selected ? 4 : 3;
  ctx.stroke();
  const pass = (y0, y1, style) => {
    if (y1 - y0 <= 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y0, rectW, y1 - y0);
    ctx.clip();
    ctx.translate(x + rectW / 2, top + rectH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = style;
    ctx.font = fontPx + 'px ' + FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, 0, 0);
    ctx.restore();
  };
  if (name) {
    pass(fillTop, top + rectH, CIRCLE);
    pass(top, fillTop, INK);
  }
  ctx.restore();
}

export function drawMaster(x0, w, oy, cell, r) {
  const cx = x0 + w / 2, fs = cell * LABEL_SIZE, lh = fs * 2.2, bw = Math.min(w * 0.4, fs * 8);
  ctx.textBaseline = 'middle';
  const gap = lh * 0.5;
  let y = innerHeight / 2 - ((PROPS.length - 1) * lh + gap) / 2;
  PROPS.forEach((p, i) => {
    if (p.name === 'harmony') {
      ctx.fillStyle = INK + '33';
      ctx.fillRect(cx - bw, Math.round(y - (lh - gap) / 2), 2 * bw, 1);
      y += gap;
    }
    const sel = i === state.propSel;
    if (sel) {
      ctx.fillStyle = CIRCLE;
      ctx.beginPath();
      ctx.roundRect(cx - bw - fs, y - lh * 0.4, 2 * (bw + fs), lh * 0.8, lh * 0.4);
      ctx.fill();
    }
    ctx.fillStyle = LABEL_COLOR;
    ctx.font = fs + 'px ' + FONT;
    ctx.textAlign = 'left';
    ctx.fillText(p.name, cx - bw, y);
    ctx.textAlign = 'right';
    ctx.fillText(p.format ? p.format(p.get()) : p.get() + (p.unit || ''), cx + bw, y);
    y += lh;
  });
  const spacing = fs * 1.25;
  state.colors.forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx + (i - (state.colors.length - 1) / 2) * spacing,
      y, fs * 0.46, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.fillStyle = LABEL_COLOR;
  if (state.ctrlOverlay) {
    const p = PROPS[state.propSel];
    const norm = Math.max(0, Math.min(1, (p.get() - p.min) / ((p.max - p.min) || 1)));
    const pillX = Math.min(cx + bw + Math.round(cell * 0.6), x0 + w - 8 - cell);
    drawSliderPill(pillX, oy + 6 * cell, cell, 4 * cell, null, norm, true, cell);
  }
  ctx.font = fs + 'px ' + FONT;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText('master', cx, innerHeight - 8);
}
export function drawPatternProps(p, color, row, right, oy, cell, r) {
  const face = `color-mix(in oklab, ${CIRCLE} 92%, ${color})`;
  const tone = `oklch(from ${color} calc(l * 0.55) calc(c * 1.1) h)`;
  const accent = `oklch(from ${color} calc(l * 0.4) calc(c * 1.1) h)`;
  // Match the top and bottom edges of the first two grid rows.
  const R = cell / 2 + r, cy = oy + cell, orbit = R * 0.81;
  const tau = 2 * Math.PI;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = cell * LABEL_SIZE + 'px ' + FONT;
  for (let i = 0; i < 2; i++) {
    const cx = right + cell * (1.32 + i * 2.2);
    const focused = state.patProp === i;
    const alpha = focused ? 1 : state.patProp < 0 ? 0.84 : 0.45;
    ctx.globalAlpha = alpha;
    dot(cx, cy, R, face);
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText(i ? 'rate' : 'steps', cx, oy - cell * 0.5);
    ctx.fillStyle = tone;
    ctx.fillText(i ? rateLabel(p.rate) : String(p.steps), cx, cy);
    ctx.strokeStyle = tone;
    ctx.lineWidth = R * 0.045;
    if (focused) {
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, tau);
      ctx.stroke();
    }
    if (i === 0) {
      for (let k = 0; k < 16; k++) {
        const angle = tau * k / 16;
        const x = cx + orbit * Math.sin(angle), y = cy - orbit * Math.cos(angle);
        ctx.globalAlpha = k < p.steps ? alpha : alpha * 0.16;
        dot(x, y, R * (k === row ? 0.105 : 0.059), k === row ? accent : tone);
        if (k === row) dot(x, y, R * 0.058, '#fff');
      }
    } else {
      ctx.globalAlpha = alpha * 0.35;
      ctx.beginPath();
      ctx.arc(cx, cy, orbit, 0, tau);
      ctx.stroke();
      // One revolution per 16 steps, continuous across odd-length loops.
      const angle = tau * state.beat * p.rate / 16;
      ctx.globalAlpha = alpha;
      dot(cx + orbit * Math.sin(angle), cy - orbit * Math.cos(angle), R * 0.08, accent);
    }
  }
  ctx.restore();
}
export function drawPicker(t, x0, w, cell) {
  const H = innerHeight, fs = cell * LABEL_SIZE, lh = fs * 2, colW = Math.min(w / KINDS.length, fs * 9);
  const rows = 1 + Math.max(...KINDS.map(k => PRESETS[k].length));
  const y0 = H / 2 - rows * lh / 2 + lh / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  KINDS.forEach((kind, c) => {
    const cx = x0 + w / 2 + (c - (KINDS.length - 1) / 2) * colW;
    ctx.fillStyle = LABEL_COLOR;
    ctx.font = 'bold ' + fs + 'px ' + FONT;
    ctx.fillText(kind, cx, y0);
    PRESETS[kind].forEach((p, r) => {
      const y = y0 + (r + 1) * lh, sel = t.pick.col === c && t.pick.row === r;
      if (sel) {
        ctx.fillStyle = CIRCLE;
        ctx.beginPath();
        ctx.roundRect(cx - colW * 0.45, y - lh * 0.4, colW * 0.9, lh * 0.8, lh * 0.4);
        ctx.fill();
      }
      ctx.fillStyle = LABEL_COLOR;
      ctx.font = fs + 'px ' + FONT;
      ctx.fillText(p.name, cx, y);
    });
  });
  const S = cell * 16, ox = x0 + (w - S) / 2, oy = (H - S) / 2;
  const kind = KINDS[t.pick.col], preset = PRESETS[kind][t.pick.row];
  const nc = kind === 'kit' ? preset.n : home.length, off = (16 - nc) / 2;
  drawLabels(ox, oy + S, cell, nc, off, kind !== 'kit');
}
export function drawLabels(ox, bottom, cell, nc, off, roots) {
  if (state.genie) return;
  const fs = cell * LABEL_SIZE, y = bottom + cell * 0.5;
  const bold = 'bold ' + fs + 'px ' + FONT, plain = fs + 'px ' + FONT;
  const t = state.tracks[state.cur];
  ctx.fillStyle = LABEL_COLOR;
  ctx.textBaseline = 'middle';
  const word = (s, cx) => {
    ctx.textAlign = 'left';
    ctx.font = bold;
    const a = ctx.measureText(s[0]).width;
    ctx.font = plain;
    const b = ctx.measureText(s.slice(1)).width;
    const x = cx - (a + b) / 2;
    ctx.font = bold;
    ctx.fillText(s[0], x, y);
    ctx.font = plain;
    ctx.fillText(s.slice(1), x + a, y);
  };
  if (state.meta && !state.genie) {
    const slots = [
      ['Record', true],
      ['Keep', state.tracks[state.cur].buffer.length > 0],
      ['Erase', true],
      ['Duplicate', true],
      ['Genie', true]
    ];
    slots.forEach(([label, show], i) => {
      if (show) word(label, ox + cell * (2.5 + i * 3));
    });
  } else {
    ctx.textAlign = 'center';
    ctx.font = plain;
    ctx.globalAlpha = state.mode === 2 ? 1 : INACTIVE_ALPHA;    home.slice(0, nc).forEach((hk, k) => {
      const x = ox + (off + k + 0.5) * cell, a = ctx.globalAlpha;
      if (roots && ((((k + 7 * t.oct + t.sh) % 7) + 7) % 7) === 0) {
        ctx.globalAlpha = a * 0.5;
        dot(x, y, cell * CIRCLE_RATIO, CIRCLE);
        ctx.globalAlpha = a;
      }
      if (state.held[hk.code]) dot(x, y, cell * CIRCLE_RATIO, CIRCLE);
      ctx.fillStyle = LABEL_COLOR;
      ctx.fillText(hk.label, x, y);
    });
    ctx.globalAlpha = 1;
  }
}
