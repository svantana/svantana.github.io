#include "AudioVM.h"
#include "libs/picojson.h"
#include <assert.h>
#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <iomanip>
#include <limits>
#include <sstream>

#include "ops/CoreOps.h"

// basic operators
#include "ops/Envs.h"
#include "ops/Oscs.h"
#include "ops/Filters.h"
#include "ops/FilterSpecial.h"
#include "ops/Delay.h"
#include "ops/Shapers.h"
#include "ops/Special.h"
#include "ops/Analysis.h"

using namespace AudioVM;

const char *kIdAudioIn = "audioIn", *kIdAudioOut = "audioOut";
constexpr int kDefaultBlockSize = 32;

namespace OpCreatorHelper {

template <class Op>
AudioVM::Processor::OpCreator make() {
    return [] { return std::make_unique<Op>(); };
}

} // namespace

namespace {

// A control step is valid when the range span is a whole number of steps.
// The tolerance absorbs decimal literals parsed as binary floats (such as
// 0.9 / 0.3); callers validating values already narrowed to float (as in
// compileProgram) pass a looser tolerance than JSON-double validation.
bool stepDividesRange(double rangeMin, double rangeMax, double step, double tolerance) {
    const double quotient = (rangeMax - rangeMin) / step;
    const double nearest = std::round(quotient);
    return nearest >= 1.0 &&
        std::fabs(quotient - nearest) <= tolerance * std::max(1.0, std::fabs(quotient));
}

void validateControlStep(const std::string& context, double rangeMin, double rangeMax,
                         double step, double tolerance) {
    if (!std::isfinite(step) || step <= 0.0 ||
        !stepDividesRange(rangeMin, rangeMax, step, tolerance)) {
        // Deliberately do not stream the doubles into the message: that
        // would instantiate iostream's floating-point facet and pull in
        // musl's float printf/strtod machinery (~130 KB of Wasm).
        throw std::runtime_error(context + "control step does not divide its range evenly");
    }
}

struct ControlRangeStep {
    double rangeMin = 0.0, rangeMax = 1.0;
    double step = 0.0; // 0 means no explicit step was given
};

bool fitsInFloat(double value) {
    return std::isfinite(value) && std::fabs(value) <= std::numeric_limits<float>::max();
}

// Parses and validates a control node's optional "range" and "step"
// properties.  A missing range defaults to [0, 1], matching audioVM.py.
ControlRangeStep parseControlRangeStep(const picojson::object& object,
                                       const std::string& context) {
    ControlRangeStep result;
    const auto rangeIt = object.find("range");
    if (rangeIt != object.end()) {
        const picojson::value& range = rangeIt->second;
        if (!range.is<picojson::array>() || range.get<picojson::array>().size() != 2 ||
            !range.get<picojson::array>()[0].is<double>() ||
            !range.get<picojson::array>()[1].is<double>()) {
            throw std::runtime_error(context +
                "control range must be an array of two finite numbers");
        }
        result.rangeMin = range.get<picojson::array>()[0].get<double>();
        result.rangeMax = range.get<picojson::array>()[1].get<double>();
        if (!fitsInFloat(result.rangeMin) || !fitsInFloat(result.rangeMax)) {
            throw std::runtime_error(context + "control range values must fit in a float");
        }
        if (result.rangeMin >= result.rangeMax) {
            throw std::runtime_error(context +
                "control range minimum must be less than its maximum");
        }
    }
    const auto stepIt = object.find("step");
    if (stepIt != object.end()) {
        if (!stepIt->second.is<double>()) {
            throw std::runtime_error(context + "control step must be a positive finite number");
        }
        result.step = stepIt->second.get<double>();
        if (!fitsInFloat(result.step) || static_cast<float>(result.step) <= 0.f) {
            throw std::runtime_error(context + "control step must be a positive finite number");
        }
        validateControlStep(context, result.rangeMin, result.rangeMax, result.step, 1e-9);
    }
    return result;
}

} // namespace

Processor::Processor()
{
    using namespace OpCreatorHelper;
    
    registerType(kIdAudioIn, make<AudioIn>(), "Provides the host audio input signal.");
    registerType(kIdAudioOut, make<AudioOut>(), "Sends a signal to the host audio output.");
    registerType("channel", make<Channel>(), "Selects one channel from a signal using a constant zero-based index.");
    registerType("channels", make<Channels>(), "Joins up to eight mono audio signals into a multichannel signal.");
    registerType("midiIn", make<MidiBuffer>(), "Provides the latest MIDI gate, note, velocity, and event triggers.");
    registerType("midiBuffer", make<MidiBuffer>(), "Buffers MIDI events for routing and inspection.");
    registerType("midiOut", make<MidiOut>(), "Emits a note event into a named MIDI buffer for a length in beats.");
    registerType("kitPad", make<KitPad>(), "Provides a named drum pad's onset and velocity from the runtime drum map.");
    registerType("transportIn", make<TransportIn>(), "Provides transport tempo, beat position, play state, and loop length.");
    registerType("timestepIn", make<TimestepIn>(), "Provides the current processing block duration in seconds.");
    registerType("samplerateIn", make<SamplerateIn>(), "Provides the audio sample rate in Hz.");
    registerType("polyStart", make<PolyStart>(), "Begins a polyphonic voice-processing region.");
    registerType("polyEnd", make<PolyEnd>(), "Ends a polyphonic voice-processing region.");
    registerType("voiceKill", make<VoiceKill>(), "Retires a voice after a condition remains true for a duration.");
    registerType("voicePriority", make<VoicePriority>(), "Sets the current voice's steal priority; a value at or below zero retires the voice.");
    registerType("meanSquare", make<MeanSquare>(), "Calculates the mean squared signal level for each block.");
    registerType("pitchTrack", make<PitchTrack>(), "Tracks the fundamental frequency and salience of a full-rate signal using zero-crossing intervals.");
    registerType("ifStart", make<IfStart>(), "Begins a conditionally processed region with an optional release timeout.");
    registerType("ifEnd", make<IfEnd>(), "Ends a conditionally processed region.");
    registerType("control", make<Control>(), "Exposes a block-rate value as a user-adjustable control.");
    registerType("const", make<ConstOp>(), "Outputs a constant block-rate value.");
    registerType("value", make<Value>(), "Creates a persistent scalar or captures a scalar input.");
    registerType("valueWrite", make<ValueWrite>(), "Updates a scalar value in program order.");
    registerType("array", make<ConstOp>(), "Stores an immutable floating-point lookup table in VM memory.");
    registerType("arrayState", make<ArrayState>(), "Creates a fixed-size mutable array reset at the start of each processing block.");
    registerType("arrayRead", make<ArrayRead>(), "Reads one block-rate value from an indexed mutable array.");
    registerType("arrayWrite", make<ArrayWrite>(), "Writes one block-rate value to an indexed mutable array.");
    registerType("interp", make<InterpOp>(), "Linearly interpolates an array at floating-point indices, extrapolating at both ends.");
    registerType("buffer", make<BufferOperator>(), "Creates a writable full-rate buffer for feedback and in-place operations.");
    registerType("delay", make<Delay>(), "Reads a delayed full-rate signal, optionally writing an incoming signal to the delay line.");
    registerType("sample-delay", make<SampleDelay>(), "Delays a full-rate signal by a whole number of samples, crossfading between lags over the optional fade time.");
    registerType("allpass", make<Allpass>(), "Applies a filtered, modulated allpass delay to a full-rate signal.");
    registerType("combfilter", make<CombFilter>(), "Applies a filtered, modulated feedback comb filter to a full-rate signal.");
    registerType("pitchShift", make<PitchShift>(), "Pitch-shifts a full-rate signal with overlap-add; uses PSOLA when f0 is connected, pitch is a frequency ratio, and formant sets the grain read speed.");
    registerType("delayWrite", make<DelayWrite>(), "Writes a full-rate signal to a delay line opened by delay.");
    registerType("iadd", make<InplaceBinaryOp<Add>>(), "Adds a value into a writable buffer in place.");
    registerType("isub", make<InplaceBinaryOp<Sub>>(), "Subtracts a value from a writable buffer in place.");
    registerType("imul", make<InplaceBinaryOp<Mul>>(), "Multiplies a writable buffer in place.");
    registerType("idiv", make<InplaceBinaryOp<Div>>(), "Divides a writable buffer in place.");
    registerType("toAudio", make<ControlToAudio>(), "Converts a block-rate value to a smoothly changing full-rate signal.");
    // math functions
    registerType("exp", make<MathUnary<Exp>>(), "Applies the natural exponential function.");
    registerType("floor", make<MathUnary<Floor>>(), "Rounds each value down to the nearest integer.");
    registerType("round", make<MathUnary<Round>>(), "Rounds each value to the nearest integer.");
    registerType("ceil", make<MathUnary<Ceil>>(), "Rounds each value up to the nearest integer.");
    registerType("unitSin", make<MathUnary<UnitSin>>(), "Approximate sin with unit period");
    
    // binary ops
    registerType("add", make<MathBinary<Add>>(), "Adds two values.");
    registerType("sub", make<MathBinary<Sub>>(), "Subtracts the second value from the first.");
    registerType("mul", make<MathBinary<Mul>>(), "Multiplies two values.");
    registerType("div", make<MathBinary<Div>>(), "Divides the first value by the second.");
    registerType("pow", make<MathBinary<Pow>>(), "Raises the first value to the power of the second.");
    registerType("mod", make<MathBinary<Mod>>(), "Returns the floating-point remainder of two values.");
    registerType("min", make<MathBinary<Min>>(), "Returns the smaller of two values.");
    registerType("max", make<MathBinary<Max>>(), "Returns the larger of two values.");
    registerType("equal", make<MathBinary<Equal>>(), "Outputs 1 when two values are equal, otherwise 0.");
    registerType("notEqual", make<MathBinary<NotEqual>>(), "Outputs 1 when two values differ, otherwise 0.");
    registerType("less", make<MathBinary<Less>>(), "Outputs 1 when the first value is less than the second.");
    registerType("lessEqual", make<MathBinary<LessEqual>>(), "Outputs 1 when the first value is less than or equal to the second.");
    registerType("greater", make<MathBinary<Greater>>(), "Outputs 1 when the first value is greater than the second.");
    registerType("greaterEqual", make<MathBinary<GreaterEqual>>(), "Outputs 1 when the first value is greater than or equal to the second.");

    registerType("random", make<Random>(), "Generates a random number between min (0) and max (1)");
    
    registerType("oscSin", make<OscSin>(), "Generates a sine wave from frequency or MIDI note input.");
    registerType("oscAnalog", make<OscAnalog>(), "Saw, Square, Pulse, Triangle wave generator with minimal alias");
    registerType("oscShape", make<OscShape>(), "Shaped Oscillator: -1: square, 0: sin, 1: saw");
    registerType("oscNoise", make<OscNoise>(), "Generates white noise.");
    registerType("oscFM", make<FMOp>(), "FM modulated sinewave oscillator");
    registerType("oscFMFB", make<FMOpFeedback>(), "FM modulated sinewave oscillator with feedback");
    registerType("filterLP", make<FilterLP>(), "Applies a resonant low-pass filter to a full-rate signal.");
    registerType("filterBP", make<FilterBP>(), "Applies a resonant band-pass filter to a full-rate signal.");
    registerType("filterHP", make<FilterHP>(), "Applies a resonant high-pass filter to a full-rate signal.");
    registerType("filterPeak", make<FilterPeak>(), "Applies a peaking equalizer filter to a full-rate signal.");
    registerType("filterAP", make<FilterAP>(), "Applies an all-pass filter to a full-rate signal.");
    registerType("filterLadder", make<Ladder4>(), "Applies a Moog-style 4-pole ladder low-pass filter to a full-rate signal.");
    registerType("bodeShift", make<BodeShift>(), "Shifts a full-rate signal's frequency by the specified number of Hz.");
    registerType("smoother", make<Smoother>(), "Applies a first order smoothing to a control signal.");
    registerType("envADSR", make<EnvADSR>(), "Generates an attack, decay, sustain, and release envelope.");
    registerType("envExp", make<EnvExp>(), "Generates a repeating exponential decay envelope.");
    registerType("envFollow", make<EnvFollower>(), "Tracks the amplitude envelope of an incoming signal.");
    registerType("compressor", make<Compressor>(), "Classic dynamic compression an audio signal");
    registerType("lfo", make<LFO>(), "LFO with shape -1: square, 0: sin, 1: saw");
    registerType("lfoRamp", make<LFORamp>(), "LFO ramping linearly from 0 to 1");
    registerType("vca", make<VCA>(), "Applies a control gain to an audio signal");
    registerType("saturation", make<Saturation>(), "Soft saturation of an audio signal");
    registerType("hardClip", make<HardClip>(), "Hard clips a full-rate signal to [-1, 1] with anti-aliased kinks");
}

void Processor::setup(float samplerate, int numInputChannels, int numOutputChannels, int blockSize) {
    mSamplerate = samplerate;
    mNumInputChannels = numInputChannels;
    mNumOutputChannels = numOutputChannels;
    mBlockSize = blockSize;
    mInputPointers.resize(numInputChannels);
    mOutputPointers.resize(numOutputChannels);
}

