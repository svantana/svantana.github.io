#pragma once

#include "../Operator.h"
#include "../utils/InterpTab.h"

#include <algorithm>
#include <cmath>

using namespace AudioVM;

static inline float lerp(float a, float b, float p) {
    return a + (b-a)*p;
}

class FilterDelay { // canonical use: read > process > write
public:
    static const int MaxBlockSize = 64;
    void setup(int size, bool roundUp = true);
    void reset();
    int getLength() const { return (int)mBuf.size() - Pad; }
    
    static const int PosBits = 16;
    using PosType = long long;
    static constexpr PosType PosOne = PosType(1) << PosBits;
    
    struct Reader {
        Reader() { reset(); }
        void reset() { pos=-PosOne; speed=PosOne; s1 = b0 = b1 = 0; ai = 1; }
        PosType pos, speed;
        float s1, ai, b0, b1;
    } mReader; // default reader
    
    float getLag(Reader &R);
    void setLag(Reader &R, float lag) const;

    // Fixed-speed reading through the shared interpolator, bypassing the
    // lag/speed servo and spectral filter used by read().
    inline float readRawSample(Reader &R) const { return interpolate(R, getLength()); }
    void readRaw(float *dst, int N, Reader &R) const {
        const int bufSize = getLength();
        for (int i = 0; i < N; i++) dst[i] = interpolate(R, bufSize);
    }
    inline float sampleAtLag(int lag) const {
        const int len = getLength();
        if (len == 0) return 0.f;
        int idx = (mWritePos - lag % len) % len;
        if (idx < 0) idx += len;
        return mBuf[idx];
    }
    
    struct FilterDesign {
        FilterDesign(float lo=1, float hi=0, float freq=.5f) { ampLo=lo; ampHi=hi; frequency=freq; }
        float ampLo, ampHi, frequency;
    };
    
    // canonical interface: read -> do stuff -> write
    void read(float *dst, int N, float nextLag, FilterDesign filter = FilterDesign(), Reader *reader = nullptr, bool preWrite=false);
    void write(const float *data, int N);
    
    // block convenience functions
    void delayBlock(const float *inBuf, float *outBuf, int N, float lag, FilterDesign filter = FilterDesign());
    void delayBlockIP(float *ioBuf, int N, float lag, FilterDesign filter = FilterDesign());
    void allpassBlock(const float *inBuf, float *outBuf, int N, float lag, FilterDesign filter = FilterDesign(), float apCoef = -.618f);
    void combBlock(const float *inBuf, float *outBuf, int N, float lag, FilterDesign filter = FilterDesign(), float feedback = .5f);
    void diffuseBlock(float *io0, float *io1, int N, float lag, FilterDesign filter = FilterDesign(), float mix = 1);
    void diffuseBlock(float **ioBufs, int N, float lag, FilterDesign filter = FilterDesign(), float mix = 1) {
        diffuseBlock(ioBufs[0], ioBufs[1], N, lag, filter, mix);
    }

private:
    static PosType samplesToPos(float samples) {
        return (PosType)floorf(samples * (float)PosOne + .5f);
    }
    inline float interpolate(Reader &R, int bufSize) const {
        const PosType kSubSize = PosType(bufSize) << PosBits;
        constexpr PosType kTabMask = (1<<InterpTab::Bits)-1;
        float read = InterpTab::lookup(&mBuf[R.pos>>PosBits], (R.pos>>(PosBits-InterpTab::Bits)) & kTabMask);
        R.pos += R.speed;
        R.pos -= kSubSize * (R.pos>=kSubSize);
        return read;
    }
    inline float readSample(Reader &R, const Reader &S, int bufSize) const {
        float read = interpolate(R, bufSize);
        R.s1 += R.ai * (read - R.s1);
        float output = R.b0 * read + R.b1 * R.s1;
        R.speed += S.speed;
        R.ai += S.ai;
        R.b0 += S.b0;
        R.b1 += S.b1;
        return output;
    }
    __attribute__((always_inline)) Reader getReader(Reader &R, FilterDesign filter, float lagTarget, int numSamples, bool didPreWrite, int guardSamples = -1) {
        int bufSize = getLength();
        if (guardSamples < 0) guardSamples = numSamples;
        if (lagTarget > bufSize-guardSamples) {
            DEBUGCHECK(0);
            lagTarget = bufSize-guardSamples;
        }
        float currLag = getLag(R) - didPreWrite * numSamples;
        if (currLag >= mNumWritten-2) {
            setLag(R, lagTarget);
        }
        if (R.pos<0) {
            R.pos = samplesToPos(mWritePos - lagTarget + bufSize * (lagTarget > mWritePos));
        }
        float deltaLag = lagTarget - currLag; // dLag = N*(1-s0) + N*N/2*d = N*(1-s0-d*N/2) --> d = -dLag*2/N-s0+2
        float endSpeed = std::clamp(1 - 1e-3f * deltaLag, .5f, 2.f); //-deltaLag*2/numSamples - R->speed+2; //
        float speedStep = (endSpeed - (float)R.speed / (float)PosOne) / (1.5f * numSamples);
        speedStep /= (1 + 1e3f * fabsf(speedStep));
        
        const float fIn = 2 * filter.frequency;
        const float fMix = std::min(1.f, 10 * fabsf(filter.ampHi - filter.ampLo) / (filter.ampHi + filter.ampLo));
        const float f = std::clamp(1.f + fMix * (fIn - 1), 1e-5f, 1.f);
        const float pMax = -0.602f;
        Reader T, S;
        T.ai = f*(2-f) * (1-pMax);
        T.b0 = lerp(filter.ampHi, std::max(0.f, filter.ampHi-filter.ampLo) - (1+pMax), f*f);
        T.b1 = filter.ampLo - T.b0;
        assert(fabsf(1-T.ai)<1);
        
        float step = 1.f/numSamples;
        S.ai = step * (T.ai - R.ai);
        S.b0 = step * (T.b0 - R.b0);
        S.b1 = step * (T.b1 - R.b1);
        S.speed = samplesToPos(speedStep);

        const PosType lenPos = PosType(bufSize) << PosBits;
        R.pos -= lenPos * (R.pos >= lenPos);
        
        return S;
    }
    static const int Pad = 4, TabLag = 1;
    std::vector<float> mBuf;
    int mWritePos = 0, mNumWritten = 0;
    float mAllpassCoef=0, mDiffuseMix=0;
};

