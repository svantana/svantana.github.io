// UI wiring: everything runs locally — the model, the ONNX engine and the
// phonemizer are fetched once from ./model, ./engine and ./lib and cached by
// the browser. Nothing is sent to a server.

import { KleinTTS, VOICES, toWavBlob, syllabify, splitText, phonemizeWords, splitWordIntoSyllables } from "./lib/klein.js";
import { MicroVocaTTS } from "./lib/micro-voca.js";

const LANG = VOICES[0]?.lang ?? "en";

const PLAY_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>`;
const PAUSE_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>`;
const SPINNER_ICON = `<svg class="spin" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.5" stroke-dasharray="40 20" stroke-linecap="round"/></svg>`;

const $ = (s) => document.querySelector(s);
const textInput = $("#text");
const form = $("#tts-form");
const downloadEl = $("#download");
const rollEl = $("#roll");
const waveCanvas = $("#waveform");
const playMarker = $("#play-marker");
const pitchTip = $("#note-pitch-tip");
const playToggle = $("#play-toggle");
const loopToggle = $("#loop-toggle");
const bpmInput = $("#bpm-input");
const metronomeToggle = $("#metronome-toggle");
const voiceSelect = $("#voice-select");
const timingReset = $("#timing-reset");

function currentSelection() {
  const raw = voiceSelect?.value || "klein:Sarah";
  const sep = raw.indexOf(":");
  if (sep < 0) return { synth: "klein", voice: raw };
  return { synth: raw.slice(0, sep), voice: raw.slice(sep + 1) };
}
function selectionKey(text) {
  const { synth, voice } = currentSelection();
  return `${synth}:${voice}\n${text}`;
}

textInput.value = "This is klein T T S, a two megabyte voice model";

textInput.addEventListener("input", updateDirtyUI);

// Piano-roll state, keyed by voice+text: edits are only applied when the
// text/voice they were built for is generated again. Each note is a syllable
// placed at a pure musical pitch: `midi` (absolute, equal temperament),
// initialized by quantizing the model's predicted syllable F0 to the nearest
// semitone and thereafter independent of the prosody contour — synthesis sets
// each voiced frame's F0 to the note frequency. `homeMidi` is that initial
// quantization (what double-click/reset restores). Timing is quantized to
// 16th-note steps (`startStep`, `durSteps`) on a 4/4 grid whose total length
// is the smallest power-of-2 number of bars that fits the sequence.
const MIN_BPM = 40;
const MAX_BPM = 240;
const BEATS_PER_BAR = 4;
const STEPS_PER_BEAT = 4; // 16th notes
const STEPS_PER_BAR = BEATS_PER_BAR * STEPS_PER_BEAT; // 16
let bpm = 120;
let renderedBpm = 120;
let metronomeOn = false;
let loopOn = false;
const stepMs = (tempo = bpm) => (60_000 / tempo) / STEPS_PER_BEAT;
const barMs = (tempo = bpm) => STEPS_PER_BAR * stepMs(tempo);

let rollState = null; // {key, notes, bars, loMidi, hiMidi, selected}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const BLACK_KEY_PCS = new Set([1, 3, 6, 8, 10]);
const isBlackKey = (m) => BLACK_KEY_PCS.has(((m % 12) + 12) % 12);
const midiName = (m) => NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const hzToMidi = (hz) => Math.round(69 + 12 * Math.log2(hz / 440));
const hzToWhiteMidi = (hz) => {
  const exact = 69 + 12 * Math.log2(hz / 440);
  const nearest = Math.round(exact);
  if (!isBlackKey(nearest)) return nearest;
  return exact >= nearest ? nearest + 1 : nearest - 1;
};

function barsForSteps(steps) {
  const needed = Math.max(1, Math.ceil(steps / STEPS_PER_BAR));
  let bars = 1;
  while (bars < needed) bars *= 2;
  return bars;
}
function sequenceEndStep(notes) {
  return notes.reduce((mx, n) => Math.max(mx, n.startStep + n.durSteps), 0);
}
function noteDurFactor(n) {
  const sMs = stepMs();
  return clamp((n.durSteps * sMs) / (n.baseMs || sMs), 0.1, 4);
}

function assignEnglishLabels(groups, wordItems) {
  if (!wordItems?.length || !groups.length) return groups.map((g) => g.text.replaceAll(" ", "␣"));
  // Group syllable indices into phoneme-words (a syllable ending with " " ends the word).
  const pWords = [];
  let cur = [];
  for (let i = 0; i < groups.length; i++) {
    cur.push(i);
    if (groups[i].text.endsWith(" ")) {
      pWords.push(cur);
      cur = [];
    }
  }
  if (cur.length) pWords.push(cur);

  const labels = groups.map((g) => g.text.replaceAll(" ", "␣"));
  let pwIdx = 0;
  for (const item of wordItems) {
    if (pwIdx >= pWords.length) break;
    const spanCount = Math.max(1, item.phonemes.trim().split(/\s+/).filter(Boolean).length);
    const syllIndices = [];
    for (let s = 0; s < spanCount && pwIdx < pWords.length; s++, pwIdx++) {
      syllIndices.push(...pWords[pwIdx]);
    }
    if (!syllIndices.length) continue;
    const parts = splitWordIntoSyllables(item.word, syllIndices.length);
    syllIndices.forEach((gi, k) => {
      labels[gi] = parts[k] ?? "";
    });
  }
  return labels;
}

