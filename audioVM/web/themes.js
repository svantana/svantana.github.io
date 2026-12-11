// Every colour the player paints or draws comes from the themes in this file.
// A theme lists a handful of seed colours; the rest of the palette is derived
// from them and applied as CSS custom properties on <html>. The analysis canvas
// reads the same derived values, so a new theme only needs the seeds below.

(() => {
  const themes = [
    {
      id: 'midnight',
      label: 'Midnight',
      scheme: 'dark',
      colors: {
        // Surfaces and text
        bg: '#262626', panel: '#262626', text: '#F6F3F7',
        // Accent and error state
        accent: '#92e5b1', danger: '#ff8f8f',
        // Syntax highlighting
        keyword: '#B3A9F2', string: '#FA814E', number: '#FED74B',
        comment: '#737b87', builtin: '#82caff', function: '#F6F3F7',
        // Analysis traces
        input: '#5393F2', output: '#FA814E',
        // Grid lines and control value fill
        grid: '#404040', fill: '#B3A9F2',
      },
    },
    {
      id: 'graphite',
      label: 'Graphite',
      scheme: 'dark',
      colors: {
        // Surfaces and text
        bg: '#121212', panel: '#1a1a1a', text: '#ebebeb',
        // Accent and error state
        accent: '#9ecbff', danger: '#ff8f8f',
        // Syntax highlighting
        keyword: '#c3a6ff', string: '#a8d8b0', number: '#e8c08a',
        comment: '#7d7d7d', builtin: '#7fd4d0', function: '#f2b8c6',
        // Analysis traces
        input: '#4e9fff', output: '#ff666c',
        // Grid lines and control value fill
        grid: '#2f2f2f', fill: '#ff666c',
      },
    },
    {
      id: 'amber',
      label: 'Amber',
      scheme: 'dark',
      colors: {
        // Surfaces and text
        bg: '#14100c', panel: '#1d1711', text: '#f1e2cd',
        // Accent and error state
        accent: '#ffb454', danger: '#ff7a66',
        // Syntax highlighting
        keyword: '#ff8f6b', string: '#c9d38a', number: '#e9d8a6',
        comment: '#8a7866', builtin: '#9fd0c9', function: '#f2b8c6',
        // Analysis traces
        input: '#6fb6ff', output: '#ff6b5e',
        // Grid lines and control value fill
        grid: '#332c23', fill: '#ff6b5e',
      },
    },
    {
      id: 'contrast',
      label: 'High contrast',
      scheme: 'dark',
      colors: {
        // Surfaces and text
        bg: '#000000', panel: '#0d0d0d', text: '#ffffff',
        // Accent and error state
        accent: '#ffe14d', danger: '#ff6b6b',
        // Syntax highlighting
        keyword: '#d9b3ff', string: '#9dffb0', number: '#ffd27a',
        comment: '#a0a0a0', builtin: '#8fd0ff', function: '#ffb3d1',
        // Analysis traces
        input: '#6fb6ff', output: '#ff6b6b',
        // Grid lines and control value fill
        grid: '#3a3a3a', fill: '#ff6b6b',
      },
    },
    {
      id: 'aqua',
      label: 'Aqua',
      scheme: 'dark',
      colors: {
        // Surfaces and text
        bg: '#0b4a80', panel: '#0f5a99', text: '#ffffff',
        // Accent and error state
        accent: '#6fe8d8', danger: '#ff9d9d',
        // Syntax highlighting
        keyword: '#e0c8ff', string: '#b8f5c8', number: '#ffd98a',
        comment: '#9cc0e6', builtin: '#a8dcff', function: '#ffc2d6',
        // Analysis traces
        input: '#ffd166', output: '#ff8fa3',
        // Grid lines and control value fill
        grid: '#2b6696', fill: '#9fb8ff',
      },
    },
    {
      id: 'daylight',
      label: 'Daylight',
      scheme: 'light',
      colors: {
        // Surfaces and text
        bg: '#f4f6f8', panel: '#ffffff', text: '#1d2935',
        // Accent and error state
        accent: '#18794e', danger: '#b42318',
        // Syntax highlighting
        keyword: '#6946a8', string: '#187343', number: '#a95d08',
        comment: '#758291', builtin: '#176da5', function: '#ad3f61',
        // Analysis traces
        input: '#2f7fe6', output: '#d93a40',
        // Grid lines and control value fill
        grid: '#d0d6dd', fill: '#d93a40',
      },
    },
    {
      id: 'paper',
      label: 'Paper',
      scheme: 'light',
      colors: {
        // Surfaces and text
        bg: '#f6f3ee', panel: '#ffffff', text: '#2b2622',
        // Accent and error state
        accent: '#b4531a', danger: '#b42318',
        // Syntax highlighting
        keyword: '#8a3fa0', string: '#2f6b3a', number: '#9a5b12',
        comment: '#8b8378', builtin: '#1f6a8a', function: '#a83a5c',
        // Analysis traces
        input: '#2f7fe6', output: '#d93a40',
        // Grid lines and control value fill
        grid: '#d8d3cc', fill: '#d93a40',
      },
    },
  ];

  const parse = hex => [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
  const channel = value => Math.round(value).toString(16).padStart(2, '0');
  const mix = (from, to, amount) => {
    const a = parse(from);
    const b = parse(to);
    return '#' + a.map((value, index) => channel(value + (b[index] - value) * amount)).join('');
  };
  const alpha = (hex, amount) => `rgba(${parse(hex).join(',')},${amount})`;
  const luminance = hex => {
    const [r, g, b] = parse(hex).map(value => {
      const linear = value / 255;
      return linear <= 0.03928 ? linear / 12.92 : ((linear + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const readableOn = hex => luminance(hex) > 0.35 ? '#000000' : '#ffffff';

  const palette = ({ scheme, colors }) => {
    const { bg, panel, text, accent, danger } = colors;
    const dark = scheme === 'dark';
    return {
      // Surfaces, from the page background up to the raised controls
      bg,
      panel,
      surface: dark ? mix(bg, panel, 0.5) : mix(bg, text, 0.04),
      'surface-raised': dark ? mix(panel, '#ffffff', 0.08) : panel,
      editor: dark ? mix(bg, panel, 0.3) : mix(panel, bg, 0.25),
      analysis: bg,
      // Edges and separators
      border: mix(panel, text, 0.16),
      divider: mix(bg, text, dark ? 0.1 : 0.12),
      // Text, from body copy down to the quietest labels
      text,
      muted: mix(text, bg, dark ? 0.45 : 0.32),
      subtle: mix(text, bg, 0.22),
      gutter: mix(text, bg, dark ? 0.6 : 0.45),
      code: mix(text, accent, 0.12),
      // Accent and the translucent washes derived from it
      accent,
      'accent-text': readableOn(accent),
      selection: alpha(accent, 0.32),
      tint: alpha(accent, 0.12),
      // Errors and warnings
      danger,
      'danger-bg': mix(panel, danger, 0.1),
      'danger-border': mix(panel, danger, 0.35),
      // Control value bars and lit piano keys
      'value-fill-color': alpha(colors.fill, 0.3),
      'key-active': alpha(colors.fill, 0.3),
      // CodeMirror syntax highlighting
      'syntax-keyword': colors.keyword,
      'syntax-string': colors.string,
      'syntax-number': colors.number,
      'syntax-comment': colors.comment,
      'syntax-builtin': colors.builtin,
      'syntax-function': colors.function,
      // Analysis canvas: grid plus the input and output traces
      grid: colors.grid,
      input: colors.input,
      'input-fill': alpha(colors.input, 0.34),
      output: colors.output,
      'output-fill': alpha(colors.output, 0.34),
    };
  };

  let current;
  const apply = id => {
    const theme = themes.find(candidate => candidate.id === id) || themes[0];
    const tokens = palette(theme);
    const root = document.documentElement;
    for (const [name, value] of Object.entries(tokens)) root.style.setProperty(`--${name}`, value);
    root.style.colorScheme = theme.scheme;
    current = { ...theme, tokens };
    return current;
  };

  // Daylight hours start in a light theme; evenings start in a dark one.
  const defaultId = () => {
    const hour = new Date().getHours();
    return themes.find(theme => theme.scheme === (hour >= 7 && hour < 19 ? 'light' : 'dark')).id;
  };

  apply(defaultId());

  globalThis.audioVMThemes = {
    themes,
    apply,
    get current() { return current; },
  };
})();