void FilterDelay::setup(int size, bool roundUp) {
    if (roundUp) {
        size = ((size+31)/32)*32;
    }
    mBuf.resize(size + Pad, 0.f);
    mWritePos = 0;
}
void FilterDelay::reset() {
    memset(mBuf.data(), 0, mBuf.size() * sizeof(mBuf[0]));
    mWritePos = mNumWritten = 0;
    mAllpassCoef = mDiffuseMix = 0;
    mReader.reset();
}

static inline float negLogAmpToA1(float x) {
    const float kFlatA1 = -.13f;
    return x * (1 + x * x)/(.24f + x * (1.36f + x * x)) * (1-kFlatA1) + kFlatA1;
}
static inline float fastNegExp(float x) {
    float t = x * (1 + x * (.5f + .1666f * x * x));
    return 1 / (1 + t);
}

float FilterDelay::getLag(Reader &R) {
    // Both heads live in [0, getLength()); wrapping by the padded buffer size
    // would report the lag Pad samples too long once per ring revolution.
    const PosType lenPos = PosType(getLength()) << PosBits;
    const PosType writePos = PosType(mWritePos) << PosBits;
    return (float)(writePos - R.pos + lenPos * (writePos < R.pos)) / (float)PosOne - TabLag;
}
void FilterDelay::setLag(Reader &R, float lag) const {
    const float target = lag + TabLag;
    R.pos = samplesToPos(mWritePos - target + getLength() * (mWritePos < target));
}

void FilterDelay::read(float *outBuf, int numSamples, float lagTarget, FilterDesign filter, Reader *reader, bool preWrite) {
    Reader &stateR = (reader) ? *reader : mReader;
    Reader R = stateR;
    Reader stepR = getReader(R, filter, lagTarget, numSamples, preWrite);
    DEBUGCHECK(R.pos >= 0, "ModDelay reading before buffer!");
    int bufSize = getLength();
    for (int i=0; i<numSamples; i++) {
        outBuf[i] = readSample(R, stepR, bufSize);
    }
    stateR = R; // work on copy to enable optimizations
}
static inline void copy(const float *src, float *dst, size_t N) {
#if 0
    memcpy(dst, src, sizeof(float)*N);
#else
    for (int n = 0; n < N; n++) { dst[n] = src[n]; } // memcpy is slow on some platforms
#endif
}
void FilterDelay::write(const float *src, int N) {
    const int ringSize = getLength();
    for (int ioPos=0; ioPos<N;) {
        DEBUGCHECK(mWritePos <= ringSize);
        mWritePos *= (mWritePos < ringSize);
        int bufRem = ringSize - mWritePos;
        int ioRem = N-ioPos;
        int numProc = std::min(ioRem, bufRem);
        copy(src+ioPos, &mBuf[mWritePos], numProc);
        if (mWritePos < Pad) {
            copy(&mBuf[mWritePos], &mBuf[mWritePos+ringSize], std::min(numProc, Pad-mWritePos));
        }
        ioPos    += numProc;
        mWritePos += numProc;
    }
    mNumWritten = std::min(mNumWritten + N, ringSize);
}

void FilterDelay::delayBlock(const float *inBuf, float *outBuf, int N, float trgLag, FilterDesign filter) {
    const int L = getLength();
    if (trgLag+N >= L) {
        DEBUGCHECK(0);
        return;
    }
    write(inBuf, N);
    read(outBuf, N, std::max(2.f, trgLag)+N, filter);
}
void FilterDelay::delayBlockIP(float *ioBuf, int N, float trgLag, FilterDesign filter) {
    delayBlock(ioBuf, ioBuf, N, trgLag, filter);
}

