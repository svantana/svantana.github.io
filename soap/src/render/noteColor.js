import { state } from '../state.js';
import { localPos } from '../pattern.js';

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

function noteTint(idle, playing, intensity) {
  if (!intensity) return idle;
  if (intensity >= 1) return playing;
  return `color-mix(in oklch, ${playing} ${intensity * 100}%, ${idle})`;
}

export function noteColor(t, list, n, end) {
  const pos = state.playing && list === t.notes ? localPos(t) : -1;
  const intensity = noteIntensity(n, pos >= n.start && pos < end, performance.now());
  return noteTint(t.idleColor, t.playingColor, intensity);
}
