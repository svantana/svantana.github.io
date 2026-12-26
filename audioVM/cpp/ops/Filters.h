#pragma once

#include "../Operator.h"

using namespace AudioVM;

class FilterLP : public Operator {
public:
    enum In  { Input, FreqHz, Q, Reset, NumInputs };
    enum Out { Output, NumOutputs };
    std::string getName() { return "FilterLP"; }
    std::string getPortName(Port::Dir dir, int index) override {
        cStr i[]={"input","frequency","Q","reset"};
        cStr o[]={"output"};
        return (dir==Port::In) ? i[index] : o[index];
    }
    Port::Rate getPortRate(Port::Dir dir, int index) override {
        // The signal input and output are sample-rate; frequency, Q,
        // and reset are control-rate parameters.
        return (dir == Port::Out || (dir == Port::In && index == Input))
            ? Port::Full : Port::Block;
    }
    int getNumPorts(Port::Dir dir) override {
        return (dir == Port::Out) ? NumOutputs : NumInputs;
    }
    static const int MaxNumChannels = 2;
    int maxNumChannels() const override { return MaxNumChannels; }
    void configureOutputs(const std::vector<Buffer>& inputs, std::vector<Buffer>& outputs) override {
        if (inputs[Input].numChannels > maxNumChannels())
            throw std::runtime_error("filter supports at most " + std::to_string(maxNumChannels()) + " input channels");
        outputs[Output].numChannels = inputs[Input].numChannels;
    }

    void process(Buffer *i, Buffer *o, int N) override {
        Coefs T = getCoefs(i), C = mCoefs;
        if (i[Reset].value() > .5f) {
            reset();
            C = T;
        }
        Coefs cStep = getCoefStep(C, T);
        State states[MaxNumChannels];
        std::copy_n(mStates, MaxNumChannels, states);
        for (int n = 0; n < N; n++) {
            stepCoefs(C, T, cStep);
            for (int ch = 0; ch < o[Output].numChannels; ++ch) {
                doSVF(i[Input].data(ch)[n], states[ch], C);
                o[Output].data(ch)[n] = states[ch].l;
            }
        }
        std::copy_n(states, MaxNumChannels, mStates);
        mCoefs = C;
    }
    void reset() override {
        for (auto& state : mStates) state.reset();
    }
    struct State { float l=0, b=0; void reset() {l=b=0;} } mStates[MaxNumChannels];
    struct Coefs { float k=1, d=1, g=1; } mCoefs;
    
    static inline float doSVF(float x, State &S, Coefs &C) {
        float hp = x - S.l - C.d * S.b;
        S.b += C.k * hp;
        S.l += C.k * S.b;
        return hp;
    }
    static inline void stepCoefs(Coefs &C, const Coefs &T, const Coefs &step) {
        C.k += step.k * (T.k - C.k);
        C.d += step.d * (T.d - C.d);
    }
    static inline float fastQuarterSin(float x) {
        return x * (3.141592653589793f + x * (-0.5663706143591725f + x * -3.4336293856408275f));
    }
    static inline Coefs getCoefs(float f, float qRoot) {
        // At low frequencies the gain at the specified frequency tends to 1 / r^2.
        float r = 1.f / std::max(0.0001f, qRoot);
        float s = fastQuarterSin(std::min(0.5f, f)), s2 = s*s, r2=r*r;
        float u = (1+r2)*s2 / (1+r2*s2);
        Coefs C;
        C.g = 1 / (1 + r*u);
        C.k = 2*s * C.g;
        C.d = r2 * (1-u) / (1+r2*u) + 2*r*u/(1+r);
        C.d = std::min(C.d, 1/C.k + .5f - .5f * C.k); // should not be needed
        if (!(C.k > 0.f && C.k <= 2.f && C.d >= 0.f && C.d < (2/C.k-C.k/2))) {
            printf("FilterLP WARNING: f=%f, r=%f -> k=%f, d=%f (unstable)\n", f, r, C.k, C.d);
        }
        return C;
    }
    Coefs getCoefs(Buffer *i) {
        float f = i[FreqHz].value() / mSamplerate;
        return getCoefs(f, i[Q].valueOrDefault(0.8409f)); // 0.5^0.25 = 0.8409
    }
    Coefs getCoefStep(Coefs &C, Coefs &T) const {
        float s = 1.f / mBlockSize;
        Coefs S;
        S.k = s;
        S.d = std::min(1.f, s * (1+C.d)/(1+T.d));
        return S;
    }
};