void FilterDelay::allpassBlock(const float *inBuf, float *outBuf, int N, float trgLag, FilterDesign filter, float nextApCoef) {
    const int L = getLength();
    if (L == 0 || trgLag < 4 || trgLag > L - 2) {
        DEBUGCHECK(0, "FilterDelay::allpassBlock lag out of range!\n");
        return;
    }
    if (N <= 0) return;
    mWritePos *= (mWritePos < L);

    Reader R = mReader;
    Reader stepR = getReader(R, filter, trgLag, N, false, 2);
    float apCoef = mAllpassCoef;
    float coefStep = 0.f;
    if (fabsf(apCoef - nextApCoef) > 1e-5f) {
        coefStep = (nextApCoef - apCoef) / std::max(N, 1024);
    }
    int w = mWritePos;
    for (int n = 0; n < N;) {
        int chunk = std::min(N - n, L - w);
        int mirror = std::min(chunk, std::max(0, Pad - w));
        for (int i = 0; i < mirror; i++, n++, w++) {
            float delayed = readSample(R, stepR, L);
            float fb = inBuf[n] + apCoef * delayed;
            outBuf[n] = delayed - apCoef * fb;
            mBuf[w] = fb;
            mBuf[L + w] = fb;
            apCoef += coefStep;
        }
        float *dst = mBuf.data() + w;
        for (int i = mirror; i < chunk; i++, n++, w++) {
            float delayed = readSample(R, stepR, L);
            float fb = inBuf[n] + apCoef * delayed;
            outBuf[n] = delayed - apCoef * fb;
            *dst++ = fb;
            apCoef += coefStep;
        }
        if (w == L) w = 0;
    }
    mWritePos = w;
    mNumWritten = std::min(mNumWritten + N, L);
    mReader = R;
    mAllpassCoef = apCoef;
}
void FilterDelay::combBlock(const float *inBuf, float *outBuf, int N, float trgLag, FilterDesign filter, float feedback) {
    const int L = getLength();
    if (L == 0 || trgLag < 4 || trgLag > L - 2) {
        DEBUGCHECK(0, "FilterDelay::combBlock lag out of range!\n");
        return;
    }
    if (N <= 0) return;
    mWritePos *= (mWritePos < L);

    Reader R = mReader;
    Reader stepR = getReader(R, filter, trgLag, N, false, 2);
    int w = mWritePos;
    for (int n = 0; n < N;) {
        int chunk = std::min(N - n, L - w);
        int mirror = std::min(chunk, std::max(0, Pad - w));
        for (int i = 0; i < mirror; i++, n++, w++) {
            float y = inBuf[n] + feedback * readSample(R, stepR, L);
            outBuf[n] = y;
            mBuf[w] = y;
            mBuf[L + w] = y;
        }
        float *dst = mBuf.data() + w;
        for (int i = mirror; i < chunk; i++, n++, w++) {
            float y = inBuf[n] + feedback * readSample(R, stepR, L);
            outBuf[n] = y;
            *dst++ = y;
        }
        if (w == L) w = 0;
    }
    mWritePos = w;
    mNumWritten = std::min(mNumWritten + N, L);
    mReader = R;
}
void FilterDelay::diffuseBlock(float *io0, float *io1, int N, float trgLag, FilterDesign filter, float mixTrg) {
    const int L = getLength();
    if (L==0 || trgLag > L-N || trgLag < 2) {
        DEBUGCHECK(0);
        return;
    }
    DEBUGCHECK(N <= MaxBlockSize);
    write(io0, N);
    
    float readBuf[MaxBlockSize];
    read(readBuf, N, trgLag, filter, nullptr, true);
    const float kRootOfHalf = 0.7071067812f;
    if (mixTrg == 1 && mDiffuseMix == 1) {
        for (int i = 0; i < N; i++) {
            float lag = readBuf[i], in1 = io1[i];
            io0[i] = kRootOfHalf * (in1 + lag);
            io1[i] = kRootOfHalf * (in1 - lag);
        }
    } else {
        float mix = mDiffuseMix, mixStep = (mixTrg - mix) / N;
        for (int i = 0; i < N; i++) {
            float lag = readBuf[i], in1 = io1[i];
            io0[i] += mix * (kRootOfHalf * (in1 + lag) - io0[i]);
            io1[i] += mix * (kRootOfHalf * (in1 - lag) - io1[i]);
            mix += mixStep;
        }
        mDiffuseMix = mix;
    }
}


// Delay is a normal delay when its Input port is connected.  With Input
// disconnected, it exposes the line for an explicit DelayWrite later in the
// program, making feedback explicit without introducing a graph cycle.

class Delay : public Operator {
public:
    enum In { Input, TimeSeconds, SplitFreq, GainLo, GainHi, DampLo, DampHi, MaxSeconds, NumInputs };
    enum Out { Output, NumOutputs };

    Delay() : mState(std::make_shared<FilterDelay>()) {}

    int getNumPorts(Port::Dir dir) override {
        return dir == Port::In ? NumInputs : NumOutputs;
    }
    std::string getPortName(Port::Dir dir, int index) override {
        static const cStr inputs[] = {"input", "time", "cutoff", "gain", "gain hi", "damp", "damp hi", "max"};
        static const cStr outputs[] = {"output"};
        return dir == Port::In ? inputs[index] : outputs[index];
    }
    Port::Rate getPortRate(Port::Dir dir, int index) override {
        if (dir == Port::Out) return Port::Full;
        return index == Input ? Port::Full : Port::Block;
    }