void Processor::setBPM(float bpm) {
    if (std::isfinite(bpm) && bpm > 0.f) mTransport.bpm = bpm;
}

void Processor::setPlay(bool doPlay) {
    mTransport.playing = doPlay;
}

void Processor::setBeatPos(float beatPos) {
    if (!std::isfinite(beatPos)) return;
    mTransport.beatPos = beatPos;
    if (mTransport.loopBeats > 0.f) {
        mTransport.beatPos = std::fmod(mTransport.beatPos, mTransport.loopBeats);
        if (mTransport.beatPos < 0.f) mTransport.beatPos += mTransport.loopBeats;
    }
}

float Processor::getBeatPos() const {
    return mTransport.beatPos;
}

int Processor::getActiveVoiceCount() const {
    int count = 0;
    for (const PolyRange& range : mPolyPrograms)
        for (const Voice& voice : range.voices) count += voice.active;
    return count;
}

int Processor::getVoiceCapacity() const {
    int count = 0;
    for (const PolyRange& range : mPolyPrograms) count += static_cast<int>(range.voices.size());
    return count;
}

void Processor::setLoop(float numBeats) {
    if (!std::isfinite(numBeats)) return;
    mTransport.loopBeats = std::max(0.f, numBeats);
    setBeatPos(mTransport.beatPos);
}

void Processor::clearProgram() {
    clearMidiEvents();
    mProgram.list.clear();
    mPolyPrograms.clear();
    mIfEndByStart.clear();
    mPolyRangeByStart.clear();
    mMidiTargetByOperator.clear();
    mVoiceAge = 0;
}
int Processor::addOperator(std::string operatorId, std::vector<int> inputIds) {
    OpPtr op = makeOpWithId(operatorId);
    assert(mBlockSize > 0);
    const int channelCapacity = op->maxNumChannels();
    if (channelCapacity < 1) {
        throw std::runtime_error("operator '" + operatorId + "' has an invalid channel capacity");
    }

    // Output buffer sizes are resolved as each operator is added.  This makes
    // Port::Keep concrete before binary inputs are normalized, so an audio
    // rate value propagated through a Keep output is not mistaken for a
    // control-rate value.
    if (dynamic_cast<BinaryOp*>(op.get()) != nullptr) {
        std::vector<bool> inputIsFullRate(inputIds.size(), false);
        bool hasFullRateInput = false;
        for (size_t input = 0; input < inputIds.size(); ++input) {
            const int sourceId = inputIds[input];
            if (sourceId < 0) {
                continue;
            }
            const int sourceIndex = sourceId / OpSpacing;
            const int sourcePort = sourceId % OpSpacing;
            assert(sourceIndex >= 0 && sourceIndex < static_cast<int>(mProgram.list.size()));
            const Entry& source = mProgram.list[sourceIndex];
            assert(sourcePort >= 0 && sourcePort < static_cast<int>(source.mOutputs.size()));
            inputIsFullRate[input] = source.mOutputs[sourcePort].numSamples == mBlockSize;
            hasFullRateInput = hasFullRateInput || inputIsFullRate[input];
        }
        if (hasFullRateInput) {
            for (size_t input = 0; input < inputIds.size(); ++input) {
                if (inputIds[input] >= 0 && !inputIsFullRate[input]) {
                    inputIds[input] = addOperator("toAudio", {inputIds[input]});
                }
            }
        }
    }

    const int opCount = static_cast<int>(mProgram.list.size());
    Entry &entry = mProgram.list.emplace_back();
    entry.mIndex = opCount * OpSpacing;
    entry.mType = operatorId;
    entry.op = std::move(op);
    entry.op->mSamplerate = mSamplerate;
    entry.op->mBlockSize = mBlockSize;
    entry.mProcess = dynamic_cast<ConstOp*>(entry.op.get()) == nullptr &&
        dynamic_cast<Control*>(entry.op.get()) == nullptr &&
        dynamic_cast<TimestepIn*>(entry.op.get()) == nullptr &&
        dynamic_cast<SamplerateIn*>(entry.op.get()) == nullptr &&
        dynamic_cast<MidiBuffer*>(entry.op.get()) == nullptr &&
        dynamic_cast<TransportIn*>(entry.op.get()) == nullptr &&
        dynamic_cast<AudioIn*>(entry.op.get()) == nullptr &&
        dynamic_cast<AudioOut*>(entry.op.get()) == nullptr;
    entry.mHoist = dynamic_cast<AudioOut*>(entry.op.get()) == nullptr;
    if (auto* audioIn = dynamic_cast<AudioIn*>(entry.op.get()); audioIn != nullptr) {
        if (!inputIds.empty() && inputIds[0] >= 0) {
            const Entry& source = mProgram.list[inputIds[0] / OpSpacing];
            const auto* channels = dynamic_cast<const ConstOp*>(source.op.get());
            if (channels == nullptr) {
                throw std::runtime_error("audioIn channels must be a constant");
            }
            audioIn->setNumChannels(channels->mValue);
        }
    }
    entry.mInputIds = inputIds;

    const int numIns = entry.op->getNumPorts(Port::In);
    entry.mInputs.resize(numIns);
    for (int input = 0; input < numIns; ++input) {
        const int sourceId = input < static_cast<int>(inputIds.size()) ? inputIds[input] : -1;
        if (sourceId < 0) {
            entry.mInputs[input] = Buffer(nullptr);
            continue;
        }
        const int sourceIndex = sourceId / OpSpacing;
        const int sourcePort = sourceId % OpSpacing;
        assert(sourceIndex >= 0 && sourceIndex < static_cast<int>(mProgram.list.size()));
        const Entry& source = mProgram.list[sourceIndex];
        assert(sourcePort >= 0 && sourcePort < static_cast<int>(source.mOutputs.size()));
        // Port metadata is also used by the editor. Warn when a full buffer
        // is wired into a control-rate input: the operator may only read its
        // first sample, and the exported definition would otherwise hide a
        // rate mismatch like this one.
        if (mBlockSize > 1 && entry.op->getPortRate(Port::In, input) == Port::Block &&
            source.mOutputs[sourcePort].numSamples == mBlockSize) {
            std::fprintf(stderr, "AudioVM warning: full-rate %s.%s connected to block-rate %s.%s\n",
                         source.mType.c_str(), source.op->getPortName(Port::Out, sourcePort).c_str(),
                         operatorId.c_str(), entry.op->getPortName(Port::In, input).c_str());
        }
        entry.mInputs[input] = source.mOutputs[sourcePort];
        entry.mInputs[input].connected = true;
    }

    const int numOuts = entry.op->getNumPorts(Port::Out);
    entry.mOutputs.resize(numOuts);
    for (int output = 0; output < numOuts; ++output) {
        const int numSamples = entry.op->getOutputNumSamples(output, mBlockSize, entry.mInputs);
        entry.mOutputs[output] = Buffer(nullptr, numSamples);
        entry.mOutputs[output].capacityChannels = channelCapacity;
    }
    if (dynamic_cast<AudioIn*>(entry.op.get()) != nullptr) {
        entry.op->configureOutputs(entry.mInputs, entry.mOutputs);
    }
    return entry.mIndex;
}
int Processor::addControl(std::string name, float value, float rangeMin,
                          float rangeMax, float step) {
    const int controlId = addOperator("control");
    auto* control = dynamic_cast<Control*>(mProgram.list.back().op.get());
    assert(control != nullptr);
    control->mName = std::move(name);
    control->mValue = value;
    control->mRangeMin = rangeMin;
    control->mRangeMax = rangeMax;
    control->mStep = step;
    return controlId;
}
int Processor::addConstant(float value) {
    const int constantId = addOperator("const");
    auto* constant = dynamic_cast<ConstOp*>(mProgram.list.back().op.get());
    assert(constant != nullptr);
    constant->mValue = value;
    return constantId;
}
int Processor::addConstant(std::vector<float> values) {
    if (values.empty()) {
        throw std::runtime_error("vector constants must not be empty");
    }
    const int constantId = addOperator("const");
    auto* constant = dynamic_cast<ConstOp*>(mProgram.list.back().op.get());
    assert(constant != nullptr);
    constant->setValues(std::move(values));
    // The buffer is not allocated until compileProgram(), so it is safe to
    // resize this output after configuring the vector-valued constant.
    mProgram.list.back().mOutputs[0].numSamples = static_cast<int>(constant->values().size());
    return constantId;
}

