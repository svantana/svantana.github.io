#pragma once

#include <algorithm>
#include <cmath>
#include <memory>
#include <stdexcept>
#include "../Operator.h"
#include "../utils/fastMath.h"

using namespace AudioVM;

struct AudioIn : public FullRateOp {
    static constexpr int MaxChannels = 8;
    int mChannels = 1;
    int getNumPorts(Port::Dir dir) override { return (dir == Port::In) ? 1 : 1; }
    std::string getPortName(Port::Dir dir, int) override {
        return dir == Port::In ? "channels" : "output";
    }
    Port::Rate getPortRate(Port::Dir dir, int) override {
        return dir == Port::In ? Port::Block : Port::Full;
    }
    int maxNumChannels() const override { return MaxChannels; }
    void setNumChannels(float channels) {
        if (!std::isfinite(channels) || channels < 1 || channels > MaxChannels ||
            std::floor(channels) != channels) {
            throw std::runtime_error("audioIn channels must be an integer between 1 and " +
                                     std::to_string(MaxChannels));
        }
        mChannels = static_cast<int>(channels);
    }
    void configureOutputs(const std::vector<Buffer>&, std::vector<Buffer>& out) override {
        out[0].numChannels = mChannels;
    }
    void process(Buffer *i, Buffer *o, int N) override {}
};
struct AudioOut : public FullRateOp {
    int getNumPorts(Port::Dir dir) override { return (dir == Port::In) ? 1 : 0; }
};

// Select one channel using a constant, zero-based index.
struct Channel : public Operator {
    int mIndex = 0;
    int getNumPorts(Port::Dir dir) override { return dir == Port::In ? 2 : 1; }
    std::string getPortName(Port::Dir dir, int index) override {
        return dir == Port::Out ? "output" : index == 0 ? "input" : "index";
    }
    Port::Rate getPortRate(Port::Dir dir, int index) override {
        return dir == Port::In && index == 1 ? Port::Block : Port::Full;
    }
    void init(const std::vector<Buffer>& in) override {
        if (!in[0].hasData() || in[0].numSamples != mBlockSize)
            throw std::runtime_error("channel requires a full-rate input");
        const float index = in[1].valueOrDefault(0.f);
        if (!std::isfinite(index) || index < 0 || index >= in[0].numChannels || std::floor(index) != index)
            throw std::runtime_error("channel index must be an integer within the input channel count");
        mIndex = static_cast<int>(index);
    }
    void process(Buffer* in, Buffer* out, int n) override {
        std::copy_n(in[0].data(mIndex), n, out[0].data());
    }
};

// Join up to eight mono signals, in port order.
struct Channels : public FullRateOp {
    static constexpr int MaxChannels = 8;
    int mChannels = 0;
    int maxNumChannels() const override { return MaxChannels; }
    int getNumPorts(Port::Dir dir) override { return dir == Port::In ? MaxChannels : 1; }
    std::string getPortName(Port::Dir dir, int index) override {
        return dir == Port::Out ? "output" : "channel" + std::to_string(index);
    }
    void init(const std::vector<Buffer>& in) override {
        mChannels = 0;
        bool gap = false;
        for (const Buffer& input : in) {
            if (!input.hasData()) { gap = true; continue; }
            if (gap || input.numChannels != 1 || input.numSamples != mBlockSize)
                throw std::runtime_error("channels requires consecutive mono full-rate inputs");
            ++mChannels;
        }
        if (!mChannels) throw std::runtime_error("channels requires at least one input");
    }
    void configureOutputs(const std::vector<Buffer>&, std::vector<Buffer>& out) override {
        out[0].numChannels = mChannels;
    }
    void process(Buffer* in, Buffer* out, int n) override {
        for (int ch = 0; ch < mChannels; ++ch) std::copy_n(in[ch].data(), n, out[0].data(ch));
    }
};
struct MidiBuffer : public BlockRateOp {
    // Onset and Offset are one-processing-block triggers set by note-on and
    // note-off events.  Keep the established output indices intact so manual
    // programs that address the original MIDI outputs remain compatible.
    enum Type { Gate, Note, Velocity, Onset, Offset, NumTypes };
    int getNumPorts(Port::Dir dir) override { return (dir == Port::Out) ? NumTypes : 0; }
    std::string getPortName(Port::Dir dir, int index) override {
        cStr o[] = {"gate", "note", "velocity", "onset", "offset"};
        return dir == Port::Out ? o[index] : "";
    }
    bool write(MidiEvent event) { return mIncomingEvents.push(event); }
    bool read(MidiEvent& event) { return mProcessedEvents.pop(event); }
    bool consume(MidiEvent& event) { return mIncomingEvents.pop(event); }
    void publish(MidiEvent event) { mProcessedEvents.push(event); }
    void clearEvents() { mIncomingEvents.clear(); mProcessedEvents.clear(); }

private:
    MidiEventFifo mIncomingEvents;
    MidiEventFifo mProcessedEvents;
};
using MidiIn = MidiBuffer;