    void init(const std::vector<Buffer>& inputs) override {
        if (inputs.size() <= MaxSeconds || inputs[MaxSeconds].ptr == nullptr) {
            throw std::runtime_error("delay requires a max input");
        }
        const float maxSeconds = inputs[MaxSeconds].valueOrDefault(0.1f);
        mMaxSamples = std::max(1, static_cast<int>(std::ceil(maxSeconds * mSamplerate)));
        // FilterDelay keeps a block-sized safety margin at the end of its
        // ring, so maxSeconds remains addressable for a full processing block.
        mState->setup(mMaxSamples + 2*mBlockSize, false);
        mState->reset();
        if (!inputs[Input].hasData() &&
            static_cast<float>(mMaxSamples) < mBlockSize) {
            throw std::runtime_error("delay max must be at least one processing block");
        }
    }
    std::shared_ptr<FilterDelay> state() const { return mState; }
    
    static inline float fastNegExp(float x) {
        return 1 / (1 + x * (1 + .5f * x));
    }

    void process(Buffer* ins, Buffer* outs, int N) override {
        if (mState->getLength() == 0) {
            throw std::runtime_error("delay was not configured");
        }
        const float lagT = ins[TimeSeconds].value();
        bool hasInput = ins[Input].hasData();
        const float lagSamples = std::clamp(lagT * mSamplerate, 2.f + (!hasInput) * mBlockSize, mMaxSamples-1.f);
        float* dst = outs[Output].data();
        
        float gainLo = ins[GainLo].valueOrDefault(1.f) * fastNegExp(lagT * ins[DampLo].valueOrDefault(0.f));
        float gainHi = 0.f;
        if (ins[GainHi].hasData() || ins[DampHi].hasData()) {
            gainHi = ins[GainHi].valueOrDefault(1.f);
            gainHi *= fastNegExp(lagT * ins[DampHi].valueOrDefault(0.f));
        }
        
        FilterDelay::FilterDesign filter(gainLo, gainHi, ins[SplitFreq].valueOrDefault(1e6f)/mSamplerate);
        
        if (hasInput) {
            mState->delayBlock(ins[Input].data(), dst, N, lagSamples, filter);
        } else {
            mState->read(dst, N, std::max(lagSamples, mBlockSize+2), filter);
        }
    }
    void reset() override { mState->reset(); }

private:
    std::shared_ptr<FilterDelay> mState;
    int mMaxSamples = 0;
};

// SampleDelay is a non-interpolating delay line for cases where an exact,
// integer sample offset is needed.  Time and capacity are expressed in
// seconds at the graph boundary, then rounded to their nearest sample.
class SampleDelay : public Operator {
public:
    enum In { Input, TimeSeconds, MaxSeconds, FadeSeconds, NumInputs };
    enum Out { Output, NumOutputs };

    int getNumPorts(Port::Dir dir) override {
        return dir == Port::In ? NumInputs : NumOutputs;
    }
    std::string getPortName(Port::Dir dir, int index) override {
        static const cStr inputs[] = {"input", "time", "max", "fade"};
        static const cStr outputs[] = {"output"};
        return dir == Port::In ? inputs[index] : outputs[index];
    }
    Port::Rate getPortRate(Port::Dir dir, int index) override {
        return dir == Port::Out || index == Input ? Port::Full : Port::Block;
    }

    void init(const std::vector<Buffer>& inputs) override {
        if (inputs.size() <= MaxSeconds || !inputs[MaxSeconds].hasData()) {
            throw std::runtime_error("sample-delay requires a max input");
        }
        mMaxSamples = std::max(0, static_cast<int>(std::round(
            inputs[MaxSeconds].value() * mSamplerate)));
        // An extra slot makes a delay equal to MaxSeconds addressable while
        // retaining a zero-sample (through) delay.
        mBuffer.assign(static_cast<size_t>(mMaxSamples + 1), 0.f);
        mWritePos = 0;
        mInitialLag = samplesForSeconds(inputs[TimeSeconds].value());
        mLag = mInitialLag;
        mPreviousLag = mLag;
        mFadeBlocks = mFadeBlock = 0;
    }

    void process(Buffer* ins, Buffer* outs, int N) override {
        if (mBuffer.empty()) throw std::runtime_error("sample-delay was not configured");
        const int delaySamples = samplesForSeconds(ins[TimeSeconds].value());
        if (delaySamples != mLag) {
            mPreviousLag = mLag;
            mLag = delaySamples;
            mFadeBlocks = std::max(0, static_cast<int>(std::round(
                ins[FadeSeconds].valueOrDefault(0.01f) * mSamplerate / mBlockSize)));
            mFadeBlock = 0;
        }
        const float fade = mFadeBlocks > 0
            ? static_cast<float>(mFadeBlock) / mFadeBlocks : 1.f;
        const int length = static_cast<int>(mBuffer.size());
        const float* src = ins[Input].data();
        float* dst = outs[Output].data();
        for (int n = 0; n < N; ++n) {
            mBuffer[mWritePos] = src[n];
            const float oldSample = readSample(mPreviousLag, length);
            const float newSample = readSample(mLag, length);
            dst[n] = oldSample + fade * (newSample - oldSample);
            if (++mWritePos == length) mWritePos = 0;
        }
        if (mFadeBlocks > 0 && ++mFadeBlock >= mFadeBlocks) {
            mFadeBlocks = mFadeBlock = 0;
            mPreviousLag = mLag;
        }
    }