function buildRoll(entries, key, preserveNotes, chunkEntriesList = null, chunkWordLists = null) {
  let groups;
  let labels;
  if (chunkEntriesList && chunkWordLists) {
    groups = [];
    labels = [];
    let offset = 0;
    for (let c = 0; c < chunkEntriesList.length; c++) {
      const ce = chunkEntriesList[c];
      const cg = syllabify(ce).map((g) => ({
        ...g,
        start: g.start + offset,
        end: g.end + offset,
        vowelStart: (g.vowelStart ?? g.start) + offset,
      }));
      groups.push(...cg);
      labels.push(...assignEnglishLabels(cg, chunkWordLists[c]));
      offset += ce.length;
    }
  } else {
    groups = syllabify(entries);
    labels = assignEnglishLabels(groups, chunkWordLists);
  }
  // unvoiced syllables (model F0 dips to ~0 at phrase ends) inherit the
  // nearest voiced syllable's pitch before quantization
  const voiced = groups.map((g) => g.f0Hz).filter((v) => v > 0).sort((a, b) => a - b);
  const refHz = voiced.length ? voiced[Math.floor(voiced.length / 2)] : 200;
  let last = refHz;
  const sMs = stepMs();
  // Start the first note late enough for any leading consonant onset to sit before it.
  let cursorStep = groups[0]?.onsetMs > 0 ? Math.ceil(groups[0].onsetMs / sMs) : 0;
  const notes = groups.map((g, idx) => {
    if (g.f0Hz > 0) last = g.f0Hz;
    const f0Hz = g.f0Hz > 0 ? g.f0Hz : last;
    const homeMidi = hzToWhiteMidi(f0Hz);
    const coreMs = Math.max(0, g.ms - (g.onsetMs || 0));
    const nextOnsetMs = idx < groups.length - 1 ? (groups[idx + 1].onsetMs || 0) : 0;
    const homeDurSteps = Math.max(1, Math.round((coreMs + nextOnsetMs) / sMs));
    const homeStartStep = cursorStep;
    cursorStep += homeDurSteps;
    const prev = preserveNotes?.[idx];
    const keep = prev && prev.text === g.text ? prev : null;
    return {
      ...g,
      label: labels[idx],
      baseMs: Math.max(1, coreMs + nextOnsetMs),
      f0Hz,
      homeMidi,
      homeStartStep,
      homeDurSteps,
      midi: keep?.midi ?? homeMidi,
      startStep: keep?.startStep ?? homeStartStep,
      durSteps: keep?.durSteps ?? homeDurSteps,
    };
  });
  const bars = barsForSteps(sequenceEndStep(notes));
  const midis = notes.map((n) => n.homeMidi);
  const loMidi = Math.floor((Math.min(...midis, 60) - 6) / 12) * 12;
  const hiMidi = Math.max(loMidi + 24, Math.ceil((Math.max(...midis, 60) + 6) / 12) * 12);
  rollState = { key, notes, bars, loMidi, hiMidi, selected: notes.length ? 0 : null };
  timingReset.disabled = !notes.length;
  renderRoll();
}

