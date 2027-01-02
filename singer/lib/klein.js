// Klein-TTS Flash Lite on local ONNX graphs (../model/) with ONNX Runtime Web
// (../engine/, wasm backend only). Browser port of @kleinml/kleintts 0.2.0
// (Apache-2.0) src/model.js + the generate()/toWav() parts of src/index.js:
// onnxruntime-node -> the vendored onnxruntime-web 1.12.1 wasm build, and
// fs paths -> fetch URLs relative to this module. Inference code is upstream's.

import { phonemize, phonemizeWords } from "./g2p.js";

export { phonemize, phonemizeWords };

const MAX_TOKENS = 510; // phoneme tokens per chunk (plus the two boundary tokens)
const PAUSE_SECONDS = 0.12; // silence between sentence chunks (same as the Space)
const MAX_CHARS = 250; // text per chunk before phonemizing

// Public voice names (as in the Klein-TTS model cards) for the internal voice ids.
export const VOICE_NAMES = {
  af_heart: "Sarah", af_aoede: "Lyra", af_bella: "Maya", af_nicole: "Ivy", af_sarah: "Bella",
  am_fenrir: "Owen", am_michael: "Caleb", bf_emma: "Isabella", bf_isabella: "Harriet",
  bm_fable: "Edmund", bm_george: "Arthur", ef_dora: "Lucia", em_alex: "Mateo", em_santa: "Diego",
  ff_siwis: "Camille", if_sara: "Giulia", im_nicola: "Marco",
};
const LANG_OF_ID = { a: "en", b: "en", e: "es", f: "fr", i: "it" };

// Flash Lite's English voice (French/Italian removed along with eSpeak NG).
export const VOICES = [
  { name: "Sarah", lang: "en", label: "Sarah · English" },
];

/** Seeded standard-normal noise (mulberry32 + Box-Muller), so a seed gives the same audio every time. */
function gaussian(n, seed) {
  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 2) {
    const u = Math.max(rand(), 1e-12);
    const v = rand();
    const r = Math.sqrt(-2 * Math.log(u));
    out[i] = r * Math.cos(2 * Math.PI * v);
    if (i + 1 < n) out[i + 1] = r * Math.sin(2 * Math.PI * v);
  }
  return out;
}

/** Split text into chunks of whole sentences, at most `max` characters each where possible. */
export function splitText(text, max = MAX_CHARS) {
  const sents = text.split(/\s+/).join(" ").trim().split(/(?<=[.!?…])\s+/);
  const chunks = [];
  let cur = "";
  for (const s of sents) {
    if (cur && cur.length + 1 + s.length > max) {
      chunks.push(cur);
      cur = s;
    } else cur = (cur + " " + s).trim();
  }
  if (cur) chunks.push(cur);
  return chunks;
}