    void reset() override {
        std::fill(mBuffer.begin(), mBuffer.end(), 0.f);
        mWritePos = 0;
        mLag = mPreviousLag = mInitialLag;
        mFadeBlocks = mFadeBlock = 0;
    }

private:
    int samplesForSeconds(float seconds) const {
        return std::clamp(static_cast<int>(std::round(seconds * mSamplerate)), 0, mMaxSamples);
    }
    float readSample(int lag, int length) const {
        int readPos = mWritePos - lag;
        if (readPos < 0) readPos += length;
        return mBuffer[readPos];
    }

    std::vector<float> mBuffer;
    int mMaxSamples = 0;
    int mWritePos = 0;
    int mInitialLag = 0;
    int mPreviousLag = 0;
    int mLag = 0;
    int mFadeBlocks = 0;
    int mFadeBlock = 0;
};

// Allpass uses the same filtered, modulated delay-line controls as Delay,
// but feeds the delayed signal back through an allpass section in place.
class Allpass : public Operator {
public:
    enum In { Input, TimeSeconds, SplitFreq, GainLo, GainHi, DampLo, DampHi, Feedback, MaxSeconds, NumInputs };
    enum Out { Output, NumOutputs };

    Allpass() : mState(std::make_shared<FilterDelay>()) {}

    int getNumPorts(Port::Dir dir) override {
        return dir == Port::In ? NumInputs : NumOutputs;
    }
    std::string getPortName(Port::Dir dir, int index) override {
        static const cStr inputs[] = {"input", "time", "cutoff", "gain", "gain hi", "damp", "damp hi", "feedback", "max"};
        static const cStr outputs[] = {"output"};
        return dir == Port::In ? inputs[index] : outputs[index];
    }
    Port::Rate getPortRate(Port::Dir dir, int index) override {
        if (dir == Port::Out) return Port::Full;
        return index == Input ? Port::Full : Port::Block;
    }

    void init(const std::vector<Buffer>& inputs) override {
        if (inputs.size() <= MaxSeconds || inputs[MaxSeconds].ptr == nullptr) {
            throw std::runtime_error("allpass requires a max input");
        }
        const float maxSeconds = inputs[MaxSeconds].valueOrDefault(0.1f);
        mMaxSamples = std::max(1, static_cast<int>(std::ceil(maxSeconds * mSamplerate)));
        if (mMaxSamples < 5) {
            throw std::runtime_error("allpass max must be at least five samples");
        }
        // Match Delay's safety margin so the configured maximum lag remains
        // addressable while streaming the allpass loop.
        mState->setup(mMaxSamples + 2*mBlockSize, false);
        mState->reset();
    }

    void process(Buffer* ins, Buffer* outs, int N) override {
        if (mState->getLength() == 0) {
            throw std::runtime_error("allpass was not configured");
        }
        const float lagT = ins[TimeSeconds].value();
        const float lagSamples = std::clamp(lagT * mSamplerate, 4.f, mMaxSamples - 1.f);

        float gainLo = ins[GainLo].valueOrDefault(1.f) * Delay::fastNegExp(lagT * ins[DampLo].valueOrDefault(0.f));
        float gainHi = 0.f;
        if (ins[GainHi].hasData() || ins[DampHi].hasData()) {
            gainHi = ins[GainHi].valueOrDefault(1.f);
            gainHi *= Delay::fastNegExp(lagT * ins[DampHi].valueOrDefault(0.f));
        }
        FilterDelay::FilterDesign filter(gainLo, gainHi, ins[SplitFreq].valueOrDefault(1e6f) / mSamplerate);

        mState->allpassBlock(ins[Input].data(), outs[Output].data(), N, lagSamples, filter, ins[Feedback].valueOrDefault(-.618f));
    }
    void reset() override { mState->reset(); }

private:
    std::shared_ptr<FilterDelay> mState;
    int mMaxSamples = 0;
};

// CombFilter feeds the filtered, modulated delay output back into the line
// with a configurable coefficient, producing a resonant comb response.
class CombFilter : public Operator {
public:
    enum In { Input, TimeSeconds, SplitFreq, GainLo, GainHi, DampLo, DampHi, Feedback, MaxSeconds, NumInputs };
    enum Out { Output, NumOutputs };

    CombFilter() : mState(std::make_shared<FilterDelay>()) {}

    int getNumPorts(Port::Dir dir) override {
        return dir == Port::In ? NumInputs : NumOutputs;
    }
    std::string getPortName(Port::Dir dir, int index) override {
        static const cStr inputs[] = {"input", "time", "cutoff", "gain", "gain hi", "damp", "damp hi", "feedback", "max"};
        static const cStr outputs[] = {"output"};
        return dir == Port::In ? inputs[index] : outputs[index];
    }
    Port::Rate getPortRate(Port::Dir dir, int index) override {
        if (dir == Port::Out) return Port::Full;
        return index == Input ? Port::Full : Port::Block;
    }

    void init(const std::vector<Buffer>& inputs) override {
        if (inputs.size() <= MaxSeconds || inputs[MaxSeconds].ptr == nullptr) {
            throw std::runtime_error("combfilter requires a max input");
        }
        const float maxSeconds = inputs[MaxSeconds].valueOrDefault(0.1f);
        mMaxSamples = std::max(1, static_cast<int>(std::ceil(maxSeconds * mSamplerate)));
        if (mMaxSamples < 5) {
            throw std::runtime_error("combfilter max must be at least five samples");
        }
        // Match Delay's safety margin so the configured maximum lag remains
        // addressable while streaming the comb loop.
        mState->setup(mMaxSamples + 2*mBlockSize, false);
        mState->reset();
    }

