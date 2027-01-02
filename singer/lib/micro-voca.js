// micro-voca-english (2.29M params, Apache-2.0) on split local ONNX graphs
// (../model-micro-voca/{encoder,prosody,decoder}.onnx) with ONNX Runtime Web.
// Reuses ./g2p.js (Misaki phonemes) via a lightweight Misaki -> dizione
// symbol + stress mapper. Matches KleinTTS's analyzePhonemes() and generate()
// interfaces for full piano-roll parity.

import { phonemize } from "./g2p.js";
import { ensureOrt, splitText } from "./klein.js";

const PAUSE_SECONDS = 0.12;
const MAX_CHARS = 250;
const PITCH_REF_HZ = 200.0;
const LOG_F0_MIN = -2.0; // ~27 Hz
const LOG_F0_MAX = 1.5;  // ~896 Hz

export const MICRO_VOCA_VOICES = [
  { name: "a000", lang: "en", label: "a000 · Assistant (F)" },
  { name: "am6", lang: "en", label: "am6 · Assistant (M)" },
  { name: "nf2", lang: "en", label: "nf2 · News (F)" },
  { name: "nm2", lang: "en", label: "nm2 · News (M)" },
  { name: "sf1", lang: "en", label: "sf1 · Story (F)" },
  { name: "sm3", lang: "en", label: "sm3 · Story (M)" },
  { name: "pf4", lang: "en", label: "pf4 · Promo (F)" },
  { name: "pm2", lang: "en", label: "pm2 · Promo (M)" },
];

// Single-character Misaki-compatible symbol for syllabify(): vowels must be
// in VOWEL_CHARS from klein.js so syllable grouping works identically.
const DIZIONE_TO_CHAR = {
  "<sp>": " ",
  "tʃ": "ʧ", "dʒ": "ʤ",
  "eɪ": "A", "aɪ": "I", "oʊ": "O", "aʊ": "W", "ɔɪ": "Y",
  "iː": "i", "uː": "u", "ɑː": "ɑ", "ɔː": "ɔ", "ɜː": "ɜ",
  "ɑːɹ": "ɑ", "ɔːɹ": "ɔ", "oːɹ": "o", "ɪɹ": "ɪ", "ɛɹ": "ɛ", "ʊɹ": "ʊ",
  "aɪɚ": "I", "aɪə": "I", "iə": "i", "oː": "ɔ",
  "əl": "ə", "n̩": "ə",
};

const DIZIONE_VOWELS = new Set([
  "ə", "ɐ", "ɚ", "ᵻ", "ɪ", "i", "iː", "ɛ", "æ", "ʌ", "ɑː", "ɔ", "ɔː", "ʊ", "uː", "ɜː",
  "eɪ", "aɪ", "ɔɪ", "oʊ", "aʊ", "iə", "oː",
  "ɑːɹ", "ɔːɹ", "oːɹ", "ɪɹ", "ɛɹ", "ʊɹ", "aɪɚ", "aɪə",
]);

// Multi-char Misaki sequences mapped before single chars (longest first).
const MULTI_MAP = [
  ["Iɚ", "aɪɚ"],
  ["Iə", "aɪə"],
  ["ɑɹ", "ɑːɹ"],
  ["ɔɹ", "ɔːɹ"],
  ["Oɹ", "oːɹ"],
  ["Qɹ", "oːɹ"],
  ["ɪɹ", "ɪɹ"],
  ["ɛɹ", "ɛɹ"],
  ["ʊɹ", "ʊɹ"],
  ["ɜɹ", "ɚ"],
  ["əɹ", "ɚ"],
  ["ᵊl", "əl"],
  ["ᵊn", "n̩"],
  ["tʃ", "tʃ"],
  ["dʒ", "dʒ"],
];

// Single Misaki char -> dizione symbol.
const CHAR_MAP = {
  " ": "<sp>",
  "“": "\"", "”": "\"",
  "ʧ": "tʃ", "ʤ": "dʒ",
  "g": "ɡ",
  "T": "ɾ",
  "A": "eɪ", "I": "aɪ", "O": "oʊ", "Q": "oʊ", "W": "aʊ", "Y": "ɔɪ",
  "i": "iː", "u": "uː", "ɑ": "ɑː", "ɔ": "ɔː", "ɜ": "ɜː",
  "a": "æ", "e": "eɪ", "o": "oʊ",
  "S": "s",
};

