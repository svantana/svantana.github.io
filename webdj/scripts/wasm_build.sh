#!/usr/bin/env bash
# Build mp3/decoder.cpp + web/wasm_api.cpp to WebAssembly for web/index.html.
# Output: web/decoder.js, a single file with the .wasm embedded (works from
# file:// and over http).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

if ! command -v em++ >/dev/null 2>&1; then
  echo "error: em++ not found. Install the Emscripten SDK:" >&2
  echo "  https://emscripten.org/docs/getting_started/downloads.html" >&2
  exit 1
fi

em++ -std=c++17 -O3 -fexceptions \
  -I mp3 \
  mp3/decoder.cpp \
  web/wasm_api.cpp \
  -sMODULARIZE=1 \
  -sEXPORT_NAME=createDecoderModule \
  -sSINGLE_FILE=1 \
  -sALLOW_MEMORY_GROWTH=1 \
  -sENVIRONMENT=web \
  -sFILESYSTEM=0 \
  -sASSERTIONS=0 \
  -sEXPORTED_FUNCTIONS='["_malloc","_free","_wasm_decode","_wasm_error","_wasm_pcm_ptr","_wasm_pcm_count","_wasm_gain_ptr","_wasm_gain_count"]' \
  -sEXPORTED_RUNTIME_METHODS='["UTF8ToString","HEAPU8","HEAP16","HEAPF32"]' \
  -o web/decoder.js

echo "built web/decoder.js ($(du -h web/decoder.js | cut -f1))"