function totalSteps() {
  return (rollState?.bars || 1) * STEPS_PER_BAR;
}
function totalMs() {
  return totalSteps() * stepMs();
}
function renderRoll() {
  if (!rollState) return;
  const { notes, bars, loMidi, hiMidi, selected } = rollState;
  const steps = bars * STEPS_PER_BAR;
  const span = hiMidi - loMidi;
  const w = rollEl.clientWidth || 1;
  const pxPerSt = rollEl.clientHeight / span;
  const pxPerStep = w / steps;
  const pxPerBeat = pxPerStep * STEPS_PER_BEAT;
  const pxPerBar = pxPerStep * STEPS_PER_BAR;
  rollEl.style.backgroundImage =
    `repeating-linear-gradient(to bottom, rgba(255,255,255,.08) 0 1px, transparent 1px ${pxPerSt}px),` +
    `repeating-linear-gradient(to right, rgba(255,255,255,.18) 0 1px, transparent 1px ${pxPerBar}px),` +
    `repeating-linear-gradient(to right, rgba(255,255,255,.09) 0 1px, transparent 1px ${pxPerBeat}px),` +
    `repeating-linear-gradient(to right, rgba(255,255,255,.04) 0 1px, transparent 1px ${pxPerStep}px)`;
  // canvas/marker are persistent layers; only notes+labels+key shading rebuild
  rollEl.querySelectorAll(".roll-row-black,.roll-note,.roll-octave,.roll-bar-label").forEach((e) => e.remove());
  for (let m = loMidi; m <= hiMidi; m++) {
    if (!isBlackKey(m)) continue;
    const row = document.createElement("div");
    row.className = "roll-row-black";
    row.style.top = `${(hiMidi - m) / span * 100}%`;
    row.style.height = `${100 / span}%`;
    rollEl.prepend(row);
  }
  for (let b = 0; b < bars; b++) {
    const lab = document.createElement("span");
    lab.className = "roll-bar-label";
    lab.textContent = String(b + 1);
    lab.style.left = `${(b / bars) * 100}%`;
    rollEl.append(lab);
  }
  for (let m = loMidi; m <= hiMidi; m += 12) {
    const lab = document.createElement("span");
    lab.className = "roll-octave";
    lab.textContent = midiName(m);
    lab.style.top = `${(hiMidi - m) / span * 100}%`;
    rollEl.append(lab);
  }
  const sMs = stepMs();
  notes.forEach((n, idx) => {
    const wMs = n.durSteps * sMs;
    const el = document.createElement("div");
    el.className = "roll-note" + (idx === selected ? " selected" : "");
    el.dataset.i = idx;
    el.style.left = `${n.startStep / steps * 100}%`;
    el.style.width = `${n.durSteps / steps * 100}%`;
    el.style.top = `${(hiMidi - n.midi) / span * 100}%`;
    el.style.height = `${100 / span}%`;
    el.title = `${n.label} (${n.text.trim()}) — step ${n.startStep + 1}, ${n.durSteps}/16 (${Math.round(wMs)} ms), ${midiName(n.midi)} (${Math.round(midiHz(n.midi))} Hz)`;
    const label = document.createElement("div");
    label.className = "roll-label";
    label.textContent = n.label ?? n.text.replaceAll(" ", "␣");
    const resize = document.createElement("div");
    resize.className = "roll-resize";
    el.append(label, resize);
    rollEl.append(el);
  });
  drawWaveform();
  updateMarker();
  updatePitchTip();
}

let hoveredIdx = null;
function updatePitchTip() {
  if (!rollState || !pitchTip) { if (pitchTip) pitchTip.hidden = true; return; }
  const idx = drag ? drag.idx : hoveredIdx;
  const n = idx != null ? rollState.notes[idx] : null;
  if (!n) { pitchTip.hidden = true; return; }
  const noteEl = rollEl.querySelector(`.roll-note[data-i="${idx}"]`);
  if (!noteEl) { pitchTip.hidden = true; return; }
  const rRect = rollEl.getBoundingClientRect();
  const nRect = noteEl.getBoundingClientRect();
  const cx = clamp(nRect.left - rRect.left + nRect.width / 2, 16, Math.max(16, rRect.width - 16));
  const topPx = nRect.top - rRect.top;
  const flip = topPx < 20;
  pitchTip.textContent = midiName(n.midi);
  pitchTip.classList.toggle("below", flip);
  pitchTip.style.left = `${cx}px`;
  pitchTip.style.top = `${flip ? topPx + nRect.height : topPx}px`;
  pitchTip.hidden = false;
}

timingReset.addEventListener("click", () => {
  if (!rollState) return;
  for (const n of rollState.notes) {
    n.startStep = n.homeStartStep;
    n.durSteps = n.homeDurSteps;
    n.midi = n.homeMidi;
  }
  rollState.bars = barsForSteps(sequenceEndStep(rollState.notes));
  renderRoll(); updateDirtyUI();
});