/**
 * Convert a Misaki phoneme string into dizione token items:
 * [{ sym, id, stress, char }] (without <bos>/<eos>).
 * Stress markers (ˈ -> 1, ˌ -> 2) attach to the next vowel token.
 */
function misakiToDizione(phonemes, symToId) {
  const out = [];
  let pendingStress = 0;

  const pushSym = (sym, dispChar) => {
    const id = symToId.get(sym);
    if (id === undefined) return;
    let stress = 0;
    if (DIZIONE_VOWELS.has(sym)) {
      stress = pendingStress;
      pendingStress = 0;
    }
    const ch = dispChar ?? DIZIONE_TO_CHAR[sym] ?? sym;
    out.push({ sym, id, stress, char: ch });
  };

  for (let i = 0; i < phonemes.length;) {
    let matched = false;
    for (const [pat, target] of MULTI_MAP) {
      if (phonemes.startsWith(pat, i)) {
        pushSym(target);
        i += pat.length;
        matched = true;
        break;
      }
    }
    if (matched) continue;

    const ch = phonemes[i];
    if (ch === "ˈ") { pendingStress = 1; i++; continue; }
    if (ch === "ˌ") { pendingStress = 2; i++; continue; }
    if (ch === "ː" || ch === "ᵊ" || ch === "̃") { i++; continue; }

    if (ch in CHAR_MAP) {
      pushSym(CHAR_MAP[ch]);
    } else if (symToId.has(ch)) {
      pushSym(ch);
    }
    i++;
  }
  return out;
}

export class MicroVocaTTS {
  static async load(onProgress) {
    const ort = await ensureOrt(onProgress);
    onProgress?.("Loading micro-voca-english (12 MB)…");
    const base = new URL("../model-micro-voca/", import.meta.url).href;
    const infoRes = await fetch(base + "model.json");
    if (!infoRes.ok) throw new Error(`could not load micro-voca model.json: HTTP ${infoRes.status}`);
    const info = await infoRes.json();
    const opts = { executionProviders: ["wasm"] };
    const [encoder, prosody, decoder] = await Promise.all([
      ort.InferenceSession.create(base + "encoder.onnx", opts),
      ort.InferenceSession.create(base + "prosody.onnx", opts),
      ort.InferenceSession.create(base + "decoder.onnx", opts),
    ]);
    return new MicroVocaTTS(info, encoder, prosody, decoder, ort);
  }

  constructor(info, encoder, prosody, decoder, ort) {
    this.info = info;
    this.encoder = encoder;
    this.prosody = prosody;
    this.decoder = decoder;
    this.ort = ort;
    this.sampleRate = info.sample_rate;
    this.hop = info.hop;
    this.voices = info.voices;
    this.symToId = new Map(info.symbols.map((s, i) => [s, i]));
    this.bosId = this.symToId.get("<bos>");
    this.eosId = this.symToId.get("<eos>");
    this.maxTokens = (info.max_tokens || 512) - 2;
  }

  voiceIndex(name) {
    const n = String(name ?? this.voices[0]).toLowerCase();
    const idx = this.voices.findIndex((v) => v.toLowerCase() === n);
    if (idx >= 0) return idx;
    const num = Number(name);
    if (Number.isInteger(num) && num >= 0 && num < this.voices.length) return num;
    throw new Error(`unknown voice "${name}" (this model has: ${this.voices.join(", ")})`);
  }

  voiceLanguage() {
    return "en";
  }

  tokenize(phonemes) {
    return misakiToDizione(phonemes, this.symToId).slice(0, this.maxTokens);
  }

