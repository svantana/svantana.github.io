#include "decoder.hpp"

#define MINIMP3_IMPLEMENTATION
#include "minimp3.h"

#include <stdexcept>
#include <string>
#include <utility>

namespace mp3 {

double Pcm::seconds() const {
  if (sample_rate <= 0 || channels <= 0 || samples.empty()) {
    return 0.0;
  }
  return static_cast<double>(samples.size()) /
         (static_cast<double>(channels) * static_cast<double>(sample_rate));
}

double Spectrogram::seconds() const {
  if (sample_rate <= 0 || hop_samples <= 0 || frames <= 0) {
    return 0.0;
  }
  return static_cast<double>(frames) * static_cast<double>(hop_samples) /
         static_cast<double>(sample_rate);
}

const float* Spectrogram::frame(int index) const {
  return gain.data() + static_cast<std::size_t>(index) * static_cast<std::size_t>(channels) *
                           static_cast<std::size_t>(bands);
}

namespace {

void check_buffer(const uint8_t* data, std::size_t size, const char* what) {
  if (data == nullptr && size != 0) {
    throw std::runtime_error(std::string(what) + ": null buffer");
  }
  if (size > static_cast<std::size_t>(INT32_MAX)) {
    throw std::runtime_error(std::string(what) + ": buffer larger than 2 GiB");
  }
}

void note_format(int hz, int channels, int* sample_rate, int* out_channels, const char* what) {
  if (channels <= 0 || hz <= 0) {
    throw std::runtime_error(std::string(what) + ": frame missing rate or channels");
  }
  if (*sample_rate == 0) {
    *sample_rate = hz;
    *out_channels = channels;
  } else if (hz != *sample_rate || channels != *out_channels) {
    throw std::runtime_error(std::string(what) + ": sample rate or channel count changed");
  }
}

}  // namespace

struct Decoder::Impl {
  mp3dec_t dec{};
};

Decoder::Decoder() : impl_(std::make_unique<Impl>()) {}

Decoder::~Decoder() = default;

Decoder::Decoder(Decoder&&) noexcept = default;

Decoder& Decoder::operator=(Decoder&&) noexcept = default;

Pcm Decoder::decode(const uint8_t* data, std::size_t size) {
  check_buffer(data, size, "mp3::Decoder::decode");
  mp3dec_init(&impl_->dec);

  Pcm out;
  out.samples.reserve(size);  // compressed audio is smaller than 16-bit PCM

  const uint8_t* cursor = data;
  int remaining = static_cast<int>(size);

  while (remaining > 0) {
    mp3d_sample_t pcm[MINIMP3_MAX_SAMPLES_PER_FRAME];
    mp3dec_frame_info_t info{};
    const int samples_per_channel =
        mp3dec_decode_frame(&impl_->dec, cursor, remaining, pcm, &info);

    if (info.frame_bytes <= 0) {
      break;
    }

    cursor += info.frame_bytes;
    remaining -= info.frame_bytes;

    if (samples_per_channel <= 0) {
      continue;
    }
    note_format(info.hz, info.channels, &out.sample_rate, &out.channels, "mp3::Decoder::decode");

    const int n = samples_per_channel * info.channels;
    out.samples.insert(out.samples.end(), pcm, pcm + n);
    ++out.frames;
  }

  if (out.frames == 0 || out.samples.empty()) {
    throw std::runtime_error("mp3::Decoder::decode: no audio frames");
  }
  return out;
}

Spectrogram Decoder::analyze(const uint8_t* data, std::size_t size) {
  check_buffer(data, size, "mp3::Decoder::analyze");
  mp3dec_init(&impl_->dec);

  Spectrogram out;
  // one granule row is 32 floats and costs roughly 100-500 compressed bytes
  out.gain.reserve(size / 4);
  const uint8_t* cursor = data;
  int remaining = static_cast<int>(size);
  int stream_channels = 0;

  while (remaining > 0) {
    mp3dec_analyze_t analyzed{};
    mp3dec_frame_info_t info{};
    const int samples_per_channel =
        mp3dec_analyze_frame(&impl_->dec, cursor, remaining, &analyzed, &info);

    if (info.frame_bytes <= 0) {
      break;
    }

    cursor += info.frame_bytes;
    remaining -= info.frame_bytes;

    if (samples_per_channel <= 0 || analyzed.granules <= 0) {
      continue;
    }
    note_format(info.hz, info.channels, &out.sample_rate, &stream_channels,
                "mp3::Decoder::analyze");
    if (out.frames == 0) {
      out.bands = analyzed.bands;
      out.channels = analyzed.channels;
      out.hop_samples = analyzed.hop_samples;
    } else if (analyzed.bands != out.bands || analyzed.hop_samples != out.hop_samples ||
               analyzed.channels != out.channels) {
      throw std::runtime_error("mp3::Decoder::analyze: band layout changed");
    }

    const int row = analyzed.channels * analyzed.bands;
    for (int g = 0; g < analyzed.granules; ++g) {
      const float* src = analyzed.gain + static_cast<std::size_t>(g) * static_cast<std::size_t>(row);
      out.gain.insert(out.gain.end(), src, src + row);
      ++out.frames;
    }
  }

  if (out.frames == 0 || out.gain.empty()) {
    throw std::runtime_error("mp3::Decoder::analyze: no audio frames");
  }
  return out;
}

}  // namespace mp3
