# Klein TTS Studio (local inference)

A static browser page that synthesizes speech **entirely on the visitor's
device**. The previous version embedded the hosted Hugging Face Space in an
iframe; this version runs Klein-TTS-X1.5-Flash-Lite locally from vendored
ONNX graphs with ONNX Runtime Web (WASM), plus the vendored US English
pronunciation dictionary with pure-JS number expansion and letter-to-sound
fallback (no eSpeak NG). Text never leaves the browser.

## Run locally

A static server is required (browsers block `fetch()`/module loads from
`file://`, which the local model files need). No build step or API key:

```bash
cd singer            # or the repo root, then use the /singer/ path
python3 -m http.server 8000
```

Then visit http://localhost:8000/ (or http://localhost:8000/singer/).

On GitHub Pages it just works — the page is served over HTTPS from this
directory.

## What downloads, and when

| Asset | Size | When |
| --- | --- | --- |
| `model/encoder.onnx` + `prosody.onnx` + `decoder.onnx` + `model.json` | ~1.9 MB | first generation |
| `engine/ort.wasm.min.js` + `engine/ort-wasm.wasm.gz` (ONNX Runtime Web 1.12.1, plain non-SIMD single-threaded WASM, gzipped) | ~2.1 MB | first generation |
| `data/en_us_lexicon.json.gz` (English pronunciation dictionary) | ~1.3 MB | first generation |

After the first load the browser HTTP cache serves everything, and
synthesis itself is far faster than real time (a ~5 s sentence renders in
well under a second). The single-threaded WASM backend needs no
COOP/COEP headers or `SharedArrayBuffer`, so any static host works.

## Files

- `index.html`, `styles.css` — page and design
- `app.js` — UI wiring (create-notes step, piano roll, generate/playback)
- `lib/klein.js` — browser port of `@kleinml/kleintts` model/inference code
  (seeded noise, duration expansion, chunking, WAV encoding), plus the
  three-stage pipeline below with F0 scaling between stages 2 and 3
- `lib/g2p.js` — browser port of `@kleinml/kleintts` text-to-phoneme code
  (English dictionary lookup + rules; pure-JS number expansion and letter-to-sound fallback for unknown words)
- `model/` — Klein-TTS X1.5 Flash Lite ONNX export (from Hugging Face),
  with the stock `decoder.onnx` graph-split into `prosody.onnx` +
  `decoder.onnx` (see "F0 control")
- `data/en_us_lexicon.json.gz` — misaki US dictionaries (gold + silver)
- `engine/` — ONNX Runtime Web 1.12.1 (`ort.wasm.min.js`, `ort-wasm.wasm.gz`)
  with its license

## How the pieces were obtained (reproducible)

```bash
# model + lexicon (Hugging Face, klein-ml/Klein-TTS-X1.5-Flash-Lite, Apache-2.0)
curl -L https://huggingface.co/klein-ml/Klein-TTS-X1.5-Flash-Lite/resolve/main/onnx/encoder.onnx -o model/encoder.onnx
curl -L https://huggingface.co/klein-ml/Klein-TTS-X1.5-Flash-Lite/resolve/main/onnx/decoder.onnx -o /tmp/decoder-stock.onnx
# then split that graph at the prosody boundary into prosody.onnx + decoder.onnx
# (see "F0 control" below; the split files in model/ are the result)
curl -L https://huggingface.co/klein-ml/Klein-TTS-X1.5-Flash-Lite/resolve/main/onnx/model.json     -o model/model.json
curl -L https://huggingface.co/klein-ml/Klein-TTS-X1.5-Flash-Lite/resolve/main/lexicon_us.json.gz -o data/en_us_lexicon.json.gz

# inference engine: smallest ONNX Runtime Web build that runs the graphs
# (plain ort-wasm.wasm, not the SIMD/threaded/WebGL/WebGPU variants), gzipped
npm pack onnxruntime-web@1.12.1   # take dist/ort.wasm.min.js + gzip -9 dist/ort-wasm.wasm > engine/ort-wasm.wasm.gz

# phonemizer: eSpeak NG WASM (the same build @kleinml/kleintts depends on)
npm pack espeak-ng@1.0.2          # take dist/espeak-ng.js + dist/espeak-ng.wasm
```

`lib/klein.js` and `lib/g2p.js` are ports of `@kleinml/kleintts@0.2.0`
(src/model.js, src/index.js, src/g2p.js, src/espeak.js), changed only where
the browser differs: `onnxruntime-node` → vendored `onnxruntime-web`,
`node:fs` paths → `fetch()` URLs, and `gunzipSync` →
`DecompressionStream("gzip")`. Phoneme output (and hence the audio) matches
the Node package for the same text/voice/seed.

## F0 control