bool Processor::compileProgram() {
    assert(mBlockSize > 0);
    hoistSourceEntries();
    mProgram.mAudioOutIds.clear();
    mProgram.mAudioInIds.clear();
    mProgram.mControlIds.clear();
    mProgram.mMidiInId = -1;
    mProgram.mMidiOutputId = -1;
    mProgram.mMidiBufferIds.clear();
    mProgram.mKitPadBindings.clear();
    mProgram.mTransportInId = -1;
    mProgram.mTimestepInId = -1;
    mProgram.mSamplerateInId = -1;
    mProgram.mFirstProcessIndex = static_cast<int>(mProgram.list.size());
    for (int index = 0; index < static_cast<int>(mProgram.list.size()); ++index) {
        if (mProgram.list[index].mProcess) {
            mProgram.mFirstProcessIndex = index;
            break;
        }
    }

    int size = 1; // Keep a zero value for unconnected control-rate inputs.
    for (const Entry& entry : mProgram.list) {
        for (const Buffer& output : entry.mOutputs) {
            size += output.size();
        }
    }
    mProgram.mIoBuffer.assign(size, 0.f);

    int pos = 1;
    for (int n = 0; n < static_cast<int>(mProgram.list.size()); ++n) {
        Entry& entry = mProgram.list[n];
        for (int input = 0; input < static_cast<int>(entry.mInputs.size()); ++input) {
            const int sourceId = input < static_cast<int>(entry.mInputIds.size()) ? entry.mInputIds[input] : -1;
            if (sourceId < 0) {
                entry.mInputs[input].ptr = &mProgram.mIoBuffer[0];
                entry.mInputs[input].connected = false;
                continue;
            }
            const Entry& source = mProgram.list[sourceId / OpSpacing];
            entry.mInputs[input].ptr = source.mOutputs[sourceId % OpSpacing].ptr;
            entry.mInputs[input].connected = true;
        }
        for (Buffer& output : entry.mOutputs) {
            output.ptr = &mProgram.mIoBuffer[pos];
            pos += output.size();
        }
        if (dynamic_cast<AudioIn*>(entry.op.get())) {
            mProgram.mAudioInIds.push_back(entry.mIndex);
        }
        if (dynamic_cast<AudioOut*>(entry.op.get())) {
            mProgram.mAudioOutIds.push_back(entry.mInputIds[0]);
        }
        if (auto* control = dynamic_cast<Control*>(entry.op.get())) {
            mProgram.mControlIds.push_back(n);
            const std::string controlContext = "Invalid control '" +
                (entry.mId.empty() ? control->mName : entry.mId) + "': ";
            if (!std::isfinite(control->mRangeMin) || !std::isfinite(control->mRangeMax) ||
                control->mRangeMin >= control->mRangeMax) {
                throw std::runtime_error(controlContext +
                    "control range minimum must be less than its maximum");
            }
            if (control->mStep != 0.f) {
                validateControlStep(controlContext, control->mRangeMin, control->mRangeMax,
                                    control->mStep, 1e-6);
            }
        }
        if (dynamic_cast<MidiBuffer*>(entry.op.get())) {
            mProgram.mMidiBufferIds.push_back(n);
            if (mProgram.mMidiInId < 0) mProgram.mMidiInId = n;
        }
        if (dynamic_cast<TransportIn*>(entry.op.get())) {
            mProgram.mTransportInId = n;
        }
        if (dynamic_cast<TimestepIn*>(entry.op.get())) {
            mProgram.mTimestepInId = n;
        }
        if (dynamic_cast<SamplerateIn*>(entry.op.get())) {
            mProgram.mSamplerateInId = n;
        }
    }
    std::map<int, int> nextKitNoteClass;
    for (int index = 0; index < static_cast<int>(mProgram.list.size()); ++index) {
        const Entry& entry = mProgram.list[index];
        if (dynamic_cast<const KitPad*>(entry.op.get()) == nullptr) continue;
        int midiBufferId = -1;
        for (const int candidate : mProgram.mMidiBufferIds) {
            if (mProgram.list[candidate].mId == entry.mKitMidiId) {
                midiBufferId = candidate;
                break;
            }
        }
        if (midiBufferId < 0) {
            throw std::runtime_error("kitPad '" + entry.mId + "' refers to unknown MIDI buffer '" + entry.mKitMidiId + "'");
        }
        const int noteClass = nextKitNoteClass[midiBufferId]++;
        if (noteClass >= 12) {
            throw std::runtime_error("kit '" + entry.mKitMidiId + "' has more than 12 pads");
        }
        mProgram.mKitPadBindings.push_back({midiBufferId, index, noteClass});
    }
    mMidiTargetByOperator.assign(mProgram.list.size(), -1);
    for (int index = 0; index < static_cast<int>(mProgram.list.size()); ++index) {
        Entry& entry = mProgram.list[index];
        if (dynamic_cast<const MidiOut*>(entry.op.get()) == nullptr) continue;
        for (const int candidate : mProgram.mMidiBufferIds) {
            if (mProgram.list[candidate].mId == entry.mMidiTargetId) {
                entry.mMidiTargetIndex = candidate;
                break;
            }
        }
        if (entry.mMidiTargetIndex < 0) {
            throw std::runtime_error("midiOut '" + entry.mId + "' refers to unknown MIDI buffer '" + entry.mMidiTargetId + "'");
        }
        mMidiTargetByOperator[index] = entry.mMidiTargetIndex;
    }
    // Populate persistent source storage before operator initialization.
    // This lets init() consume an input's initial value without knowing what
    // kind of operator produced it, and keeps those copies off the audio
    // callback.
    for (Entry& entry : mProgram.list) {
        if (auto* constant = dynamic_cast<ConstOp*>(entry.op.get()); constant != nullptr) {
            constant->copyTo(entry.mOutputs[0]);
        }
        if (auto* control = dynamic_cast<Control*>(entry.op.get()); control != nullptr) {
            entry.mOutputs[0].set(control->mValue);
        }
        if (auto* value = dynamic_cast<Value*>(entry.op.get()); value != nullptr &&
            !entry.mInputs[0].hasData()) {
            value->initialize(entry.mOutputs[0]);
        }
    }
    for (Entry& entry : mProgram.list) {
        for (int input = 0; input < static_cast<int>(entry.mInputs.size()); ++input) {
            const int sourceId = input < static_cast<int>(entry.mInputIds.size()) ? entry.mInputIds[input] : -1;
            if (sourceId >= 0) {
                entry.mInputs[input] = mProgram.list[sourceId / OpSpacing].mOutputs[sourceId % OpSpacing];
                entry.mInputs[input].connected = true;
            }
        }
        if (dynamic_cast<Channel*>(entry.op.get()) && entry.mInputIds.size() > 1 && entry.mInputIds[1] >= 0 &&
            dynamic_cast<ConstOp*>(mProgram.list[entry.mInputIds[1] / OpSpacing].op.get()) == nullptr)
            throw std::runtime_error("channel index must be a constant");
        if (dynamic_cast<BufferOperator*>(entry.op.get()) && !entry.mInputIds.empty() && entry.mInputIds[0] >= 0 &&
            dynamic_cast<ConstOp*>(mProgram.list[entry.mInputIds[0] / OpSpacing].op.get()) == nullptr)
            throw std::runtime_error("buffer channels must be a constant");
        entry.op->init(entry.mInputs);
        entry.op->configureOutputs(entry.mInputs, entry.mOutputs);
        for (const Buffer& output : entry.mOutputs) {
            if (output.numChannels < 1 || output.numChannels > output.capacityChannels)
                throw std::runtime_error("operator '" + entry.mType + "' resolved an invalid channel count");
        }
    }

    mPolyPrograms.clear();
    mVoiceAge = 0;
    int polyStartCount = 0;
    for (const Entry& entry : mProgram.list) {
        polyStartCount += dynamic_cast<const PolyStart*>(entry.op.get()) != nullptr;
    }
    mPolyPrograms.reserve(polyStartCount);

    int openRange = -1;
    for (int index = 0; index < static_cast<int>(mProgram.list.size()); ++index) {
        const Entry& entry = mProgram.list[index];
        if (dynamic_cast<const PolyStart*>(entry.op.get()) != nullptr) {
            if (openRange >= 0) {
                throw std::runtime_error("Nested polyphonic ranges are not supported");
            }
            if (entry.mInputIds.empty() || entry.mInputIds[PolyStart::NumVoices] < 0) {
                throw std::runtime_error("polyStart requires a count input");
            }
            const int sourceId = entry.mInputIds[PolyStart::NumVoices];
            const Entry& source = mProgram.list[sourceId / OpSpacing];
            float polyCountValue = 0.f;
            if (const auto* constant = dynamic_cast<const ConstOp*>(source.op.get())) {
                polyCountValue = constant->mValue;
            } else if (const auto* control = dynamic_cast<const Control*>(source.op.get())) {
                polyCountValue = control->mValue;
            } else {
                throw std::runtime_error("polyStart count must be a constant or control");
            }
            const int polyCount = static_cast<int>(roundf(polyCountValue));
            if (polyCount < 1 || polyCount > 128 || polyCountValue != static_cast<float>(polyCount)) {
                throw std::runtime_error("polyStart count must be an integer between 1 and 128");
            }
            mPolyPrograms.emplace_back();
            PolyRange& range = mPolyPrograms.back();
            range.startIndex = index;
            range.voices.resize(polyCount);
            if (entry.mInputIds.size() > PolyStart::TimeOut && entry.mInputIds[PolyStart::TimeOut] >= 0) {
                const int timeoutSourceId = entry.mInputIds[PolyStart::TimeOut];
                const int timeoutSourceIndex = timeoutSourceId / OpSpacing;
                const Entry& timeoutSource = mProgram.list[timeoutSourceIndex];
                if (const auto* constant = dynamic_cast<const ConstOp*>(timeoutSource.op.get())) {
                    range.timeOutSeconds = constant->mValue;
                } else if (const auto* control = dynamic_cast<const Control*>(timeoutSource.op.get())) {
                    range.timeOutSeconds = control->mValue;
                    range.timeOutControlIndex = timeoutSourceIndex;
                } else {
                    throw std::runtime_error("polyStart timeOut must be a constant or control");
                }
                if (range.timeOutSeconds < 0.f) {
                    throw std::runtime_error("polyStart timeOut cannot be negative");
                }
            }
            openRange = static_cast<int>(mPolyPrograms.size()) - 1;
        } else if (dynamic_cast<const VoiceKill*>(entry.op.get()) != nullptr && openRange < 0) {
            throw std::runtime_error("voiceKill must be inside a polyphonic range");
        } else if (dynamic_cast<const VoicePriority*>(entry.op.get()) != nullptr && openRange < 0) {
            throw std::runtime_error("voicePriority must be inside a polyphonic range");
        } else if (dynamic_cast<const PolyEnd*>(entry.op.get()) != nullptr) {
            if (openRange < 0) {
                throw std::runtime_error("polyEnd has no matching polyStart");
            }
            mPolyPrograms[openRange].endIndex = index;
            PolyRange& range = mPolyPrograms[openRange];
            range.midiBufferId = -1;
            for (int rangeIndex = range.startIndex + 1; rangeIndex < range.endIndex; ++rangeIndex) {
                for (const int sourceId : mProgram.list[rangeIndex].mInputIds) {
                    if (sourceId < 0) continue;
                    const int sourceIndex = sourceId / OpSpacing;
                    if (dynamic_cast<MidiBuffer*>(mProgram.list[sourceIndex].op.get()) == nullptr) continue;
                    if (range.midiBufferId >= 0 && range.midiBufferId != sourceIndex) {
                        throw std::runtime_error("polyphonic range cannot use more than one MIDI buffer");
                    }
                    range.midiBufferId = sourceIndex;
                }
            }
            if (range.midiBufferId < 0) range.midiBufferId = mProgram.mMidiInId;
            openRange = -1;
        }
    }
    if (openRange >= 0) {
        throw std::runtime_error("polyStart has no matching polyEnd");
    }
    mPolyRangeByStart.assign(mProgram.list.size(), -1);
    for (int rangeIndex = 0; rangeIndex < static_cast<int>(mPolyPrograms.size()); ++rangeIndex) {
        mPolyRangeByStart[mPolyPrograms[rangeIndex].startIndex] = rangeIndex;
    }

    // Resolve conditional ranges once at compile time.  This keeps the audio
    // loop allocation-free and lets a false condition jump over an entire
    // nested range without calling any of its operators.
    mIfEndByStart.assign(mProgram.list.size(), -1);
    std::vector<int> openIfs;
    const auto polyScopeForIndex = [&](int index) {
        for (int rangeIndex = 0; rangeIndex < static_cast<int>(mPolyPrograms.size()); ++rangeIndex) {
            const PolyRange& range = mPolyPrograms[rangeIndex];
            if (index > range.startIndex && index < range.endIndex) return rangeIndex;
        }
        return -1;
    };
    for (int index = 0; index < static_cast<int>(mProgram.list.size()); ++index) {
        const Entry& entry = mProgram.list[index];
        if (dynamic_cast<const IfStart*>(entry.op.get()) != nullptr) {
            if (entry.mInputIds.empty() || entry.mInputIds[IfStart::Condition] < 0) {
                throw std::runtime_error("ifStart requires a condition input");
            }
            openIfs.push_back(index);
        } else if (dynamic_cast<const IfEnd*>(entry.op.get()) != nullptr) {
            if (openIfs.empty()) {
                throw std::runtime_error("ifEnd has no matching ifStart");
            }
            const int startIndex = openIfs.back();
            openIfs.pop_back();
            if (polyScopeForIndex(startIndex) != polyScopeForIndex(index)) {
                throw std::runtime_error("ifStart and ifEnd must be in the same polyphonic scope");
            }
            mIfEndByStart[startIndex] = index;
        }
    }
    if (!openIfs.empty()) {
        throw std::runtime_error("ifStart has no matching ifEnd");
    }
    for (int index = 0; index < static_cast<int>(mProgram.list.size()); ++index) {
        Entry& entry = mProgram.list[index];
        entry.mKind = mIfEndByStart[index] >= 0 ? Entry::Kind::IfStart
            : entry.mType == "voiceKill" ? Entry::Kind::VoiceKill
            : entry.mType == "voicePriority" ? Entry::Kind::VoicePriority : Entry::Kind::Ordinary;
    }

    // Bind write endpoints to the state owned by their read endpoint.  A
    // feedback pair must live in one scope: allowing a polyphonic writer to
    // mutate a global reader would make voices share delay memory.
    const auto rangeForIndex = [&](int index) {
        for (int rangeIndex = 0; rangeIndex < static_cast<int>(mPolyPrograms.size()); ++rangeIndex) {
            const PolyRange& range = mPolyPrograms[rangeIndex];
            if (index > range.startIndex && index < range.endIndex) return rangeIndex;
        }
        return -1;
    };
    std::map<int, int> delayWriterCounts;
    for (int index = 0; index < static_cast<int>(mProgram.list.size()); ++index) {
        Entry& entry = mProgram.list[index];
        auto* writer = dynamic_cast<DelayWrite*>(entry.op.get());
        if (writer == nullptr) continue;
        if (entry.mInputIds.size() <= DelayWrite::Delay || entry.mInputIds[DelayWrite::Delay] < 0 ||
            entry.mInputIds.size() <= DelayWrite::Input || entry.mInputIds[DelayWrite::Input] < 0) {
            throw std::runtime_error("delayWrite requires delay and input arguments");
        }
        const int readIndex = entry.mInputIds[DelayWrite::Delay] / OpSpacing;
        if (readIndex >= index || readIndex < 0 || readIndex >= static_cast<int>(mProgram.list.size())) {
            throw std::runtime_error("delayWrite must refer to an earlier delay");
        }
        auto* reader = dynamic_cast<Delay*>(mProgram.list[readIndex].op.get());
        if (reader == nullptr) {
            throw std::runtime_error("delayWrite delay argument must refer to a delay");
        }
        if (rangeForIndex(readIndex) != rangeForIndex(index)) {
            throw std::runtime_error("delay and delayWrite must be in the same polyphonic scope");
        }
        if (++delayWriterCounts[readIndex] != 1) {
            throw std::runtime_error("a delay may have only one delayWrite");
        }
        if (rangeForIndex(index) < 0) writer->link(reader->state());
    }

    // A Delay either writes from its regular input or is paired with one
    // DelayWrite.  Allowing both would advance the same delay line twice per
    // block and produce ambiguous feedback timing.
    for (int index = 0; index < static_cast<int>(mProgram.list.size()); ++index) {
        const Entry& entry = mProgram.list[index];
        if (dynamic_cast<const Delay*>(entry.op.get()) == nullptr) continue;
        const bool hasInput = entry.mInputIds.size() > Delay::Input &&
            entry.mInputIds[Delay::Input] >= 0;
        if (hasInput && delayWriterCounts.count(index) != 0) {
            throw std::runtime_error("delay with an input cannot also have a delayWrite");
        }
    }

    for (PolyRange& range : mPolyPrograms) {
        for (int index = range.startIndex + 1; index < range.endIndex; ++index) {
            const Entry& entry = mProgram.list[index];
            for (int input = 0; input < static_cast<int>(entry.mInputIds.size()); ++input) {
                const int sourceId = entry.mInputIds[input];
                if (sourceId < 0) continue;
                const int sourceIndex = sourceId / OpSpacing;
                const bool isInplaceTarget = dynamic_cast<const InplaceOp*>(entry.op.get()) != nullptr && input == 0;
                const bool isArrayWriteTarget = dynamic_cast<const ArrayWrite*>(entry.op.get()) != nullptr &&
                    input == ArrayWrite::Array;
                if (isInplaceTarget || isArrayWriteTarget) {
                    const bool validTarget = isInplaceTarget
                        ? dynamic_cast<const BufferOperator*>(mProgram.list[sourceIndex].op.get()) != nullptr
                        : dynamic_cast<const ArrayState*>(mProgram.list[sourceIndex].op.get()) != nullptr;
                    if (!validTarget) {
                        throw std::runtime_error(isInplaceTarget
                            ? "in-place operations require a buffer target"
                            : "arrayWrite requires an array target");
                    }
                    if (sourceIndex >= range.endIndex || sourceIndex == range.startIndex) {
                        throw std::runtime_error("polyphonic mutable targets must be local or precede polyStart");
                    }
                }
            }
        }
        for (int index = range.endIndex + 1; index < static_cast<int>(mProgram.list.size()); ++index) {
            const Entry& entry = mProgram.list[index];
            for (const int sourceId : entry.mInputIds) {
                if (sourceId >= 0 && sourceId / OpSpacing > range.startIndex &&
                    sourceId / OpSpacing < range.endIndex) {
                    throw std::runtime_error("polyphonic outputs must be accumulated into a global buffer with an in-place operation");
                }
            }
        }

        for (Voice& voice : range.voices) {
            const int cloneCount = range.endIndex - range.startIndex - 1;
            voice.list.resize(cloneCount);
            int bufferSize = 1;
            for (int offset = 0; offset < cloneCount; ++offset) {
                const Entry& source = mProgram.list[range.startIndex + 1 + offset];
                Entry& clone = voice.list[offset];
                clone.mIndex = source.mIndex;
                clone.mId = source.mId;
                clone.mType = source.mType;
                clone.mKind = source.mKind;
                clone.mProcess = source.mProcess;
                clone.mHoist = source.mHoist;
                clone.mInputIds = source.mInputIds;
                clone.op = makeOpWithId(source.mType);
                clone.op->mSamplerate = mSamplerate;
                // Voice operators are constructed independently of the
                // master graph, so give them the same processing-block
                // configuration. Their init() runs after their buffers are
                // allocated and wired below.
                clone.op->mBlockSize = mBlockSize;
                if (const auto* constant = dynamic_cast<const ConstOp*>(source.op.get())) {
                    auto* cloneConstant = dynamic_cast<ConstOp*>(clone.op.get());
                    cloneConstant->mName = constant->mName;
                    cloneConstant->mValue = constant->mValue;
                    if (constant->isVector()) cloneConstant->setValues(constant->values());
                } else if (const auto* control = dynamic_cast<const Control*>(source.op.get())) {
                    auto* cloneControl = dynamic_cast<Control*>(clone.op.get());
                    cloneControl->mName = control->mName;
                    cloneControl->mValue = control->mValue;
                } else if (const auto* value = dynamic_cast<const Value*>(source.op.get())) {
                    auto* cloneValue = dynamic_cast<Value*>(clone.op.get());
                    cloneValue->setInitial(value->initial());
                } else if (const auto* array = dynamic_cast<const ArrayState*>(source.op.get())) {
                    auto* cloneArray = dynamic_cast<ArrayState*>(clone.op.get());
                    cloneArray->setInitial(array->initial());
                }
                clone.mInputs.resize(source.mInputs.size());
                clone.mOutputs = source.mOutputs;
                for (const Buffer& output : clone.mOutputs) bufferSize += output.size();
            }
            voice.mIoBuffer.assign(bufferSize, 0.f);
            int position = 1;
            for (Entry& clone : voice.list) {
                for (Buffer& output : clone.mOutputs) {
                    output.ptr = &voice.mIoBuffer[position];
                    position += output.size();
                }
                if (auto* constant = dynamic_cast<ConstOp*>(clone.op.get()); constant != nullptr) {
                    constant->copyTo(clone.mOutputs[0]);
                }
                if (auto* control = dynamic_cast<Control*>(clone.op.get()); control != nullptr) {
                    clone.mOutputs[0].set(control->mValue);
                }
                if (auto* value = dynamic_cast<Value*>(clone.op.get()); value != nullptr &&
                    (clone.mInputIds.empty() || clone.mInputIds[0] < 0)) {
                    value->initialize(clone.mOutputs[0]);
                }
            }
        }

        // Link cloned inputs after the whole voice range has allocated its
        // buffers, so local wires resolve to the corresponding voice clone.
        for (Voice& voice : range.voices) {
            for (int offset = 0; offset < static_cast<int>(voice.list.size()); ++offset) {
                Entry& clone = voice.list[offset];
                for (int input = 0; input < static_cast<int>(clone.mInputs.size()); ++input) {
                    const int sourceId = input < static_cast<int>(clone.mInputIds.size())
                        ? clone.mInputIds[input] : -1;
                    if (sourceId < 0) {
                        clone.mInputs[input].ptr = &voice.mIoBuffer[0];
                        clone.mInputs[input].connected = false;
                        continue;
                    }
                    const int sourceIndex = sourceId / OpSpacing;
                    const int sourcePort = sourceId % OpSpacing;
                    if (sourceIndex > range.startIndex && sourceIndex < range.endIndex) {
                        clone.mInputs[input] = voice.list[sourceIndex - range.startIndex - 1].mOutputs[sourcePort];
                    } else if (sourceIndex == range.midiBufferId) {
                        clone.mInputs[input] = Buffer(&voice.mMidiValues[sourcePort]);
                    } else {
                        clone.mInputs[input] = mProgram.list[sourceIndex].mOutputs[sourcePort];
                    }
                    clone.mInputs[input].connected = true;
                }
            }

            // The master graph validated the pair; bind this writer to the
            // corresponding voice-local reader state.
            for (int offset = 0; offset < static_cast<int>(voice.list.size()); ++offset) {
                Entry& clone = voice.list[offset];
                auto* writer = dynamic_cast<DelayWrite*>(clone.op.get());
                if (writer == nullptr) continue;
                const int readIndex = clone.mInputIds[DelayWrite::Delay] / OpSpacing;
                if (readIndex <= range.startIndex || readIndex >= range.endIndex) {
                    throw std::runtime_error("internal error linking polyphonic delay");
                }
                auto* reader = dynamic_cast<Delay*>(
                    voice.list[readIndex - range.startIndex - 1].op.get());
                if (reader == nullptr) {
                    throw std::runtime_error("internal error linking polyphonic delay reader");
                }
                writer->link(reader->state());
            }
            for (Entry& clone : voice.list) {
                clone.op->init(clone.mInputs);
                clone.op->configureOutputs(clone.mInputs, clone.mOutputs);
            }
        }
    }
    return true;
}