  async _runEncoder(items, { voice, speed = 1.0 } = {}) {
    const ort = this.ort;
    if (!items.length) return null;
    const n = items.length + 2;
    const tokArr = new BigInt64Array(n);
    const strArr = new BigInt64Array(n);
    tokArr[0] = BigInt(this.bosId);
    tokArr[n - 1] = BigInt(this.eosId);
    for (let i = 0; i < items.length; i++) {
      tokArr[i + 1] = BigInt(items[i].id);
      strArr[i + 1] = BigInt(items[i].stress);
    }
    const tokensT = new ort.Tensor("int64", tokArr, [1, n]);
    const voiceT = new ort.Tensor("int64", BigInt64Array.from([BigInt(this.voiceIndex(voice))]), [1]);
    const speedT = new ort.Tensor("float32", Float32Array.of(speed), [1]);
    const enc = await this.encoder.run({
      tokens: tokensT,
      stress: new ort.Tensor("int64", strArr, [1, n]),
      voice: voiceT,
      speed: speedT,
    });
    return { enc, tokensT, voiceT, n };
  }

  async analyzePhonemes(phonemes, { voice, speed = 1.0, pitchRange = 1.0 } = {}) {
    const items = this.tokenize(phonemes);
    const e = await this._runEncoder(items, { voice, speed });
    if (!e) return [];
    const { enc, tokensT, voiceT } = e;
    const pr = await this.prosody.run({
      "/encoder/Mul_1_output_0": enc["/encoder/Mul_1_output_0"],
      tokens: tokensT,
      durations: enc.durations,
      voice: voiceT,
      pitch_range: new this.ort.Tensor("float32", Float32Array.of(pitchRange), [1]),
    });
    const durs = Array.from(enc.durations.data, Number);
    const logF0 = pr["/Clip_5_output_0"].data;
    const voiced = pr["/Cast_6_output_0"].data;
    let startFrame = durs[0];
    return items.map((it, j) => {
      const frames = durs[j + 1];
      const hz = [];
      for (let f = startFrame; f < startFrame + frames; f++) {
        if (voiced[f] > 0.5) hz.push(PITCH_REF_HZ * Math.exp(logF0[f]));
      }
      hz.sort((a, b) => a - b);
      const entry = {
        char: it.char,
        units: frames,
        ms: (frames * this.hop * 1000) / this.sampleRate,
        frames,
        startFrame,
        f0Hz: hz.length ? hz[Math.floor(hz.length / 2)] : 0,
      };
      startFrame += frames;
      return entry;
    });
  }