// Emits a note when it becomes active, then releases it after a beat length.
// The processor forwards events as soon as this operator runs, allowing a
// later synth to react in the same block.
struct MidiOut : public BlockRateOp {
    enum In { Note, Velocity, Length, BPM, NumInputs };
    int getNumPorts(Port::Dir dir) override { return dir == Port::In ? NumInputs : 0; }
    std::string getPortName(Port::Dir dir, int index) override {
        static const cStr inputs[] = {"note", "velocity", "length", "bpm"};
        return dir == Port::In ? inputs[index] : "";
    }
    void process(Buffer* in, Buffer*, int numSamples) override {
        advance(in, numSamples);
        if (mActive) return;
        const int note = std::clamp(static_cast<int>(std::lround(in[Note].value())), 0, 127);
        const int velocity = std::clamp(static_cast<int>(std::lround(in[Velocity].value())), 0, 127);
        mEvents.push({0x90, static_cast<unsigned char>(note), static_cast<unsigned char>(velocity)});
        mNote = note;
        const float length = in[Length].valueOrDefault(-1.f);
        mHasNoteOff = length >= 0.f;
        mBeatsRemaining = length;
        mActive = true;
    }
    // Called for a skipped `when` range. Time still passes for an emitted
    // note, but the next active range is allowed to trigger a new one.
    void skip(Buffer* in, int numSamples) { advance(in, numSamples); mActive = false; }
    bool read(MidiEvent& event) { return mEvents.pop(event); }
    void reset() override {
        mActive = false;
        mNote = 0;
        mHasNoteOff = false;
        mBeatsRemaining = 0.f;
        mEvents.clear();
    }
private:
    void advance(Buffer* in, int numSamples) {
        if (!mHasNoteOff) return;
        if (mBeatsRemaining <= 0.f) {
            mEvents.push({0x80, static_cast<unsigned char>(mNote), 0});
            mHasNoteOff = false;
            return;
        }
        const float bpm = std::max(0.f, in[BPM].valueOrDefault(120.f));
        mBeatsRemaining -= numSamples * bpm / (60.f * mSamplerate);
        if (mBeatsRemaining <= 1e-6f) {
            mEvents.push({0x80, static_cast<unsigned char>(mNote), 0});
            mHasNoteOff = false;
            mBeatsRemaining = 0.f;
        }
    }
    bool mActive = false;
    bool mHasNoteOff = false;
    int mNote = 0;
    float mBeatsRemaining = 0.f;
    MidiEventFifo mEvents;
};

// A named drum pad. The processor routes MIDI events to pads according to
// its runtime drum-map policy; patches only name the sounds they use.
class KitPad : public BlockRateOp {
public:
    enum Out { Onset, Velocity, NumOutputs };
    int getNumPorts(Port::Dir dir) override { return dir == Port::Out ? NumOutputs : 0; }
    std::string getPortName(Port::Dir dir, int index) override {
        static const cStr outputs[] = {"onset", "velocity"};
        return dir == Port::Out ? outputs[index] : "";
    }
    void trigger(float velocity) { mOnset = 1.f; mVelocity = velocity; }
    void clearTrigger() { mOnset = 0.f; }
    void process(Buffer*, Buffer* out, int) override {
        out[Onset].value() = mOnset;
        out[Velocity].value() = mVelocity;
    }
    void reset() override { mOnset = mVelocity = 0.f; }
private:
    float mOnset = 0.f;
    float mVelocity = 0.f;
};
struct TransportIn : public BlockRateOp {
    enum Type { BPM, BeatPos, Play, LoopBeats, NumTypes };
    int getNumPorts(Port::Dir dir) override { return (dir == Port::Out) ? NumTypes : 0; }
    std::string getPortName(Port::Dir dir, int index) override {
        cStr o[] = {"bpm", "beatPos", "play", "loopBeats"};
        return dir == Port::Out ? o[index] : "";
    }
};
// A host-owned block-rate source. Processor updates it immediately before
// each graph pass; it deliberately has no process() implementation.
struct TimestepIn : public BlockRateOp {
    int getNumPorts(Port::Dir dir) override { return dir == Port::Out ? 1 : 0; }
    std::string getPortName(Port::Dir dir, int) override {
        return dir == Port::Out ? "output" : "";
    }
};
struct SamplerateIn : public BlockRateOp {
    int getNumPorts(Port::Dir dir) override { return dir == Port::Out ? 1 : 0; }
    std::string getPortName(Port::Dir dir, int) override {
        return dir == Port::Out ? "output" : "";
    }
};
struct PolyStart : public BlockRateOp {
    enum In { NumVoices, TimeOut, NumInputs };
    int getNumPorts(Port::Dir dir) override { return (dir == Port::In) ? NumInputs : 0; }
    std::string getPortName(Port::Dir dir, int index) override {
        cStr i[] = {"count", "timeOut"};
        return i[index];
    }
};
struct PolyEnd : public BlockRateOp {
    int getNumPorts(Port::Dir dir) override { return 0; }
};

