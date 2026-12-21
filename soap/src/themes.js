// Alternate lightness to separate adjacent tracks, even within a single hue.
const lightness = [84, 74, 90, 79, 87, 71, 81, 76, 86];
const harmonies = {
  spectrum: lightness.map((_, i) => i * 360 / lightness.length),
  triadic: [0, 120, 240],
  monochrome: [0]
};
export const HARMONIES = Object.keys(harmonies);

export function palette(harmony, hue, brightness = 1, saturation = 1) {
  const offsets = harmonies[harmony];
  return lightness.map((l, i) => {
    const chroma = harmony === 'monochrome' ? 0.06 + i * 0.012 : 0.13;
    return `oklch(${l * brightness}% ${chroma * saturation} ${hue + offsets[i % offsets.length]})`;
  });
}

export function meterPalette(harmony, hue) {
  return {
    empty: palette(harmony, hue, 0.9),
    active: palette(harmony, hue, 0.7, 1.1)
  };
}
