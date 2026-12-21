import { ctx } from './canvas.js';
import { capsule } from './glyphs.js';
import { colOf } from './geometry.js';
import { BUFFER_ALPHA, INK } from '../config.js';
import { endOf, patternOf } from '../pattern.js';

export const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let selected, start, from, shares = [];

// Distribute the space left after each track gets its compact width.
// A new selection starts from the last painted frame, even mid-transition.
export function expansion(tracks, current, now, travel) {
  const target = tracks[current];
  if (selected !== target || shares.length !== tracks.length) {
    from = shares.length === tracks.length ? shares.slice() : null;
    start = now;
    selected = target;
  }
  const elapsed = now - start;
  if (elapsed >= 240 || reducedMotion.matches || travel <= 0) from = null;
  let remaining = 0;
  if (from) {
    // Damped spring with a first peak at 150 ms. Limit overshoot on wide screens.
    const phase = Math.PI * elapsed / 150;
    const decay = 1.65;
    remaining = Math.exp(-decay * phase) * (Math.cos(phase) + decay * Math.sin(phase));
    if (remaining < 0) remaining = 4 * Math.tanh(remaining * travel / 4) / travel;
  }
  shares.length = tracks.length;
  for (let i = 0; i < tracks.length; i++) {
    shares[i] = (from ? from[i] * remaining : 0) + (i === current ? 1 - remaining : 0);
  }
  return shares;
}

export function reveal(progress, start, end) {
  const x = Math.max(0, Math.min(1, (progress - start) / (end - start)));
  return x * x * (3 - 2 * x);
}

// Keep time vertical while each note moves from its preview to its grid column.
export function unfoldingNotes(t, center, oy, cell, r, progress) {
  const { steps } = patternOf(t);
  const mono = t.sound.kind === 'mono';
  const compact = 1 - progress;
  for (const [list, alpha] of [[t.buffer, BUFFER_ALPHA], [t.notes, 1]]) {
    for (const n of list) {
      const len = Math.min(steps, endOf(list, n, mono)) - n.start;
      if (len <= 0) continue;
      const col = colOf(t, n.deg) - 7.5;
      const offset = Math.max(-7.5, Math.min(7.5, col));
      const x = center + offset * compact + col * cell * progress;
      const inset = len === 1 ? cell / 4 : Math.min(1.5, cell * 0.1);
      const gap = inset * compact + (cell / 2 - r) * progress;
      const radius = 1.5 * compact + r * progress;
      const top = oy + n.start * cell + gap;
      const height = cell * len - 2 * gap;
      const opacity = alpha * (0.46 + 0.54 * progress);
      const color = t.idleColor || INK;
      if (len <= 1) {
        ctx.globalAlpha = opacity;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.roundRect(x - radius, top, radius * 2, height, radius);
        ctx.fill();
      } else {
        // Use the normal note renderer with a moving origin and row spacing.
        const spacing = (height - 2 * radius) / (len - 1);
        const ox = x - (col + 8) * spacing;
        const oy = top + radius - (n.start + 0.5) * spacing;
        capsule({ ...n, len, openness: progress }, opacity, t, ox, oy, spacing, radius, color);
      }
    }
  }
  ctx.globalAlpha = 1;
}