struct VoiceKill : public BlockRateOp {
    int getNumPorts(Port::Dir dir) override { return dir == Port::In ? 2 : 0; }
    std::string getPortName(Port::Dir, int index) override {
        return index == 0 ? "condition" : "timeOut";
    }
    void process(Buffer* in, Buffer*, int n) override {
        if (in[0].value() == 0.f) { mElapsed = 0.0; mKill = false; return; }
        mElapsed += static_cast<double>(n) / mSamplerate;
        // Allow for the rounding of a float duration at an exact sample boundary.
        mKill = mElapsed + 1e-9 >= std::max(0.f, in[1].value());
    }
    void reset() override { mElapsed = 0.0; mKill = false; }
    bool kill() const { return mKill; }
    double mElapsed = 0.0;
    bool mKill = false;
};

struct VoicePriority : public BlockRateOp {
    int getNumPorts(Port::Dir dir) override { return dir == Port::In ? 1 : 0; }
    std::string getPortName(Port::Dir, int) override { return "priority"; }
    void process(Buffer* in, Buffer*, int) override { mPriority = in[0].value(); }
    void reset() override { mPriority = 1.f; }
    float priority() const { return mPriority; }
    float mPriority = 1.f;
};

struct MeanSquare : public Operator {
    int getNumPorts(Port::Dir) override { return 1; }
    std::string getPortName(Port::Dir dir, int) override { return dir == Port::In ? "input" : "output"; }
    Port::Rate getPortRate(Port::Dir dir, int) override { return dir == Port::In ? Port::Full : Port::Block; }
    void process(Buffer* in, Buffer* out, int n) override {
        double sum = 0.0;
        for (int ch = 0; ch < in[0].numChannels; ++ch)
            for (int i = 0; i < n; ++i) { const float x = in[0].data(ch)[i]; sum += x * x; }
        out[0].value() = n > 0 ? static_cast<float>(sum / (n * in[0].numChannels)) : 0.f;
    }
};

// Structural operators that delimit a conditionally processed range.  The
// processor consumes these markers directly; they have no signal outputs.
struct IfStart : public BlockRateOp {
    enum In { Condition, TimeOut, NumInputs };
    int getNumPorts(Port::Dir dir) override { return dir == Port::In ? NumInputs : 0; }
    std::string getPortName(Port::Dir dir, int index) override {
        static const cStr inputs[] = {"condition", "timeOut"};
        return dir == Port::In ? inputs[index] : "";
    }
    void process(Buffer* in, Buffer*, int N) override {
        if (in[Condition].value() != 0.f) {
            mReleasePhase = 0.f;
            mActive = true;
        } else if (mReleasePhase >= 0.f) {
            const float duration = std::max(1e-9f, in[TimeOut].value());
            mReleasePhase = std::min(1.f, mReleasePhase + N / (mSamplerate * duration));
            mActive = mReleasePhase < 1.f;
        } else {
            mActive = false;
        }
    }
    bool active() const { return mActive; }
    void reset() override { mActive = false; mReleasePhase = -1.f; }
private:
    bool mActive = false;
    float mReleasePhase = -1.f;
};
struct IfEnd : public BlockRateOp {
    int getNumPorts(Port::Dir dir) override { return 0; }
};

