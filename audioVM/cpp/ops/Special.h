#pragma once

#include "../Operator.h"
#include "../utils/fastMath.h"

#include <array>
#include <cmath>

using namespace AudioVM;

// Single-sideband frequency shifter built from the classic Bode phase-shift
// network.  The two all-pass cascades approximate a 90-degree phase offset
// over most of the audible range; mixing either quadrature component with a
// complex oscillator rejects one of the two sidebands.
class BodeShift : public Operator {
public:
    enum In { Input, Frequency, NumInputs };
    enum Out { Output, NumOutputs };

    std::string getPortName(Port::Dir dir, int index) override {
        static constexpr cStr inputs[] = {"input", "frequency"};
        static constexpr cStr outputs[] = {"output"};
        return dir == Port::In ? inputs[index] : outputs[index];
    }

    Port::Rate getPortRate(Port::Dir dir, int index) override {
        return dir == Port::Out || (dir == Port::In && index == Input)
            ? Port::Full : Port::Block;
    }

    int getNumPorts(Port::Dir dir) override {
        return dir == Port::In ? NumInputs : NumOutputs;
    }

    static constexpr int MaxNumChannels = 2;
    int maxNumChannels() const override { return MaxNumChannels; }

    void configureOutputs(const std::vector<Buffer>& inputs,
                          std::vector<Buffer>& outputs) override {
        if (inputs[Input].numChannels > MaxNumChannels) {
            throw std::runtime_error("BodeShift supports at most " +
                                     std::to_string(MaxNumChannels) +
                                     " input channels");
        }
        outputs[Output].numChannels = inputs[Input].numChannels;
    }

    void process(Buffer* inputs, Buffer* outputs, int numSamples) override {
        const float phaseStepTarget = inputs[Frequency].value() / mSamplerate;
        const float phaseStepSlew = 1.f / numSamples;
        float phase = mPhase;
        float phaseStep = mPhaseStep;

        for (int i = 0; i < numSamples; i++) {
            // Frequency is block-rate, but its phase increment changes at
            // sample rate to avoid a discontinuity at a control update.
            phaseStep += phaseStepSlew * (phaseStepTarget - phaseStep);
            phase += phaseStep;
            phase -= floorf(phase);
            const float carrierSin = Fast::unitSin_noWrap(phase);
            const float carrierCos = Fast::unitSin(phase + .25f);
            for (int ch = 0; ch < outputs[Output].numChannels; ch++) {
                const float x = inputs[Input].data(ch)[i];
                const float inPhase = cascade(x, mInPhase[ch], kInPhaseCoefs);
                const float quadrature = cascade(x, mQuadrature[ch], kQuadratureCoefs);

                // Positive frequency shifts upward: cos(wt) becomes
                // cos((w + shift)t) when quadrature is approximately sin(wt).
                outputs[Output].data(ch)[i] = inPhase * carrierCos - quadrature * carrierSin;
            }
        }
        mPhase = phase;
        mPhaseStep = phaseStep;
    }

    void reset() override {
        for (auto& channel : mInPhase) channel.fill(AllpassState{});
        for (auto& channel : mQuadrature) channel.fill(AllpassState{});
        mPhase = 0.f;
        mPhaseStep = 0.f;
    }

private:
    struct AllpassState {
        float input = 0.f;
        float output = 0.f;
    };
    
    

    // Pptimized Bode pair, see scripts/optimize_bode_shift.py
    static constexpr int FilterSize = 6;
    static constexpr std::array<float, FilterSize> kInPhaseCoefs = {-0.826214395f, -0.996579356f, -0.986045064f, 0.598768726f, -0.399907443f, -0.951110608f};
    static constexpr std::array<float, FilterSize> kQuadratureCoefs = {-0.973825780f, -0.992755574f, -0.908155405f, -0.999000000f, -0.672160043f, 0.022664053f};

    using CascadeState = std::array<AllpassState, FilterSize>;
    
    static float cascade(float x, CascadeState& states,
                         const std::array<float, FilterSize>& coefficients) {
        for (size_t stage = 0; stage < states.size(); ++stage) {
            AllpassState& state = states[stage];
            const float y = coefficients[stage] * (x - state.output) + state.input;
            state.input = x;
            state.output = y;
            x = y;
        }
        return x;
    }

    std::array<CascadeState, MaxNumChannels> mInPhase{};
    std::array<CascadeState, MaxNumChannels> mQuadrature{};
    float mPhase = 0.f;
    float mPhaseStep = 0.f;
};
