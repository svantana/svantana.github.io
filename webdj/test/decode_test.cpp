#include "decoder.hpp"

#include <chrono>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

std::vector<uint8_t> read_file(const std::string& path) {
  std::ifstream in(path, std::ios::binary);
  if (!in) {
    throw std::runtime_error("failed to open " + path);
  }
  in.seekg(0, std::ios::end);
  const auto length = in.tellg();
  if (length < 0) {
    throw std::runtime_error("failed to size " + path);
  }
  in.seekg(0, std::ios::beg);
  std::vector<uint8_t> bytes(static_cast<std::size_t>(length));
  if (!bytes.empty() &&
      !in.read(reinterpret_cast<char*>(bytes.data()), static_cast<std::streamsize>(bytes.size()))) {
    throw std::runtime_error("failed to read " + path);
  }
  return bytes;
}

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

double mean_gain(const mp3::Spectrogram& spec) {
  if (spec.gain.empty()) {
    return 0.0;
  }
  long double sum = 0.0;
  for (float g : spec.gain) {
    sum += g;
  }
  return static_cast<double>(sum / spec.gain.size());
}

// Loudest subband of channel 0 in one spectrogram frame.
int peak_band(const mp3::Spectrogram& spec, int frame) {
  const float* row = spec.frame(frame);
  int peak = 0;
  for (int band = 1; band < spec.bands; ++band) {
    if (row[band] > row[peak]) {
      peak = band;
    }
  }
  return peak;
}

}  // namespace

int main(int argc, char** argv) {
  const char* path = argc > 1 ? argv[1] : "test/sinescale120.mp3";
  try {
    const std::vector<uint8_t> mp3 = read_file(path);

    mp3::Decoder decoder;
    const auto t0 = std::chrono::steady_clock::now();
    const mp3::Pcm pcm = decoder.decode(mp3.data(), mp3.size());
    const auto t1 = std::chrono::steady_clock::now();

    const double process_ms =
        std::chrono::duration<double, std::milli>(t1 - t0).count();
    const double decoded_seconds = pcm.seconds();
    const double rms = rms_full_scale(pcm.samples);

    std::cout << "file " << path << "\n"
              << "mp3_bytes " << mp3.size() << "\n"
              << "sample_rate " << pcm.sample_rate << "\n"
              << "channels " << pcm.channels << "\n"
              << "frames " << pcm.frames << "\n"
              << "samples " << pcm.samples.size() << "\n"
              << "decoded_seconds " << decoded_seconds << "\n"
              << "rms " << rms << "\n"
              << "process_ms " << process_ms << "\n";
    if (decoded_seconds > 0.0) {
      std::cout << "realtime_factor " << (decoded_seconds / (process_ms / 1000.0)) << "\n";
    }

    const auto a0 = std::chrono::steady_clock::now();
    const mp3::Spectrogram spec = decoder.analyze(mp3.data(), mp3.size());
    const auto a1 = std::chrono::steady_clock::now();
    const double analyze_ms = std::chrono::duration<double, std::milli>(a1 - a0).count();
    const int at40 = spec.frames * 2 / 5;
    const int at60 = spec.frames * 3 / 5;
    const int at80 = spec.frames * 4 / 5;

    std::cout << "analyze_frames " << spec.frames << "\n"
              << "analyze_bands " << spec.bands << "\n"
              << "analyze_hop_samples " << spec.hop_samples << "\n"
              << "analyze_seconds " << spec.seconds() << "\n"
              << "analyze_mean_gain " << mean_gain(spec) << "\n"
              << "analyze_peak_band " << peak_band(spec, at40) << " " << peak_band(spec, at60) << " "
              << peak_band(spec, at80) << "\n"
              << "analyze_ms " << analyze_ms << "\n";
    return 0;
  } catch (const std::exception& ex) {
    std::cerr << ex.what() << "\n";
    return 1;
  }
}
