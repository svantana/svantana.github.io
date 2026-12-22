#pragma once

#include "../Operator.h"
#include <algorithm>
#include <cmath>
#include <stdexcept>

using namespace AudioVM;

class Saturation : public Operator {
public:
    enum In  { Input, PreGain, PostGain, NumInputs };
    enum Out { Output, NumOutputs };
    std::string getPortName(Port::Dir dir, int index) override {
        cStr i[]={"input","pre-gain","post-gain"};
        cStr o[]={"output"};
        return (dir==Port::In) ? i[index] : o[index];
    }
    Port::Rate getPortRate(Port::Dir dir, int index) override {
        return (index==0) ? Port::Full : Port::Block;
    }
    int getNumPorts(Port::Dir dir) override {
        return (dir == Port::Out) ? NumOutputs : NumInputs;
    }
    float timeToCoef(float t) {
        float n = t * mSamplerate;
        return 1 / (1 + n);
    }
    static inline float satGain(float a) {
        return (a+1) / (1 + a * (a+1));
    }
    void process(Buffer *i, Buffer *o, int numSamples) override {
        int N = std::min(numSamples, i[0].numSamples);
        float gPre = i[PreGain].value(), gPost = i[PostGain].value();
        float *x = i[Input].data(), *y = o[Output].data(), env = mEnv;
        for (int n = 0; n < N; n++) {
            float v = gPre * x[n];
            float a = fabsf(v);
            env += .25f * (a - env); // smoothing to reduce alias
            y[n] = gPost * v * satGain(env);
        }
        mEnv = env;
    }
private:
    float mEnv;
};

class HardClip : public Operator {
public:
    enum In  { Input, NumInputs };
    enum Out { Output, NumOutputs };
    std::string getPortName(Port::Dir dir, int index) override {
        cStr i[]={"input"};
        cStr o[]={"output"};
        return (dir==Port::In) ? i[index] : o[index];
    }
    Port::Rate getPortRate(Port::Dir dir, int index) override {
        return Port::Full;
    }
    int getNumPorts(Port::Dir dir) override {
        return (dir == Port::Out) ? NumOutputs : NumInputs;
    }
    static const int MaxNumChannels = 2;
    int maxNumChannels() const override { return MaxNumChannels; }
    void configureOutputs(const std::vector<Buffer>& inputs, std::vector<Buffer>& outputs) override {
        if (inputs[Input].numChannels > maxNumChannels())
            throw std::runtime_error("hard clip supports at most " + std::to_string(maxNumChannels()) + " input channels");
        outputs[Output].numChannels = inputs[Input].numChannels;
    }
    void reset() override {
        for (auto &prev : mPrev) prev = 0.f;
    }
    void process(Buffer *i, Buffer *o, int numSamples) override {
        const int N = std::min(numSamples, i[Input].numSamples);
        const int inStride = i[Input].numSamples, outStride = o[Output].numSamples;
        const int channels = o[Output].numChannels;
        const float *in = i[Input].data();
        float *out = o[Output].data();
        for (int ch = 0; ch < channels; ch++)
            processChannel(in + ch * inStride, out + ch * outStride, N, mPrev[ch]);
    }
private:
    // Quadratic bump that rounds the slope drop at a clip kink over the two
    // samples bracketing the crossing; 0.22 minimizes aliasing empirically.
    static constexpr float kAntiAlias = 0.22f;

    static inline void processChannel(const float *x, float *y, int N, float &prev) {
        float xa = prev;
        for (int n = 0; n < N; n++) {
            const float xb = x[n];
            float yb = std::min(std::max(xb, -1.f), 1.f);
            const float s = xb - xa;
            if ((xa > 1.f) != (xb > 1.f)) {
                const float p = (1.f - xa) / s, q = 1.f - p;
                const float g = -kAntiAlias * fabsf(s);
                yb += g * p * p;
                if (n > 0) y[n - 1] += g * q * q;
            }
            if ((xa < -1.f) != (xb < -1.f)) {
                const float p = (-1.f - xa) / s, q = 1.f - p;
                const float g = kAntiAlias * fabsf(s);
                yb += g * p * p;
                if (n > 0) y[n - 1] += g * q * q;
            }
            y[n] = yb;
            xa = xb;
        }
        prev = xa;
    }
    float mPrev[MaxNumChannels] = {};
};