    void process(Buffer* ins, Buffer* outs, int N) override {
        if (mState->getLength() == 0) {
            throw std::runtime_error("combfilter was not configured");
        }
        const float lagT = ins[TimeSeconds].value();
        const float lagSamples = std::clamp(lagT * mSamplerate, 4.f, mMaxSamples - 1.f);

        float gainLo = ins[GainLo].valueOrDefault(1.f) * Delay::fastNegExp(lagT * ins[DampLo].valueOrDefault(0.f));
        float gainHi = 0.f;
        if (ins[GainHi].hasData() || ins[DampHi].hasData()) {
            gainHi = ins[GainHi].valueOrDefault(1.f);
            gainHi *= Delay::fastNegExp(lagT * ins[DampHi].valueOrDefault(0.f));
        }
        FilterDelay::FilterDesign filter(gainLo, gainHi, ins[SplitFreq].valueOrDefault(1e6f) / mSamplerate);

        mState->combBlock(ins[Input].data(), outs[Output].data(), N, lagSamples, filter,
                          ins[Feedback].valueOrDefault(.5f));
    }
    void reset() override { mState->reset(); }

private:
    std::shared_ptr<FilterDelay> mState;
    int mMaxSamples = 0;
};

class DelayWrite : public Operator {
public:
    // Delay is a compile-time link to Delay. Its buffer is unused at
    // runtime; Input contains the audio that will be committed to the line.
    enum In { Delay, Input, NumInputs };

    int getNumPorts(Port::Dir dir) override { return dir == Port::In ? NumInputs : 0; }
    std::string getPortName(Port::Dir dir, int index) override {
        static const cStr inputs[] = {"delay", "input"};
        return dir == Port::In ? inputs[index] : "";
    }
    Port::Rate getPortRate(Port::Dir dir, int index) override {
        return index == Input ? Port::Full : Port::Keep;
    }

    void link(std::shared_ptr<FilterDelay> state) { mState = std::move(state); }
    void process(Buffer* in, Buffer*, int N) override {
        if (!mState || mState->getLength() == 0) {
            throw std::runtime_error("delayWrite is not linked to a delay");
        }
        const float* src = in[Input].data();
        mState->write(src, N);
    }

private:
    std::shared_ptr<FilterDelay> mState;
};

// PitchShift overlaps Hann-windowed grains read from a ring buffer.  When
// f0 is connected the grains are placed on pitch marks (PSOLA) so pitch and
// formants are independent: pitch is the frequency ratio and formant is the
// grain read speed.  Without f0 it falls back to fixed-hop overlap-add where
// pitch * formant sets the grain read speed; source centers advance at that
// speed and reset to phase-matched positions near the target delay.  A fixed
// lookahead in the ring keeps every grain read causal.
class PitchShift : public Operator {
public:
    enum In { Input, Pitch, F0, Formant, NumInputs };
    enum Out { Output, NumOutputs };

    int getNumPorts(Port::Dir dir) override {
        return dir == Port::In ? NumInputs : NumOutputs;
    }
    std::string getPortName(Port::Dir dir, int index) override {
        static constexpr cStr inputs[] = {"input", "pitch", "f0", "formant"};
        static constexpr cStr outputs[] = {"output"};
        return dir == Port::In ? inputs[index] : outputs[index];
    }
    Port::Rate getPortRate(Port::Dir dir, int index) override {
        if (dir == Port::Out || index == Input) return Port::Full;
        return Port::Block;
    }

    void init(const std::vector<Buffer>& inputs) override {
        mUsePsola = inputs.size() > F0 && inputs[F0].hasData();
        const double sr = static_cast<double>(mSamplerate);
        mOlaHalf = std::max(32.0, std::round(0.01 * sr));
        mLatency = std::ceil(mUsePsola ? 0.04 * sr : 0.05 * sr);
        mOlaMaxDrift = mUsePsola ? 0.0 : 0.5 * mLatency;
        // Cover the largest OLA read-speed drift and the PSOLA pitch-mark
        // quantization error plus the interpolation kernel tail.
        const double maxLag = mLatency +
            std::max(3.0 * mOlaHalf, 0.019 * sr) + mOlaMaxDrift + 8.0;
        int ringSize = 1;
        while (ringSize < static_cast<int>(std::ceil(maxLag))) ringSize <<= 1;
        mDelay.setup(ringSize, false);
        reset();
    }

    void reset() override {
        mDelay.reset();
        mClock = 0;
        mWriteHead = 0;
        mNextGrainStart = 0.0;
        mNumGrains = 0;
        mOlaInitialized = false;
        mOlaCenter = 0.0;
        mControlsInit = false;
        mPitch = mFormant = 1.f;
        mF0 = 220.f;
    }

