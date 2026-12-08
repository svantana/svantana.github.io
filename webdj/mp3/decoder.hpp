#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <vector>

namespace mp3 {

// Interleaved signed 16-bit PCM produced by one full-file decode.
struct Pcm {
  std::vector<int16_t> samples;
  int sample_rate = 0;
  int channels = 0;
  int frames = 0;

  // Duration of the decoded PCM, in seconds.
  double seconds() const;
};

// Rough spectrogram. Each frame is one granule (layer 3) or one synthesis
// group (layers 1 and 2). `gain` is row-major:
//   gain[((frame * channels) + channel) * bands + band]
// and each value is the RMS of the dequantized spectrum in that subband.
// Only channel 0 of the stream is analyzed and joint stereo is not
// reconstructed, so `channels` is always 1.
struct Spectrogram {
  std::vector<float> gain;
  int sample_rate = 0;
  int channels = 0;
  int bands = 0;
  int hop_samples = 0;
  int frames = 0;

  double seconds() const;
  const float* frame(int index) const;
};

// Owns minimp3 decoder state. Each decode() call resets that state and
// consumes a complete MP3 byte buffer (ID3 and leading garbage included).
class Decoder {
 public:
  Decoder();
  ~Decoder();

  Decoder(const Decoder&) = delete;
  Decoder& operator=(const Decoder&) = delete;
  Decoder(Decoder&&) noexcept;
  Decoder& operator=(Decoder&&) noexcept;

  // Throws std::runtime_error if the buffer contains no decodable audio.
  Pcm decode(const uint8_t* data, std::size_t size);

  // Same framing as decode(), but collects subband gains instead of PCM.
  // Throws std::runtime_error if the buffer contains no decodable audio.
  Spectrogram analyze(const uint8_t* data, std::size_t size);

 private:
  struct Impl;
  std::unique_ptr<Impl> impl_;
};

}  // namespace mp3