struct Control : public BlockRateOp {
    Control(std::string name = "control") { mName = name; }
    int getNumPorts(Port::Dir dir) override {
        return (dir == Port::In) ? 0 : 1;
    }
    void process(Buffer *i, Buffer *o, int N) override { o[0].value() = mValue; }
    float mValue;
    // UI metadata from the optional "range"/"step" JSON properties.
    // mStep == 0 means no explicit step was given.
    float mRangeMin = 0.f, mRangeMax = 1.f, mStep = 0.f;
    std::string mName;
};
struct ConstOp : public BlockRateOp {
    ConstOp(std::string name = "const") { mName = name; }
    int getNumPorts(Port::Dir dir) override {
        return (dir == Port::In) ? 0 : 1;
    }
    int getOutputNumSamples(int, int, const std::vector<Buffer>&) override {
        return mValues.empty() ? 1 : static_cast<int>(mValues.size());
    }
    void setValues(std::vector<float> values) { mValues = std::move(values); }
    bool isVector() const { return !mValues.empty(); }
    const std::vector<float>& values() const { return mValues; }
    void copyTo(Buffer& output) const {
        if (isVector()) {
            assert(output.numSamples == static_cast<int>(mValues.size()));
            std::copy(mValues.begin(), mValues.end(), output.data());
        } else {
            output.value() = mValue;
        }
    }
    float mValue = 0.f;
    std::string mName;
private:
    std::vector<float> mValues;
};

// A scalar register. With no input its graph-owned output buffer is
// initialized once and otherwise retains its value between blocks. With an
// input it copies that input into a new scalar snapshot.
class Value : public BlockRateOp {
public:
    int getNumPorts(Port::Dir) override { return 1; }
    std::string getPortName(Port::Dir dir, int) override {
        return dir == Port::In ? "value" : "output";
    }
    void setInitial(float initial) { mInitial = initial; }
    float initial() const { return mInitial; }
    void initialize(Buffer& output) const { output.value() = mInitial; }
    void process(Buffer* in, Buffer* out, int) override {
        if (in[0].hasData()) out[0].value() = in[0].value();
    }
private:
    float mInitial = 0.f;
};

// A fixed-size block-rate array.  Unlike a lookup-table ConstOp, this is
// mutable storage: it is reset to its initial contents once per processing
// block, then ArrayWrite can update individual elements in program order.
class ArrayState : public Operator {
public:
    int getNumPorts(Port::Dir dir) override { return dir == Port::Out ? 1 : 0; }
    std::string getPortName(Port::Dir dir, int) override {
        return dir == Port::Out ? "array" : "";
    }
    Port::Rate getPortRate(Port::Dir, int) override { return Port::Keep; }
    int getOutputNumSamples(int, int, const std::vector<Buffer>&) override {
        return static_cast<int>(mInitial.size());
    }
    void setInitial(std::vector<float> initial) { mInitial = std::move(initial); }
    const std::vector<float>& initial() const { return mInitial; }
    void process(Buffer*, Buffer* out, int) override {
        assert(out[0].numSamples == static_cast<int>(mInitial.size()));
        std::copy(mInitial.begin(), mInitial.end(), out[0].data());
    }
private:
    std::vector<float> mInitial{0.f};
};

class ArrayRead : public BlockRateOp {
public:
    enum In { Array, Index, NumInputs };
    int getNumPorts(Port::Dir dir) override { return dir == Port::In ? NumInputs : 1; }
    std::string getPortName(Port::Dir dir, int index) override {
        static const cStr inputs[] = {"array", "index"};
        return dir == Port::In ? inputs[index] : "value";
    }
    void process(Buffer* in, Buffer* out, int) override {
        const int size = in[Array].numSamples;
        const int index = std::clamp(static_cast<int>(std::floor(in[Index].value())), 0, size - 1);
        out[0].value() = in[Array].data()[index];
    }
};

class ArrayWrite : public BlockRateOp {
public:
    enum In { Array, Index, Value, NumInputs };
    int getNumPorts(Port::Dir dir) override { return dir == Port::In ? NumInputs : 0; }
    std::string getPortName(Port::Dir dir, int index) override {
        static const cStr inputs[] = {"array", "index", "value"};
        return dir == Port::In ? inputs[index] : "";
    }
    void process(Buffer* in, Buffer*, int) override {
        const int size = in[Array].numSamples;
        const int index = std::clamp(static_cast<int>(std::floor(in[Index].value())), 0, size - 1);
        in[Array].data()[index] = in[Value].value();
    }
};