    void process(Buffer* ins, Buffer* outs, int N) override {
        if (mDelay.getLength() == 0) throw std::runtime_error("pitchShift was not configured");
        const int numSamples = std::min(N, ins[Input].numSamples);
        if (numSamples <= 0) return;
        const float* src = ins[Input].data();
        float* dst = outs[Output].data();
        const double sr = static_cast<double>(mSamplerate);

        const float pitchTarget = std::clamp(ins[Pitch].valueOrDefault(1.f),
                                             kMinPitch, kMaxPitch);
        const float formantTarget = std::clamp(ins[Formant].valueOrDefault(1.f),
                                               kMinFormant, kMaxFormant);
        float f0Target = mF0;
        if (mUsePsola) {
            const float f0 = ins[F0].value();
            if (std::isfinite(f0) && f0 > 0.f) {
                f0Target = std::clamp(f0, kMinF0, kMaxF0);
            }
        }
        if (!mControlsInit) {
            mPitch = pitchTarget;
            mFormant = formantTarget;
            mF0 = f0Target;
            mControlsInit = true;
        }
        const float pitchStep = (pitchTarget - mPitch) / numSamples;
        const float formantStep = (formantTarget - mFormant) / numSamples;
        const float f0Step = (f0Target - mF0) / numSamples;

        const long long blockStart = mClock;
        const long long blockEnd = blockStart + numSamples;
        mDelay.write(src, numSamples);
        mWriteHead = blockEnd;
        if (static_cast<int>(mScratch.size()) < numSamples) mScratch.resize(numSamples);
        std::fill(dst, dst + numSamples, 0.f);

        // Spawn grains whose first output sample falls in this block. Control
        // ramps are evaluated per sample so mid-block spawns see the same values
        // as the old per-sample loop.
        float pitchAt = mPitch, formantAt = mFormant, f0At = mF0;
        for (int n = 0; n < numSamples; ++n) {
            const double t = static_cast<double>(blockStart + n);
            int spawned = 0;
            while (mNextGrainStart <= t && spawned < kMaxGrains) {
                const double startTime = mNextGrainStart;
                double step, windowLength, speed;
                if (mUsePsola) {
                    const double Ta = sr / static_cast<double>(f0At);
                    const double Ts = Ta / static_cast<double>(pitchAt);
                    speed = static_cast<double>(formantAt);
                    step = Ts;
                    windowLength = 2.0 * std::min(Ta / speed, Ts);
                } else {
                    windowLength = 2.0 * mOlaHalf;
                    step = mOlaHalf;
                    speed = std::clamp(static_cast<double>(pitchAt) * formantAt,
                                       static_cast<double>(kMinOlaSpeed),
                                       static_cast<double>(kMaxOlaSpeed));
                }
                mNextGrainStart += step;
                if (mNextGrainStart <= startTime) mNextGrainStart = startTime + 1.0;
                ++spawned;

                const double age = t - startTime;
                const double center = startTime + 0.5 * windowLength;
                const double dt = t - center;
                double srcPos;
                if (mUsePsola) {
                    if (age < 0.0 || age >= windowLength ||
                        mNumGrains >= kMaxGrains) {
                        continue;
                    }
                    const double Ta = sr / static_cast<double>(f0At);
                    const double mark = findPitchMark(center - mLatency, Ta, t);
                    srcPos = mark + speed * dt;
                } else {
                    // Keep grain source centers phase-coherent by advancing them
                    // at the grain read speed rather than at the output hop rate.
                    // The delay drifts until it reaches the latency window bound,
                    // where the new grain jumps back to a phase-matched source
                    // position near the target delay and crossfades in.
                    const double target = center - mLatency;
                    const double maxPosDrift = std::max(0.0,
                        mLatency - std::abs(speed - 1.0) * mOlaHalf - 8.0);
                    if (!mOlaInitialized) {
                        mOlaCenter = target;
                        mOlaInitialized = true;
                    } else if (mOlaCenter - target > maxPosDrift ||
                               target - mOlaCenter > mOlaMaxDrift) {
                        mOlaCenter = alignOlaCenter(target, speed, maxPosDrift, t);
                    }
                    srcPos = mOlaCenter + speed * dt;
                    mOlaCenter += speed * step;
                    if (age < 0.0 || age >= windowLength ||
                        mNumGrains >= kMaxGrains) {
                        continue;
                    }
                }
                Grain& g = mGrains[mNumGrains++];
                g.startTime = startTime;
                g.phaseInc = 1.0 / windowLength;
                setReaderAt(g.reader, srcPos, speed);
            }
            if (spawned >= kMaxGrains) mNextGrainStart = t + 1.0;
            pitchAt += pitchStep;
            formantAt += formantStep;
            f0At += f0Step;
        }
        mPitch = pitchTarget;
        mFormant = formantTarget;
        mF0 = f0Target;

        // Render each active grain in one contiguous read for this block. The
        // read length is the remaining grain overlap, not the host block size.
        int writeIndex = 0;
        for (int i = 0; i < mNumGrains; ++i) {
            Grain& g = mGrains[i];
            const long long first = std::max(blockStart,
                static_cast<long long>(std::ceil(g.startTime)));
            const int offset = static_cast<int>(first - blockStart);
            if (offset >= numSamples) continue;
            double phase = (static_cast<double>(first) - g.startTime) * g.phaseInc;
            if (phase < 0.0) phase = 0.0;
            if (phase >= 1.0) continue;
            const int count = numSamples - offset;
            mDelay.readRaw(mScratch.data(), count, g.reader);
            int iSample = 0;
            for (; iSample < count && phase < 1.0; ++iSample, phase += g.phaseInc) {
                const float s = std::sin(static_cast<float>(kPi * phase));
                dst[offset + iSample] += (s * s) * mScratch[iSample];
            }
            if (phase < 1.0) mGrains[writeIndex++] = g;
        }
        mNumGrains = writeIndex;
        mClock = blockEnd;
    }

private:
    struct Grain {
        double startTime = 0.0;
        double phaseInc = 0.0;
        FilterDelay::Reader reader;
    };
    void setReaderAt(FilterDelay::Reader &R, double pos, double speed) const {
        R.reset();
        R.speed = static_cast<FilterDelay::PosType>(std::llround(speed * FilterDelay::PosOne));
        const int len = mDelay.getLength();
        double lag = static_cast<double>(mWriteHead) - pos;
        lag -= static_cast<double>(len) * std::floor(lag / static_cast<double>(len));
        if (lag > static_cast<double>(len) - 1e-3) lag = static_cast<double>(len) - 1e-3;
        mDelay.setLag(R, static_cast<float>(lag));
    }
    static constexpr int kMaxGrains = 12;
    static constexpr double kPi = 3.14159265358979323846;
    static constexpr float kMinF0 = 80.f;
    static constexpr float kMaxF0 = 800.f;
    static constexpr float kMinPitch = 0.5f;
    static constexpr float kMaxPitch = 4.f;
    static constexpr float kMinFormant = 0.25f;
    static constexpr float kMaxFormant = 2.f;
    static constexpr float kMinOlaSpeed = 0.25f;
    static constexpr float kMaxOlaSpeed = 4.f;

