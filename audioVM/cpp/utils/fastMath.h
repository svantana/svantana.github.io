#pragma once

namespace Fast {

// use this for when input is guaranteed ~[0,1]
static inline float unitSin_noWrap(float x) {
    float b = x * (1-x);
    return b * (.5f-x) * (12.63816744f + b * (35.870132f + 56.16403226f * b));
}
static inline float unitSin(float x) {
    return unitSin_noWrap(x - floorf(x));
}

typedef union { float f; uint32_t u; } f32u32;
static inline float exp2(float x) {
    const float magic = 12582912.0f;   // 1.5 * 2^23
    f32u32 t = { x + magic };          // low mantissa bits now hold round(x)
    float  f = x - (t.f - magic);      // f in [-0.5, 0.5]

    // Polynomial for 2^f (Horner)
    float b = f * (1 - f); // 0 at both endpoints
    float q = (-0.30684826f - 0.07943862f * f) + b * (0.01274963f + 0.00187932f * f);
    f32u32 p = { (1.0f + f) + b * q };

    p.u += t.u << 23;                  // add integer part into the exponent field
    return p.f;
}
static inline float log2(float x) {
    f32u32 v = { x };
    float e = (float)((int32_t)(v.u >> 23) - 127);   // exponent
    v.u = (v.u & 0x007FFFFFu) | 0x3F800000u;         // mantissa m in [1, 2)
    float u = v.f - 1.0f;                            // u in [0, 1)
    float b = u * (1.0f - u);                        // exactly 0 at both ends
    float s = 0.43663611f + u * (-0.22741386f + u * 0.06925788f);

    return e + (u + b * s);
}

} // end namespace Fast