void Processor::loadFromJSON(std::string jsonString) {
    picojson::value value;
    const std::string parseError = picojson::parse(value, jsonString);
    if (!parseError.empty()) {
        throw std::runtime_error("Invalid program JSON: " + parseError);
    }
    if (!value.is<picojson::object>()) {
        throw std::runtime_error("Invalid program JSON: root must be an object");
    }
    mLoadedJSON = jsonString;

    const picojson::object& root = value.get<picojson::object>();
    const auto programIt = root.find("program");
    if (programIt == root.end() || !programIt->second.is<picojson::array>()) {
        throw std::runtime_error("Invalid program JSON: missing array property 'program'");
    }

    // Events belong to the graph that received them.  Do not let a held or
    // queued event from an old patch affect the newly loaded program.
    clearMidiEvents();

    // Patches that do not specify a block size always use the VM default,
    // rather than inheriting a potentially different host buffer size.
    int blockSize = kDefaultBlockSize;
    const auto blockSizeIt = root.find("blocksize");
    if (blockSizeIt != root.end()) {
        if (!blockSizeIt->second.is<double>()) {
            throw std::runtime_error("Invalid program JSON: property 'blocksize' must be a positive integer");
        }
        const double requestedBlockSize = blockSizeIt->second.get<double>();
        if (!std::isfinite(requestedBlockSize) || requestedBlockSize < 1 ||
            requestedBlockSize > std::numeric_limits<int>::max() ||
            std::floor(requestedBlockSize) != requestedBlockSize) {
            throw std::runtime_error("Invalid program JSON: property 'blocksize' must be a positive integer");
        }
        blockSize = static_cast<int>(requestedBlockSize);
    }

    const picojson::array& program = programIt->second.get<picojson::array>();

    // Construct the new graph separately from the active one.  A failed load
    // must not leave the processor with a half-built program.
    Program previousProgram = std::move(mProgram);
    Compiler previousCompiler = std::move(mCompiler);
    std::vector<PolyRange> previousPolyPrograms = std::move(mPolyPrograms);
    auto previousMidiTargets = std::move(mMidiTargetByOperator);
    std::vector<int> previousIfEndByStart = std::move(mIfEndByStart);
    const unsigned long long previousVoiceAge = mVoiceAge;
    const int previousBlockSize = mBlockSize;
    mBlockSize = blockSize;
    mProgram = Program();
    mProgram.list.reserve(program.size());
    mCompiler = Compiler();

    try {
        // audioVM.py exposes these as implicit sources rather than program
        // entries.  Store their individual output-port IDs in the same lookup
        // table used by regular operator IDs.
        const int midiInId = addOperator("midiIn");
        mProgram.list.back().mId = "midi";
        mCompiler.mIdToIndex.emplace("midi", midiInId);
        mCompiler.mIdToIndex.emplace("midi.gate", midiInId + MidiIn::Gate);
        mCompiler.mIdToIndex.emplace("midi.note", midiInId + MidiIn::Note);
        mCompiler.mIdToIndex.emplace("midi.velocity", midiInId + MidiIn::Velocity);
        mCompiler.mIdToIndex.emplace("midi.onset", midiInId + MidiIn::Onset);
        mCompiler.mIdToIndex.emplace("midi.offset", midiInId + MidiIn::Offset);
        const int transportInId = addOperator("transportIn");
        mCompiler.mIdToIndex.emplace("transport.bpm", transportInId + TransportIn::BPM);
        mCompiler.mIdToIndex.emplace("transport.beatPos", transportInId + TransportIn::BeatPos);
        mCompiler.mIdToIndex.emplace("transport.play", transportInId + TransportIn::Play);
        mCompiler.mIdToIndex.emplace("transport.loopBeats", transportInId + TransportIn::LoopBeats);
        const int timestepInId = addOperator("timestepIn");
        mCompiler.mIdToIndex.emplace("timestep", timestepInId);
        const int samplerateInId = addOperator("samplerateIn");
        mCompiler.mIdToIndex.emplace("samplerate", samplerateInId);

        for (size_t index = 0; index < program.size(); ++index) {
            const picojson::value& node = program[index];
            const std::string context = "Invalid program JSON at program[" + std::to_string(index) + "]: ";
            if (!node.is<picojson::object>()) {
                throw std::runtime_error(context + "operator must be an object");
            }

            const picojson::object& object = node.get<picojson::object>();
            const auto typeIt = object.find("type");
            const auto idIt = object.find("id");
            if (typeIt == object.end() || !typeIt->second.is<std::string>()) {
                throw std::runtime_error(context + "missing string property 'type'");
            }
            if (idIt == object.end() || !idIt->second.is<std::string>()) {
                throw std::runtime_error(context + "missing string property 'id'");
            }

            const std::string& type = typeIt->second.get<std::string>();
            const std::string& id = idIt->second.get<std::string>();
            if (id.empty()) {
                throw std::runtime_error(context + "property 'id' cannot be empty");
            }
            if (mCompiler.mIdToIndex.count(id) != 0) {
                throw std::runtime_error(context + "duplicate operator id '" + id + "'");
            }

            // The Python builder permits positional inputs (a string or array)
            // and named inputs (a dictionary).  Use a prototype to translate
            // dictionary keys into the destination operator's input indices.
            if (mOpCreators.count(type) == 0) {
                throw std::runtime_error(context + "unknown operator type '" + type +
                    "'. Check its spelling or the available operator list.");
            }
            OpPtr prototype = makeOpWithId(type);
            const int numInputPorts = prototype->getNumPorts(Port::In);
            std::vector<int> inputs;
            const auto makeConstant = [&](double number) {
                return addConstant(static_cast<float>(number));
            };
            const auto resolveInputId = [&](const picojson::value& input) {
                if (input.is<picojson::null>()) {
                    return -1;
                }
                if (input.is<double>()) {
                    return makeConstant(input.get<double>());
                }
                if (input.is<std::string>()) {
                    const std::string& inputName = input.get<std::string>();
                    const auto source = mCompiler.mIdToIndex.find(inputName);
                    if (source == mCompiler.mIdToIndex.end()) {
                        throw std::runtime_error(context + "unknown or forward input id '" + inputName + "'");
                    }
                    return source->second;
                }
                throw std::runtime_error(context + "input values must be operator ids or numbers");
            };

            const auto inputIt = object.find("input");
            if (inputIt != object.end()) {
                if (type == "array" || type == "arrayState") {
                    if (!inputIt->second.is<picojson::array>()) {
                        throw std::runtime_error(context + type + " input must be an array of finite numbers");
                    }
                    std::vector<float> values;
                    for (const picojson::value& item : inputIt->second.get<picojson::array>()) {
                        if (!item.is<double>() || !std::isfinite(item.get<double>())) {
                            throw std::runtime_error(context + type + " input must contain only finite numbers");
                        }
                        const float value = static_cast<float>(item.get<double>());
                        if (!std::isfinite(value)) {
                            throw std::runtime_error(context + type + " input values must fit in a float");
                        }
                        values.push_back(value);
                    }
                    if ((type == "array" && values.size() < 2) || values.empty()) {
                        throw std::runtime_error(context + type + " input must contain " +
                            (type == "array" ? "at least two numbers" : "at least one number"));
                    }
                    const int opId = type == "array" ? addConstant(std::move(values)) : addOperator(type);
                    if (type == "arrayState") {
                        auto* array = dynamic_cast<ArrayState*>(mProgram.list.back().op.get());
                        assert(array != nullptr);
                        array->setInitial(std::move(values));
                        mProgram.list.back().mOutputs[0].numSamples =
                            static_cast<int>(array->initial().size());
                    }
                    mProgram.list.back().mId = id;
                    mCompiler.mIdToIndex.emplace(id, opId);
                    continue;
                } else if (type == "const" && inputIt->second.is<double>()) {
                    prototype.reset();
                    const int opId = addConstant(static_cast<float>(inputIt->second.get<double>()));
                    mProgram.list.back().mId = id;
                    mCompiler.mIdToIndex.emplace(id, opId);
                    continue;
                } else if (type == "control" && inputIt->second.is<double>()) {
                    prototype.reset();
                    const ControlRangeStep rangeStep = parseControlRangeStep(object, context);
                    const int opId = addControl(id, static_cast<float>(inputIt->second.get<double>()),
                                                static_cast<float>(rangeStep.rangeMin),
                                                static_cast<float>(rangeStep.rangeMax),
                                                static_cast<float>(rangeStep.step));
                    mProgram.list.back().mId = id;
                    mCompiler.mIdToIndex.emplace(id, opId);
                    continue;
                } else if (type == "value" && inputIt->second.is<double>()) {
                    const double initial = inputIt->second.get<double>();
                    if (!std::isfinite(initial) ||
                        initial < -std::numeric_limits<float>::max() ||
                        initial > std::numeric_limits<float>::max()) {
                        throw std::runtime_error(context + "value input must be a finite float");
                    }
                    prototype.reset();
                    const int opId = addOperator("value");
                    auto* storedValue = dynamic_cast<Value*>(mProgram.list.back().op.get());
                    assert(storedValue != nullptr);
                    storedValue->setInitial(static_cast<float>(initial));
                    mProgram.list.back().mId = id;
                    mCompiler.mIdToIndex.emplace(id, opId);
                    continue;
                } else if (inputIt->second.is<std::string>() || inputIt->second.is<double>()) {
                    inputs.push_back(resolveInputId(inputIt->second));
                } else if (inputIt->second.is<picojson::array>()) {
                    for (const picojson::value& input : inputIt->second.get<picojson::array>()) {
                        inputs.push_back(resolveInputId(input));
                    }
                } else if (inputIt->second.is<picojson::object>()) {
                    inputs.assign(numInputPorts, -1);
                    for (const auto& namedInput : inputIt->second.get<picojson::object>()) {
                        int inputIndex = -1;
                        for (int port = 0; port < numInputPorts; ++port) {
                            if (prototype->getPortName(Port::In, port) == namedInput.first) {
                                inputIndex = port;
                                break;
                            }
                        }
                        if (inputIndex < 0) {
                            throw std::runtime_error(context + "operator '" + type +
                                "' has no input named '" + namedInput.first + "'");
                        }
                        inputs[inputIndex] = resolveInputId(namedInput.second);
                    }
                } else {
                    throw std::runtime_error(context +
                        "property 'input' must be an operator id, array of ids, or object keyed by input name");
                }
            }
            if (type == "array" || type == "arrayState") {
                throw std::runtime_error(context + "array requires an input array of at least two finite numbers");
            }
            if (inputs.size() > static_cast<size_t>(numInputPorts)) {
                throw std::runtime_error(context + "has more inputs than operator '" + type + "' accepts");
            }

            const int opId = addOperator(type, std::move(inputs));
            Entry& entry = mProgram.list.back();
            entry.mId = id;
            if (type == "kitPad") {
                const auto midiIt = object.find("midi");
                const auto padIt = object.find("pad");
                if (midiIt == object.end() || !midiIt->second.is<std::string>() ||
                    padIt == object.end() || !padIt->second.is<std::string>() ||
                    midiIt->second.get<std::string>().empty() || padIt->second.get<std::string>().empty()) {
                    throw std::runtime_error(context + "kitPad requires non-empty string properties 'midi' and 'pad'");
                }
                entry.mKitMidiId = midiIt->second.get<std::string>();
                entry.mKitPadName = padIt->second.get<std::string>();
            }
            if (type == "control") {
                const ControlRangeStep rangeStep = parseControlRangeStep(object, context);
                auto* control = dynamic_cast<Control*>(entry.op.get());
                assert(control != nullptr);
                control->mRangeMin = static_cast<float>(rangeStep.rangeMin);
                control->mRangeMax = static_cast<float>(rangeStep.rangeMax);
                control->mStep = static_cast<float>(rangeStep.step);
            }
            if (type == "midiOut") {
                const auto targetIt = object.find("target");
                if (targetIt == object.end() || !targetIt->second.is<std::string>() ||
                    targetIt->second.get<std::string>().empty()) {
                    throw std::runtime_error(context + "midiOut requires a non-empty string property 'target'");
                }
                entry.mMidiTargetId = targetIt->second.get<std::string>();
            }
            mCompiler.mIdToIndex.emplace(id, opId);
            if (dynamic_cast<MidiBuffer*>(entry.op.get()) != nullptr) {
                mCompiler.mIdToIndex.emplace(id + ".gate", opId + MidiBuffer::Gate);
                mCompiler.mIdToIndex.emplace(id + ".note", opId + MidiBuffer::Note);
                mCompiler.mIdToIndex.emplace(id + ".velocity", opId + MidiBuffer::Velocity);
                mCompiler.mIdToIndex.emplace(id + ".onset", opId + MidiBuffer::Onset);
                mCompiler.mIdToIndex.emplace(id + ".offset", opId + MidiBuffer::Offset);
            }
            if (dynamic_cast<KitPad*>(entry.op.get()) != nullptr) {
                mCompiler.mIdToIndex.emplace(id + ".onset", opId + KitPad::Onset);
                mCompiler.mIdToIndex.emplace(id + ".velocity", opId + KitPad::Velocity);
            }
        }
        compileProgram();
    } catch (...) {
        mProgram = std::move(previousProgram);
        mCompiler = std::move(previousCompiler);
        mPolyPrograms = std::move(previousPolyPrograms);
        mMidiTargetByOperator = std::move(previousMidiTargets);
        mIfEndByStart = std::move(previousIfEndByStart);
        mVoiceAge = previousVoiceAge;
        mBlockSize = previousBlockSize;
        throw;
    }
}
std::string Processor::getOpListAsJSON() {
    picojson::object root;
    root["version"] = picojson::value(1.0);
    picojson::array operators;

    // IDs are normally supplied by JSON.  Operators introduced internally
    // for numeric literals do not have one, so assign stable export-only IDs.
    std::map<int, std::string> sourceIds;
    std::map<std::string, bool> usedIds;
    for (const Entry& entry : mProgram.list) {
        if (entry.mType != "midiIn" &&
            dynamic_cast<const TransportIn*>(entry.op.get()) == nullptr &&
            dynamic_cast<const TimestepIn*>(entry.op.get()) == nullptr &&
            dynamic_cast<const SamplerateIn*>(entry.op.get()) == nullptr && !entry.mId.empty()) {
            usedIds.emplace(entry.mId, true);
        }
    }
    int generatedId = 0;
    for (const Entry& entry : mProgram.list) {
        if (entry.mType == "midiIn") {
            sourceIds.emplace(entry.mIndex + MidiIn::Gate, "midi.gate");
            sourceIds.emplace(entry.mIndex + MidiIn::Note, "midi.note");
            sourceIds.emplace(entry.mIndex + MidiIn::Velocity, "midi.velocity");
            sourceIds.emplace(entry.mIndex + MidiIn::Onset, "midi.onset");
            sourceIds.emplace(entry.mIndex + MidiIn::Offset, "midi.offset");
            continue;
        }
        if (dynamic_cast<const MidiBuffer*>(entry.op.get()) != nullptr) {
            sourceIds.emplace(entry.mIndex + MidiBuffer::Gate, entry.mId + ".gate");
            sourceIds.emplace(entry.mIndex + MidiBuffer::Note, entry.mId + ".note");
            sourceIds.emplace(entry.mIndex + MidiBuffer::Velocity, entry.mId + ".velocity");
            sourceIds.emplace(entry.mIndex + MidiBuffer::Onset, entry.mId + ".onset");
            sourceIds.emplace(entry.mIndex + MidiBuffer::Offset, entry.mId + ".offset");
        }
        if (dynamic_cast<const KitPad*>(entry.op.get()) != nullptr) {
            sourceIds.emplace(entry.mIndex + KitPad::Onset, entry.mId + ".onset");
            sourceIds.emplace(entry.mIndex + KitPad::Velocity, entry.mId + ".velocity");
        }
        if (dynamic_cast<const TransportIn*>(entry.op.get()) != nullptr) {
            sourceIds.emplace(entry.mIndex + TransportIn::BPM, "transport.bpm");
            sourceIds.emplace(entry.mIndex + TransportIn::BeatPos, "transport.beatPos");
            sourceIds.emplace(entry.mIndex + TransportIn::Play, "transport.play");
            sourceIds.emplace(entry.mIndex + TransportIn::LoopBeats, "transport.loopBeats");
            continue;
        }
        if (dynamic_cast<const TimestepIn*>(entry.op.get()) != nullptr) {
            sourceIds.emplace(entry.mIndex, "timestep");
            continue;
        }
        if (dynamic_cast<const SamplerateIn*>(entry.op.get()) != nullptr) {
            sourceIds.emplace(entry.mIndex, "samplerate");
            continue;
        }
        std::string id = entry.mId;
        if (id.empty()) {
            do {
                id = entry.mType + std::to_string(++generatedId);
            } while (usedIds.count(id) != 0);
            usedIds.emplace(id, true);
        }
        sourceIds.emplace(entry.mIndex, id);
    }

    for (const Entry& entry : mProgram.list) {
        // MIDI is represented by audioVM.py as the implicit midi.* sources.
        if (entry.mType == "midiIn" ||
            dynamic_cast<const TransportIn*>(entry.op.get()) != nullptr ||
            dynamic_cast<const TimestepIn*>(entry.op.get()) != nullptr ||
            dynamic_cast<const SamplerateIn*>(entry.op.get()) != nullptr) {
            continue;
        }

        picojson::object node;
        const auto id = sourceIds.find(entry.mIndex);
        assert(id != sourceIds.end());
        node["id"] = picojson::value(id->second);

        if (const auto* constant = dynamic_cast<const ConstOp*>(entry.op.get())) {
            if (constant->isVector()) {
                picojson::array values;
                for (float value : constant->values()) values.emplace_back(static_cast<double>(value));
                node["type"] = picojson::value("array");
                node["input"] = picojson::value(values);
            } else {
                node["type"] = picojson::value(entry.mType);
                node["input"] = picojson::value(static_cast<double>(constant->mValue));
            }
        } else if (const auto* control = dynamic_cast<const Control*>(entry.op.get())) {
            node["type"] = picojson::value(entry.mType);
            node["input"] = picojson::value(static_cast<double>(control->mValue));
            picojson::array range;
            range.emplace_back(static_cast<double>(control->mRangeMin));
            range.emplace_back(static_cast<double>(control->mRangeMax));
            node["range"] = picojson::value(range);
            if (control->mStep != 0.f) {
                node["step"] = picojson::value(static_cast<double>(control->mStep));
            }
        } else if (const auto* value = dynamic_cast<const Value*>(entry.op.get())) {
            node["type"] = picojson::value(entry.mType);
            node["input"] = picojson::value(static_cast<double>(value->initial()));
        } else if (entry.op->getNumPorts(Port::In) > 0) {
            node["type"] = picojson::value(entry.mType);
            picojson::array inputs;
            const int numInputs = entry.op->getNumPorts(Port::In);
            for (int input = 0; input < numInputs; ++input) {
                const int sourceId = input < static_cast<int>(entry.mInputIds.size())
                    ? entry.mInputIds[input] : -1;
                const auto source = sourceIds.find(sourceId);
                inputs.emplace_back(source == sourceIds.end()
                    ? picojson::value()
                    : picojson::value(source->second));
            }
            node["input"] = picojson::value(inputs);
        } else {
            node["type"] = picojson::value(entry.mType);
        }
        if (dynamic_cast<const KitPad*>(entry.op.get()) != nullptr) {
            node["midi"] = picojson::value(entry.mKitMidiId);
            node["pad"] = picojson::value(entry.mKitPadName);
        }
        operators.emplace_back(node);
    }

    root["program"] = picojson::value(operators);
    return picojson::value(root).serialize(true);
}