    // Pick a source center near the target delay whose waveform matches the
    // currently coherent read stream, so a drift reset crossfades phases
    // continuously for periodic input.
    double alignOlaCenter(double target, double speed, double maxPosDrift, double now) const {
        const double oldPos = mOlaCenter - speed * mOlaHalf;
        const double maxPos = now - 2.0;
        const int corrLength = 8;
        const auto valid = [&](double pos) {
            return pos >= static_cast<double>(corrLength + 1) && pos <= maxPos;
        };
        if (!valid(oldPos)) return target;
        float oldValues[corrLength + 1];
        FilterDelay::Reader oldReader;
        setReaderAt(oldReader, oldPos - corrLength, 1.0);
        for (int n = 0; n <= corrLength; ++n)
            oldValues[n] = mDelay.readRawSample(oldReader);
        const auto evaluate = [&](double cand) {
            const double candPos = cand - speed * mOlaHalf;
            if (!valid(candPos)) return 1e30;
            FilterDelay::Reader candReader;
            setReaderAt(candReader, candPos - corrLength, 1.0);
            double error = 0.0;
            for (int n = 0; n <= corrLength; ++n) {
                const double d = oldValues[n] - mDelay.readRawSample(candReader);
                error += d * d;
            }
            return error;
        };
        double best = target;
        double bestError = evaluate(best);
        if (bestError >= 1e29) return target;
        const long long lo = static_cast<long long>(std::ceil(target - mOlaMaxDrift));
        const long long hi = static_cast<long long>(std::floor(target + maxPosDrift));
        for (long long c = lo; c <= hi; ++c) {
            const double cand = static_cast<double>(c);
            if (cand == target) continue;
            const double error = evaluate(cand);
            if (error < bestError) {
                bestError = error;
                best = cand;
            }
        }
        return best;
    }

    // Snap a synthesis grain's analysis instant to the nearest rising zero
    // crossing in the delay line.  Locking every grain to the same waveform
    // phase keeps overlapping grains coherent and avoids a phase-dependent DC
    // offset.
    double findPitchMark(double target, double Ta, double now) const {
        const double half = 0.5 * Ta;
        const long long lo = static_cast<long long>(std::floor(std::max(0.0, target - half)));
        const long long hi = static_cast<long long>(
            std::ceil(std::min(now, target + half)));
        double best = target;
        double bestDist = half;
        bool found = false;
        for (long long k = lo; k + 1 <= hi; ++k) {
            const float a = rawSampleAt(k);
            const float b = rawSampleAt(k + 1);
            if (a <= 0.f && b > 0.f) {
                const double crossing = static_cast<double>(k) +
                    static_cast<double>(-a) / static_cast<double>(b - a);
                const double dist = std::abs(crossing - target);
                if (dist <= bestDist) {
                    bestDist = dist;
                    best = crossing;
                    found = true;
                }
            }
        }
        return found ? best : target;
    }

    inline float rawSampleAt(long long sample) const {
        const long long lag = mWriteHead - sample;
        if (lag < 1 || lag > mDelay.getLength()) return 0.f;
        return mDelay.sampleAtLag(static_cast<int>(lag));
    }

    FilterDelay mDelay;
    std::vector<float> mScratch;
    long long mClock = 0;
    long long mWriteHead = 0;
    double mLatency = 0.0;
    double mOlaHalf = 0.0;
    double mOlaMaxDrift = 0.0;
    double mOlaCenter = 0.0;
    double mNextGrainStart = 0.0;
    Grain mGrains[kMaxGrains];
    int mNumGrains = 0;
    bool mUsePsola = false;
    bool mOlaInitialized = false;
    bool mControlsInit = false;
    float mPitch = 1.f, mFormant = 1.f, mF0 = 220.f;
};

