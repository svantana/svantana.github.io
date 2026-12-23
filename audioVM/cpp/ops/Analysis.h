#pragma once

#include "../Operator.h"

#include <algorithm>
#include <array>
#include <cmath>

using namespace AudioVM;

// Streaming zero-crossing pitch tracker.  A fixed 3-pole filter suppresses
// the DC offset, negative-to-nonnegative crossings are recorded with
// interpolated time and slope, and each block searches recent crossing
// intervals for a consistent fundamental frequency.
class PitchTrack : public Operator {
public:
    enum In { Input, Threshold, NumInputs };
    enum Out { F0, Salience, NumOutputs };

    std::string getPortName(Port::Dir dir, int index) override {
        static constexpr cStr inputs[] = {"input", "threshold"};
        static constexpr cStr outputs[] = {"f0", "salience"};
        return dir == Port::In ? inputs[index] : outputs[index];
    }

    Port::Rate getPortRate(Port::Dir dir, int index) override {
        return dir == Port::In && index == Input ? Port::Full : Port::Block;
    }

    int getNumPorts(Port::Dir dir) override {
        return dir == Port::In ? NumInputs : NumOutputs;
    }

    void init(const std::vector<Buffer>&) override { updateCoefs(); }

    void reset() override {
        mXPrev = 0.0;
        mY1 = mY2 = mY3 = 0.0;
        mPrev = 0.0;
        mSampleCount = 0;
        mNumCrossings = 0;
    }

    void process(Buffer* in, Buffer* out, int numSamples) override {
        if (mCoefSamplerate != mSamplerate) updateCoefs();
        const double sr = static_cast<double>(mSamplerate);
        const double threshold = in[Threshold].hasData()
            ? static_cast<double>(in[Threshold].value()) : 0.8;
        const int N = std::min(numSamples, in[Input].numSamples);
        const float* x = in[Input].data();

        for (int n = 0; n < N; ++n) {
            const double xn = x[n];
            const double y = (xn - mXPrev) - mA1 * mY1 - mA2 * mY2 - mA3 * mY3;
            mXPrev = xn;
            mY3 = mY2;
            mY2 = mY1;
            mY1 = y;
            if (mPrev < 0.0 && y >= 0.0) {
                const double frac = y / std::max(1e-9, y - mPrev);
                const double t = (static_cast<double>(mSampleCount - 1) + frac) / sr;
                mCrossings[mNumCrossings % HistorySize] = {t, y - mPrev};
                ++mNumCrossings;
            }
            mPrev = y;
            ++mSampleCount;
        }

        double f0 = 0.0;
        double bestScore = threshold;
        if (mNumCrossings > 0) {
            const long long i = mNumCrossings - 1;
            const Crossing& ci = crossing(i);
            for (int d = 1; d < std::min<long long>(4, i); ++d) {
                const Crossing& cd = crossing(i - d);
                const double dt = ci.t - cd.t;
                const double score0 = 1.0 - 0.6 * std::abs(ci.slope - cd.slope) /
                    (std::abs(ci.slope) + std::abs(cd.slope));
                if (dt < kMinPeriod || score0 < threshold) continue;
                if (dt > kMaxPeriod) break;
                for (int p = d + 1; p < std::min<long long>(3 * d + 1, i); ++p) {
                    const Crossing& cp = crossing(i - p);
                    const double dt2 = cd.t - cp.t;
                    const double score = score0 * (1.0 - 4.0 * std::abs(dt2 / dt - 1.0)) /
                        (1.0 + 4.0 * dt);
                    if (score > bestScore) {
                        bestScore = score;
                        f0 = 2.0 / (dt + dt2);
                    }
                    if (dt2 > 1.1 * dt) break;
                }
                if (f0 > 0.0) break;
            }
        }
        out[F0].value() = static_cast<float>(f0);
        out[Salience].value() = static_cast<float>(bestScore);
    }

private:
    struct Crossing {
        double t;
        double slope;
    };
    static constexpr int HistorySize = 16;
    static constexpr double kMinPeriod = 1.0 / 800.0;
    static constexpr double kMaxPeriod = 1.0 / 80.0;

    const Crossing& crossing(long long index) const {
        return mCrossings[index % HistorySize];
    }

    void updateCoefs() {
        const double sr = static_cast<double>(mSamplerate);
        static constexpr double kPi = 3.14159265358979323846;
        static constexpr double kPoleFreqs[] = {100.0, 400.0, 800.0};
        double p[3];
        for (int k = 0; k < 3; ++k)
            p[k] = std::exp(-kPoleFreqs[k] * kPi * 2.0 / sr);
        mA1 = -(p[0] + p[1] + p[2]);
        mA2 = p[0] * p[1] + p[0] * p[2] + p[1] * p[2];
        mA3 = -(p[0] * p[1] * p[2]);
        mCoefSamplerate = mSamplerate;
    }

    std::array<Crossing, HistorySize> mCrossings{};
    double mA1 = 0.0, mA2 = 0.0, mA3 = 0.0;
    double mXPrev = 0.0;
    double mY1 = 0.0, mY2 = 0.0, mY3 = 0.0;
    double mPrev = 0.0;
    long long mSampleCount = 0;
    long long mNumCrossings = 0;
    float mCoefSamplerate = 0.f;
};