// Dragging: body = musical pitch (semitones) + start time (16th-note steps,
// keeping notes ordered & non-overlapping), right edge = duration (16th-note
// steps). Background drag scrubs the audio. Double-click resets the note.
let drag = null;
let scrubbing = false;
function seekToClientX(clientX) {
  if (!playerSamples || !rollState) return;
  const rect = rollEl.getBoundingClientRect();
  seekToSec(fracToSample(clamp((clientX - rect.left) / rect.width, 0, 1)) / playerSR);
}
rollEl.addEventListener("pointerdown", (e) => {
  if (!rollState) return;
  const noteEl = e.target.closest(".roll-note");
  if (!noteEl) {
    rollState.selected = null; renderRoll();
    if (playerSamples) {
      scrubbing = true;
      rollEl.setPointerCapture(e.pointerId);
      seekToClientX(e.clientX);
    }
    return;
  }
  const idx = Number(noteEl.dataset.i);
  rollState.selected = idx;
  const n = rollState.notes[idx];
  const rect = rollEl.getBoundingClientRect();
  drag = {
    idx,
    mode: e.target.closest(".roll-resize") ? "dur" : "move",
    x0: e.clientX, y0: e.clientY,
    start0: n.startStep, dur0: n.durSteps, midi0: n.midi,
    pxPerSt: rect.height / (rollState.hiMidi - rollState.loMidi),
    pxPerStep: rect.width / (totalSteps() || 1),
  };
  rollEl.setPointerCapture(e.pointerId);
  renderRoll();
  e.preventDefault();
});
rollEl.addEventListener("pointermove", (e) => {
  if (scrubbing) { seekToClientX(e.clientX); return; }
  if (!drag) {
    const noteEl = e.target.closest(".roll-note");
    const next = noteEl ? Number(noteEl.dataset.i) : null;
    if (next !== hoveredIdx) { hoveredIdx = next; updatePitchTip(); }
    return;
  }
  const notes = rollState.notes;
  const n = notes[drag.idx];
  if (drag.mode === "move") {
    n.midi = clamp(Math.round(drag.midi0 + (drag.y0 - e.clientY) / drag.pxPerSt), rollState.loMidi, rollState.hiMidi);
    const minStart = drag.idx > 0 ? notes[drag.idx - 1].startStep + notes[drag.idx - 1].durSteps : 0;
    const maxStart = drag.idx < notes.length - 1 ? notes[drag.idx + 1].startStep - n.durSteps : Infinity;
    const nextStart = Math.round(drag.start0 + (e.clientX - drag.x0) / drag.pxPerStep);
    n.startStep = clamp(nextStart, minStart, maxStart);
  } else {
    const maxDur = drag.idx < notes.length - 1 ? notes[drag.idx + 1].startStep - n.startStep : Infinity;
    const nextDur = Math.round(drag.dur0 + (e.clientX - drag.x0) / drag.pxPerStep);
    n.durSteps = clamp(nextDur, 1, maxDur);
  }
  renderRoll(); updateDirtyUI();
});
rollEl.addEventListener("pointerleave", () => {
  if (!drag) { hoveredIdx = null; updatePitchTip(); }
});
const endDrag = (e) => {
  const wasDragging = !!drag;
  drag = null; scrubbing = false;
  if (wasDragging && rollState) {
    const nextBars = barsForSteps(sequenceEndStep(rollState.notes));
    if (nextBars !== rollState.bars) {
      rollState.bars = nextBars;
      renderRoll(); updateDirtyUI();
    }
  }
  const under = document.elementFromPoint(e.clientX, e.clientY)?.closest?.(".roll-note");
  hoveredIdx = under ? Number(under.dataset.i) : null;
  updatePitchTip();
};
rollEl.addEventListener("pointerup", endDrag);
rollEl.addEventListener("pointercancel", endDrag);
rollEl.addEventListener("dblclick", (e) => {
  const noteEl = e.target.closest(".roll-note");
  if (!noteEl || !rollState) return;
  const idx = Number(noteEl.dataset.i);
  const notes = rollState.notes;
  const n = notes[idx];
  const minStart = idx > 0 ? notes[idx - 1].startStep + notes[idx - 1].durSteps : 0;
  const maxEnd = idx < notes.length - 1 ? notes[idx + 1].startStep : Infinity;
  n.midi = n.homeMidi;
  n.startStep = clamp(n.homeStartStep, minStart, maxEnd - 1);
  n.durSteps = clamp(n.homeDurSteps, 1, maxEnd - n.startStep);
  rollState.bars = barsForSteps(sequenceEndStep(notes));
  rollState.selected = idx;
  renderRoll(); updateDirtyUI();
});

// Integrated player: waveform behind the notes, play marker over the roll,
// play/pause below it. The rendered audio buffer is laid out on the same
// 16th-note bar grid as the piano roll, so sample <-> roll fraction is linear.
let playerSamples = null; // Float32Array of the last generated audio
let playerSR = 24000;
let playerKey = null; // voice+text the current audio was generated for
let generatedFingerprint = null; // inputs+edits fingerprint the current audio was rendered with
let lastAudioUrl = null; // object URL currently backing downloadEl
let audioCtx = null;
let audioBuffer = null;
let activeSource = null;
let playGain = null;
let isPlaying = false;
let playStartCtxTime = 0;
let playOffset = 0;
let playDuration = 0;
let metronomeNodes = [];
let nextMetronomePassTime = Infinity;
let waveCacheKey = "";

function clearMetronome() {
  for (const node of metronomeNodes) {
    try { node.stop(); } catch {}
    try { node.disconnect(); } catch {}
  }
  metronomeNodes = [];
  nextMetronomePassTime = Infinity;
}