class FilterBP : public FilterLP {
public:
    enum { Compensate = FilterLP::NumInputs, NumInputs = Compensate + 1 };
    std::string getName() { return "FilterBP"; }
    int getNumPorts(Port::Dir dir) override {
        return dir == Port::Out ? NumOutputs : NumInputs;
    }
    std::string getPortName(Port::Dir dir, int index) override {
        if (dir == Port::In && index == Compensate) return "compensate";
        return FilterLP::getPortName(dir, index);
    }
    void process(Buffer *i, Buffer *o, int N) override {
        Coefs T = getCoefs(i), C = mCoefs;
        float gainTrg = T.g;
        if (i[Compensate].valueOrDefault(1.f) > 0.f && i[Q].value() < 1.f) {
            gainTrg /= std::max(0.0001f, i[Q].value());
        }
        if (i[Reset].value() > .5f) {
            reset();
            C = T;
            mGain = gainTrg;
        }
        Coefs cStep = getCoefStep(C, T);
        State states[MaxNumChannels];
        std::copy_n(mStates, MaxNumChannels, states);
        float gain = mGain, gainStep = (gainTrg - gain) / mBlockSize;
        for (int n = 0; n < N; n++) {
            stepCoefs(C, T, cStep);
            gain += gainStep;
            for (int ch = 0; ch < o[Output].numChannels; ++ch) {
                doSVF(i[Input].data(ch)[n] * gain, states[ch], C);
                o[Output].data(ch)[n] = states[ch].b;
            }
        }
        std::copy_n(states, MaxNumChannels, mStates);
        mCoefs = C;
        mGain = gain;
    }
private:
    float mGain = 1.f;
};

class FilterHP : public FilterLP {
public:
    std::string getName() { return "FilterHP"; }
    void process(Buffer *i, Buffer *o, int N) override {
        Coefs T = getCoefs(i), C = mCoefs;
        float gainTrg = T.g * T.g;
        if (i[Reset].value() > .5f) {
            reset();
            C = T;
        }
        Coefs cStep = getCoefStep(C, T);
        State states[MaxNumChannels];
        std::copy_n(mStates, MaxNumChannels, states);
        float gain = mGain, gainStep = (gainTrg - gain) / mBlockSize;
        for (int n = 0; n < N; n++) {
            stepCoefs(C, T, cStep);
            gain += gainStep;
            for (int ch = 0; ch < o[Output].numChannels; ++ch) {
                float hp = doSVF(i[Input].data(ch)[n] * gain, states[ch], C);
                o[Output].data(ch)[n] = hp;
            }
        }
        std::copy_n(states, MaxNumChannels, mStates);
        mCoefs = C;
        mGain = gain;
    }
private:
    float mGain = 1.f;
};

class FilterPeak : public FilterLP {
public:
    enum { PeakAmp = FilterLP::NumInputs, NumInputs = PeakAmp + 1 };
    std::string getName() { return "FilterPeak"; }
    int getNumPorts(Port::Dir dir) override {
        return dir == Port::Out ? NumOutputs : NumInputs;
    }
    std::string getPortName(Port::Dir dir, int index) override {
        if (dir == Port::In && index == PeakAmp) return "peakAmp";
        return FilterLP::getPortName(dir, index);
    }
    void process(Buffer *i, Buffer *o, int N) override {
        Coefs T = getCoefs(i), C = mCoefs;
        float ampTrg = i[PeakAmp].valueOrDefault(1.f);
        if (i[Reset].value() > .5f) {
            reset();
            C = T;
            mAmp = ampTrg;
        }
        Coefs cStep = getCoefStep(C, T);
        State states[MaxNumChannels];
        std::copy_n(mStates, MaxNumChannels, states);
        float amp = mAmp, ampStep = (ampTrg - amp) / mBlockSize;
        for (int n = 0; n < N; n++) {
            stepCoefs(C, T, cStep);
            amp += ampStep;
            float mix = (amp - 1.f) * C.d;
            for (int ch = 0; ch < o[Output].numChannels; ++ch) {
                float x = i[Input].data(ch)[n], bp = states[ch].b;
                float hp = doSVF(x, states[ch], C);
                // The band-pass state taken before the update, plus k/2 of the
                // high-pass output, peaks at unity gain with zero phase and
                // vanishes at DC and Nyquist.
                o[Output].data(ch)[n] = x + mix * (bp + .5f * C.k * hp);
            }
        }
        std::copy_n(states, MaxNumChannels, mStates);
        mCoefs = C;
        mAmp = amp;
    }
private:
    float mAmp = 1.f;
};