std::string Processor::getOpDefinitionsJSON() const {
    // mOpCreators is unordered; sort IDs so the exported definitions are
    // stable, making them suitable for UI caching and file comparisons.
    std::vector<std::string> operatorIds;
    operatorIds.reserve(mOpCreators.size());
    for (const auto& creator : mOpCreators) {
        operatorIds.push_back(creator.first);
    }
    std::sort(operatorIds.begin(), operatorIds.end());

    picojson::array operators;
    for (const std::string& operatorId : operatorIds) {
        OpPtr op = makeOpWithId(operatorId);
        picojson::object definition;
        definition["id"] = picojson::value(operatorId);
        definition["description"] = picojson::value(mOpDescriptions.at(operatorId));
        definition["maxChannels"] = picojson::value(
            static_cast<double>(op->maxNumChannels()));

        const auto makePorts = [&](Port::Dir direction) {
            picojson::array ports;
            const int count = op->getNumPorts(direction);
            for (int index = 0; index < count; ++index) {
                picojson::object port;
                //port["index"] = picojson::value(static_cast<double>(index));
                port["name"] = picojson::value(op->getPortName(direction, index));
                // Preserve -1 (automatic/unknown), 0 (control-rate), and 1
                // (audio-rate) instead of reducing the registered metadata to
                // a boolean.
                port["rate"] = picojson::value(
                    static_cast<double>(op->getPortRate(direction, index)));
                ports.emplace_back(port);
            }
            return ports;
        };

        picojson::array inputs = makePorts(Port::In);
        picojson::array outputs = makePorts(Port::Out);
        definition["inputs"] = picojson::value(inputs);
        definition["outputs"] = picojson::value(outputs);
        operators.emplace_back(definition);
    }

    picojson::object root;
    root["operators"] = picojson::value(operators);
    return picojson::value(root).serialize(true);
}

