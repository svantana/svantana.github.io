#!/usr/bin/env bash
# Compile the minimp3 C++ wrapper test and decode an MP3.
# Usage: scripts/test_mp3.sh [path/to/file.mp3]  (default: test/sinescale120.mp3)
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"

if [ $# -gt 0 ]; then
  if [ ! -f "$1" ]; then
    echo "error: no such file: $1" >&2
    exit 1
  fi
  # resolve against the caller's cwd before switching to the project root
  mp3="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
else
  mp3="$root/test/sinescale120.mp3"
fi

cd "$root"

mkdir -p build
c++ -std=c++17 -O2 -Wall -Wextra -I mp3 \
  -o build/decode_test \
  mp3/decoder.cpp \
  test/decode_test.cpp

exec ./build/decode_test "$mp3"