class FilterAP : public FilterLP {
public:
    std::string getName() { return "FilterAP"; }
    void process(Buffer *i, Buffer *o, int N) override {
        Coefs T = getCoefs(i), C = mCoefs;
        if (i[Reset].value() > .5f) {
            reset();
            C = T;
        }
        Coefs cStep = getCoefStep(C, T);
        State states[MaxNumChannels];
        std::copy_n(mStates, MaxNumChannels, states);
        for (int n = 0; n < N; n++) {
            stepCoefs(C, T, cStep);
            for (int ch = 0; ch < o[Output].numChannels; ++ch) {
                float x = i[Input].data(ch)[n];
                float hp = doSVF(x, states[ch], C);
                // The denominator of the high-pass response is 1 + a1 z^-1 +
                // a2 z^-2 with a1 = d k + k^2 - 2 and a2 = 1 - d k, and this
                // combination of the input, the high-pass output and the
                // updated band-pass state yields the reversed polynomial
                // a2 + a1 z^-1 + z^-2, which is an all-pass at unity gain.
                o[Output].data(ch)[n] = x + C.d * (C.k * hp - 2.f * states[ch].b);
            }
        }
        std::copy_n(states, MaxNumChannels, mStates);
        mCoefs = C;
    }
};

class FilterSatLP : public Operator {
public:
    enum In  { Input, FreqHz, Resonance, NumInputs };
    enum Out { Output, NumOutputs };
    std::string getPortName(Port::Dir dir, int index) override {
        cStr i[]={"input","frequency","resonance"};
        cStr o[]={"output"};
        return (dir==Port::In) ? i[index] : o[index];
    }
    Port::Rate getPortRate(Port::Dir dir, int index) override {
        return (dir==Port::Out && index==Output) ? Port::Full : Port::Block;
    }
    int getNumPorts(Port::Dir dir) override {
        return (dir == Port::Out) ? NumOutputs : NumInputs;
    }
    void process(Buffer *i, Buffer *o, int N) override {
        float f = std::min(.5f, i[FreqHz].value() / mSamplerate);
        cK = 2 * f * (3.1415f - 2.15f * 2*f);
        float d = 1 - i[Resonance].value();
        cDamp = std::min(2 * d, .99f / cK);
        float *x = i[Input][0], *y = o[Output][0];
        float l = sL, b = sB, env = envL, sat = satL;
        for (int n = 0; n < N; n++) {
            float hp = x[n] - sat - cDamp * b;
            b += cK * hp;
            l += cK * b;
            env += .2f * (fabsf(l) - env);
            sat = l * (1 + env) / (1 + env * (1 + env));
            y[n] = sat;
        }
        sL = l; sB = b; envL = env; satL = sat;
    }
    void reset() override {
        sL = sB = envL = satL = 0.f;
    }
private:
    float sL, sB, envL, satL, cK = 0.f, cDamp = 0.f;
};

struct Smoother : public BlockRateOp {
    enum In  { Input, SmoothTime, NumInputs };
    enum Out { Output, NumOutputs };
    std::string getPortName(Port::Dir dir, int index) override {
        cStr i[]={"input","time"};
        cStr o[]={"output"};
        return (dir==Port::In) ? i[index] : o[index];
    }
    int getNumPorts(Port::Dir dir) override {
        return (dir == Port::Out) ? NumOutputs : NumInputs;
    }

    void process(Buffer *i, Buffer *o, int N) override {
        float x = i[Input].value(), &y = o[Output].value();
        float time = i[SmoothTime].value(), t = N / mSamplerate;
        float step = t / std::max(1e-30f, t + .25f * time);
        y += step * (x - y);
    }
    void reset() override {
        mState = 0.f;
    }
    float mState;
};
