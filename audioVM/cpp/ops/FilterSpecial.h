#pragma once

namespace Filter {

// MARK: Ladder4
class Ladder4 { // Moog-style 4-pole lowpass ladder filter
public:
    static const int MaxNumChannels = 2, Order = 4;
    void reset();
    void softReset(float amount);
    void process(const float * const* inBufs, float * const* outBufs, size_t numChannels, size_t numSamples);
    void processInplace(float * const* inBufs, size_t numChannels, size_t numSamples);
    void set(float freq, float unitRez);
    
    struct Coefs {
        Coefs() { lpCoef = lpCoef2 = fbCoef = 0; }
        float lpCoef, lpCoef2, fbCoef;
    };
    struct ChannelState {
        ChannelState() { reset(); }
        float s[Order], satOut; //, satGain;
        double prevX, prevAD;
        void reset() {
            for (int o = 0; o < Order; o++) { s[o] = 0.f; }
            //satGain = 1.f;
            satOut = 0;
            prevX = prevAD = 0;
        }
        void softReset(float amount);
    };
    float mParamLowpass = .02f;
    
private:
    Coefs mCoefTrg, mCoefs;
    
    struct Design { float freq, rez; } mDesign;
    static Coefs design(Design d);
    
    ChannelState mChannelStates[MaxNumChannels];
};

void Ladder4::reset() {
    for (int ch = 0; ch < MaxNumChannels; ch++) {
        mChannelStates[ch].reset();
    }
}
void Ladder4::softReset(float amount) {
    for (int ch = 0; ch < MaxNumChannels; ch++) {
        mChannelStates[ch].softReset(amount);
    }
}

static inline float tabLerp(float *x, int tabSize, float pos) {
    int i = std::min(tabSize-2, (int)pos);
    float d = pos-(float)i;
    return x[i] * (1-d) + x[i+1] * d;
}
static inline float clamp(float x, float lo=0, float hi=1) {
    return std::max(lo, std::min(hi, x));
}
static inline void arrayLowpass(void *vDst, const void *vTrg, float coef, int numBytes) {
    float *fDst = (float*)vDst; const float *fTrg = (const float*)vTrg;
    int N = numBytes / sizeof(float);
    for (int i = 0; i < N; i++) {
        fDst[i] += coef * (fTrg[i] - fDst[i]);
    }
}

Ladder4::Coefs Ladder4::design(Design design) {
    float freq = design.freq, unitRez = design.rez;
    Coefs T;
#if 1
    const float kTabMaxFreq = 0.4;
    const int kTabSize = 64;
    float kLpCoef0Tab[64]={0.f,0.038745f,0.0753232f,0.109909f,0.142712f,0.173858f,0.203509f,0.231772f,0.258766f,0.284591f,0.309338f,0.333097f,0.355937f,0.377927f,0.399138f,0.419623f,0.439438f,0.458634f,0.477257f,0.495351f,0.512957f,0.53011f,0.546851f,0.563211f,0.579222f,0.594915f,0.610316f,0.625459f,0.640366f,0.655063f,0.669577f,0.683931f,0.698149f,0.712256f,0.726274f,0.740228f,0.754153f,0.745161f,0.73594f,0.733092f,0.732372f,0.732726f,0.733697f,0.735047f,0.736638f,0.73838f,0.740214f,0.742097f,0.744001f,0.745902f,0.747787f,0.749642f,0.751459f,0.753231f,0.754952f,0.756619f,0.758229f,0.759781f,0.761272f,0.762703f,0.764072f,0.76538f,0.766626f,0.76781f};
    float kLpCoef1Tab[64]={0.f,0.0387169f,0.0752631f,0.109893f,0.142678f,0.173851f,0.203485f,0.231753f,0.258749f,0.284579f,0.309337f,0.333085f,0.355925f,0.377924f,0.399128f,0.419614f,0.439429f,0.458625f,0.477249f,0.495343f,0.512948f,0.530109f,0.546848f,0.563206f,0.579214f,0.594906f,0.610312f,0.625449f,0.640355f,0.655051f,0.669564f,0.683917f,0.698131f,0.712233f,0.726243f,0.740181f,0.754032f,0.835825f,0.916626f,0.977557f,1.0313f,1.08097f,1.12792f,1.17284f,1.21611f,1.25798f,1.2986f,1.33807f,1.37646f,1.41381f,1.45013f,1.48543f,1.51973f,1.553f,1.58525f,1.61645f,1.64659f,1.67564f,1.7036f,1.73043f,1.75611f,1.78063f,1.80396f,1.82608f};
    float kRezScaleTab[64]={4.f,4.07845f,4.15425f,4.22728f,4.29732f,4.36417f,4.42764f,4.48754f,4.54369f,4.59591f,4.64401f,4.68782f,4.72719f,4.76195f,4.79194f,4.81702f,4.83705f,4.8519f,4.86146f,4.8656f,4.86424f,4.85728f,4.84464f,4.82626f,4.80208f,4.77206f,4.73619f,4.69443f,4.64681f,4.59333f,4.53404f,4.46898f,4.39823f,4.32187f,4.24f,4.15276f,4.06029f,3.99881f,3.99726f,3.99569f,3.9941f,3.9924f,3.99064f,3.98883f,3.98695f,3.98499f,3.98295f,3.98085f,3.97866f,3.9764f,3.97405f,3.97163f,3.96912f,3.96653f,3.96385f,3.96108f,3.95823f,3.95527f,3.95221f,3.94904f,3.94576f,3.94236f,3.93882f,3.93516f};
    
    freq -= std::max(0.f, freq - kTabMaxFreq) * clamp(unitRez);
    float tabPos = std::min(kTabMaxFreq, freq) * (kTabSize - 1) / kTabMaxFreq;
    T.lpCoef = tabLerp(kLpCoef0Tab , kTabSize, tabPos);
    T.lpCoef2= tabLerp(kLpCoef1Tab , kTabSize, tabPos);
    T.fbCoef = tabLerp(kRezScaleTab, kTabSize, tabPos) * unitRez;
    if (freq > kTabMaxFreq) {
        T.lpCoef = 1 - (1-T.lpCoef) * kTabMaxFreq / freq;
    }
#else
    T.lpCoef = 1 - 1 / (1 + 5 * freq * (1 + 7 * freq));
    T.lpCoef2 = T.lpCoef;
    T.fbCoef = unitRez * (4 - 1.3f * (1 - powf(T.lpCoef, 4.f))); // (1 + 3 * (1 - powf(T.lpCoef, 3.f)));
#endif
    return T;
}
void Ladder4::set(float freq, float unitRez) {
    mDesign = {.freq=freq, .rez=unitRez};
    mCoefTrg = design(mDesign);
}

inline double satAD(double x) {
    double a = fabs(x), x2 = x * x;
    return x2 * (1 + a) / (x2 + 2 * (1 + a));
}

static inline float ladder4Process(const Ladder4::Coefs &C, Ladder4::ChannelState &S, float x) {
    float compGain = 1 + C.fbCoef / (1 + C.fbCoef);
    float input = compGain * x - C.fbCoef * S.satOut; // some gain compensation
    S.s[0] += C.lpCoef  * (input  - S.s[0]);
    S.s[1] += C.lpCoef  * (S.s[0] - S.s[1]);
    S.s[2] += C.lpCoef  * (S.s[1] - S.s[2]);
    S.s[3] += C.lpCoef2 * (S.s[2] - S.s[3]);
#if 1
    double satIn = (double)S.s[3], satEps = fabs(S.prevX) * 2e-8 + 1e-14;
    satIn += satEps * (1 - 2 * (satIn < S.prevX));
    double ad = satAD(satIn);
    S.satOut = (float)((ad - S.prevAD) / (satIn - S.prevX));
    S.prevX = satIn;
    S.prevAD = ad;
#elif 1
    float x = S.s[3], a1 = 1+fabsf(x), eps2 = 1e-4f, dx = x - S.prevX;
    float numF = x*x*a1, den = x*x+2*a1, d2 = den * den
    float numf = (d2-4*a1) * (1-2*(x<0));
    float F=numF/den, f = numf/d2; // fi = (F-S.prevAD) / dx;
    float y = ((F-S.prevAD)*dx + f*eps2) / (eps2 + dx * dx);
#else
    float satTrg = 1 / (1 + C.satCoef * fabsf(S.s[3]));
    S.satGain += .2f * (satTrg - S.satGain);
    S.satOut = S.s[3] * S.satGain;
#endif
    return S.satOut;
}
void Ladder4::ChannelState::softReset(float amount) {
    float scale = 1 - amount;
    for (int o = 0; o < Order; o++) { s[o] *= scale; }
    //satGain += amount * (1.f - satGain);
    satOut *= scale; prevX *= scale;
    prevAD = satAD(prevX);
}

void Ladder4::process(const float * const* inBufs, float * const* outBufs, size_t numChannels, size_t numSamples) {
    Coefs C = mCoefs, &cTrg = mCoefTrg;
    ChannelState states[MaxNumChannels];
    for (size_t ch = 0; ch < numChannels; ch++) {
        states[ch] = mChannelStates[ch];
    }
    for (size_t i = 0; i < numSamples; i++) {
        arrayLowpass(&C, &cTrg, mParamLowpass, sizeof(C));
        for (size_t ch = 0; ch < numChannels; ch++) {
            outBufs[ch][i] = ladder4Process(C, states[ch], inBufs[ch][i]);
        }
    }
    DEBUGCHECK(fabsf(outBufs[0][numSamples-1]) < 1000);
    mCoefs = C;
    for (size_t ch = 0; ch < numChannels; ch++) {
        mChannelStates[ch] = states[ch];
    }
}

} // end namespace Filter
