// Per-beat look: which shader scene, which colours, which motion parameters.
// Lane colours for the piano roll come from the same palette.

export const SCENES = ['aurora', 'tunnel', 'lava', 'wall', 'grid', 'kaleido', 'liquid', 'rings', 'warp', 'caustics', 'scope', 'silk'];

// Colour relationships. Each returns the hues of the three accent colours.
const SCHEMES = {
  analog: (h) => [h, h + 28, h + 56],
  comp: (h) => [h, h + 12, h + 180],
  triad: (h) => [h, h + 120, h + 240],
  split: (h) => [h, h + 150, h + 210],
  neon: (h) => [h, h + 60, h + 180],
};

export function makeVisual(R, recipe, laneCount) {
  const sceneName = R.weighted(Object.keys(recipe.scenes), (k) => recipe.scenes[k]);
  const scene = SCENES.indexOf(sceneName);
  const schemeName = R.pick(Object.keys(SCHEMES));
  const hue = R.range(0, 360);
  const hues = SCHEMES[schemeName](hue);
  const sat = schemeName === 'neon' ? [0.95, 1.0] : [0.72, 0.95];
  const a = hsl(hues[0], R.range(sat[0], sat[1]), R.range(0.54, 0.62));
  const b = hsl(hues[1], R.range(sat[0], sat[1]), R.range(0.56, 0.64));
  const c = hsl(hues[2], Math.min(1, R.range(sat[0], sat[1]) + 0.05), R.range(0.64, 0.72));
  const d = hsl(hue + R.range(-30, 30), R.range(0.55, 0.8), R.range(0.14, 0.22));
  const bg = hsl(hue, R.range(0.35, 0.6), R.range(0.03, 0.055));

  // lane colours: walk through the scheme hues with a little jitter
  const lanes = [];
  for (let i = 0; i < laneCount; i++) {
    const h = hues[i % hues.length] + R.range(-18, 18) + Math.floor(i / hues.length) * 22;
    lanes.push(css(hsl(h, R.range(0.75, 0.95), R.range(0.58, 0.68))));
  }

  return {
    scene,
    sceneName,
    scheme: schemeName,
    hue,
    palette: { bg, a, b, c, d },
    lanes,
    css: { a: css(a), b: css(b), c: css(c), bg: css(bg) },
    params: [R(), R(), R(), R()],
    brightness: R.range(0.8, 1.0),
  };
}

// h, s, l in 0..1 (h in degrees / 360) -> [r, g, b] in 0..1
export function hsl(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = h / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let rgb;
  if (hp < 1) rgb = [c, x, 0];
  else if (hp < 2) rgb = [x, c, 0];
  else if (hp < 3) rgb = [0, c, x];
  else if (hp < 4) rgb = [0, x, c];
  else if (hp < 5) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  const m = l - c / 2;
  return rgb.map((v) => v + m);
}

export function css(rgb) {
  return '#' + rgb.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
}
