// Text -> phonemes in the alphabet the Klein models were trained on (Kokoro's misaki phonemes).
//
// English-only: a compact port of misaki's lexicon lookup (its US gold + silver dictionaries, the function-word rules,
//   and the -s / -ed / -ing stem rules), with pure-JS number expansion and letter-to-sound rules as the fallback for
//   numbers and words missing from the dictionary. No eSpeak NG dependency.
//   There is no part-of-speech tagger, so words like "read" or "live" take the dictionary default.

// Browser port of @kleinml/kleintts (Apache-2.0) src/g2p.js: the only changes are
// lexicon loading (fetch + DecompressionStream instead of fs/gunzip) and the
// pure-JS English fallback replacing eSpeak NG. All lookup rules below are upstream's, verbatim.

/** Fetch and decompress ../data/en_us_lexicon.json.gz, then cache it in LEX. */
async function initLexicon() {
  if (LEX) return;
  const url = new URL("../data/en_us_lexicon.json.gz", import.meta.url).href;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not load ${url}: HTTP ${res.status}`);
  if (typeof DecompressionStream !== "function")
    throw new Error("this browser lacks DecompressionStream, needed to unpack the pronunciation dictionary");
  const text = await new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).text();
  LEX = JSON.parse(text);
}

const PRIMARY = "ˈ";
const SECONDARY = "ˌ";
const STRESSES = PRIMARY + SECONDARY;
const VOWELS = new Set("AIOQWYaiuæɑɒɔəɛɜɪʊʌᵻ");
const US_TAUS = new Set("AIOWYiuæɑəɛɪɹʊʌ");
const PUNCT = new Set(";:,.!?—…\"“”");
const SYMBOLS = { "%": "percent", "&": "and", "+": "plus", "@": "at" };

// ------------------------------------------------------------------------------------------------ pure-JS English fallback
// Replaces eSpeak NG for numbers and out-of-vocabulary English words.

const ONES = ["", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES = ["", "thousand", "million", "billion", "trillion"];
const ORDINAL_MAP = {
  one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth",
};

function underThousandToWords(n) {
  if (n === 0) return [];
  const out = [];
  if (n >= 100) {
    out.push(ONES[Math.floor(n / 100)], "hundred");
    n %= 100;
  }
  if (n >= 20) {
    out.push(TENS[Math.floor(n / 10)]);
    if (n % 10) out.push(ONES[n % 10]);
  } else if (n > 0) {
    out.push(ONES[n]);
  }
  return out;
}

function intToWords(str) {
  const clean = str.replace(/^0+(?=\d)/, "");
  if (clean === "0") return ["zero"];
  const n = Number(clean);
  if (!Number.isSafeInteger(n)) return [...clean].map((d) => (d === "0" ? "zero" : ONES[+d]));
  const chunks = [];
  let rem = n;
  let scale = 0;
  while (rem > 0) {
    const c = rem % 1000;
    if (c > 0) {
      const part = underThousandToWords(c);
      if (scale > 0) part.push(SCALES[scale] ?? "");
      chunks.unshift(...part.filter(Boolean));
    }
    rem = Math.floor(rem / 1000);
    scale++;
  }
  return chunks;
}

function toOrdinal(words) {
  if (!words.length) return words;
  const last = words[words.length - 1];
  const rep = ORDINAL_MAP[last]
    ?? (last.endsWith("y") ? last.slice(0, -1) + "ieth" : last + "th");
  return [...words.slice(0, -1), rep];
}

function toPluralWord(words) {
  if (!words.length) return words;
  const last = words[words.length - 1];
  const rep = last.endsWith("y") ? last.slice(0, -1) + "ies" : last + "s";
  return [...words.slice(0, -1), rep];
}

/** Expand a numeric token (integer, year, decimal, ordinal, decade plural) into English words. */
function numberToWords(token) {
  const m = token.match(/^(\d+(?:,\d+)*)(?:\.(\d+))?(st|nd|rd|th|s)?$/i);
  if (!m) return [token];
  const [, rawInt, frac, suffix] = m;
  const hasComma = rawInt.includes(",");
  const digits = rawInt.replace(/,/g, "");
  let words;
  if (!hasComma && !frac && digits.length === 4 && Number(digits) >= 1100 && Number(digits) <= 2099) {
    const hi = Number(digits.slice(0, 2));
    const lo = Number(digits.slice(2));
    if (lo === 0) words = hi === 20 ? ["two", "thousand"] : [...underThousandToWords(hi), "hundred"];
    else if (lo < 10) words = [...underThousandToWords(hi), ...(hi === 20 ? ["hundred"] : []), "oh", ONES[lo]];
    else if (hi === 20) words = ["twenty", ...underThousandToWords(lo)];
    else words = [...underThousandToWords(hi), ...underThousandToWords(lo)];
    if (hi === 20 && lo < 10) words = ["two", "thousand", ONES[lo]];
  } else {
    words = intToWords(digits);
  }
  if (frac) {
    words.push("point");
    for (const d of frac) words.push(d === "0" ? "zero" : ONES[+d]);
  }
  if (suffix) {
    const s = suffix.toLowerCase();
    if (s === "s") words = toPluralWord(words);
    else words = toOrdinal(words);
  }
  return words;
}

// Compact context-sensitive English letter-to-sound rules -> misaki phoneme alphabet.
// Rules are tried longest-first at each position. Used only for words missing from the 182k dictionary.
const LTS_VOWEL_LET = new Set("aeiouy");
const LTS_FRONT_LET = new Set("eiy");
const LTS_RULES = [
  // multi-letter suffixes & high-signal sequences
  ["tion", "ʃən"], ["sion", "ʒən"], ["tial", "ʃəl"], ["cial", "ʃəl"], ["cious", "ʃəs"], ["tious", "ʃəs"],
  ["ture", "ʧəɹ"], ["sure", "ʒəɹ"], ["ough", "ɔ"], ["augh", "ɔ"], ["ight", "It"], ["eigh", "A"],
  ["igh", "I"], ["tch", "ʧ"], ["dge", "ʤ"], ["sch", "sk"], ["chr", "kɹ"], ["ph", "f"], ["sh", "ʃ"],
  ["ch", "ʧ"], ["th", "θ"], ["ng", "ŋ"], ["nk", "ŋk"], ["ck", "k"], ["qu", "kw"], ["wh", "w"],
  ["wr", "ɹ"], ["kn", "n"], ["gn", "n"], ["ps", "s"], ["pt", "t"], ["mb", "m"],
  // vowel digraphs
  ["ee", "i"], ["ea", "i"], ["ei", "A"], ["ey", "i"], ["ie", "i"],
  ["oo", "u"], ["ou", "W"], ["ow", "O"], ["oi", "Y"], ["oy", "Y"],
  ["ai", "A"], ["ay", "A"], ["au", "ɔ"], ["aw", "ɔ"], ["oa", "O"],
  ["ue", "u"], ["ui", "u"], ["eu", "ju"], ["ew", "u"],
  // r-colored vowels
  ["er", "ɜɹ"], ["ir", "ɜɹ"], ["ur", "ɜɹ"], ["ar", "ɑɹ"], ["or", "ɔɹ"],
  ["eer", "ɪɹ"], ["ear", "ɪɹ"], ["air", "ɛɹ"], ["are", "ɛɹ"], ["oor", "ɔɹ"], ["our", "Wɹ"],
];

/** Rule-based English G2P emitting misaki phonemes (with a primary stress on the first vowel). */
function englishLTS(word) {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!w) return "";
  // Single-letter or all-caps short acronyms: spell out via lexicon if possible
  if (w.length === 1) return lookup(w.toUpperCase(), null, null) || w;
  let i = 0;
  let out = "";
  const isFinal = (len) => i + len === w.length;
  const hasMagicE = (pos) => {
    // pattern: V + single consonant (not r/w/x/y) + final 'e'
    return pos + 2 < w.length && !LTS_VOWEL_LET.has(w[pos + 1]) && !"rwxy".includes(w[pos + 1])
      && w[pos + 2] === "e" && pos + 3 === w.length;
  };
  while (i < w.length) {
    // Check explicit multi-letter rules (longest first)
    let matched = false;
    for (const [pat, ph] of LTS_RULES) {
      if (w.startsWith(pat, i)) {
        // Keep internal/final 'mb' as 'mb' unless word-final
        if (pat === "mb" && !isFinal(2)) continue;
        // 'ps'/'pt'/'kn'/'gn'/'wr' only silent at start of word
        if ((pat === "ps" || pat === "pt" || pat === "kn" || pat === "gn" || pat === "wr") && i > 0) continue;
        // Common voiced 'th' at start of short words handled by dict; fallback uses θ
        out += ph;
        i += pat.length;
        matched = true;
        break;
      }
    }
    if (matched) continue;

    const c = w[i];
    const next = w[i + 1] ?? "";
    const prev = w[i - 1] ?? "";
    // Double consonants collapse
    if (c === next && !LTS_VOWEL_LET.has(c)) { i++; continue; }

    switch (c) {
      case "a": out += hasMagicE(i) ? "A" : (isFinal(1) ? "ə" : "æ"); break;
      case "e":
        if (isFinal(1) && w.length > 2 && prev !== "e") { /* silent final e */ }
        else out += hasMagicE(i) ? "i" : "ɛ";
        break;
      case "i": out += hasMagicE(i) ? "I" : "ɪ"; break;
      case "o": out += hasMagicE(i) ? "O" : (isFinal(1) ? "O" : "ɑ"); break;
      case "u": out += hasMagicE(i) ? "ju" : (isFinal(1) ? "u" : "ʌ"); break;
      case "y":
        if (i === 0) out += "j";
        else if (isFinal(1)) out += w.length <= 3 ? "I" : "i";
        else out += "ɪ";
        break;
      case "c": out += LTS_FRONT_LET.has(next) ? "s" : "k"; break;
      case "g": out += LTS_FRONT_LET.has(next) ? "ʤ" : "ɡ"; break;
      case "j": out += "ʤ"; break;
      case "q": out += "k"; break;
      case "r": out += "ɹ"; break;
      case "x": out += i === 0 ? "z" : "ks"; break;
      case "b": case "d": case "f": case "h": case "k": case "l":
      case "m": case "n": case "p": case "s": case "t": case "v":
      case "w": case "z":
        out += c;
        break;
      default:
        break;
    }
    i++;
  }
  // Place primary stress before the first vowel if none present
  if (!out.includes(PRIMARY) && [...out].some((ch) => VOWELS.has(ch))) {
    out = restress(PRIMARY + out);
  }
  return out;
}

/** Fallback for a single non-dictionary token (number or unknown word). */
function fallbackWord(token) {
  if (/^\d/.test(token)) {
    return numberToWords(token)
      .map((w) => enWordCtx(w, false) ?? englishLTS(w))
      .filter(Boolean)
      .join(" ");
  }
  return englishLTS(token);
}

// ------------------------------------------------------------------------------------------------ English lexicon
let LEX = null;
function lexicon() {
  if (!LEX) throw new Error("pronunciation dictionary not loaded (call initLexicon first)");
  return LEX;
}

function restress(ps) {
  const chars = [...ps];
  const items = chars.map((c, i) => [i, c]);
  for (let i = 0; i < chars.length; i++) {
    if (STRESSES.includes(chars[i])) {
      const j = chars.findIndex((c, k) => k >= i && VOWELS.has(c));
      if (j >= 0) items[i] = [j - 0.5, chars[i]];
    }
  }
  return items.sort((a, b) => a[0] - b[0]).map((x) => x[1]).join("");
}

function applyStress(ps, stress) {
  if (ps == null || stress == null) return ps;
  const has = (s) => ps.includes(s);
  const noStress = !has(PRIMARY) && !has(SECONDARY);
  const noVowel = ![...ps].some((c) => VOWELS.has(c));
  if (stress < -1) return ps.split(PRIMARY).join("").split(SECONDARY).join("");
  if (stress === -1 || ((stress === 0 || stress === -0.5) && has(PRIMARY)))
    return ps.split(SECONDARY).join("").split(PRIMARY).join(SECONDARY);
  if ([0, 0.5, 1].includes(stress) && noStress) return noVowel ? ps : restress(SECONDARY + ps);
  if (stress >= 1 && !has(PRIMARY) && has(SECONDARY)) return ps.split(SECONDARY).join(PRIMARY);
  if (stress > 1 && noStress) return noVowel ? ps : restress(PRIMARY + ps);
  return ps;
}

const isAlpha = (w) => /^[A-Za-z]+$/.test(w);
const LEX_CHARS = /^[A-Za-z'-]+$/;

function isKnown(word) {
  const { gold, silver } = lexicon();
  if (word in gold || word in SYMBOLS || word in silver) return true;
  if (!isAlpha(word) || !LEX_CHARS.test(word)) return false;
  if (word.length === 1) return true;
  if (word === word.toUpperCase() && word.toLowerCase() in gold) return true;
  return word.slice(1) === word.slice(1).toUpperCase();
}

function getNNP(word) {
  const { gold } = lexicon();
  const parts = [...word].filter((c) => /[A-Za-z]/.test(c)).map((c) => gold[c.toUpperCase()]);
  if (parts.some((p) => p == null || typeof p !== "string")) return null;
  const ps = applyStress(parts.join(""), 0);
  const k = ps.lastIndexOf(SECONDARY);
  return k < 0 ? ps : ps.slice(0, k) + PRIMARY + ps.slice(k + 1);
}

function lookup(word, stress, futureVowel) {
  const { gold, silver } = lexicon();
  let isNNP = false;
  if (word === word.toUpperCase() && !(word in gold)) {
    word = word.toLowerCase();
    isNNP = false;
  }
  let ps = gold[word];
  if (ps == null && !isNNP) ps = silver[word];
  if (ps != null && typeof ps === "object") {
    if (futureVowel === null && "None" in ps) ps = ps.None;
    else ps = ps.DEFAULT;
  }
  if (ps == null) {
    const n = getNNP(word);
    if (n != null) return n;
  }
  return applyStress(ps, stress);
}

function suffixS(stem) {
  if (!stem) return null;
  const last = stem.at(-1);
  if ("ptkfθ".includes(last)) return stem + "s";
  if ("szʃʒʧʤ".includes(last)) return stem + "ᵻz";
  return stem + "z";
}

function suffixEd(stem) {
  if (!stem) return null;
  const last = stem.at(-1);
  if ("pkfθʃsʧ".includes(last)) return stem + "t";
  if (last === "d") return stem + "ᵻd";
  if (last !== "t") return stem + "d";
  if (stem.length < 2) return stem + "ɪd";
  if (US_TAUS.has(stem.at(-2))) return stem.slice(0, -1) + "ɾᵻd";
  return stem + "ᵻd";
}

function suffixIng(stem) {
  if (!stem) return null;
  if (stem.length > 1 && stem.at(-1) === "t" && US_TAUS.has(stem.at(-2))) return stem.slice(0, -1) + "ɾɪŋ";
  return stem + "ɪŋ";
}

function specialCase(word, futureVowel) {
  const { gold } = lexicon();
  if (word in SYMBOLS) return lookup(SYMBOLS[word], null, futureVowel);
  if (word === "a") return "ɐ";
  if (word === "an" || word === "An") return "ɐn";
  if (word === "I") return SECONDARY + "I";
  if (word === "to" || word === "To") return futureVowel == null ? gold.to : futureVowel ? "tʊ" : "tə";
  if (word === "the" || word === "The") return futureVowel === true ? "ði" : "ðə";
  if (word === "am" || word === "Am") return futureVowel == null ? gold.am : "ɐm";
  return null;
}

/** Phonemes for one English word, or null if it needs the fallback. */
function enWord(word, futureVowel) {
  let ps = specialCase(word, futureVowel);
  if (ps != null) return ps;
  if (isKnown(word)) return lookup(word, null, futureVowel);
  if (word.endsWith("s'") && isKnown(word.slice(0, -2) + "'s")) return lookup(word.slice(0, -2) + "'s", null, futureVowel);
  if (word.endsWith("'") && isKnown(word.slice(0, -1))) return lookup(word.slice(0, -1), null, futureVowel);
  // -s
  let stem = null;
  if (word.length > 2 && word.endsWith("s") && !word.endsWith("ss") && isKnown(word.slice(0, -1))) stem = word.slice(0, -1);
  else if ((word.endsWith("'s") || (word.length > 4 && word.endsWith("es"))) && isKnown(word.slice(0, -2))) stem = word.slice(0, -2);
  else if (word.length > 4 && word.endsWith("ies") && isKnown(word.slice(0, -3) + "y")) stem = word.slice(0, -3) + "y";
  if (stem) return suffixS(lookup(stem, null, futureVowel));
  // -ed
  stem = null;
  if (word.endsWith("d") && !word.endsWith("dd") && isKnown(word.slice(0, -1))) stem = word.slice(0, -1);
  else if (word.endsWith("ed") && !word.endsWith("eed") && isKnown(word.slice(0, -2))) stem = word.slice(0, -2);
  if (stem) return suffixEd(lookup(stem, null, futureVowel));
  // -ing
  stem = null;
  if (word.endsWith("ing") && isKnown(word.slice(0, -3))) stem = word.slice(0, -3);
  else if (word.endsWith("ing") && isKnown(word.slice(0, -3) + "e")) stem = word.slice(0, -3) + "e";
  else if (/([bcdgklmnprstvxz])\1ing$|cking$/.test(word) && isKnown(word.slice(0, -4))) stem = word.slice(0, -4);
  if (stem) return suffixIng(lookup(stem, 0.5, futureVowel));
  // lower-cased sentence-initial / title-case words
  if (word !== word.toLowerCase() && word.slice(1) === word.slice(1).toLowerCase()) {
    const low = word.toLowerCase();
    if (low in lexicon().gold || low in lexicon().silver) return lookup(low, null, futureVowel);
  }
  return null;
}

// words (with inner apostrophes / hyphens), numbers, punctuation, anything else
const TOKEN_RE = /[A-Za-z]+(?:['][A-Za-z]+)*'?(?:-[A-Za-z]+(?:['][A-Za-z]+)*'?)*|\d+(?:[.,]\d+)*(?:st|nd|rd|th|s)?|[;:,.!?—…"“”]|\S/gu;
const CONSONANTS = new Set("bdfhjklmnpstvwzðŋɡɹɾʃʒʤʧθ");
const CLAUSE_PUNCT = new Set(";:,.!?—…");

/** misaki's look-ahead: does the next sound start with a vowel (true/false), or is there a clause break (null)? */
function nextVowel(ps, current) {
  if (!ps) return current;
  for (const c of ps) {
    if (CLAUSE_PUNCT.has(c)) return null;
    if (VOWELS.has(c)) return true;
    if (CONSONANTS.has(c)) return false;
  }
  return current;
}

function capStress(word) {
  if (word === word.toLowerCase()) return null;
  return word === word.toUpperCase() && word.length > 1 ? 2 : 0.5;
}

/** One dictionary word in context (null -> needs fallback). */
function enWordCtx(word, fv) {
  if (/^vs\.?$/i.test(word)) return lookup("versus", null, fv);
  if (word === "A") return "ɐ";
  const stress = capStress(word);
  let ps = specialCase(word, fv);
  if (ps != null) return ps;
  ps = enWord(word, fv);
  if (ps == null && word !== word.toLowerCase()) ps = enWord(word.toLowerCase(), fv);
  return ps == null ? null : applyStress(ps, stress);
}

/** A hyphenated compound: parts joined without spaces, then misaki's stress demotion. */
function compound(parts) {
  const tagged = parts.map((ps, i) => ({ ps, i }));
  const withPs = tagged.filter((t) => t.ps);
  const primaries = withPs.filter((t) => t.ps.includes(PRIMARY)).length;
  if (withPs.length >= 2 && primaries > Math.floor((withPs.length + 1) / 2)) {
    const order = [...withPs].sort((a, b) =>
      (a.ps.includes(PRIMARY) - b.ps.includes(PRIMARY)) || (a.ps.length - b.ps.length) || (a.i - b.i));
    for (const t of order.slice(0, Math.floor(withPs.length / 2))) t.ps = applyStress(t.ps, -0.5);
  }
  return tagged.map((t) => t.ps || "").join("");
}

async function englishG2P(text) {
  text = text.replace(/[’‘]/g, "'");
  let open = true;
  const toks = (text.match(TOKEN_RE) || []).map((t) => {
    if (t === '"') { t = open ? "“" : "”"; open = !open; }
    return { t };
  });
  // pure-JS fallback for everything the dictionary can't do (numbers, unknown words); context does not matter for these
  const unknown = [];
  for (const tok of toks) {
    if (PUNCT.has(tok.t)) { tok.punct = true; continue; }
    const parts = /^[A-Za-z]/.test(tok.t) ? tok.t.split("-") : [tok.t];
    tok.parts = parts.map((w) => ({ w, ps: /^[A-Za-z']+$/.test(w) ? enWordCtx(w, false) : null }));
    for (const p of tok.parts) if (p.ps == null && /[A-Za-z0-9]/.test(p.w)) unknown.push(p);
    if (!tok.parts.some((p) => /[A-Za-z0-9]/.test(p.w))) tok.skip = true;
  }
  if (unknown.length) {
    for (const u of unknown) {
      u.ps = fallbackWord(u.w);
      u.fallback = true;
    }
  }
  // right to left, as misaki: each word sees whether the next sound is a vowel or a clause break
  let fv = null;
  for (let i = toks.length - 1; i >= 0; i--) {
    const tok = toks[i];
    if (tok.skip) continue;
    if (tok.punct) { fv = nextVowel(tok.t, fv); tok.ps = tok.t; continue; }
    for (let k = tok.parts.length - 1; k >= 0; k--) {
      const p = tok.parts[k];
      if (!p.fallback && /^[A-Za-z']+$/.test(p.w)) p.ps = enWordCtx(p.w, fv) ?? p.ps;
    }
    tok.ps = compound(tok.parts.map((p) => p.ps));
    fv = nextVowel(tok.ps, fv);
  }
  // join: spaces between words, punctuation on the previous word, a space before an opening quote
  let out = "";
  let glue = false;
  const words = [];
  let pendingPrefix = "";
  for (const tok of toks) {
    if (tok.skip || !tok.ps) continue;
    if (tok.t === "“") {
      out += (out ? " " : "") + "“";
      pendingPrefix += "“";
      glue = true;
      continue;
    }
    if (tok.punct) {
      out += tok.ps;
      if (words.length) {
        words[words.length - 1].phonemes += tok.ps;
        words[words.length - 1].word += tok.t;
      } else {
        pendingPrefix += tok.t;
      }
      continue;
    }
    out += (out && !glue ? " " : "") + tok.ps;
    words.push({ word: pendingPrefix + tok.t, phonemes: pendingPrefix + tok.ps });
    pendingPrefix = "";
    glue = false;
  }
  return { phonemes: out.trim(), words };
}

// ------------------------------------------------------------------------------------------------ public
export const LANGUAGES = { en: "en-us" };

/** Phonemes for English `text`. Loads the dictionary on first use. */
export async function phonemize(text, lang = "en") {
  if (!(lang in LANGUAGES)) throw new Error(`unsupported language "${lang}" (only English is supported)`);
  await initLexicon();
  return (await englishG2P(text)).phonemes;
}

/** Phonemes and aligned original English words for `text`. Loads the dictionary on first use. */
export async function phonemizeWords(text, lang = "en") {
  if (!(lang in LANGUAGES)) throw new Error(`unsupported language "${lang}" (only English is supported)`);
  await initLexicon();
  return englishG2P(text);
}

export { initLexicon };