function scheduleMetronomePass(passStartCtxTime, offsetSec) {
  if (!metronomeOn || !audioCtx || !playDuration) return;
  const beatSec = 60 / (renderedBpm || bpm);
  const firstBeat = Math.ceil((offsetSec - 1e-4) / beatSec);
  for (let b = Math.max(0, firstBeat); ; b++) {
    const beatPos = b * beatSec;
    if (beatPos >= playDuration - 1e-4) break;
    const when = passStartCtxTime + (beatPos - offsetSec);
    if (when < audioCtx.currentTime - 0.005) continue;
    const playAt = Math.max(audioCtx.currentTime, when);
    const isDownbeat = b % BEATS_PER_BAR === 0;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "triangle";
    osc.frequency.setValueAtTime(isDownbeat ? 1200 : 800, playAt);
    gain.gain.setValueAtTime(isDownbeat ? 0.32 : 0.18, playAt);
    gain.gain.exponentialRampToValueAtTime(0.001, playAt + 0.03);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(playAt);
    osc.stop(playAt + 0.035);
    metronomeNodes.push(osc);
  }
}

function scheduleMetronome(startCtxTime, offsetSec) {
  clearMetronome();
  if (!metronomeOn || !audioCtx || !playDuration) return;
  scheduleMetronomePass(startCtxTime, offsetSec);
  if (loopOn) {
    nextMetronomePassTime = startCtxTime + (playDuration - offsetSec);
  }
}

function topUpLoopMetronome() {
  if (!isPlaying || !loopOn || !metronomeOn || !audioCtx || !playDuration) return;
  while (audioCtx.currentTime >= nextMetronomePassTime - 0.5) {
    scheduleMetronomePass(nextMetronomePassTime, 0);
    nextMetronomePassTime += playDuration;
  }
}

function revokeAudioUrl() {
  if (lastAudioUrl) {
    URL.revokeObjectURL(lastAudioUrl);
    lastAudioUrl = null;
  }
}

function ensureAudioContext() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch((err) => console.error(err));
  }
  return audioCtx;
}

function getCurrentTime() {
  if (!isPlaying || !audioCtx) return playOffset;
  const elapsed = playOffset + (audioCtx.currentTime - playStartCtxTime);
  if (loopOn && playDuration > 0) return elapsed % playDuration;
  return clamp(elapsed, 0, playDuration);
}

function stopSource(recordOffset = true) {
  if (recordOffset && isPlaying && audioCtx) {
    playOffset = getCurrentTime();
  }
  isPlaying = false;
  cancelAnimationFrame(rafId);
  clearMetronome();
  if (activeSource) {
    const src = activeSource;
    activeSource = null;
    src.onended = null;
    try { src.stop(); } catch {}
    src.disconnect();
  }
  if (playGain) {
    playGain.disconnect();
    playGain = null;
  }
  setPlayLabel();
  updateMarker();
}

function startPlayback(offset = playOffset) {
  if (!audioBuffer) return;
  const ctx = ensureAudioContext();
  stopSource(false);
  const startAt = offset >= playDuration ? 0 : clamp(offset, 0, playDuration);
  const src = ctx.createBufferSource();
  src.buffer = audioBuffer;
  src.loop = loopOn;
  if (loopOn) {
    src.loopStart = 0;
    src.loopEnd = playDuration;
  }
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, ctx.currentTime);
  gain.gain.linearRampToValueAtTime(1, ctx.currentTime + 0.005);
  src.connect(gain);
  gain.connect(ctx.destination);
  activeSource = src;
  playGain = gain;
  playOffset = startAt;
  playStartCtxTime = ctx.currentTime;
  isPlaying = true;
  src.onended = () => {
    if (activeSource !== src) return;
    activeSource = null;
    playGain?.disconnect();
    playGain = null;
    isPlaying = false;
    playOffset = playDuration;
    cancelAnimationFrame(rafId);
    setPlayLabel();
    updateMarker();
  };
  setPlayLabel();
  cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(tick);
  src.start(0, startAt);
  scheduleMetronome(playStartCtxTime, startAt);
}

function seekToSec(sec) {
  const target = clamp(sec, 0, playDuration);
  if (isPlaying) startPlayback(target);
  else { playOffset = target; updateMarker(); }
}

