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

        for (int sample = 0; sample < numSamples; ++sample) {
            // Frequency is block-rate, but its phase increment changes at
            // sample rate to avoid a discontinuity at a control update.
            phaseStep += phaseStepSlew * (phaseStepTarget - phaseStep);
            phase += phaseStep;
            phase -= floorf(phase);
            const float carrierSin = Fast::unitSin_noWrap(phase);
            const float carrierCos = Fast::unitSin(phase + .25f);
            for (int channel = 0; channel < outputs[Output].numChannels; ++channel) {
                const float x = inputs[Input].data(channel)[sample];
                const float inPhase = cascade(x, mInPhase[channel], kInPhaseCoefs);
                const float quadrature = cascade(x, mQuadrature[channel], kQuadratureCoefs);

                // Positive frequency shifts upward: cos(wt) becomes
                // cos((w + shift)t) when quadrature is approximately sin(wt).
                outputs[Output].data(channel)[sample] =
                    inPhase * carrierCos - quadrature * carrierSin;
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

    using CascadeState = std::array<AllpassState, 8>;

    // An eighth-order Bode pair, tuned for a near-quarter-cycle phase
    // difference over the audible band.  The extra sections sharply reduce
    // the unshifted (negative-frequency) sideband versus the four-section
    // approximation.
    static constexpr std::array<float, 8> kInPhaseCoefs = {
        -0.000010f, -0.000010f, -0.955785f, -0.039194f,
        -0.000010f, -0.576768f, -0.000010f, -0.697980f,
    };
    static constexpr std::array<float, 8> kQuadratureCoefs = {
        -0.487879f, -0.875758f, -0.990287f, -0.237374f,
        -0.221212f, -0.180808f, -0.140404f, -0.053557f,
    };

    static float cascade(float x, CascadeState& states,
                         const std::array<float, 8>& coefficients) {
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
