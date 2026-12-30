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
// quantization (what double-click/reset restores). durFactor scales all the
// syllable's phonemes' durations.
let rollState = null; // {key, notes, loMidi, hiMidi, selected}
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const snapDur = (v) => Math.round(v * 20) / 20;
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const midiName = (m) => NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const hzToMidi = (hz) => Math.round(69 + 12 * Math.log2(hz / 440));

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
      const cg = syllabify(ce).map((g) => ({ ...g, start: g.start + offset, end: g.end + offset }));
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
  const notes = groups.map((g, idx) => {
    if (g.f0Hz > 0) last = g.f0Hz;
    const f0Hz = g.f0Hz > 0 ? g.f0Hz : last;
    const homeMidi = hzToMidi(f0Hz);
    const prev = preserveNotes?.[idx];
    const keep = prev && prev.text === g.text ? prev : null;
    return {
      ...g,
      label: labels[idx],
      baseMs: g.ms,
      f0Hz,
      homeMidi,
      midi: keep?.midi ?? homeMidi,
      durFactor: keep?.durFactor ?? 1,
    };
  });
  const midis = notes.map((n) => n.homeMidi);
  const loMidi = Math.floor((Math.min(...midis, 60) - 6) / 12) * 12;
  const hiMidi = Math.max(loMidi + 24, Math.ceil((Math.max(...midis, 60) + 6) / 12) * 12);
  rollState = { key, notes, loMidi, hiMidi, selected: notes.length ? 0 : null };
  timingReset.disabled = !notes.length;
  renderRoll();
}