std::string Processor::getGeneratedOperatorCode(const std::string& className) const {
    // This is intentionally a lowering pass, rather than a serialization of
    // Operator calls.  A generated patch has one virtual call at its boundary
    // and uses ordinary float expressions inside its sample loop.
    if (className.empty() ||
        !(std::isalpha(static_cast<unsigned char>(className[0])) || className[0] == '_') ||
        !std::all_of(className.begin() + 1, className.end(), [](unsigned char c) {
            return std::isalnum(c) || c == '_';
        })) {
        throw std::runtime_error("Generated operator class name must be a C++ identifier");
    }

    const auto floatLiteral = [](float value) {
        std::ostringstream result;
        result << std::setprecision(std::numeric_limits<float>::max_digits10) << value;
        std::string text = result.str();
        if (text.find_first_of(".eE") == std::string::npos) text += ".0";
        return text + "f";
    };
    const auto portName = [](const std::string& value, const std::string& fallback) {
        return value.empty() ? fallback : value;
    };
    const auto cppString = [](const std::string& value) {
        std::string escaped;
        escaped.reserve(value.size() + 2);
        for (const char character : value) {
            switch (character) {
            case '\\': escaped += "\\\\"; break;
            case '\"': escaped += "\\\""; break;
            case '\n': escaped += "\\n"; break;
            case '\r': escaped += "\\r"; break;
            case '\t': escaped += "\\t"; break;
            default: escaped += character; break;
            }
        }
        return escaped;
    };
    const auto isBinary = [](const std::string& type) {
        return type == "add" || type == "sub" || type == "mul" || type == "div" ||
               type == "pow" || type == "mod" || type == "min" || type == "max" ||
               type == "equal" || type == "notEqual" ||
               type == "less" || type == "lessEqual" || type == "greater" || type == "greaterEqual";
    };
    const auto isUnary = [](const std::string& type) {
        return type == "exp" || type == "floor" || type == "round" || type == "ceil";
    };
    const auto binaryExpression = [](const std::string& type, const std::string& a,
                                     const std::string& b) {
        if (type == "add") return "(" + a + " + " + b + ")";
        if (type == "sub") return "(" + a + " - " + b + ")";
        if (type == "mul") return "(" + a + " * " + b + ")";
        if (type == "div") return "(" + a + " / " + b + ")";
        if (type == "pow") return "std::pow(" + a + ", " + b + ")";
        if (type == "mod") return "std::fmod(" + a + ", " + b + ")";
        if (type == "min") return "std::min(" + a + ", " + b + ")";
        if (type == "max") return "std::max(" + a + ", " + b + ")";
        if (type == "equal") return "(" + a + " == " + b + " ? 1.f : 0.f)";
        if (type == "notEqual") return "(" + a + " != " + b + " ? 1.f : 0.f)";
        if (type == "less") return "(" + a + " < " + b + " ? 1.f : 0.f)";
        if (type == "lessEqual") return "(" + a + " <= " + b + " ? 1.f : 0.f)";
        if (type == "greater") return "(" + a + " > " + b + " ? 1.f : 0.f)";
        return "(" + a + " >= " + b + " ? 1.f : 0.f)";
    };
    const auto unaryExpression = [](const std::string& type, const std::string& value) {
        if (type == "exp") return "std::exp(" + value + ")";
        if (type == "floor") return "std::floor(" + value + ")";
        if (type == "round") return "std::round(" + value + ")";
        return "std::ceil(" + value + ")";
    };

    std::vector<bool> referenced(mProgram.list.size(), false);
    for (const Entry& entry : mProgram.list) {
        for (const int sourceId : entry.mInputIds) {
            if (sourceId >= 0) referenced[sourceId / OpSpacing] = true;
        }
    }
    const auto isUnusedImplicitSource = [&](int index) {
        const std::string& type = mProgram.list[index].mType;
        return !referenced[index] && (type == "midiIn" || type == "transportIn" || type == "timestepIn" || type == "samplerateIn");
    };

    std::vector<int> audioInputs, controls, audioOutputs, toAudioNodes;
    bool needsOperatorObjects = false;
    std::vector<int> inputPort(mProgram.list.size(), -1);
    std::vector<int> outputPort(mProgram.list.size(), -1);
    for (int index = 0; index < static_cast<int>(mProgram.list.size()); ++index) {
        const Entry& entry = mProgram.list[index];
        if (isUnusedImplicitSource(index)) continue;
        const bool supported = entry.mType == "audioIn" || entry.mType == "audioOut" ||
            entry.mType == "control" || entry.mType == "const" || entry.mType == "toAudio" ||
            isBinary(entry.mType) || isUnary(entry.mType);
        if (!supported) {
            needsOperatorObjects = true;
        }
        if (entry.mType == "audioIn") {
            inputPort[index] = static_cast<int>(audioInputs.size());
            audioInputs.push_back(index);
        } else if (entry.mType == "control") {
            inputPort[index] = static_cast<int>(audioInputs.size() + controls.size());
            controls.push_back(index);
        } else if (entry.mType == "audioOut") {
            outputPort[index] = static_cast<int>(audioOutputs.size());
            audioOutputs.push_back(index);
        } else if (entry.mType == "toAudio") {
            toAudioNodes.push_back(index);
        }
    }
    if (audioOutputs.empty()) throw std::runtime_error("Generated operator needs at least one audioOut node");

    if (needsOperatorObjects) {
        std::ostringstream code;
        code << "// Generated object-operator graph.\n#pragma once\n"
             << "#include \"AudioVM.h\"\n#include <array>\n\n"
             << "class " << className << " final : public AudioVM::Operator {\npublic:\n"
             << "  " << className << "() { objects_.setup(44100.f, " << audioInputs.size()
             << ", " << audioOutputs.size() << ", 32); objects_.loadFromJSON(\""
             << cppString(mLoadedJSON) << "\"); }\n"
             << "  int getNumPorts(AudioVM::Port::Dir dir) override { return dir == AudioVM::Port::In ? "
             << (audioInputs.size() + controls.size()) << " : " << audioOutputs.size() << "; }\n"
             << "  AudioVM::Port::Rate getPortRate(AudioVM::Port::Dir dir, int index) override { return dir == AudioVM::Port::Out || index < "
             << audioInputs.size() << " ? AudioVM::Port::Full : AudioVM::Port::Block; }\n"
             << "  void setControlValue(int index, float value) { objects_.setControlValue(index, value); }\n"
             << "  void midiEvent(char status, char data1, char data2) { objects_.midiEvent(status, data1, data2); }\n"
             << "  void process(AudioVM::Buffer* in, AudioVM::Buffer* out, int N) override {\n";
        code << "    std::array<float*, " << audioInputs.size() << "> inputs{};\n";
        for (size_t index = 0; index < audioInputs.size(); ++index)
            code << "    inputs[" << index << "] = in[" << index << "].data();\n";
        code << "    std::array<float*, " << audioOutputs.size() << "> outputs{};\n";
        for (size_t index = 0; index < audioOutputs.size(); ++index)
            code << "    outputs[" << index << "] = out[" << index << "].data();\n";
        code << "    objects_.process(inputs.data(), outputs.data(), N); }\nprivate:\n  AudioVM::Processor objects_;\n};\n";
        return code.str();
    }

    for (const Entry& entry : mProgram.list) {
        if (entry.mType == "const") {
            const auto* constant = dynamic_cast<const ConstOp*>(entry.op.get());
            if (constant == nullptr || constant->isVector()) {
                throw std::runtime_error("C++ export does not yet support array constants");
            }
        }
    }

    const auto sourceIndex = [&](const Entry& entry, int input) {
        if (input >= static_cast<int>(entry.mInputIds.size()) || entry.mInputIds[input] < 0) {
            throw std::runtime_error("C++ export requires every input to be connected");
        }
        return entry.mInputIds[input] / OpSpacing;
    };
    // Buffer lengths collapse to one at a one-sample block size, so derive
    // rate from port metadata/topology rather than from numSamples alone.
    std::vector<int> fullRate(mProgram.list.size(), -1);
    std::function<bool(int)> isFull = [&](int index) {
        int& cached = fullRate[index];
        if (cached >= 0) return cached != 0;
        const Entry& entry = mProgram.list[index];
        if (entry.mOutputs.empty()) return false;
        const Port::Rate rate = entry.op->getPortRate(Port::Out, 0);
        if (rate == Port::Full) return (cached = 1) != 0;
        if (rate == Port::Block) return (cached = 0) != 0;
        // Keep outputs inherit their first connected input's rate.
        cached = 0;
        if (!entry.mInputIds.empty() && entry.mInputIds[0] >= 0) {
            cached = isFull(entry.mInputIds[0] / OpSpacing) ? 1 : 0;
        }
        return cached != 0;
    };

    // Verify rate-normalized topology before emitting code.  This keeps the
    // generated code simple now and makes future lowering of more operators
    // independent from the VM's Buffer implementation.
    for (int index = 0; index < static_cast<int>(mProgram.list.size()); ++index) {
        const Entry& entry = mProgram.list[index];
        if (isUnusedImplicitSource(index)) continue;
        if (isBinary(entry.mType) || isUnary(entry.mType) || entry.mType == "toAudio" ||
            entry.mType == "audioOut") {
            for (int input = 0; input < static_cast<int>(entry.mInputs.size()); ++input) {
                // The reset port is optional: an unconnected reset has the
                // same default-zero behavior as ControlToAudio::process.
                if (entry.mType == "toAudio" && input == ControlToAudio::Reset) continue;
                const int source = sourceIndex(entry, input);
                if ((isBinary(entry.mType) || isUnary(entry.mType)) && isFull(index) != isFull(source)) {
                    throw std::runtime_error("C++ export found an unnormalized arithmetic rate conversion");
                }
            }
        }
    }

    std::ostringstream code;
    code << "// Generated by AudioVM::Processor::getGeneratedOperatorCode.\n"
         << "#pragma once\n#include \"Operator.h\"\n#include <cmath>\n#include <string>\n\n"
         << "class " << className << " final : public AudioVM::Operator {\npublic:\n";
    code << "  int getNumPorts(AudioVM::Port::Dir dir) override { return dir == AudioVM::Port::In ? "
         << (audioInputs.size() + controls.size()) << " : " << audioOutputs.size() << "; }\n";
    code << "  AudioVM::Port::Rate getPortRate(AudioVM::Port::Dir dir, int index) override {\n"
         << "    if (dir == AudioVM::Port::Out) return AudioVM::Port::Full;\n"
         << "    return index < " << audioInputs.size() << " ? AudioVM::Port::Full : AudioVM::Port::Block;\n"
         << "  }\n";
    code << "  void setControlValue(int, float) {}\n";
    code << "  void midiEvent(char, char, char) {}\n";
    code << "  std::string getPortName(AudioVM::Port::Dir dir, int index) override {\n";
    if (!audioInputs.empty() || !controls.empty()) code << "    static const char* const inputs[] = {";
    bool first = true;
    for (const int index : audioInputs) {
        if (!first) code << ", ";
        code << '\"' << cppString(portName(mProgram.list[index].mId, "audioIn" + std::to_string(index))) << '\"';
        first = false;
    }
    for (const int index : controls) {
        if (!first) code << ", ";
        code << '\"' << cppString(portName(mProgram.list[index].mId, "control" + std::to_string(index))) << '\"';
        first = false;
    }
    if (!audioInputs.empty() || !controls.empty()) code << "};\n";
    code << "    static const char* const outputs[] = {";
    first = true;
    for (const int index : audioOutputs) {
        if (!first) code << ", ";
        code << '\"' << cppString(portName(mProgram.list[index].mId, "audioOut" + std::to_string(index))) << '\"';
        first = false;
    }
    code << "};\n";
    if (audioInputs.empty() && controls.empty()) {
        code << "    return dir == AudioVM::Port::In ? \"\" : outputs[index];\n  }\n";
    } else {
        code << "    return dir == AudioVM::Port::In ? inputs[index] : outputs[index];\n  }\n";
    }
    code << "  void reset() override {\n";
    for (const int index : toAudioNodes)
        code << "    toAudioState" << index << "_ = 0.f; toAudioPrimed" << index << "_ = false;\n";
    code << "  }\n  void process(AudioVM::Buffer* in, AudioVM::Buffer* out, int N) override {\n";

    // Block-rate values are evaluated once.  Full-rate values are named
    // locals inside one loop, so arithmetic stays in registers and adjacent
    // graph operations are easy for the C++ compiler to optimize.
    for (int index = 0; index < static_cast<int>(mProgram.list.size()); ++index) {
        const Entry& entry = mProgram.list[index];
        if (isUnusedImplicitSource(index)) continue;
        if (entry.mType == "audioIn" || entry.mType == "audioOut" || isFull(index) || entry.mType == "toAudio") continue;
        std::string expression;
        if (entry.mType == "control") expression = "in[" + std::to_string(inputPort[index]) + "].value()";
        else if (entry.mType == "const") expression = floatLiteral(static_cast<const ConstOp*>(entry.op.get())->mValue);
        else if (isBinary(entry.mType)) expression = binaryExpression(entry.mType,
            "v" + std::to_string(sourceIndex(entry, 0)), "v" + std::to_string(sourceIndex(entry, 1)));
        else if (isUnary(entry.mType)) expression = unaryExpression(entry.mType, "v" + std::to_string(sourceIndex(entry, 0)));
        code << "    const float v" << index << " = " << expression << ";\n";
    }
    // The first block after a reset starts at the block-rate value instead of
    // ramping up from zero, matching ControlToAudio.
    for (const int index : toAudioNodes) {
        code << "    if (!toAudioPrimed" << index << "_) { toAudioState" << index << "_ = v"
             << sourceIndex(mProgram.list[index], 0) << "; toAudioPrimed" << index << "_ = true; }\n";
    }
    code << "    for (int sample = 0; sample < N; ++sample) {\n";
    for (int index = 0; index < static_cast<int>(mProgram.list.size()); ++index) {
        const Entry& entry = mProgram.list[index];
        if (isUnusedImplicitSource(index)) continue;
        if (!isFull(index)) continue;
        std::string expression;
        if (entry.mType == "audioIn") expression = "in[" + std::to_string(inputPort[index]) + "].data()[sample]";
        else if (entry.mType == "toAudio") {
            const std::string next = "v" + std::to_string(sourceIndex(entry, 0));
            expression = "toAudioState" + std::to_string(index) + "_ + (" + next + " - toAudioState" +
                         std::to_string(index) + "_) * (static_cast<float>(sample + 1) / N)";
        } else if (isBinary(entry.mType)) expression = binaryExpression(entry.mType,
            "v" + std::to_string(sourceIndex(entry, 0)), "v" + std::to_string(sourceIndex(entry, 1)));
        else if (isUnary(entry.mType)) expression = unaryExpression(entry.mType, "v" + std::to_string(sourceIndex(entry, 0)));
        else throw std::runtime_error("C++ export cannot lower full-rate operator '" + entry.mType + "'");
        code << "      const float v" << index << " = " << expression << ";\n";
    }
    for (const int index : audioOutputs) {
        const int source = sourceIndex(mProgram.list[index], 0);
        const std::string value = isFull(source) ? "v" + std::to_string(source)
                                                  : "v" + std::to_string(source);
        code << "      out[" << outputPort[index] << "].data()[sample] = " << value << ";\n";
    }
    code << "    }\n";
    for (const int index : toAudioNodes) {
        code << "    toAudioState" << index << "_ = v" << sourceIndex(mProgram.list[index], 0) << ";\n";
    }
    code << "  }\nprivate:\n";
    for (const int index : toAudioNodes) {
        code << "  float toAudioState" << index << "_ = 0.f;\n";
        code << "  bool toAudioPrimed" << index << "_ = false;\n";
    }
    code << "};\n";
    return code.str();
}