  async _synthesizeChunk(phonemes, { voice, speed = 1.0, f0Scale = 1.0, f0Factors = null, f0Targets = null, durFactors = null, tokenItems = null, pitchShift = 0.0, pitchRange = 1.0 } = {}) {
    const ort = this.ort;
    const items = tokenItems ?? this.tokenize(phonemes);
    const e = await this._runEncoder(items, { voice, speed });
    if (!e) return { audio: new Float32Array(0), timing: { bosFrames: 0, totalFrames: 0, phonemeFrames: [] } };
    const { enc, tokensT, voiceT, n } = e;

    const rawDurs = Array.from(enc.durations.data, Number);
    const editedDurs = rawDurs.map((d, i) => {
      if (i === 0 || i === n - 1 || !durFactors) return Math.max(0, d);
      const f = Math.min(4, Math.max(0.1, durFactors[i - 1] || 1));
      return d > 0 ? Math.max(1, Math.round(d * f)) : 0;
    });
    const durT = new ort.Tensor("int64", BigInt64Array.from(editedDurs.map(BigInt)), [1, n]);

    const pr = await this.prosody.run({
      "/encoder/Mul_1_output_0": enc["/encoder/Mul_1_output_0"],
      tokens: tokensT,
      durations: durT,
      voice: voiceT,
      pitch_range: new ort.Tensor("float32", Float32Array.of(pitchRange), [1]),
    });

    const totalFrames = Number(pr["/Gather_4_output_0"].data[0]);
    const hasF0Edit = f0Scale !== 1.0 || (f0Factors && f0Factors.some((v) => v !== 1)) ||
      (f0Targets && f0Targets.some((v) => v != null));

    let logF0T = pr["/Clip_5_output_0"];
    let rawLogF0T = pr["/Add_6_output_0"];
    if (hasF0Edit) {
      const logF0 = new Float32Array(pr["/Clip_5_output_0"].data);
      const rawLogF0 = new Float32Array(pr["/Add_6_output_0"].data);
      const voiced = pr["/Cast_6_output_0"].data;
      const framePhoneme = new Int32Array(totalFrames).fill(-1);
      let cursor = 0;
      for (let i = 0; i < n; i++) {
        for (let r = 0; r < editedDurs[i] && cursor < totalFrames; r++, cursor++) {
          framePhoneme[cursor] = i - 1;
        }
      }
      for (let f = 0; f < totalFrames; f++) {
        if (voiced[f] <= 0.5) continue;
        const pi = framePhoneme[f];
        const target = pi >= 0 && f0Targets ? f0Targets[pi] : null;
        if (target != null) {
          const lf = Math.max(LOG_F0_MIN, Math.min(LOG_F0_MAX, Math.log((target * f0Scale) / PITCH_REF_HZ)));
          logF0[f] = lf;
          rawLogF0[f] = lf;
        } else {
          const local = pi >= 0 && f0Factors ? (f0Factors[pi] || 1) : 1;
          const shift = Math.log(f0Scale * local);
          rawLogF0[f] = rawLogF0[f] + shift;
          logF0[f] = Math.max(LOG_F0_MIN, Math.min(LOG_F0_MAX, logF0[f] + shift));
        }
      }
      logF0T = new ort.Tensor("float32", logF0, [1, totalFrames]);
      rawLogF0T = new ort.Tensor("float32", rawLogF0, [1, totalFrames]);
    }

    const dec = await this.decoder.run({
      "/prosody_stack/Mul_1_output_0": pr["/prosody_stack/Mul_1_output_0"],
      "/Clip_5_output_0": logF0T,
      "/Add_6_output_0": rawLogF0T,
      "/Cast_6_output_0": pr["/Cast_6_output_0"],
      "/Clip_6_output_0": pr["/Clip_6_output_0"],
      pitch_shift: new ort.Tensor("float32", Float32Array.of(pitchShift), [1]),
      "/prosody_stack/blocks.0/Unsqueeze_output_0": pr["/prosody_stack/blocks.0/Unsqueeze_output_0"],
      "/prosody_stack/blocks.0/attention/Unsqueeze_8_output_0": pr["/prosody_stack/blocks.0/attention/Unsqueeze_8_output_0"],
      "/Gather_4_output_0": pr["/Gather_4_output_0"],
    });

    const audio = new Float32Array(dec.audio.data);
    // Gentle 5 ms fade-in/out to prevent edge clicks between chunks/playback
    const fade = Math.min(Math.round(this.sampleRate * 0.005), Math.floor(audio.length / 2));
    for (let i = 0; i < fade; i++) {
      const w = 0.5 * (1 - Math.cos((Math.PI * i) / Math.max(1, fade - 1)));
      audio[i] *= w;
      audio[audio.length - 1 - i] *= w;
    }

    return {
      audio,
      timing: {
        bosFrames: editedDurs[0],
        totalFrames,
        phonemeFrames: editedDurs.slice(1, -1),
      },
    };
  }

  async generate(text, { voice, speed = 1.0, f0Scale = 1.0, f0Factors = null, f0Targets = null, durFactors = null, breakBefore = null, onProgress } = {}) {
    voice ??= this.voices[0];
    const chunks = splitText(String(text ?? ""), MAX_CHARS);
    if (!chunks.length) throw new Error("no text");
    const parts = [];
    const ps = [];
    const chunkTimings = [];
    let factorOffset = 0;
    for (let i = 0; i < chunks.length; i++) {
      onProgress?.({ stage: "phonemize", chunk: i + 1, chunks: chunks.length });
      const ph = await phonemize(chunks[i], "en");
      if (!ph.trim()) continue;
      ps.push(ph);
      onProgress?.({ stage: "synthesize", chunk: i + 1, chunks: chunks.length });
      const allItems = this.tokenize(ph);
      const count = allItems.length;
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
          voice, speed, f0Scale,
          tokenItems: allItems.slice(a, b),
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
        bosSamples: t.bosFrames * this.hop,
        phonemeSamples: t.phonemeFrames.map((fr) => fr * this.hop),
        totalSamples: t.totalFrames * this.hop,
      });
      o += p.length + (i < parts.length - 1 ? pause : 0);
    });
    return {
      audio,
      sampleRate: this.sampleRate,
      phonemes: ps,
      alignment: { sampleRate: this.sampleRate, pauseSamples: pause, chunks: alignChunks },
    };
  }
}