struct ValueWrite : public BlockRateOp {
public:
    enum In { Target, Input, NumInputs };
    int getNumPorts(Port::Dir dir) override { return dir == Port::In ? NumInputs : 0; }
    std::string getPortName(Port::Dir dir, int index) override {
        static const cStr inputs[] = {"target", "input"};
        return dir == Port::In ? inputs[index] : "";
    }
    void process(Buffer* in, Buffer*, int) override {
        in[Target].value() = in[Input].value();
    }
};

// Linearly interpolates a table at zero-based floating-point indices. The
// first and last table segments extend beyond the table endpoints.
class InterpOp : public Operator {
public:
    enum In { Array, Index, NumInputs };
    int getNumPorts(Port::Dir dir) override { return dir == Port::In ? NumInputs : 1; }
    std::string getPortName(Port::Dir dir, int index) override {
        static const cStr inputs[] = {"array", "index"};
        return dir == Port::In ? inputs[index] : "output";
    }
    int getOutputNumSamples(int, int, const std::vector<Buffer>& inputs) override {
        return inputs.size() > Index ? inputs[Index].numSamples : 1;
    }
    void process(Buffer* in, Buffer* out, int N) override {
        const int tableSize = in[Array].numSamples;
        const float* table = in[Array].data();
        const float* indices = in[Index].data();
        float* dst = out[0].data();
        const int count = std::min(N, out[0].numSamples);
        if (tableSize < 2) {
            for (int n = 0; n < count; ++n) dst[n] = table[0];
            return;
        }
        for (int n = 0; n < count; ++n) {
            const float index = indices[in[Index].numSamples == 1 ? 0 : n];
            if (std::isnan(index)) {
                dst[n] = index;
                continue;
            }
            int lower = 0;
            if (index >= static_cast<float>(tableSize - 1)) lower = tableSize - 2;
            else if (index >= 0.f) lower = static_cast<int>(std::floor(index));
            const float fraction = index - static_cast<float>(lower);
            dst[n] = table[lower] + fraction * (table[lower + 1] - table[lower]);
        }
    }
};

// needed for feedback and sums
struct BufferOperator : public FullRateOp {
    int getNumPorts(Port::Dir dir) override { return 1; }
    int maxNumChannels() const override { return 2; }
    std::string getPortName(Port::Dir dir, int) override { return dir == Port::In ? "channels" : "output"; }
    Port::Rate getPortRate(Port::Dir dir, int) override { return dir == Port::In ? Port::Block : Port::Full; }
    void configureOutputs(const std::vector<Buffer>& inputs, std::vector<Buffer>& outputs) override {
        const float channels = inputs[0].valueOrDefault(1.f);
        if (!std::isfinite(channels) || (channels != 1.f && channels != 2.f))
            throw std::runtime_error("buffer channels must be 1 or 2");
        outputs[0].numChannels = static_cast<int>(channels);
    }
    void process(Buffer *i, Buffer *o, int N) override {
        for (int ch = 0; ch < o[0].numChannels; ++ch) {
            float* dst = o[0].data(ch);
            for (int n = 0; n < N; ++n) {
                dst[n] = 0.f;
            }
        }
    }
};

class ControlToAudio : public Operator {
public:
    enum In { Input, Reset, NumInputs };
    int getNumPorts(Port::Dir dir) override { return dir == Port::In ? NumInputs : 1; }
    std::string getPortName(Port::Dir dir, int index) override {
        static const cStr inputs[] = {"input", "reset"};
        return dir == Port::In ? inputs[index] : "output";
    }
    Port::Rate getPortRate(Port::Dir dir, int index) override { return (dir==Port::In) ? Port::Block : Port::Full; }
    void process(Buffer *i, Buffer *o, int N) override {
        float next = i[Input].value();
        // A reset must not ramp up from zero: voice resets happen at note
        // onsets, where a from-zero ramp turns every block-rate constant in
        // the voice into a one-block transient.
        float prev = (i[Reset].valueOrDefault(0.f)>0.5f || !primed) ? next : state;
        primed = true;

        float d = (next-prev) / N;
        float *dst = o[0].data();
        for (int n = 0; n < N; n++) {
            dst[n] = prev + d * (n + 1);
        }
        state = prev + d * N;
    }
    void reset() override { state = 0.f; primed = false; }
private:
    float state = 0.f;
    bool primed = false;
};

// math ops
struct UnaryOp : public Operator {
    std::string getPortName(Port::Dir dir, int index) override {
        return dir == Port::In ? "input" : "output";
    }
    int getNumPorts(Port::Dir dir) override { return 1; }
};
struct BinaryOp : public Operator {
    int getNumPorts(Port::Dir dir) override { return (dir == Port::In) ? 2 : 1; }
};