function timeToFrac(sec) {
  if (!rollState || !playerSamples) return 0;
  const totalSec = totalMs() / 1000;
  return totalSec > 0 ? clamp(sec / totalSec, 0, 1) : 0;
}
function fracToSample(frac) {
  if (!rollState || !playerSamples) return 0;
  return clamp(frac, 0, 1) * playerSamples.length;
}
function drawWaveform() {
  const key = `${rollEl.clientWidth}x${rollEl.clientHeight}:${playerSamples?.length ?? 0}:${rollState?.bars ?? 0}`;
  if (key === waveCacheKey) return;
  waveCacheKey = key;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = rollEl.clientWidth, h = rollEl.clientHeight;
  if (!w || !h) return;
  waveCanvas.width = Math.round(w * dpr);
  waveCanvas.height = Math.round(h * dpr);
  const ctx = waveCanvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!playerSamples || !rollState) return;
  ctx.fillStyle = "rgba(255,255,255,0.20)";
  const mid = h / 2;
  for (let x = 0; x < w; x++) {
    const s0 = fracToSample(x / w), s1 = Math.max(s0 + 1, fracToSample((x + 1) / w));
    let mn = Infinity, mx = -Infinity;
    const end = Math.min(playerSamples.length, Math.ceil(s1));
    for (let i = Math.floor(s0); i < end; i++) {
      const v = playerSamples[i];
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
    if (!Number.isFinite(mn)) continue;
    const y0 = mid - mx * mid, y1 = mid - mn * mid;
    ctx.fillRect(x, y0, 1, Math.max(1, y1 - y0));
  }
}
function updateMarker() {
  if (!playerSamples || !rollState) { playMarker.style.display = "none"; return; }
  playMarker.style.display = "";
  playMarker.style.left = `${timeToFrac(getCurrentTime()) * 100}%`;
}
const fmtTime = (sec) => {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
};
function updateReadout() {}
let rafId = null;
function tick() {
  topUpLoopMetronome();
  updateMarker();
  if (isPlaying) rafId = requestAnimationFrame(tick);
}
function setPlayIcon(icon, label) {
  playToggle.innerHTML = icon;
  playToggle.setAttribute("aria-label", label);
  playToggle.title = label;
}
function setPlayLabel() {
  if (!isPlaying) setPlayIcon(PLAY_ICON, "Play");
  else setPlayIcon(PAUSE_ICON, "Pause");
}
function setDownloadEnabled(enabled) {
  downloadEl.classList.toggle("is-disabled", !enabled);
  downloadEl.setAttribute("aria-disabled", String(!enabled));
}
// Fingerprint of everything that affects the rendered audio: voice, text and
// every note's pitch/duration edits. Play regenerates first when it differs
// from the fingerprint the current audio was rendered with.
function currentFingerprint() {
  if (!rollState) return null;
  const { synth, voice } = currentSelection();
  return JSON.stringify({
    s: synth,
    v: voice,
    t: textInput.value.trim(),
    b: rollState.bars,
    bpm,
    n: rollState.notes.map((n) => [n.text, n.midi, n.startStep, n.durSteps]),
  });
}
/** Dirty = current inputs/edits don't match the rendered audio (or none yet):
 *  Play turns red and the waveform dims to signal a re-render is pending. */
function updateDirtyUI() {
  const fp = currentFingerprint();
  const dirty = !playerSamples || fp === null || fp !== generatedFingerprint;
  playToggle.classList.toggle("is-dirty", dirty);
  waveCanvas.style.opacity = dirty ? "0.35" : "1";
}
playToggle.addEventListener("click", async () => {
  const dirty = !playerSamples || currentFingerprint() === null || currentFingerprint() !== generatedFingerprint;
  if (isPlaying && !dirty) { stopSource(true); return; }
  ensureAudioContext();
  if (dirty && !(await generateAudio())) return;
  if (!isPlaying) startPlayback(playOffset);
});
function applyBpm(val, normalizeInput = false) {
  const parsed = Number(val);
  if (!Number.isFinite(parsed)) {
    if (normalizeInput && bpmInput) bpmInput.value = String(bpm);
    return;
  }
  const next = clamp(Math.round(parsed), MIN_BPM, MAX_BPM);
  if (normalizeInput && bpmInput) bpmInput.value = String(next);
  if (next === bpm) return;
  bpm = next;
  renderRoll();
  updateDirtyUI();
}
bpmInput?.addEventListener("input", () => {
  const raw = Number(bpmInput.value);
  if (Number.isFinite(raw) && raw >= MIN_BPM && raw <= MAX_BPM) {
    applyBpm(raw, false);
  }
});
bpmInput?.addEventListener("change", () => applyBpm(bpmInput.value, true));
bpmInput?.addEventListener("blur", () => applyBpm(bpmInput.value, true));
loopToggle?.addEventListener("click", () => {
  loopOn = !loopOn;
  loopToggle.classList.toggle("is-active", loopOn);
  loopToggle.setAttribute("aria-pressed", String(loopOn));
  if (activeSource) {
    activeSource.loop = loopOn;
    if (loopOn && playDuration > 0) {
      activeSource.loopStart = 0;
      activeSource.loopEnd = playDuration;
    }
    if (metronomeOn && audioCtx && playDuration > 0) {
      const elapsed = playOffset + (audioCtx.currentTime - playStartCtxTime);
      const pos = elapsed % playDuration;
      const curPassStart = audioCtx.currentTime - pos;
      scheduleMetronome(curPassStart, pos);
    }
  }
});
metronomeToggle?.addEventListener("click", () => {
  metronomeOn = !metronomeOn;
  metronomeToggle.classList.toggle("is-active", metronomeOn);
  metronomeToggle.setAttribute("aria-pressed", String(metronomeOn));
  if (isPlaying && audioCtx) {
    if (metronomeOn && playDuration > 0) {
      const elapsed = playOffset + (audioCtx.currentTime - playStartCtxTime);
      const pos = loopOn ? elapsed % playDuration : clamp(elapsed, 0, playDuration);
      const curPassStart = audioCtx.currentTime - pos;
      scheduleMetronome(curPassStart, pos);
    } else {
      clearMetronome();
    }
  }
});
function clearPlayer() {
  playerSamples = null; playerKey = null; generatedFingerprint = null;
  stopSource(false);
  audioBuffer = null; playDuration = 0; playOffset = 0;
  revokeAudioUrl();
  downloadEl.href = "#";
  setPlayLabel();
  setDownloadEnabled(false);
  waveCacheKey = "";
  drawWaveform();
  updateMarker();
  updateDirtyUI();
}
window.addEventListener("resize", () => { waveCacheKey = ""; renderRoll(); });
setPlayLabel();
updateMarker();
updateDirtyUI();

