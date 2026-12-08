#include "decoder.hpp"

#include <emscripten/emscripten.h>

#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <exception>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

namespace {

std::vector<int16_t> g_pcm;
std::vector<float> g_gain;
std::string g_json;
std::string g_error;

// RMS of interleaved int16 samples, normalized to full scale (32768).
double rms_full_scale(const std::vector<int16_t>& samples) {
  if (samples.empty()) {
    return 0.0;
  }
  long double sum_sq = 0.0;
  for (int16_t sample : samples) {
    const long double x = static_cast<long double>(sample) / 32768.0L;
    sum_sq += x * x;
  }
  return std::sqrt(static_cast<double>(sum_sq / samples.size()));
}

}  // namespace

extern "C" {

EMSCRIPTEN_KEEPALIVE
int wasm_pcm_count() { return static_cast<int>(g_pcm.size()); }

EMSCRIPTEN_KEEPALIVE
const int16_t* wasm_pcm_ptr() { return g_pcm.data(); }

EMSCRIPTEN_KEEPALIVE
int wasm_gain_count() { return static_cast<int>(g_gain.size()); }

EMSCRIPTEN_KEEPALIVE
const float* wasm_gain_ptr() { return g_gain.data(); }

EMSCRIPTEN_KEEPALIVE
const char* wasm_error() { return g_error.c_str(); }

// Decodes an MP3 buffer. PCM is left in wasm_pcm_* (interleaved int16), the
// spectrogram gain in wasm_gain_* (row-major, frame -> channel -> band).
// Returns a JSON summary, or nullptr on error (see wasm_error).
EMSCRIPTEN_KEEPALIVE
const char* wasm_decode(const uint8_t* data, int size) {
  g_pcm.clear();
  g_gain.clear();
  g_json.clear();
  g_error.clear();

  try {
    if (data == nullptr || size <= 0) {
      throw std::runtime_error("no input data");
    }

    mp3::Decoder decoder;

    const auto t0 = std::chrono::steady_clock::now();
    mp3::Pcm pcm = decoder.decode(data, static_cast<std::size_t>(size));
    const auto t1 = std::chrono::steady_clock::now();
    mp3::Spectrogram spec = decoder.analyze(data, static_cast<std::size_t>(size));
    const auto t2 = std::chrono::steady_clock::now();

    const double decode_ms = std::chrono::duration<double, std::milli>(t1 - t0).count();
    const double analyze_ms = std::chrono::duration<double, std::milli>(t2 - t1).count();
    const double rms = rms_full_scale(pcm.samples);

    char summary[512];
    std::snprintf(
        summary, sizeof summary,
        "{\"mp3Bytes\":%d,\"sampleRate\":%d,\"channels\":%d,\"frames\":%d,"
        "\"pcmSamples\":%d,\"seconds\":%.6f,\"rms\":%.6f,"
        "\"decodeMs\":%.3f,\"analyzeMs\":%.3f,"
        "\"specFrames\":%d,\"specBands\":%d,\"specChannels\":%d,"
        "\"specHopSamples\":%d,\"specSeconds\":%.6f}",
        size, pcm.sample_rate, pcm.channels, pcm.frames,
        static_cast<int>(pcm.samples.size()), pcm.seconds(), rms,
        decode_ms, analyze_ms, spec.frames, spec.bands, spec.channels, spec.hop_samples,
        spec.seconds());

    g_pcm = std::move(pcm.samples);
    g_gain = std::move(spec.gain);
    g_json = summary;
    return g_json.c_str();
  } catch (const std::exception& ex) {
    g_error = ex.what();
    return nullptr;
  } catch (...) {
    g_error = "unknown decode error";
    return nullptr;
  }
}

}  // namespace