function totalMs() {
  return rollState.notes.reduce((a, n) => a + n.baseMs * n.durFactor, 0);
}
function renderRoll() {
  if (!rollState) return;
  const { notes, loMidi, hiMidi, selected } = rollState;
  const total = totalMs() || 1;
  const span = hiMidi - loMidi;
  const pxPerSt = rollEl.clientHeight / span;
  rollEl.style.backgroundImage =
    `repeating-linear-gradient(to bottom, rgba(255,255,255,.08) 0 1px, transparent 1px ${pxPerSt}px),` +
    `repeating-linear-gradient(to right, rgba(255,255,255,.06) 0 1px, transparent 1px ${500 / total * rollEl.clientWidth}px)`;
  // canvas/marker are persistent layers; only notes+labels rebuild
  rollEl.querySelectorAll(".roll-note,.roll-octave").forEach((e) => e.remove());
  for (let m = loMidi; m <= hiMidi; m += 12) {
    const lab = document.createElement("span");
    lab.className = "roll-octave";
    lab.textContent = midiName(m);
    lab.style.top = `${(hiMidi - m) / span * 100}%`;
    rollEl.append(lab);
  }
  let xMs = 0;
  notes.forEach((n, idx) => {
    const wMs = n.baseMs * n.durFactor;
    const el = document.createElement("div");
    el.className = "roll-note" + (idx === selected ? " selected" : "");
    el.dataset.i = idx;
    el.style.left = `${xMs / total * 100}%`;
    el.style.width = `${wMs / total * 100}%`;
    el.style.top = `${(hiMidi - n.midi) / span * 100}%`;
    el.style.height = `${100 / span}%`;
    el.title = `${n.label} (${n.text.trim()}) — ${Math.round(wMs)} ms, ${midiName(n.midi)} (${Math.round(midiHz(n.midi))} Hz)`;
    const label = document.createElement("div");
    label.className = "roll-label";
    label.textContent = n.label ?? n.text.replaceAll(" ", "␣");
    const resize = document.createElement("div");
    resize.className = "roll-resize";
    el.append(label, resize);
    rollEl.append(el);
    xMs += wMs;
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
  for (const n of rollState.notes) { n.durFactor = 1; n.midi = n.homeMidi; }
  renderRoll(); updateDirtyUI();
});

// Dragging: vertical = musical pitch (snapped to semitones), right edge =
// duration (snapped to the model's 25 ms unit). Background drag scrubs the
// audio. Double-click resets the note.
let drag = null;
let scrubbing = false;
function seekToClientX(clientX) {
  if (!segments.length) return;
  const rect = rollEl.getBoundingClientRect();
  seekToSec(fracToSample(clamp((clientX - rect.left) / rect.width, 0, 1)) / playerSR);
}
rollEl.addEventListener("pointerdown", (e) => {
  if (!rollState) return;
  const noteEl = e.target.closest(".roll-note");
  if (!noteEl) {
    rollState.selected = null; renderRoll();
    if (segments.length) {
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
    mode: e.target.closest(".roll-resize") ? "dur" : "pitch",
    x0: e.clientX, y0: e.clientY,
    dur0: n.durFactor, midi0: n.midi,
    pxPerSt: rect.height / (rollState.hiMidi - rollState.loMidi),
    pxPerMs: rect.width / (totalMs() || 1),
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
  const n = rollState.notes[drag.idx];
  if (drag.mode === "pitch") {
    n.midi = clamp(Math.round(drag.midi0 + (drag.y0 - e.clientY) / drag.pxPerSt), rollState.loMidi, rollState.hiMidi);
  } else {
    const ms = Math.round((n.baseMs * drag.dur0 + (e.clientX - drag.x0) / drag.pxPerMs) / 25) * 25;
    n.durFactor = clamp(snapDur(ms / n.baseMs), 0.1, 4);
  }
  renderRoll(); updateDirtyUI();
});
rollEl.addEventListener("pointerleave", () => {
  if (!drag) { hoveredIdx = null; updatePitchTip(); }
});
const endDrag = (e) => {
  drag = null; scrubbing = false;
  const under = document.elementFromPoint(e.clientX, e.clientY)?.closest?.(".roll-note");
  hoveredIdx = under ? Number(under.dataset.i) : null;
  updatePitchTip();
};
rollEl.addEventListener("pointerup", endDrag);
rollEl.addEventListener("pointercancel", endDrag);
rollEl.addEventListener("dblclick", (e) => {
  const noteEl = e.target.closest(".roll-note");
  if (!noteEl || !rollState) return;
  const n = rollState.notes[Number(noteEl.dataset.i)];
  n.durFactor = 1; n.midi = n.homeMidi;
  rollState.selected = Number(noteEl.dataset.i);
  renderRoll(); updateDirtyUI();
});

// Integrated player: waveform behind the notes, play marker over the roll,
// play/pause below it. `segments` maps audio samples <-> roll fractions
// (roll width = total edited phoneme duration; boundary tokens, chunk pauses
// and EOS occupy no roll width, so marker/waveform hold at phoneme boundaries
// across gaps).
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
let segments = []; // {a0,a1 (samples), r0,r1 (roll fractions)} per phoneme
let waveCacheKey = "";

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
  return clamp(playOffset + (audioCtx.currentTime - playStartCtxTime), 0, playDuration);
}

function stopSource(recordOffset = true) {
  if (recordOffset && isPlaying && audioCtx) {
    playOffset = clamp(playOffset + (audioCtx.currentTime - playStartCtxTime), 0, playDuration);
  }
  isPlaying = false;
  cancelAnimationFrame(rafId);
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
}

function seekToSec(sec) {
  const target = clamp(sec, 0, playDuration);
  if (isPlaying) startPlayback(target);
  else { playOffset = target; updateMarker(); }
}

function buildSegments(alignment) {
  segments = [];
  playerSR = alignment.sampleRate;
  const totalPhoneme = alignment.chunks.reduce((a, c) => a + c.phonemeSamples.reduce((x, y) => x + y, 0), 0) || 1;
  let cum = 0;
  for (const c of alignment.chunks) {
    let s = c.startSample + c.bosSamples;
    for (const ps of c.phonemeSamples) {
      segments.push({ a0: s, a1: s + ps, r0: cum / totalPhoneme, r1: (cum + ps) / totalPhoneme });
      s += ps; cum += ps;
    }
  }
  waveCacheKey = "";
}
function timeToFrac(sec) {
  if (!segments.length) return 0;
  const s = sec * playerSR;
  if (s <= segments[0].a0) return 0;
  for (const seg of segments) {
    if (s < seg.a0) return seg.r0; // in a gap: hold at the next phoneme's start
    if (s < seg.a1) return seg.r0 + (s - seg.a0) / (seg.a1 - seg.a0) * (seg.r1 - seg.r0);
  }
  return 1;
}
function fracToSample(frac) {
  if (!segments.length) return 0;
  frac = clamp(frac, 0, 1);
  for (const seg of segments) {
    if (frac <= seg.r1) return seg.r1 > seg.r0 ? seg.a0 + (frac - seg.r0) / (seg.r1 - seg.r0) * (seg.a1 - seg.a0) : seg.a0;
  }
  return segments[segments.length - 1].a1;
}
function drawWaveform() {
  const key = `${rollEl.clientWidth}x${rollEl.clientHeight}:${playerSamples?.length ?? 0}:${segments.length}`;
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
  if (!playerSamples || !segments.length) return;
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
  if (!segments.length) { playMarker.style.display = "none"; return; }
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
    n: rollState.notes.map((n) => [n.text, n.midi, snapDur(n.durFactor)]),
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
function clearPlayer() {
  playerSamples = null; playerKey = null; segments = []; generatedFingerprint = null;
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
    let durFactors = null, f0Targets = null;
    if (rollState?.key === timingKey) {
      durFactors = []; f0Targets = [];
      for (const s of rollState.notes) {
        for (let i = s.start; i < s.end; i++) {
          durFactors[i] = s.durFactor;
          f0Targets[i] = midiHz(s.midi);
        }
      }
    }
    const { audio, sampleRate, phonemes, alignment } = await tts.generate(text, {
      voice, durFactors, f0Targets, seed: 0,
    });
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
    buildSegments(alignment);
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