const ttsPromises = {};
function loadTts(synth = currentSelection().synth) {
  // first run downloads engine + model; later runs reuse the sessions
  ttsPromises[synth] ??= synth === "micro-voca"
    ? MicroVocaTTS.load((msg) => setStatus(msg, true))
    : KleinTTS.load((msg) => setStatus(msg, true));
  return ttsPromises[synth];
}

function setStatus() {}
function setError(msg) {
  console.error(msg);
}

/**
 * Create just the phonemes and note sequence for the current text/voice:
 * phonemize each chunk, run encoder+prosody analysis (no audio rendering),
 * and build the piano roll. Returns {tts, voice, text, timingKey} or null.
 */
async function createNotes() {
  const text = textInput.value.trim();
  if (!text) { textInput.focus(); return null; }
  const { synth, voice } = currentSelection();
  const timingKey = `${synth}:${voice}\n${text}`;
  const tts = await loadTts(synth);
  const entries = [];
  const chunkEntriesList = [];
  const chunkWordLists = [];
  for (const chunk of splitText(text)) {
    const { phonemes: ph, words } = await phonemizeWords(chunk, LANG);
    if (!ph.trim()) continue;
    const chunkEntries = await tts.analyzePhonemes(ph, { voice });
    if (chunkEntries.length) {
      entries.push(...chunkEntries);
      chunkEntriesList.push(chunkEntries);
      chunkWordLists.push(words);
    }
  }
  if (!entries.length) throw new Error("that text produced no phonemes the model can speak");
  const preserve = rollState?.key === timingKey ? rollState.notes : null;
  buildRoll(entries, timingKey, preserve, chunkEntriesList, chunkWordLists);
  if (playerKey && playerKey !== timingKey) clearPlayer(); // previous audio no longer matches the roll
  updateDirtyUI();
  return { tts, synth, voice, text, timingKey };
}

let createPromise = null;
async function autoCreateNotes() {
  const text = textInput.value.trim();
  if (!text) return null;
  const timingKey = selectionKey(text);
  if (rollState?.key === timingKey) return null;
  if (createPromise) return createPromise;
  createPromise = (async () => {
    playToggle.disabled = true;
    try {
      return await createNotes();
    } catch (err) {
      console.error(err);
      setError(`Something went wrong: ${err?.message ?? err}`);
      return null;
    } finally {
      createPromise = null;
      playToggle.disabled = false;
      updateDirtyUI();
    }
  })();
  return createPromise;
}

textInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    autoCreateNotes();
  }
});
textInput.addEventListener("blur", () => {
  autoCreateNotes();
});
voiceSelect?.addEventListener("change", () => {
  clearPlayer();
  updateDirtyUI();
  autoCreateNotes();
});