/** 16-bit PCM mono WAV, as a Blob. */
export function toWavBlob(audio, sampleRate) {
  const buf = new ArrayBuffer(44 + audio.length * 2);
  const view = new DataView(buf);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + audio.length * 2, true);
  writeStr(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, audio.length * 2, true);
  for (let i = 0; i < audio.length; i++) {
    const x = Math.max(-1, Math.min(1, audio[i]));
    view.setInt16(44 + i * 2, Math.round(x * 32767), true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

// Syllable grouping for the piano-roll editor. Input entries are per-phoneme
// `{char, units, ms, ...}` as returned by predictTimings/analyzePhonemes.
// Words split on space tokens (the space attaches to the preceding syllable,
// like trailing punctuation). Within a word, vowel groups (consecutive vowel
// tokens, plus a following combining tilde) are nuclei; between two nuclei
// the last consonant goes to the next syllable's onset and any earlier ones
// stay as the previous syllable's coda (maximal-onset-lite); stress marks
// belong to the syllable of the following vowel. A word with no vowel is one
// syllable. Returns [{start, end, text, ms, f0Hz}] over entry indices, where
// f0Hz is the median of the syllable entries' f0Hz (0 if none voiced).
const VOWEL_CHARS = new Set("AIOQWYaiuæɑɒɔəɛɜɪʊʌᵻɐᵊeyøœ"); // incl. ᵊ (syllabic l/n) and FR/IT e, y, ø, œ
const STRESS_CHARS = new Set(["ˈ", "ˌ"]);
export function syllabify(entries) {
  const out = [];
  const push = (start, end, vowelIdx = start) => {
    if (end <= start) return;
    const slice = entries.slice(start, end);
    const vowelStart = vowelIdx >= start && vowelIdx < end ? vowelIdx : start;
    const onsetMs = entries.slice(start, vowelStart).reduce((a, e) => a + e.ms, 0);
    const voiced = slice.map((e) => e.f0Hz || 0).filter((v) => v > 0).sort((a, b) => a - b);
    out.push({
      start, end,
      vowelStart,
      onsetMs,
      text: slice.map((e) => e.char).join(""),
      ms: slice.reduce((a, e) => a + e.ms, 0),
      f0Hz: voiced.length ? voiced[Math.floor(voiced.length / 2)] : 0,
    });
  };
  let i = 0;
  while (i < entries.length) {
    // one word: [i, j), spaces trailing into the word's last syllable
    let j = i;
    while (j < entries.length && entries[j].char !== " ") j++;
    const wordEnd = j;
    while (j < entries.length && entries[j].char === " ") j++;
    const groupEnd = j; // word + trailing spaces
    if (wordEnd === i) { push(i, groupEnd); i = groupEnd; continue; }
    // vowel nuclei: [start, end) over entry indices in [i, wordEnd)
    const nuclei = [];
    for (let k = i; k < wordEnd;) {
      if (VOWEL_CHARS.has(entries[k].char)) {
        let e = k + 1;
        while (e < wordEnd && (VOWEL_CHARS.has(entries[e].char) || entries[e].char === "̃")) e++;
        nuclei.push([k, e]); k = e;
      } else k++;
    }
    if (!nuclei.length) { push(i, groupEnd); i = groupEnd; continue; }
    let syllStart = i;
    for (let nIdx = 0; nIdx < nuclei.length; nIdx++) {
      const [nStart, nEnd] = nuclei[nIdx];
      if (nIdx === nuclei.length - 1) { push(syllStart, groupEnd, nStart); break; }
      const [nextStart] = nuclei[nIdx + 1];
      // consonants strictly between nuclei (stress marks belong to the next syllable)
      const cons = [];
      for (let k = nEnd; k < nextStart; k++) if (!STRESS_CHARS.has(entries[k].char)) cons.push(k);
      const boundary = cons.length ? cons[cons.length - 1] : nextStart;
      push(syllStart, boundary, nStart);
      syllStart = boundary;
    }
    i = groupEnd;
  }
  return out;
}

const KEEP_ONSET_DIGRAPHS = new Set([
  "ch", "sh", "th", "ph", "wh", "ng", "ck", "qu",
  "st", "tr", "br", "cr", "dr", "fr", "gr", "pr",
  "bl", "cl", "fl", "gl", "pl", "sl", "sw", "tw",
]);

/**
 * Split an English word into `count` displayable syllables matching the
 * phoneme syllable count from `syllabify()`. Preserves leading/trailing
 * punctuation on the first/last parts.
 */
export function splitWordIntoSyllables(word, count) {
  if (count <= 1) return [word];
  const m = word.match(/^([^A-Za-z0-9]*)([\s\S]*?)([^A-Za-z0-9]*)$/);
  const prefix = m ? m[1] : "";
  const core = m ? m[2] : word;
  const suffix = m ? m[3] : "";
  if (!core) {
    const out = Array(count).fill("");
    out[0] = word;
    return out;
  }
  // Hyphenated compound matching syllable count
  const hyphenParts = core.split("-");
  if (hyphenParts.length === count && hyphenParts.every((p) => p.length > 0)) {
    return hyphenParts.map((p, i) => (i === 0 ? prefix : "") + p + (i === count - 1 ? suffix : ""));
  }
  // Find vowel clusters in `core`
  const clusters = [];
  const re = /[aeiouyAEIOUY]+/g;
  let vm;
  while ((vm = re.exec(core))) {
    clusters.push([vm.index, vm.index + vm[0].length]);
  }
  // Drop trailing silent 'e' when there are more vowel clusters than syllables
  while (clusters.length > count) {
    const last = clusters[clusters.length - 1];
    const isSilentE = last[1] === core.length && /^[eE]$/.test(core.slice(last[0], last[1]));
    if (isSilentE) clusters.pop();
    else break;
  }
  // If still too many clusters, merge the last extra ones
  while (clusters.length > count) {
    const last = clusters.pop();
    clusters[clusters.length - 1][1] = last[1];
  }

  let parts;
  if (clusters.length === count) {
    const cuts = [0];
    for (let i = 0; i < count - 1; i++) {
      const nEnd = clusters[i][1];
      const nextStart = clusters[i + 1][0];
      const consCount = nextStart - nEnd;
      let cut = nextStart;
      if (consCount === 1) {
        cut = nextStart - 1;
      } else if (consCount >= 2) {
        const pair = core.slice(nextStart - 2, nextStart).toLowerCase();
        cut = KEEP_ONSET_DIGRAPHS.has(pair) ? nextStart - 2 : nextStart - 1;
        if (cut < nEnd) cut = nEnd;
      }
      cuts.push(Math.max(cuts[cuts.length - 1] + 1, cut));
    }
    cuts.push(core.length);
    parts = [];
    for (let i = 0; i < count; i++) parts.push(core.slice(cuts[i], cuts[i + 1]));
  } else if (core.length >= count * 2) {
    parts = [];
    for (let i = 0; i < count; i++) {
      const a = Math.round((i * core.length) / count);
      const b = Math.round(((i + 1) * core.length) / count);
      parts.push(core.slice(a, b));
    }
  } else {
    parts = Array(count).fill("");
    parts[0] = core;
  }
  parts[0] = prefix + parts[0];
  parts[parts.length - 1] += suffix;
  return parts;
}

/** Load the vendored onnxruntime-web glue script and unpack ort-wasm.wasm.gz once. */
let ortInitPromise = null;
export function ensureOrt(onProgress) {
  ortInitPromise ??= (async () => {
    if (!globalThis.ort) {
      onProgress?.("Loading the ONNX Runtime Web engine…");
      const url = new URL("../engine/ort.wasm.min.js", import.meta.url).href;
      await new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = url;
        s.onload = resolve;
        s.onerror = () => reject(new Error(`could not load ${url}`));
        document.head.appendChild(s);
      });
    }
    const ort = globalThis.ort;
    // Only the plain (non-SIMD, single-threaded) wasm backend is vendored,
    // gzipped (engine/ort-wasm.wasm.gz, ~2 MB in the repo): no COOP/COEP
    // headers or SharedArrayBuffer needed, so it runs from any static host.
    const wasmUrl = new URL("../engine/ort-wasm.wasm.gz", import.meta.url).href;
    const wasmRes = await fetch(wasmUrl);
    if (!wasmRes.ok) throw new Error(`could not load ${wasmUrl}: HTTP ${wasmRes.status}`);
    if (typeof DecompressionStream !== "function")
      throw new Error("this browser lacks DecompressionStream, needed to unpack the ONNX runtime");
    const wasmBuf = await new Response(wasmRes.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    const wasmBlobUrl = URL.createObjectURL(new Blob([wasmBuf], { type: "application/wasm" }));
    ort.env.wasm.wasmPaths = { "ort-wasm.wasm": wasmBlobUrl };
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.simd = false;
    return ort;
  })();
  return ortInitPromise;
}

export class KleinTTS {
  /**
   * Load ../model/{model.json,encoder.onnx,prosody.onnx,decoder.onnx} into wasm
   * inference sessions. The stock decoder.onnx is split at the prosody boundary
   * (see README): prosody.onnx emits aligned features + [f0/100, log-energy],
   * which lets us scale F0 before the decoder stage. `onProgress(stage)`
   * reports human-readable loading stages.
   */
  static async load(onProgress) {
    const ort = await ensureOrt(onProgress);

    onProgress?.("Loading the model (1.9 MB)…");
    const base = new URL("../model/", import.meta.url).href;
    const infoRes = await fetch(base + "model.json");
    if (!infoRes.ok) throw new Error(`could not load model.json: HTTP ${infoRes.status}`);
    const info = await infoRes.json();
    const opts = { executionProviders: ["wasm"] };
    const [encoder, prosody, decoder] = await Promise.all([
      ort.InferenceSession.create(base + "encoder.onnx", opts),
      ort.InferenceSession.create(base + "prosody.onnx", opts),
      ort.InferenceSession.create(base + "decoder.onnx", opts),
    ]);
    return new KleinTTS(info, encoder, prosody, decoder, ort);
  }

  constructor(info, encoder, prosody, decoder, ort) {
    this.info = info;
    this.encoder = encoder;
    this.prosody = prosody;
    this.decoder = decoder;
    this.ort = ort;
    this.sampleRate = info.sample_rate;
    this.charById = new Map(Object.entries(info.vocab).map(([c, id]) => [id, c]));
    this.ids = info.speakers; // internal voice ids, in embedding order
    this.voices = this.ids.map((id) => VOICE_NAMES[id] ?? id);
  }

  /** Index of a voice given by public name (any case) or internal id. */
  voiceIndex(name) {
    const n = String(name).toLowerCase();
    const i = this.voices.findIndex((v) => v.toLowerCase() === n);
    const j = i >= 0 ? i : this.ids.indexOf(name);
    if (j < 0) throw new Error(`unknown voice "${name}" (this model has: ${this.voices.join(", ")})`);
    return j;
  }

  /** Language ("en", "es", "fr", "it") a voice speaks. */
  voiceLanguage(name) {
    return LANG_OF_ID[this.ids[this.voiceIndex(name)][0]] ?? "en";
  }

  /** Style vector for a voice name, or a blend like { af_heart: 0.7, bf_emma: 0.3 }. */
  style(voice) {
    const mix = typeof voice === "string" ? { [voice]: 1 } : voice;
    const width = this.info.styles[0].length;
    const out = new Float32Array(width);
    let total = 0;
    for (const [name, w] of Object.entries(mix)) {
      const row = this.info.styles[this.voiceIndex(name)];
      for (let k = 0; k < width; k++) out[k] += w * row[k];
      total += w;
    }
    if (Math.abs(total - 1) > 1e-6 && total > 0) for (let k = 0; k < width; k++) out[k] /= total;
    return out;
  }

  /** Phoneme string -> token ids (characters outside the vocabulary are dropped). */
  tokenize(phonemes) {
    const ids = [];
    for (const c of phonemes) if (c in this.info.vocab) ids.push(this.info.vocab[c]);
    return ids;
  }

  /**
   * Encoder stage + duration expansion, shared by synthesis and analysis.
   * `durFactors` aligns with the tokenized phonemes (boundary tokens excluded):
   * each phoneme's predicted duration is multiplied by its factor (clamped to
   * [0.1, 4], minimum one unit) before its feature row is repeated.
   * Returns null for empty phonemes, else {ids, styleT, reps, framePhoneme, F, d}
   * where framePhoneme[f] is the phoneme index (boundary frames: -1) owning frame f.
   */
  async _encodeExpanded(phonemes, { voice, speed = 1.0, durFactors = null, tokenIds = null } = {}) {
    const ort = this.ort;
    const ids = (tokenIds ?? this.tokenize(phonemes)).slice(0, MAX_TOKENS);
    if (!ids.length) return null;
    const style = this.style(voice ?? this.voices[0]);
    const n = ids.length + 2;
    const tokens = new ort.Tensor("int64", BigInt64Array.from([0, ...ids, 0].map(BigInt)), [1, n]);
    const styleT = new ort.Tensor("float32", style, [1, style.length]);
    const enc = await this.encoder.run({ tokens, style: styleT, speed: new ort.Tensor("float32", Float32Array.of(speed), [1]) });
    const dur = enc.durations.data;
    const feat = enc.features.data;
    const d = enc.features.dims[2];
    const fpd = this.info.frames_per_duration;
    const reps = Array.from(dur, (x, i) => {
      // i indexes tokens incl. both boundary tokens; factors align to phonemes only
      const f = (i === 0 || i === n - 1) ? 1 : Math.min(4, Math.max(0.1, durFactors?.[i - 1] || 1));
      return Math.max(1, Math.round(x * f)) * fpd;
    });
    const F = reps.reduce((a, b) => a + b, 0);
    const frames = new Float32Array(F * d);
    const framePhoneme = new Int32Array(F).fill(-1);
    let f = 0;
    for (let i = 0; i < n; i++) {
      const row = feat.subarray(i * d, (i + 1) * d);
      for (let r = 0; r < reps[i]; r++, f++) {
        frames.set(row, f * d);
        framePhoneme[f] = i - 1; // -1 for the leading boundary token
      }
    }
    return { ids, styleT, frames, reps, framePhoneme, F, d };
  }

  /**
   * Synthesize one phoneme chunk. Returns Float32Array samples at this.sampleRate.
   * `f0Scale` multiplies the prosody stage's F0 channel (f0/100 Hz per frame)
   * before decoding: 1.0 is the model's own prediction, 2^(n/12) shifts by n
   * semitones. Duration/energy are unaffected (the generator itself clamps
   * F0 to 600 Hz, mirrored here at 6.0 so the decoder conditioning stays in range).
   * `f0Factors`, when given, additionally scales F0 per phoneme (aligned like
   * durFactors). `f0Targets`, when given, instead sets a constant F0 (Hz,
   * aligned like durFactors, null to keep the prediction) on the phoneme's
   * voiced frames — the piano roll's pure musical notes, ignoring the
   * model's prosody contour. Voicing follows the model's own gate (the
   * generator treats <=30 Hz as unvoiced), so unvoiced frames stay unvoiced.
   * `durFactors` (see _encodeExpanded) edits per-phoneme timing; prosody/F0
   * are computed on the expanded frames, so they follow the edited timing.
   */
  async synthesizePhonemes(phonemes, opts = {}) {
    const { audio, timing } = await this._synthesizeChunk(phonemes, opts);
    return opts.withTiming ? { audio, timing } : audio;
  }

  /** One chunk -> {audio, timing:{bosFrames,totalFrames,phonemeFrames}} (edited frame counts). */
  async _synthesizeChunk(phonemes, { voice, speed = 1.0, f0Scale = 1.0, f0Factors = null, f0Targets = null, durFactors = null, tokenIds = null, seed = 0 } = {}) {
    const ort = this.ort;
    const encd = await this._encodeExpanded(phonemes, { voice, speed, durFactors, tokenIds });
    if (!encd) return { audio: new Float32Array(0), timing: { bosFrames: 0, totalFrames: 0, phonemeFrames: [] } };
    const { styleT, frames, framePhoneme, F } = encd;
    const T = F * this.info.hop;
    const C = this.info.noise_channels;
    const framesT = new ort.Tensor("float32", frames, [1, F, encd.d]);
    const pr = await this.prosody.run({ frames: framesT, style: styleT });
    // pr.prosody is [1, 2, F]: channel 0 = f0/100 Hz, channel 1 = log-energy.
    let prosodyT = pr.prosody;
    const hasF0Edit = f0Scale !== 1.0 || (f0Factors && f0Factors.some((v) => v !== 1)) ||
      (f0Targets && f0Targets.some((v) => v != null));
    if (hasF0Edit) {
      const p = new Float32Array(pr.prosody.data);
      for (let f = 0; f < F; f++) {
        const pi = framePhoneme[f];
        const target = pi >= 0 && f0Targets ? f0Targets[pi] : null;
        if (target != null && p[f] * 100 > 30) {
          p[f] = Math.min(target / 100 * f0Scale, 6.0); // pure note, model contour ignored
        } else {
          const local = pi >= 0 && f0Factors ? (f0Factors[pi] || 1) : 1;
          p[f] = Math.min(p[f] * f0Scale * local, 6.0);
        }
      }
      prosodyT = new ort.Tensor("float32", p, [1, 2, F]);
    }
    const dec = await this.decoder.run({
      aligned: pr.aligned,
      prosody: prosodyT,
      style: styleT,
      noise: new ort.Tensor("float32", gaussian(C * T, seed), [1, C, T]),
    });
    // Smooth the very start and end of each chunk (inside the BOS/EOS boundary
    // tokens, >=25 ms each) to suppress ISTFTNet edge ringing/clicks.
    const audio = new Float32Array(dec.audio.data);
    const fade = Math.min(Math.round(this.sampleRate * 0.01), Math.floor(audio.length / 2));
    for (let i = 0; i < fade; i++) {
      const w = 0.5 * (1 - Math.cos((Math.PI * i) / Math.max(1, fade - 1)));
      audio[i] *= w;
      audio[audio.length - 1 - i] *= w;
    }
    return {
      audio,
      timing: { bosFrames: encd.reps[0], totalFrames: encd.F, phonemeFrames: encd.reps.slice(1, -1) },
    };
  }

  /**
   * Full analysis for the piano roll: per-phoneme `{char, units, ms, frames,
   * startFrame, f0Hz}` from the encoder durations and the prosody stage's own
   * F0 track (median over the phoneme's voiced frames, 0 if none). Boundary
   * tokens are excluded; startFrame counts frames incl. the leading boundary.
   */
  async analyzePhonemes(phonemes, { voice, speed = 1.0 } = {}) {
    const ort = this.ort;
    const encd = await this._encodeExpanded(phonemes, { voice, speed });
    if (!encd) return [];
    const fpd = this.info.frames_per_duration;
    const framesT = new ort.Tensor("float32", encd.frames, [1, encd.F, encd.d]);
    const pr = await this.prosody.run({ frames: framesT, style: encd.styleT });
    const f0 = pr.prosody.data; // [1,2,F], channel 0 first
    let startFrame = encd.reps[0]; // leading boundary token's frames
    return encd.ids.map((id, j) => {
      const frames = encd.reps[j + 1];
      const hz = [];
      for (let f = startFrame; f < startFrame + frames; f++) {
        const v = f0[f] * 100;
        if (v > 60) hz.push(v);
      }
      hz.sort((a, b) => a - b);
      const units = frames / fpd;
      const entry = {
        char: this.charById.get(id) ?? "?",
        units,
        ms: frames * this.info.hop * 1000 / this.sampleRate,
        frames,
        startFrame,
        f0Hz: hz.length ? hz[Math.floor(hz.length / 2)] : 0,
      };
      startFrame += frames;
      return entry;
    });
  }

  /**
   * Predicted per-phoneme durations for a phoneme string: runs only the encoder
   * and reports, for each tokenized phoneme (boundary tokens excluded),
   * `{ char, units, ms }` where units is the duration in model duration units
   * (1 unit = frames_per_duration frames = 25 ms at 24 kHz for Flash Lite).
   * This is exactly what synthesizePhonemes expands with durFactors = all 1.
   */
  async predictTimings(phonemes, { voice, speed = 1.0 } = {}) {
    const encd = await this._encodeExpanded(phonemes, { voice, speed });
    if (!encd) return [];
    const fpd = this.info.frames_per_duration;
    return encd.ids.map((id, j) => {
      const units = encd.reps[j + 1] / fpd;
      return { char: this.charById.get(id) ?? "?", units, ms: units * fpd * this.info.hop * 1000 / this.sampleRate };
    });
  }

  /**
   * Text -> audio. `onProgress({stage, chunk, chunks})` reports progress.
   * `durFactors`/`f0Factors`/`f0Targets`, when given, align with all phonemes
   * of the whole text (across chunks, boundary tokens excluded) — see synthesizePhonemes.
   * @returns {Promise<{audio, sampleRate, phonemes, alignment}>} where alignment
   * locates each chunk's phonemes in the concatenated audio: {sampleRate,
   * pauseSamples, chunks:[{startSample, bosSamples, phonemeSamples[]}]}.
   */
  async generate(text, { voice, speed = 1.0, f0Scale = 1.0, f0Factors = null, f0Targets = null, durFactors = null, breakBefore = null, seed = 0, onProgress } = {}) {
    voice ??= this.voices[0];
    const lang = this.voiceLanguage(voice);
    const chunks = splitText(String(text ?? ""));
    if (!chunks.length) throw new Error("no text");
    const parts = [];
    const ps = [];
    const chunkTimings = [];
    let factorOffset = 0; // phonemes consumed so far, across chunks
    for (let i = 0; i < chunks.length; i++) {
      onProgress?.({ stage: "phonemize", chunk: i + 1, chunks: chunks.length });
      const ph = await phonemize(chunks[i], lang);
      if (!ph.trim()) continue;
      ps.push(ph);
      onProgress?.({ stage: "synthesize", chunk: i + 1, chunks: chunks.length });
      const allIds = this.tokenize(ph);
      const count = allIds.length;
      const cuts = [0];
      if (breakBefore?.size) {
        for (let j = 1; j < count; j++) {
          if (breakBefore.has(factorOffset + j)) cuts.push(j);
        }
      }
      cuts.push(count);
      for (let s = 0; s < cuts.length - 1; s++) {
        const a = cuts[s], b = cuts[s + 1];
        const sliceFrom = (arr) => arr ? arr.slice(factorOffset + a, factorOffset + b) : null;
        const { audio: chunkAudio, timing } = await this._synthesizeChunk(ph, {
          voice, speed, f0Scale, seed: seed + i + s,
          tokenIds: allIds.slice(a, b),
          durFactors: sliceFrom(durFactors), f0Factors: sliceFrom(f0Factors), f0Targets: sliceFrom(f0Targets),
        });
        parts.push(chunkAudio);
        chunkTimings.push(timing);
      }
      factorOffset += count;
    }
    if (!parts.length) throw new Error("that text produced no phonemes the model can speak");
    const pause = Math.round(PAUSE_SECONDS * this.sampleRate);
    const total = parts.reduce((a, p) => a + p.length, 0) + pause * Math.max(0, parts.length - 1);
    const audio = new Float32Array(total);
    const alignChunks = [];
    let o = 0;
    parts.forEach((p, i) => {
      audio.set(p, o);
      const t = chunkTimings[i];
      alignChunks.push({
        startSample: o,
        bosSamples: t.bosFrames * this.info.hop,
        phonemeSamples: t.phonemeFrames.map((fr) => fr * this.info.hop),
        totalSamples: t.totalFrames * this.info.hop,
      });
      o += p.length + (i < parts.length - 1 ? pause : 0);
    });
    return {
      audio, sampleRate: this.sampleRate, phonemes: ps,
      alignment: { sampleRate: this.sampleRate, pauseSamples: pause, chunks: alignChunks },
    };
  }
}
