// UI wiring: everything runs locally — the model, the ONNX engine and the
// phonemizer are fetched once from ./model, ./engine and ./lib and cached by
// the browser. Nothing is sent to a server.

import { KleinTTS, VOICES, toWavBlob, syllabify, splitText, phonemize } from "./lib/klein.js";

const SAMPLES = {
  Sarah: "Hello from Klein TTS. This is a small model that speaks English, right here in your browser.",
};

const $ = (s) => document.querySelector(s);
const voiceSelect = $("#voice");
const textInput = $("#text");
const form = $("#tts-form");
const createBtn = $("#create-notes");
const statusEl = $("#status");
const resultEl = $("#result");
const audioEl = $("#audio");
const downloadEl = $("#download");
const phonemesEl = $("#phonemes");
const metaEl = $("#meta");
const rollEl = $("#roll");
const waveCanvas = $("#waveform");
const playMarker = $("#play-marker");
const rollEmptyEl = $("#roll-empty");
const playToggle = $("#play-toggle");
const timeReadout = $("#time-readout");
const inspectorEl = $("#roll-inspector");
const noteLabel = $("#note-label");
const noteDur = $("#note-dur");
const notePitch = $("#note-pitch");
const noteMeta = $("#note-meta");
const timingReset = $("#timing-reset");

for (const v of VOICES) {
  const opt = document.createElement("option");
  opt.value = v.name;
  opt.textContent = v.label;
  voiceSelect.appendChild(opt);
}
voiceSelect.value = "Sarah";
textInput.value = SAMPLES.Sarah;

voiceSelect.addEventListener("change", () => {
  // keep the sample text in sync when switching voices before editing it
  for (const v of VOICES) if (textInput.value === SAMPLES[v.name]) textInput.value = SAMPLES[voiceSelect.value];
  updateDirtyUI();
});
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
const snapDur = (v) => Math.round(v * 20) / 20; // inspector step is 0.05
const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const midiName = (m) => NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const hzToMidi = (hz) => Math.round(69 + 12 * Math.log2(hz / 440));

function buildRoll(entries, key, preserveNotes) {
  const groups = syllabify(entries);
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
  notePitch.min = String(loMidi);
  notePitch.max = String(hiMidi);
  timingReset.disabled = !notes.length;
  renderRoll();
  syncInspector(true);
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
  // canvas/marker/empty-hint are persistent layers; only notes+labels rebuild
  rollEl.querySelectorAll(".roll-note,.roll-octave").forEach((e) => e.remove());
  rollEmptyEl.style.display = notes.length ? "none" : "";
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
    el.title = `${n.text} — ${Math.round(wMs)} ms, ${midiName(n.midi)} (${Math.round(midiHz(n.midi))} Hz)`;
    const label = document.createElement("div");
    label.className = "roll-label";
    label.textContent = n.text.replaceAll(" ", "␣");
    const resize = document.createElement("div");
    resize.className = "roll-resize";
    el.append(label, resize);
    rollEl.append(el);
    xMs += wMs;
  });
  drawWaveform();
  updateMarker();
}

function syncInspector(setValues = false) {
  const idx = rollState?.selected;
  if (idx == null || !rollState.notes[idx]) { inspectorEl.hidden = true; return; }
  const n = rollState.notes[idx];
  inspectorEl.hidden = false;
  noteLabel.textContent = n.text.replaceAll(" ", "␣");
  if (setValues) {
    n.durFactor = snapDur(n.durFactor);
    noteDur.value = String(n.durFactor);
    notePitch.value = String(n.midi);
  }
  noteMeta.textContent = `${Math.round(n.baseMs * n.durFactor)} ms · ${midiName(n.midi)} (${Math.round(midiHz(n.midi))} Hz, model predicted ${Math.round(n.f0Hz)} Hz)`;
}
noteDur.addEventListener("input", () => {
  const n = rollState?.notes[rollState.selected]; if (!n) return;
  n.durFactor = clamp(Number(noteDur.value) || 1, 0.1, 4);
  renderRoll(); syncInspector(false); updateDirtyUI();
});
notePitch.addEventListener("input", () => {
  const n = rollState?.notes[rollState.selected]; if (!n) return;
  n.midi = clamp(Math.round(Number(notePitch.value) || n.homeMidi), rollState.loMidi, rollState.hiMidi);
  renderRoll(); syncInspector(false); updateDirtyUI();
});
timingReset.addEventListener("click", () => {
  if (!rollState) return;
  for (const n of rollState.notes) { n.durFactor = 1; n.midi = n.homeMidi; }
  renderRoll(); syncInspector(true); updateDirtyUI();
});