struct Add { static float apply(float a, float b) { return a + b; } };
struct Sub { static float apply(float a, float b) { return a - b; } };
struct Mul { static float apply(float a, float b) { return a * b; } };
struct Div { static float apply(float a, float b) { return a / b; } };
struct Pow { static float apply(float a, float b) { return powf(a, b); } };
struct Mod { static float apply(float a, float b) { return fmodf(a, b); } };
struct Min { static float apply(float a, float b) { return std::min(a, b); } };
struct Max { static float apply(float a, float b) { return std::max(a, b); } };
struct Equal { static float apply(float a, float b) { return a == b ? 1.f : 0.f; } };
struct NotEqual { static float apply(float a, float b) { return a != b ? 1.f : 0.f; } };
struct Less { static float apply(float a, float b) { return a < b ? 1.f : 0.f; } };
struct LessEqual { static float apply(float a, float b) { return a <= b ? 1.f : 0.f; } };
struct Greater { static float apply(float a, float b) { return a > b ? 1.f : 0.f; } };
struct GreaterEqual { static float apply(float a, float b) { return a >= b ? 1.f : 0.f; } };

struct Exp { static float apply(float value) { return expf(value); } };
struct Floor { static float apply(float value) { return floorf(value); } };
struct Round { static float apply(float value) { return roundf(value); } };
struct Ceil { static float apply(float value) { return ceilf(value); } };
struct UnitSin { static float apply(float value) { return Fast::unitSin(value); } };

// Mutates an existing BufferOperator output. It has no output of its own: the
// first input is the mutable target and the second is the incoming value.
class InplaceOp : public BinaryOp {
public:
    int getNumPorts(Port::Dir dir) override { return (dir == Port::In) ? 2 : 0; }
    void init(const std::vector<Buffer>& inputs) override {
        if (inputs[1].numChannels != 1 && inputs[1].numChannels != inputs[0].numChannels)
            throw std::runtime_error("in-place input must be mono or match the target channel count");
    }
};

template <class Operation>
class InplaceBinaryOp : public InplaceOp {
public:
    void process(Buffer *i, Buffer *o, int N) override {
        assert(i[0].numSamples == i[1].numSamples);
        const int channels = std::max(i[0].numChannels, i[1].numChannels);
        for (int ch = 0; ch < channels; ++ch) {
            float* dst = i[0].dataWrap(ch);
            const float* src = i[1].dataWrap(ch);
            for (int n = 0; n < N; ++n) {
                dst[n] = Operation::apply(dst[n], src[n]);
            }
        }
    }
};

template <class Operation>
class MathBinary : public BinaryOp {
public:
    int maxNumChannels() const override { return 8; }
    void configureOutputs(const std::vector<Buffer>& inputs, std::vector<Buffer>& outputs) override {
        const int a = inputs[0].numChannels, b = inputs[1].numChannels;
        if (a != b && a != 1 && b != 1)
            throw std::runtime_error("binary inputs must have matching channel counts or be mono");
        outputs[0].numChannels = std::max(a, b);
    }
protected:
    void process(Buffer *i, Buffer *o, int N) override {
        const int channels = std::max(i[0].numChannels, i[1].numChannels);
        assert(i[0].numSamples == i[1].numSamples);
        assert(i[0].numSamples == o[0].numSamples);
        const int numSamples = std::min(N, i[0].numSamples);
        for (int ch = 0; ch < channels; ++ch) {
            const float *a = i[0].dataWrap(ch);
            const float *b = i[1].dataWrap(ch);
            float *dst = o[0].dataWrap(ch);
            for (int n = 0; n < numSamples; ++n) {
                dst[n] = Operation::apply(a[n], b[n]);
            }
        }
    }
};

template <class Operation>
class MathUnary : public UnaryOp {
protected:
    void process(Buffer *i, Buffer *o, int N) override {
        assert(i[0].numSamples == o[0].numSamples);
        const int channels = std::max(i[0].numChannels, o[0].numChannels);
        const int numSamples = std::min(N, i[0].numSamples);
        for (int ch = 0; ch < channels; ++ch) {
            const float *src = i[0].dataWrap(ch);
            float *dst = o[0].dataWrap(ch);
            for (int n = 0; n < numSamples; ++n) {
                dst[n] = Operation::apply(src[n]);
            }
        }
    }
};