function arrangeAudioOnRoll(rawAudio, alignment, notes, bars, tempo = bpm) {
  const sr = alignment.sampleRate;
  const sMs = stepMs(tempo);
  const totalSamples = Math.round((bars * barMs(tempo)) / 1000 * sr);
  const out = new Float32Array(totalSamples);
  const phRanges = [];
  for (const c of alignment.chunks) {
    let s = c.startSample + c.bosSamples;
    for (const ps of c.phonemeSamples) {
      phRanges.push({ a0: s, a1: s + ps });
      s += ps;
    }
  }
  // Group contiguous notes (no gap between them) into runs so connected
  // syllables play continuously without slicing clicks between them.
  const runs = [];
  for (const n of notes) {
    const prev = runs[runs.length - 1];
    if (prev && n.startStep === prev[prev.length - 1].startStep + prev[prev.length - 1].durSteps) {
      prev.push(n);
    } else {
      runs.push([n]);
    }
  }
  const fadeIn = Math.round(sr * 0.005);
  const fadeOut = Math.round(sr * 0.008);
  const runOnsetSamples = (run) => {
    const first = run[0];
    const srcStart = phRanges[first.start]?.a0 ?? 0;
    const vowelStart = phRanges[first.vowelStart ?? first.start]?.a0 ?? srcStart;
    return Math.max(0, vowelStart - srcStart);
  };
  for (let r = 0; r < runs.length; r++) {
    const run = runs[r];
    const first = run[0];
    const last = run[run.length - 1];
    let srcStart = phRanges[first.start]?.a0 ?? 0;
    const srcEnd = Math.min(rawAudio.length, phRanges[last.end - 1]?.a1 ?? srcStart);
    if (srcEnd <= srcStart) continue;
    // Align the first syllable's vowel phoneme with note.startStep so any
    // preceding consonant sound sits before the note onset.
    let dstStart = Math.round((first.startStep * sMs) / 1000 * sr) - runOnsetSamples(run);
    if (dstStart < 0) {
      srcStart += -dstStart;
      dstStart = 0;
    }
    const nextStart = r < runs.length - 1
      ? Math.round((runs[r + 1][0].startStep * sMs) / 1000 * sr) - runOnsetSamples(runs[r + 1])
      : totalSamples;
    const maxLen = Math.max(0, Math.min(nextStart, totalSamples) - dstStart);
    const len = Math.min(srcEnd - srcStart, maxLen);
    if (len <= 0) continue;
    for (let i = 0; i < len; i++) {
      let g = 1;
      if (i < fadeIn && fadeIn > 1) g *= 0.5 * (1 - Math.cos((Math.PI * i) / (fadeIn - 1)));
      if (i >= len - fadeOut && fadeOut > 1) {
        const k = len - 1 - i;
        g *= 0.5 * (1 - Math.cos((Math.PI * k) / (fadeOut - 1)));
      }
      out[dstStart + i] += rawAudio[srcStart + i] * g;
    }
  }
  return out;
}

/** Render audio for the current text/voice/roll (creating notes first if stale). */
async function generateAudio() {
  const text = textInput.value.trim();
  if (!text) { textInput.focus(); return false; }
  const { synth, voice } = currentSelection();
  const timingKey = `${synth}:${voice}\n${text}`;
  if (createPromise) await createPromise;
  playToggle.disabled = true;
  stopSource(false);
  setPlayIcon(SPINNER_ICON, "Generating");
  setDownloadEnabled(false);
  try {
    // notes first (creates them if the roll is stale/missing), then audio
    const created = rollState?.key === timingKey ? await loadTts(synth) : (await createNotes())?.tts;
    if (!created) return false;
    const tts = created;
    let durFactors = null, f0Targets = null, breakBefore = null;
    if (rollState?.key === timingKey) {
      durFactors = []; f0Targets = [];
      breakBefore = new Set();
      const notes = rollState.notes;
      for (let idx = 0; idx < notes.length; idx++) {
        const s = notes[idx];
        if (idx > 0) {
          const prev = notes[idx - 1];
          if (s.startStep > prev.startStep + prev.durSteps) {
            breakBefore.add(s.start);
          }
        }
        const df = noteDurFactor(s);
        const vStart = s.vowelStart ?? s.start;
        for (let i = s.start; i < s.end; i++) {
          durFactors[i] = i < vStart ? 1 : df;
          f0Targets[i] = midiHz(s.midi);
        }
      }
    }
    const { audio: rawAudio, sampleRate, alignment } = await tts.generate(text, {
      voice, durFactors, f0Targets, breakBefore, seed: 0,
    });
    const audio = rollState?.key === timingKey
      ? arrangeAudioOnRoll(rawAudio, alignment, rollState.notes, rollState.bars, bpm)
      : rawAudio;
    renderedBpm = bpm;
    playerSR = sampleRate;
    const ctx = ensureAudioContext();
    const buf = ctx.createBuffer(1, audio.length, sampleRate);
    buf.getChannelData(0).set(audio);
    audioBuffer = buf;
    playDuration = buf.duration;
    playOffset = 0;
    const blob = toWavBlob(audio, sampleRate);
    const audioUrl = URL.createObjectURL(blob);
    revokeAudioUrl();
    lastAudioUrl = audioUrl;
    downloadEl.href = audioUrl;
    downloadEl.download = `${synth}-${voice.toLowerCase()}.wav`;
    setDownloadEnabled(true);
    playerSamples = audio;
    playerKey = timingKey;
    waveCacheKey = "";
    drawWaveform();
    updateMarker();
    generatedFingerprint = currentFingerprint();
    return true;
  } catch (err) {
    console.error(err);
    setError(`Something went wrong: ${err?.message ?? err}`);
    return false;
  } finally {
    playToggle.disabled = false;
    setPlayLabel();
    updateDirtyUI();
  }
}

form.addEventListener("submit", (ev) => { ev.preventDefault(); generateAudio(); });
