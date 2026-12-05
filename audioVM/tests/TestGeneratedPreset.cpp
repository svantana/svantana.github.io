#include "GeneratedPreset.h"
#include "../cpp/libs/picojson.h"

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <exception>
#include <fstream>
#include <iostream>
#include <random>
#include <string>
#include <vector>

namespace {

constexpr int kBlockSize = 32;
constexpr int kMinSampleRate = 30000;
constexpr int kMaxSampleRate = 60000;
constexpr int kRealtimeReferenceSampleRate = 44100;
constexpr int kRenderSeconds = 30;
constexpr int kNotesPerSecond = 10;
constexpr float kInputFrequency = 440.f;
constexpr float kInputAmplitude = 0.25f;
constexpr float kPi = 3.14159265358979323846f;

uint32_t seedFor(const std::string& text) {
    uint32_t seed = 2166136261u;
    for (const unsigned char character : text) {
        seed ^= character;
        seed *= 16777619u;
    }
    return seed;
}

std::vector<std::pair<float, float>> controlRanges(const std::string& json) {
    picojson::value root;
    const std::string error = picojson::parse(root, json);
    if (!error.empty() || !root.is<picojson::object>()) {
        throw std::runtime_error("invalid program JSON for generated benchmark");
    }
    const picojson::object& programRoot = root.get<picojson::object>();
    const auto program = programRoot.find("program");
    if (program == programRoot.end() || !program->second.is<picojson::array>()) {
        throw std::runtime_error("missing program array for generated benchmark");
    }

    std::vector<std::pair<float, float>> ranges;
    for (const picojson::value& entry : program->second.get<picojson::array>()) {
        if (!entry.is<picojson::object>()) continue;
        const picojson::object& object = entry.get<picojson::object>();
        const auto type = object.find("type");
        if (type == object.end() || !type->second.is<std::string>() ||
            type->second.get<std::string>() != "control") continue;

        float minimum = 0.f;
        float maximum = 1.f;
        const auto range = object.find("range");
        if (range != object.end()) {
            if (!range->second.is<picojson::array>()) throw std::runtime_error("control range must be an array");
            const picojson::array& values = range->second.get<picojson::array>();
            if (values.size() != 2 || !values[0].is<double>() || !values[1].is<double>()) {
                throw std::runtime_error("control range must contain two numbers");
            }
            minimum = static_cast<float>(values[0].get<double>());
            maximum = static_cast<float>(values[1].get<double>());
            if (!std::isfinite(minimum) || !std::isfinite(maximum) || minimum >= maximum) {
                throw std::runtime_error("control range is invalid");
            }
        }
        ranges.emplace_back(minimum, maximum);
    }
    return ranges;
}

} // namespace

