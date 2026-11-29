const codes = ['KeyA','KeyW','KeyS','KeyE','KeyD','KeyF','KeyT','KeyG','KeyY','KeyH','KeyU','KeyJ','KeyK','KeyO','KeyL','KeyP','Semicolon','Quote','BracketRight','Backslash'];
const defaults = ['A','W','S','E','D','F','T','G','Y','H','U','J','K','O','L','P',';','\u0027',']','\\'];
if ((navigator.languages || [navigator.language]).some(lang => /^sv(?:-|$)/i.test(lang))) defaults.splice(16, 4, 'Ö', 'Ä', '¨', "'");

export function createPiano(element, engine) {
  let octave = 4;
  let labels = new Map(codes.map((code, i) => [code, defaults[i]]));
  const held = new Map();
  const pointers = new Set();
  const paint = () => {
    for (const key of element.querySelectorAll('[data-note]')) key.classList.toggle('active', [...held.values()].includes(Number(key.dataset.note)));
  };
  function release() {
    for (const source of held.keys()) engine.noteOff(source);
    held.clear(); pointers.clear(); paint();
  }
  function on(source, note) {
    if (held.has(source) || note < 0 || note > 127) return;
    held.set(source, note); engine.noteOn(source, note); paint();
  }
  function off(source) { engine.noteOff(source); held.delete(source); paint(); }
  function render() {
    const natural = [0,2,4,5,7,9,11];
    // The mapped range starts at the second C and spans twelve white keys.
    // Offset the whole keyboard so those keys stay centered, including on
    // narrow screens where the surrounding keys extend beyond the viewport.
    const offset = Math.round(element.clientWidth / 2 - 13 * 24);
    const count = Math.max(20, Math.ceil((element.clientWidth - offset) / 24));
    const mapped = new Map(codes.map((code, i) => [12 * (octave + 1) + i, labels.get(code)]));
    element.replaceChildren();
    const first = Math.min(0, Math.floor(-offset / 24));
    for (let i = first; i < count; i++) {
      const degree = ((i % 7) + 7) % 7;
      const note = 12 * octave + 12 * Math.floor(i / 7) + natural[degree];
      if (note < 0) continue;
      if (note > 127) break;
      const white = document.createElement('button');
      white.type = 'button'; white.className = 'piano-white'; white.dataset.note = note;
      white.style.left = `${offset + i * 24}px`;
      white.setAttribute('aria-label', `MIDI ${note}${mapped.has(note) ? ', ' + mapped.get(note) + ' key' : ''}`);
      if (note % 12 === 0) { const label = document.createElement('span'); label.className = 'piano-octave'; label.textContent = `C${Math.floor(note / 12) - 1}`; white.append(label); }
      const label = document.createElement('span'); label.className = 'piano-hint'; label.textContent = mapped.get(note) || ''; white.append(label); element.append(white);
      if (degree !== 2 && degree !== 6 && note < 127) {
        const black = document.createElement('button'); black.type = 'button'; black.className = 'piano-black'; black.dataset.note = note + 1;
        black.style.left = `${offset + (i + 1) * 24 - 7}px`;
        const hint = document.createElement('span'); hint.className = 'piano-hint'; hint.textContent = mapped.get(note + 1) || ''; black.append(hint);
        black.setAttribute('aria-label', `MIDI ${note + 1}${mapped.has(note + 1) ? ', ' + mapped.get(note + 1) + ' key' : ''}`); element.append(black);
      }
    }
    paint();
  }
  element.addEventListener('pointerdown', event => {
    const key = event.target.closest('[data-note]'); if (!key) return;
    event.preventDefault(); element.focus({ preventScroll: true }); element.setPointerCapture(event.pointerId); pointers.add(event.pointerId);
    on(`piano:pointer:${event.pointerId}`, Number(key.dataset.note));
  });
  element.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    const source = `piano:pointer:${event.pointerId}`;
    const key = document.elementFromPoint(event.clientX, event.clientY)?.closest('#piano [data-note]');
    const note = key ? Number(key.dataset.note) : null;
    if (held.get(source) === note) return;
    off(source); if (note !== null) on(source, note);
  });
  for (const type of ['pointerup','pointercancel','lostpointercapture']) element.addEventListener(type, event => {
    if (pointers.delete(event.pointerId)) off(`piano:pointer:${event.pointerId}`);
  });
  window.addEventListener('keydown', event => {
    if (element.hidden || !element.contains(document.activeElement) || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'KeyZ' || event.code === 'KeyX') {
      event.preventDefault(); if (!event.repeat) { release(); octave = Math.max(0, Math.min(8, octave + (event.code === 'KeyZ' ? -1 : 1))); render(); } return;
    }
    const index = codes.indexOf(event.code); if (index < 0 || event.repeat) return;
    event.preventDefault();
    if (event.key.length === 1) { labels.set(event.code, event.key.toLocaleUpperCase()); render(); }
    on(`piano:key:${event.code}`, 12 * (octave + 1) + index);
  });
  window.addEventListener('keyup', event => off(`piano:key:${event.code}`));
  element.addEventListener('focusout', event => { if (!element.contains(event.relatedTarget)) release(); });
  window.addEventListener('blur', release);
  new ResizeObserver(() => { if (!element.hidden) render(); }).observe(element);
  navigator.keyboard?.getLayoutMap?.().then(map => { for (const code of codes) if (map.get(code)) labels.set(code, map.get(code).toLocaleUpperCase()); render(); }).catch(() => {});
  return { show(show) { if (!show) release(); element.hidden = !show; if (show) render(); }, release };
}