const int kMidiNoteOn = 0x90, kMidiNoteOff = 0x80;

void Processor::resetVoice(Voice& voice) {
    for (Entry& entry : voice.list) {
        entry.op->reset();
    }
    for (float& value : voice.mIoBuffer) {
        value = 0.f;
    }
    for (Entry& entry : voice.list) {
        if (auto* constant = dynamic_cast<ConstOp*>(entry.op.get()); constant != nullptr) {
            constant->copyTo(entry.mOutputs[0]);
        }
        if (auto* control = dynamic_cast<Control*>(entry.op.get()); control != nullptr) {
            entry.mOutputs[0].set(control->mValue);
        }
        if (auto* value = dynamic_cast<Value*>(entry.op.get()); value != nullptr &&
            !entry.mInputs[0].hasData()) {
            value->initialize(entry.mOutputs[0]);
        }
    }
}

void Processor::hoistSourceEntries() {
    const int count = static_cast<int>(mProgram.list.size());
    if (count == 0) return;

    // Sources have no graph-order side effects. Keeping them together lets
    // the processing loop begin at the first executable entry, while the
    // graph representation still owns their buffers and IDs.
    std::vector<int> oldToNew(count);
    std::vector<Entry> ordered;
    ordered.reserve(count);
    const auto append = [&](bool sources) {
        for (int oldIndex = 0; oldIndex < count; ++oldIndex) {
            const bool isSource = !mProgram.list[oldIndex].mProcess && mProgram.list[oldIndex].mHoist;
            if (isSource != sources) continue;
            oldToNew[oldIndex] = static_cast<int>(ordered.size());
            ordered.push_back(std::move(mProgram.list[oldIndex]));
        }
    };
    append(true);
    append(false);

    for (int newIndex = 0; newIndex < count; ++newIndex) {
        Entry& entry = ordered[newIndex];
        entry.mIndex = newIndex * OpSpacing;
        for (int& sourceId : entry.mInputIds) {
            if (sourceId < 0) continue;
            const int oldIndex = sourceId / OpSpacing;
            sourceId = oldToNew[oldIndex] * OpSpacing + sourceId % OpSpacing;
        }
    }
    mProgram.list = std::move(ordered);
}

void Processor::processPolyRange(PolyRange& range, int numSamples) {
    for (Voice& voice : range.voices) {
        if (!voice.active) continue;
        bool killVoice = false;
        for (int offset = 0; offset < static_cast<int>(voice.list.size()); ++offset) {
            Entry& entry = voice.list[offset];
            const int programIndex = entry.mIndex / OpSpacing;
            if (entry.mKind == Entry::Kind::IfStart) {
                auto* ifStart = static_cast<IfStart*>(entry.op.get());
                ifStart->process(entry.mInputs.data(), entry.mOutputs.data(), numSamples);
                if (ifStart->active()) continue;
                const int endIndex = mIfEndByStart[programIndex];
                assert(endIndex > programIndex);
                const int endOffset = endIndex - range.startIndex - 1;
                // A skipped producer must not expose audio from its previous
                // invocation to a later operator outside this range.
                for (int skipped = offset + 1; skipped < endOffset; ++skipped) {
                    if (!voice.list[skipped].mProcess) continue;
                    for (Buffer& output : voice.list[skipped].mOutputs) {
                        std::fill(output.ptr, output.ptr + output.size(), 0.f);
                    }
                }
                offset = endOffset;
                continue;
            }
            if (!entry.mProcess) continue;
            entry.op->process(entry.mInputs.data(), entry.mOutputs.data(), numSamples);
            if (entry.mKind == Entry::Kind::VoiceKill) killVoice |= static_cast<VoiceKill*>(entry.op.get())->kill();
            if (entry.mKind == Entry::Kind::VoicePriority) {
                voice.priority = static_cast<VoicePriority*>(entry.op.get())->priority();
                if (voice.priority <= 0.f) killVoice = true;
            }
        }
        if (killVoice) voice.active = false;
        if (voice.mMidiValues[MidiIn::Gate] == 0.f && voice.releasePhase >= 0.f) {
            const float duration = std::max(1e-9f, range.timeOutSeconds);
            voice.releasePhase = std::min(1.f,
                voice.releasePhase + numSamples / (mSamplerate * duration));
            if (voice.releasePhase >= 1.f) voice.active = false;
        }
    }
}

bool MidiEventFifo::push(MidiEvent event) {
    const size_t write = mWrite.load(std::memory_order_relaxed);
    const size_t next = (write + 1) % Capacity;
    if (next == mRead.load(std::memory_order_acquire)) return false;
    mEvents[write] = event;
    mWrite.store(next, std::memory_order_release);
    return true;
}

bool MidiEventFifo::pop(MidiEvent& event) {
    const size_t read = mRead.load(std::memory_order_relaxed);
    if (read == mWrite.load(std::memory_order_acquire)) return false;
    event = mEvents[read];
    mRead.store((read + 1) % Capacity, std::memory_order_release);
    return true;
}

void MidiEventFifo::clear() {
    const size_t write = mWrite.load(std::memory_order_acquire);
    mRead.store(write, std::memory_order_release);
}

void Processor::clearMidiEvents() {
    for (const int bufferId : mProgram.mMidiBufferIds) {
        static_cast<MidiBuffer*>(mProgram.list[bufferId].op.get())->clearEvents();
    }
}

void Processor::midiEvent(char b0, char b1, char b2) {
    midiEvent("midi", b0, b1, b2);
}

bool Processor::midiEvent(const std::string& bufferId, char b0, char b1, char b2) {
    for (const int index : mProgram.mMidiBufferIds) {
        Entry& entry = mProgram.list[index];
        if (entry.mId != bufferId) continue;
        return static_cast<MidiBuffer*>(entry.op.get())->write({
            static_cast<unsigned char>(b0),
            static_cast<unsigned char>(b1),
            static_cast<unsigned char>(b2),
        });
    }
    return false;
}

bool Processor::setMidiOutput(const std::string& bufferId) {
    for (const int index : mProgram.mMidiBufferIds) {
        if (mProgram.list[index].mId == bufferId) {
            mProgram.mMidiOutputId = index;
            return true;
        }
    }
    return false;
}

bool Processor::readMidiOutput(MidiEvent& event) {
    if (mProgram.mMidiOutputId < 0) return false;
    return static_cast<MidiBuffer*>(mProgram.list[mProgram.mMidiOutputId].op.get())->read(event);
}

void Processor::applyMidiEvent(int midiBufferId, MidiEvent event) {
    Entry &E = mProgram.list[midiBufferId];
    auto &O = E.mOutputs;
    //O[MidiIn::Channel].value() = b0 & 0x0f; // TODO: handle channel
    const int note = event.data1;
    const int velocity = event.data2;
    int msg = event.status & 0xf0;
    if (msg == kMidiNoteOn && velocity == 0) msg = kMidiNoteOff;
    switch (msg) {
        case kMidiNoteOn: {
            O[MidiIn::Gate].set(1.f);
            O[MidiIn::Note].set(note);
            O[MidiIn::Velocity].set(velocity);
            O[MidiIn::Onset].set(1.f);
            for (const auto& binding : mProgram.mKitPadBindings) {
                if (binding.midiBufferId != midiBufferId) continue;
                if (note % 12 == binding.noteClass) {
                    Entry& padEntry = mProgram.list[binding.padIndex];
                    static_cast<KitPad*>(padEntry.op.get())->trigger(static_cast<float>(velocity));
                }
            }
            for (PolyRange& range : mPolyPrograms) {
                if (range.midiBufferId != midiBufferId) continue;
                Voice* selected = nullptr;
                for (Voice& voice : range.voices) {
                    if (!voice.active) {
                        selected = &voice;
                        break;
                    }
                }
                if (selected == nullptr) {
                    selected = &range.voices.front();
                    for (Voice& voice : range.voices) {
                        if (voice.priority < selected->priority ||
                            (voice.priority == selected->priority && voice.age < selected->age)) {
                            selected = &voice;
                        }
                    }
                }
                resetVoice(*selected);
                selected->active = true;
                selected->note = note;
                selected->releasePhase = -1.f;
                selected->priority = 1.f;
                selected->age = ++mVoiceAge;
                selected->mMidiValues[MidiIn::Gate] = 1.f;
                selected->mMidiValues[MidiIn::Note] = static_cast<float>(note);
                selected->mMidiValues[MidiIn::Velocity] = static_cast<float>(velocity);
                selected->mMidiValues[MidiIn::Onset] = 1.f;
            }
            break;
        }
        case kMidiNoteOff: {
            if (static_cast<int>(O[MidiIn::Note].value()) == note) {
                O[MidiIn::Gate].set(0.f);
            }
            O[MidiIn::Offset].set(1.f);
            for (PolyRange& range : mPolyPrograms) {
                if (range.midiBufferId != midiBufferId) continue;
                for (Voice& voice : range.voices) {
                    if (voice.active && voice.note == note) {
                        voice.mMidiValues[MidiIn::Gate] = 0.f;
                        voice.mMidiValues[MidiIn::Offset] = 1.f;
                        if (range.timeOutSeconds >= 0.f) {
                            voice.releasePhase = 0.f;
                        }
                    }
                }
            }
            break;
        }
    };
}