The stock `decoder.onnx` fuses the prosody predictor at its front: given
duration-expanded features (`frames`, `[1,F,48]`) and the voice style it
computes aligned features plus a per-frame prosody tensor
(`[1,2,F]`: channel 0 = F0/100 Hz, channel 1 = log-energy), which the
remaining decoder (conditioning conv + ISTFTNet generator with its
harmonic source) turns into audio. There is no pitch input exposed.

`model/prosody.onnx` and the slimmed `model/decoder.onnx` are that same
graph cut at exactly that boundary (the masked trunk output
`/frames/Mul_2_output_0` → `aligned [1,48,F]`, the masked
F0/energy concat `/frames/Mul_3_output_0` → `prosody [1,2,F]`; the shared
frame-mask derivation was retargeted from `frames` to `aligned`). The
pipeline is now three stages — encoder → prosody → decoder — so
`lib/klein.js` can scale or replace the F0 channel between stages 2 and 3
(clamped at 600 Hz like the generator itself; the library still supports a
global semitone multiplier, though the page no longer exposes it). At
scale 1.0 with no per-phoneme edits the split pipeline is bit-identical
to the stock two-stage one (verified sample-for-sample).

Per-phoneme timing works the same way at the earlier junction: the encoder
predicts a duration per phoneme token (in 25 ms units), and the page expands
each token's features by that many frames. `lib/klein.js` exposes this as
`predictTimings()`/`analyzePhonemes()` (encoder durations + the prosody
stage's F0 track) and multiplier arrays in
`synthesizePhonemes()`/`generate()`: `durFactors` scales each phoneme's
duration (0.1–4×, minimum one unit), `f0Factors` scales each phoneme's
F0 frames, and `f0Targets` replaces them with a constant frequency
(null = keep prediction; factors of exactly 1 / no targets reproduce the
stock output bit-for-bit).

The result panel's **piano roll** groups the phoneme stream into syllables
(`syllabify()` in `lib/klein.js`: vowel nuclei with maximal-onset consonant
assignment, stress marks attached to their syllable) and draws each syllable
as a note. Notes are **pure musical pitches**: the vertical axis is absolute
MIDI (octave-labelled), each note starts at the model's predicted syllable
F0 quantized to the nearest semitone, and synthesis ignores the predicted
prosody contour — every voiced frame of the syllable (model's own >30 Hz
voicing gate) is set to the note's exact frequency via `f0Targets`.
Durations remain the model's predictions unless edited. Dragging a note
vertically moves it by semitones, dragging its right edge scales the
syllable's phonemes' durations (25 ms steps), double-click resets one note
to its quantized prediction, and the inspector under the roll gives precise
numeric Duration/MIDI for the selected note. Edits are keyed to the
text+voice they were made for and reapplied on regeneration; "Reset roll"
restores every note to its quantized prediction. After generation the roll
doubles as the player: the waveform is drawn behind the notes (aligned via
the per-phoneme frame timings `generate()` returns), a play marker tracks
the audio position over the notes, the Play/Pause button and time readout
sit directly under the roll, and clicking/dragging on the roll background
seeks. There is no separate Generate button: pressing Play first renders
the audio whenever anything that affects it has changed since the last
render — text, voice, or any note's pitch/duration (detected via a
fingerprint of those inputs) — creating stale notes first if needed, then
plays; with no changes it simply resumes/pauses. The workflow is: type
text → "Create phonemes & notes" (phonemize + analyze only, no audio) →
edit the always-visible roll → press Play. Speed is fixed at the
model's native 1.0 in the page (the library's `speed` option remains).
Note the form is
`novalidate`: the inspector's free-typed numbers must never trip native
step validation and silently block generation.

Versions were chosen by test-running the encoder+decoder in Chromium:
ORT Web 1.12.1 through 1.17.3 all run the opset-17 graphs and produce
identical audio; 1.12.1's plain `ort-wasm.wasm` (7.4 MB) is the smallest.

## Model

- Model: https://huggingface.co/klein-ml/Klein-TTS-X1.5-Flash-Lite (Apache-2.0; see `LICENSE-klein.txt`, `NOTICE-misaki.txt`, `NOTICE-kleintts.txt`)
- ONNX Runtime Web: MIT (`engine/LICENSE-onnxruntime.txt`)
- Voice: Sarah (en-us); pitch and timing are
  edited per syllable in the piano roll (see "F0 control"); 24 kHz mono
  output.

## Limitations

- Needs a modern browser with WebAssembly and `DecompressionStream`
  (Chrome/Edge/Firefox/Safari from ~2023).
- English only (eSpeak NG and the French/Italian voices were removed to drop
  the 18 MB phonemizer WASM).
- First-load download is ~5.3 MB total (2.1 MB gzipped ORT Web + 1.9 MB model +
  1.3 MB English lexicon); afterwards everything is cached locally.
- Pronunciation follows the upstream US English dictionaries, with a
  compact rule-based fallback for words missing from the 182k-entry lexicon
  (no part-of-speech disambiguation for English homographs).