int main(int argc, char* argv[]) {
    const std::string presetName = argc >= 2 ? argv[1] : "<generated>";
    const uint32_t runSeed = argc >= 3 ? static_cast<uint32_t>(std::stoul(argv[2])) : std::random_device{}();
    std::mt19937 sampleRateRandom(runSeed);
    const int sampleRate = argc >= 4
        ? std::stoi(argv[3])
        : std::uniform_int_distribution<int>(kMinSampleRate, kMaxSampleRate)(sampleRateRandom);
    if (sampleRate < kMinSampleRate || sampleRate > kMaxSampleRate) {
        std::cerr << presetName << ": sample rate must be between " << kMinSampleRate
                  << " and " << kMaxSampleRate << " Hz\n";
        return 1;
    }

    try {
        GeneratedPreset patch;
        const int numInputs = patch.getNumPorts(AudioVM::Port::In);
        const int numOutputs = patch.getNumPorts(AudioVM::Port::Out);
        std::vector<std::vector<float>> inputStorage(numInputs);
        std::vector<std::vector<float>> outputStorage(numOutputs);
        std::vector<AudioVM::Buffer> inputs;
        std::vector<AudioVM::Buffer> outputs;
        inputs.reserve(numInputs);
        outputs.reserve(numOutputs);
        for (int index = 0; index < numInputs; ++index) {
            const int size = patch.getPortRate(AudioVM::Port::In, index) == AudioVM::Port::Full ? kBlockSize : 1;
            inputStorage[index].resize(size);
            inputs.emplace_back(inputStorage[index].data(), size);
        }
        for (int index = 0; index < numOutputs; ++index) {
            const int size = patch.getPortRate(AudioVM::Port::Out, index) == AudioVM::Port::Full ? kBlockSize : 1;
            outputStorage[index].resize(size);
            outputs.emplace_back(outputStorage[index].data(), size);
        }

        // Match the interpreted benchmark's control and MIDI fuzz streams.
        std::ifstream programFile(argc >= 5 ? argv[4] : "");
        const std::string programJson(std::istreambuf_iterator<char>(programFile), {});
        if (programJson.empty()) {
            std::cerr << presetName << ": no program JSON received for generated benchmark\n";
            return 1;
        }
        const auto controlRange = controlRanges(programJson);
        std::mt19937 random(seedFor(programJson) ^ runSeed);
        std::uniform_real_distribution<float> controlValue(0.f, 1.f);
        std::uniform_int_distribution<int> note(0, 127);
        std::uniform_int_distribution<int> velocity(1, 127);
        std::uniform_int_distribution<int> durationSamples(sampleRate / 20, sampleRate / 4);
        std::vector<std::pair<int, int>> noteOffs;
        float peak = 0.f;
        int inputSample = 0;
        std::chrono::duration<double> processingTime{};
        const int totalFrames = sampleRate * kRenderSeconds;
        const int noteInterval = sampleRate / kNotesPerSecond;
        int nextNoteFrame = 0;
        const int numControls = static_cast<int>(std::count_if(
            inputs.begin(), inputs.end(), [](const AudioVM::Buffer& input) { return input.size() == 1; }));
        if (controlRange.size() != static_cast<size_t>(numControls)) {
            throw std::runtime_error("control range count does not match generated inputs");
        }
        while (inputSample < totalFrames) {
            const int frames = std::min(kBlockSize, totalFrames - inputSample);
            int controlIndex = 0;
            for (int port = 0; port < numInputs; ++port) {
                if (patch.getPortRate(AudioVM::Port::In, port) == AudioVM::Port::Full) {
                    for (int sample = 0; sample < frames; ++sample) {
                        const float phase = 2.f * kPi * kInputFrequency
                            * static_cast<float>(inputSample + sample) / sampleRate;
                        inputStorage[port][sample] = kInputAmplitude * std::sin(phase);
                    }
                } else {
                    const auto [minimum, maximum] = controlRange[controlIndex];
                    inputStorage[port][0] = minimum + (maximum - minimum) * controlValue(random);
                    patch.setControlValue(controlIndex++, inputStorage[port][0]);
                }
            }
            for (auto it = noteOffs.begin(); it != noteOffs.end();) {
                if (it->first > inputSample) {
                    ++it;
                } else {
                    patch.midiEvent(static_cast<char>(0x80), static_cast<char>(it->second), 0);
                    it = noteOffs.erase(it);
                }
            }
            while (nextNoteFrame <= inputSample) {
                const int newNote = note(random);
                patch.midiEvent(static_cast<char>(0x90), static_cast<char>(newNote),
                                static_cast<char>(velocity(random)));
                noteOffs.emplace_back(nextNoteFrame + durationSamples(random), newNote);
                nextNoteFrame += noteInterval;
            }
            const auto start = std::chrono::steady_clock::now();
            patch.process(inputs.data(), outputs.data(), frames);
            processingTime += std::chrono::steady_clock::now() - start;
            inputSample += frames;
            for (const auto& channel : outputStorage) {
                for (const float sample : channel) {
                    if (!std::isfinite(sample)) {
                        std::cerr << presetName << ": generated operator produced a non-finite output sample\n";
                        return 1;
                    }
                    peak = std::max(peak, std::abs(sample));
                }
            }
        }
        if (peak < 1e-6f) {
            std::cerr << presetName << ": generated operator produced only silence\n";
            return 1;
        }
        const double referenceSeconds = static_cast<double>(inputSample) / kRealtimeReferenceSampleRate;
        std::cout << (1'000'000 * processingTime.count() / referenceSeconds) << '\n';
    } catch (const std::exception& error) {
        std::cerr << presetName << ": " << error.what() << '\n';
        return 1;
    }
    return 0;
}