// Dragging: vertical = musical pitch (snapped to semitones), right edge =
// duration (snapped to the model's 25 ms unit). Background drag scrubs the
// audio. Double-click resets the note.
let drag = null;
let scrubbing = false;
function seekToClientX(clientX) {
  if (!segments.length) return;
  const rect = rollEl.getBoundingClientRect();
  audioEl.currentTime = fracToSample(clamp((clientX - rect.left) / rect.width, 0, 1)) / playerSR;
}
rollEl.addEventListener("pointerdown", (e) => {
  if (!rollState) return;
  const noteEl = e.target.closest(".roll-note");
  if (!noteEl) {
    rollState.selected = null; renderRoll(); syncInspector(true);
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
  renderRoll(); syncInspector(true);
  e.preventDefault();
});
rollEl.addEventListener("pointermove", (e) => {
  if (scrubbing) { seekToClientX(e.clientX); return; }
  if (!drag) return;
  const n = rollState.notes[drag.idx];
  if (drag.mode === "pitch") {
    n.midi = clamp(Math.round(drag.midi0 + (drag.y0 - e.clientY) / drag.pxPerSt), rollState.loMidi, rollState.hiMidi);
  } else {
    const ms = Math.round((n.baseMs * drag.dur0 + (e.clientX - drag.x0) / drag.pxPerMs) / 25) * 25;
    n.durFactor = clamp(snapDur(ms / n.baseMs), 0.1, 4);
  }
  renderRoll(); syncInspector(true); updateDirtyUI();
});
const endDrag = () => { drag = null; scrubbing = false; };
rollEl.addEventListener("pointerup", endDrag);
rollEl.addEventListener("pointercancel", endDrag);
rollEl.addEventListener("dblclick", (e) => {
  const noteEl = e.target.closest(".roll-note");
  if (!noteEl || !rollState) return;
  const n = rollState.notes[Number(noteEl.dataset.i)];
  n.durFactor = 1; n.midi = n.homeMidi;
  rollState.selected = Number(noteEl.dataset.i);
  renderRoll(); syncInspector(true); updateDirtyUI();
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
let segments = []; // {a0,a1 (samples), r0,r1 (roll fractions)} per phoneme
let waveCacheKey = "";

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
  playMarker.style.left = `${timeToFrac(audioEl.currentTime) * 100}%`;
}
const fmtTime = (sec) => {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
};
function updateReadout() {
  timeReadout.textContent = `${fmtTime(audioEl.currentTime)} / ${fmtTime(audioEl.duration)}`;
}
let rafId = null;
function tick() {
  updateMarker(); updateReadout();
  if (!audioEl.paused) rafId = requestAnimationFrame(tick);
}
function setPlayLabel() {
  playToggle.textContent = audioEl.paused ? "▶ Play" : "❚❚ Pause";
}
audioEl.addEventListener("play", () => { setPlayLabel(); cancelAnimationFrame(rafId); rafId = requestAnimationFrame(tick); });
audioEl.addEventListener("pause", () => { cancelAnimationFrame(rafId); setPlayLabel(); updateMarker(); updateReadout(); });
audioEl.addEventListener("ended", () => { cancelAnimationFrame(rafId); setPlayLabel(); updateMarker(); updateReadout(); });
audioEl.addEventListener("loadedmetadata", updateReadout);
audioEl.addEventListener("seeked", () => { updateMarker(); updateReadout(); });
// Fingerprint of everything that affects the rendered audio: voice, text and
// every note's pitch/duration edits. Play regenerates first when it differs
// from the fingerprint the current audio was rendered with.
function currentFingerprint() {
  if (!rollState) return null;
  return JSON.stringify({
    v: voiceSelect.value,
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
  if (!audioEl.paused && !dirty) { audioEl.pause(); return; }
  if (dirty && !(await generateAudio())) return;
  if (audioEl.paused) {
    if (audioEl.ended || audioEl.currentTime >= audioEl.duration) audioEl.currentTime = 0;
    audioEl.play().catch((err) => console.error(err));
  }
});
function clearPlayer() {
  playerSamples = null; playerKey = null; segments = []; generatedFingerprint = null;
  audioEl.pause();
  audioEl.removeAttribute("src");
  playToggle.textContent = "▶ Play";
  timeReadout.textContent = "0:00 / 0:00";
  waveCacheKey = "";
  drawWaveform();
  updateMarker();
  updateDirtyUI();
}
window.addEventListener("resize", () => { waveCacheKey = ""; renderRoll(); });
updateMarker();
updateDirtyUI();

let ttsPromise = null;
function loadTts() {
  // first run downloads engine + model (~9 MB); later runs reuse the sessions
  ttsPromise ??= KleinTTS.load((msg) => setStatus(msg, true));
  return ttsPromise;
}

function setStatus(msg, busy = false) {
  statusEl.textContent = msg;
  statusEl.classList.toggle("is-busy", busy);
  statusEl.classList.remove("is-error");
}
function setError(msg) {
  statusEl.textContent = msg;
  statusEl.classList.remove("is-busy");
  statusEl.classList.add("is-error");
}

/**
 * Create just the phonemes and note sequence for the current text/voice:
 * phonemize each chunk, run encoder+prosody analysis (no audio rendering),
 * and build the piano roll. Returns {tts, voice, text, timingKey} or null.
 */
async function createNotes() {
  const text = textInput.value.trim();
  if (!text) { setError("Type some text first."); textInput.focus(); return null; }
  const voice = voiceSelect.value;
  const lang = VOICES.find((v) => v.name === voice)?.lang ?? "en";
  const timingKey = `${voice}\n${text}`;
  const tts = await loadTts();
  setStatus(`Creating phonemes and notes (${voice}) — the first run also downloads the model and engine…`, true);
  const entries = [];
  const phonemes = [];
  for (const chunk of splitText(text)) {
    const ph = await phonemize(chunk, lang);
    if (!ph.trim()) continue;
    phonemes.push(ph);
    entries.push(...await tts.analyzePhonemes(ph, { voice }));
  }
  if (!entries.length) throw new Error("that text produced no phonemes the model can speak");
  phonemesEl.textContent = phonemes.join("\n");
  const preserve = rollState?.key === timingKey ? rollState.notes : null;
  buildRoll(entries, timingKey, preserve);
  if (playerKey && playerKey !== timingKey) clearPlayer(); // previous audio no longer matches the roll
  updateDirtyUI();
  return { tts, voice, text, timingKey };
}

createBtn.addEventListener("click", async () => {
  createBtn.disabled = true;
  playToggle.disabled = true;
  try {
    if (await createNotes()) setStatus("Notes ready — edit the roll, then press Play.");
  } catch (err) {
    console.error(err);
    setError(`Something went wrong: ${err?.message ?? err}`);
  } finally {
    createBtn.disabled = false;
    playToggle.disabled = false;
  }
});

/** Render audio for the current text/voice/roll (creating notes first if stale). */
async function generateAudio() {
  const text = textInput.value.trim();
  if (!text) { setError("Type some text first."); textInput.focus(); return false; }
  const voice = voiceSelect.value;
  const timingKey = `${voice}\n${text}`;
  playToggle.disabled = true;
  playToggle.textContent = "Generating…";
  createBtn.disabled = true;
  audioEl.pause();
  resultEl.hidden = true;
  try {
    // notes first (creates them if the roll is stale/missing), then audio
    const created = rollState?.key === timingKey ? await loadTts() : (await createNotes())?.tts;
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
    setStatus("Synthesizing…", true);
    const { audio, sampleRate, phonemes, alignment } = await tts.generate(text, {
      voice, durFactors, f0Targets, seed: 0,
      onProgress: ({ stage, chunk, chunks }) => {
        if (chunks > 1) setStatus(`${stage === "phonemize" ? "Phonemizing" : "Synthesizing"} chunk ${chunk} of ${chunks}…`, true);
      },
    });
    const blob = toWavBlob(audio, sampleRate);
    audioEl.src = URL.createObjectURL(blob);
    downloadEl.href = audioEl.src;
    downloadEl.download = `klein-${voice.toLowerCase()}.wav`;
    phonemesEl.textContent = phonemes.join("\n");
    metaEl.textContent = `${(audio.length / sampleRate).toFixed(1)} s · 24 kHz mono · generated locally in your browser`;
    playerSamples = audio;
    playerKey = timingKey;
    buildSegments(alignment);
    playToggle.disabled = false;
    updateReadout();
    updateMarker();
    try {
      const entries = [];
      for (const chunkPh of phonemes) entries.push(...await tts.analyzePhonemes(chunkPh, { voice }));
      const preserve = rollState?.key === timingKey ? rollState.notes : null;
      if (entries.length) buildRoll(entries, timingKey, preserve);
    } catch (err) { console.error("piano-roll analysis failed", err); }
    resultEl.hidden = false;
    generatedFingerprint = currentFingerprint();
    setStatus("Done. Play it back, or download the WAV.");
    return true;
  } catch (err) {
    console.error(err);
    setError(`Something went wrong: ${err?.message ?? err}`);
    return false;
  } finally {
    playToggle.disabled = false;
    setPlayLabel();
    updateDirtyUI();
    createBtn.disabled = false;
  }
}

form.addEventListener("submit", (ev) => { ev.preventDefault(); generateAudio(); });