void Processor::consumeMidiEvents() {
    for (const int bufferId : mProgram.mMidiBufferIds) {
        auto* buffer = static_cast<MidiBuffer*>(mProgram.list[bufferId].op.get());
        MidiEvent event;
        while (buffer->consume(event)) {
            applyMidiEvent(bufferId, event);
            buffer->publish(event);
        }
    }
}

void Processor::updateTransportOutputs() {
    if (mProgram.mTransportInId < 0) return;
    auto& outputs = mProgram.list[mProgram.mTransportInId].mOutputs;
    outputs[TransportIn::BPM].set(mTransport.bpm);
    outputs[TransportIn::BeatPos].set(mTransport.beatPos);
    outputs[TransportIn::Play].set(mTransport.playing ? 1.f : 0.f);
    outputs[TransportIn::LoopBeats].set(mTransport.loopBeats);
}

void Processor::updateBlockSources(int numSamples) {
    if (mProgram.mTimestepInId >= 0) {
        mProgram.list[mProgram.mTimestepInId].mOutputs[0].set(
            static_cast<float>(numSamples) / mSamplerate);
    }
    if (mProgram.mSamplerateInId >= 0) {
        mProgram.list[mProgram.mSamplerateInId].mOutputs[0].set(mSamplerate);
    }
}

void Processor::advanceTransport(int numSamples) {
    if (!mTransport.playing || numSamples <= 0) return;
    mTransport.beatPos += numSamples * mTransport.bpm / (60.f * mSamplerate);
    if (mTransport.loopBeats > 0.f && mTransport.beatPos >= mTransport.loopBeats) {
        mTransport.beatPos = std::fmod(mTransport.beatPos, mTransport.loopBeats);
    }
}
    
void Processor::process(float *const* inBufs, float **outBufs, int numSamples) {
    int maxBlockSize = mBlockSize;
    for (int ioPos = 0; ioPos < numSamples;) {
        int blockSize = std::min(maxBlockSize, numSamples - ioPos);

        // Apply all host MIDI received since the preceding audio block on the
        // audio thread.  Multiple note-ons are processed in FIFO order, so a
        // polyphonic range can allocate one voice per event.
        consumeMidiEvents();

        // Transport values are block-rate controls.  Expose the position at
        // the start of this block, then advance after every operator has
        // observed it.
        updateTransportOutputs();
        updateBlockSources(blockSize);

        for (int n = 0; n < (int)mProgram.mAudioInIds.size(); n++) {
            int id = mProgram.mAudioInIds[n];
            Buffer& input = mProgram.list[id/OpSpacing].mOutputs[id%OpSpacing];
            for (int ch = 0; ch < input.numChannels; ch++) {
                float *dst = input.data(ch);
                if (!inBufs || mNumInputChannels == 0) {
                    std::fill_n(dst, blockSize, 0.f);
                    continue;
                }
                const float *src = &inBufs[std::min(ch, mNumInputChannels - 1)][ioPos];
                std::memcpy(dst, src, static_cast<size_t>(blockSize) * sizeof(float));
            }
        }
        
        const auto flushMidiOut = [this](Entry& entry, int target) {
            auto* midiOut = static_cast<MidiOut*>(entry.op.get());
            MidiEvent event;
            while (midiOut->read(event)) applyMidiEvent(target, event);
        };
        for (int n = mProgram.mFirstProcessIndex; n < (int)mProgram.list.size(); n++) {
            const int rangeIndex = mPolyRangeByStart[n];
            if (rangeIndex >= 0) {
                PolyRange& range = mPolyPrograms[rangeIndex];
                processPolyRange(range, blockSize);
                n = range.endIndex;
                continue;
            }
            Entry &E = mProgram.list[n];
            if (E.mKind == Entry::Kind::IfStart) {
                auto* ifStart = static_cast<IfStart*>(E.op.get());
                ifStart->process(E.mInputs.data(), E.mOutputs.data(), blockSize);
                if (ifStart->active()) continue;
                const int endIndex = mIfEndByStart[n];
                assert(endIndex > n);
                // MIDI notes outlive their triggering `when` block. Advance
                // their beat clocks even while the rest of the range is
                // skipped, and mark them ready for the next entry.
                for (int skipped = n + 1; skipped < endIndex; ++skipped) {
                    Entry& skippedEntry = mProgram.list[skipped];
                    const int midiTarget = mMidiTargetByOperator[skipped];
                    if (midiTarget < 0) continue;
                    auto* midiOut = static_cast<MidiOut*>(skippedEntry.op.get());
                    midiOut->skip(skippedEntry.mInputs.data(), blockSize);
                    flushMidiOut(skippedEntry, midiTarget);
                }
                // Keep skipped outputs deterministic rather than leaking the
                // previous block's samples to consumers after the range.
                for (int skipped = n + 1; skipped < endIndex; ++skipped) {
                    if (!mProgram.list[skipped].mProcess) continue;
                    for (Buffer& output : mProgram.list[skipped].mOutputs) {
                        std::fill(output.ptr, output.ptr + output.size(), 0.f);
                    }
                }
                n = endIndex;
                continue;
            }
            if (!E.mProcess) continue;
            E.op->process(E.mInputs.data(), E.mOutputs.data(), blockSize);
            const int midiTarget = mMidiTargetByOperator[n];
            if (midiTarget >= 0) {
                flushMidiOut(E, midiTarget);
            }
        }
        for (int o = 0; o < (int)mProgram.mAudioOutIds.size(); o++) {
            int id = mProgram.mAudioOutIds[o];
            for (int ch = 0; ch < mNumOutputChannels; ch++) {
                const float *src = mProgram.list[id/OpSpacing].mOutputs[id%OpSpacing].dataWrap(ch);
                float *dst = &outBufs[ch][ioPos];
                std::memcpy(dst, src, static_cast<size_t>(blockSize) * sizeof(float));
            }
        }
        // MIDI inputs are control-rate, so an event trigger is observable for
        // this processing block only.  Clear them after all global and
        // polyphonic operators have consumed the values.
        for (const int midiBufferId : mProgram.mMidiBufferIds) {
            auto& midiOutputs = mProgram.list[midiBufferId].mOutputs;
            midiOutputs[MidiIn::Onset].set(0.f);
            midiOutputs[MidiIn::Offset].set(0.f);
        }
        for (PolyRange& range : mPolyPrograms) {
            for (Voice& voice : range.voices) {
                voice.mMidiValues[MidiIn::Onset] = 0.f;
                voice.mMidiValues[MidiIn::Offset] = 0.f;
            }
        }
        for (const auto& binding : mProgram.mKitPadBindings) {
            static_cast<KitPad*>(mProgram.list[binding.padIndex].op.get())->clearTrigger();
        }
        advanceTransport(blockSize);
        ioPos += blockSize;
    }
}

void Processor::processPlanar(float* input, float* output, int numSamples) {
    if (input == nullptr) {
        for (int channel = 0; channel < mNumOutputChannels; ++channel) {
            mOutputPointers[channel] = output + static_cast<size_t>(channel) * numSamples;
        }
        process(nullptr, mOutputPointers.data(), numSamples);
        return;
    }
    for (int channel = 0; channel < mNumInputChannels; ++channel) {
        mInputPointers[channel] = input + static_cast<size_t>(channel) * numSamples;
    }
    for (int channel = 0; channel < mNumOutputChannels; ++channel) {
        mOutputPointers[channel] = output + static_cast<size_t>(channel) * numSamples;
    }
    process(mInputPointers.data(), mOutputPointers.data(), numSamples);
}

void Processor::registerType(const std::string& name, OpCreator creator, std::string description) {
    auto [it, inserted] = mOpCreators.emplace(name, std::move(creator));
    if (!inserted) {
        throw std::runtime_error("Duplicate processor type: " + name);
    }
    mOpDescriptions.emplace(name, std::move(description));
}

OpPtr Processor::makeOpWithId(const std::string& name) const {
    auto it = mOpCreators.find(name);
    if (it == mOpCreators.end()) {
        throw std::runtime_error("Unknown processor type: " + name);
    }
    return it->second();
}

int Processor::getNumControls() {
    return (int)mProgram.mControlIds.size();
}
int Processor::getNumProcessOps() const {
    return static_cast<int>(std::count_if(mProgram.list.begin(), mProgram.list.end(),
        [](const Entry& entry) { return entry.mProcess; }));
}
float Processor::getControlValue(int controlIndex) {
    int opIndex = mProgram.mControlIds[controlIndex];
    Control *C = dynamic_cast<Control*>(mProgram.list[opIndex].op.get());
    return C->mValue;
}
void Processor::setControlValue(int controlIndex, float value) {
    int opIndex = mProgram.mControlIds[controlIndex];
    Control *C = dynamic_cast<Control*>(mProgram.list[opIndex].op.get());
    C->mValue = value;
    mProgram.list[opIndex].mOutputs[0].set(value);
    for (PolyRange& range : mPolyPrograms) {
        if (range.timeOutControlIndex == opIndex) range.timeOutSeconds = value;
        if (opIndex <= range.startIndex || opIndex >= range.endIndex) continue;
        const int voiceIndex = opIndex - range.startIndex - 1;
        for (Voice& voice : range.voices) {
            Control* clone = dynamic_cast<Control*>(voice.list[voiceIndex].op.get());
            assert(clone != nullptr);
            clone->mValue = value;
            voice.list[voiceIndex].mOutputs[0].set(value);
        }
    }
}

#if 0 // test
static inline int testAudioVM() {
    Processor vm;
    std::string opDefJson = vm.getOpDefinitionsJSON();
    printf("%s", opDefJson.c_str());
    const int numChannels = 2, vmBlockSize = 32;
    vm.setup(44100.f, numChannels, numChannels, vmBlockSize);
#if 1
    cStr json = "{\"version\": 1,\"polyphony\":1,\"program\": [{\"type\": \"const\", \"id\": \"const1\", \"input\": 12},{\"type\": \"sub\", \"id\": \"sub1\", \"input\": [\"midi.note\", \"const1\"]},{\"type\": \"oscSin\", \"id\": \"oscSin1\", \"input\": {\"note\": \"sub1\"}},{\"type\": \"oscAnalog\", \"id\": \"oscAnalog1\", \"input\": {\"note\": \"midi.note\"}},{\"type\": \"envADSR\", \"id\": \"envADSR1\", \"input\": {\"gate\": \"midi.gate\", \"a\": 0.01, \"d\": 0.3, \"s\": 0.5, \"r\": 0.2}},{\"type\": \"envADSR\", \"id\": \"envADSR2\", \"input\": {\"gate\": \"midi.gate\", \"a\": 0.05, \"d\": 1.5, \"s\": 0.0, \"r\": 0.3}},{\"type\": \"const\", \"id\": \"const2\", \"input\": 0.5},{\"type\": \"mul\", \"id\": \"mul1\", \"input\": [\"oscSin1\", \"const2\"]},{\"type\": \"add\", \"id\": \"add1\", \"input\": [\"oscAnalog1\", \"mul1\"]},{\"type\": \"mul\", \"id\": \"mul2\", \"input\": [\"add1\", \"envADSR1\"]},{\"type\": \"const\", \"id\": \"const3\", \"input\": 2500.0},{\"type\": \"mul\", \"id\": \"mul3\", \"input\": [\"envADSR2\", \"const3\"]},{\"type\": \"const\", \"id\": \"const4\", \"input\": 400},{\"type\": \"add\", \"id\": \"add2\", \"input\": [\"const4\", \"mul3\"]},{\"type\": \"filterLP\", \"id\": \"filterLP1\", \"input\": {\"input\": \"mul2\", \"frequency\": \"add2\", \"Q\": 0.5}},{\"type\": \"audioOut\", \"id\": \"audioOut1\", \"input\": \"filterLP1\"}]}";
    vm.loadFromJSON(json);
#else
    //int audioIn = proc.addOperator("audioIn");
    const float kFreq0 = 200.f;
    int freqControl = vm.addControl("freq", kFreq0);
    int osc1 = vm.addOperator("oscAnalog", {freqControl});
    
    int audioOut = vm.addOperator("audioOut", {osc1});
    
    vm.compileProgram();
    
    assert(vm.getNumControls() == 1);
    assert(vm.getControlValue(0) == kFreq0);
    //vm.setControlValue(0, 55.f);
#endif
    std::string ops_json = vm.getOpListAsJSON();
    printf("%s", ops_json.c_str());
    
    const int blockSize = 32;
    float tmpBuf[numChannels * blockSize] = {0.f}, *tmpPtrs[numChannels];
    for (int ch = 0; ch < numChannels; ch++) { tmpPtrs[ch] = &tmpBuf[ch * blockSize]; }
    
    vm.midiEvent(kMidiNoteOn, 60, 100);
    vm.process(tmpPtrs, tmpPtrs, blockSize);
    
    return 0;
}
static int didTestAudioVM = testAudioVM();
#endif
