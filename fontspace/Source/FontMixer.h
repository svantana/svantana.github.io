//
//  FontMixer.h
//  FontMix (App)
//
//  Created by Svante Stadler on 2018-03-18.
//

#ifndef FontMixer_h
#define FontMixer_h

//#include "../JuceLibraryCode/JuceHeader.h"
#include <vector>
#include <assert.h>
#include "TTF.h"

#define DO_NORMALIZE_BEZIER (0)

/*
struct PF {
    PF() { x=y=0; }
    PF(float ax, float ay) { x=ax; y=ay; }
    float x,y;
    PF operator+ (PF other) const noexcept { return PF(x + other.x, y + other.y); }
    PF& operator+= (PF other) noexcept     { x += other.x; y += other.y; return *this; }
    PF operator- (PF other) const noexcept { return PF (x - other.x, y - other.y); }
    PF& operator-= (PF other) noexcept     { x -= other.x; y -= other.y; return *this; }
    PF operator- () const noexcept { return PF (-x, -y); }
    PF operator* (float k) const noexcept  { return PF(k*x,k*y); }
    PF operator* (PF other) const noexcept { return PF(x * other.x, y * other.y); }
    bool operator== (PF other) const noexcept { return x==other.x && y==other.y; }
    bool operator!= (PF other) const noexcept { return x!=other.x || y!=other.y; }
};
static PF operator* (float k, PF p) noexcept      { return p * k; }
typedef std::vector<PF> PFV;
*/
typedef Utility::TTFCore::vec2f PF;
typedef std::vector<Utility::TTFCore::vec2f> PFV;

extern void pfvBoundingBox(PFV& x, PF& pMin, PF& pMax);
extern void PFSwap(PF& a, PF& b);
extern float PFDist(PF& a, PF& b);
extern PF PFMin(PF& a, PF& b);
extern PF PFMax(PF& a, PF& b);

struct vPair {
    vPair() {}
    vPair(short ax, short ay) { x=ax; y=ay; }
    vPair operator+ (vPair other) const { return vPair (x + other.x, y + other.y); }
    vPair operator- (vPair other) const { return vPair (x - other.x, y - other.y); }
    bool operator== (vPair other) const { return x==other.x && y==other.y; }
    bool operator!= (vPair other) const { return x!=other.x || y!=other.y; }
    short x,y;
};

struct GlyphData {
    struct Sub {
        Sub() { wasScaled=false; wasReversed=false; }
        Sub(int N) { points.reserve(N); cp0.reserve(N); cp1.reserve(N); wasScaled=false; wasReversed=false; }
        PFV points, cp0, cp1;
        PF pMin, pMax;
        bool wasScaled, wasReversed;
        void clear() { points.clear(); cp0.clear(); cp1.clear(); wasScaled=false; wasReversed=false; }
        void reverse() {
            int N = points.size();
            for (int i=0; i<N/2; i++) {
                int i2 = N-i-1;
                PFSwap(points[i], points[i2]);
                PFSwap(cp0[i], cp1[i2]);
                PFSwap(cp1[i], cp0[i2]);
            }
            if (N&1) {
                int iMid = (N-1)/2;
                PFSwap(cp0[iMid], cp1[iMid]);
            }
            wasReversed = !wasReversed;
        }
#if DO_NORMALIZE_BEZIER
        void scaleControls() {
            if (wasScaled) { assert("Warning: about to re-scale!"); return; }
            int N = points.size();
            for (int i=0; i<N; i++) {
                int iP = (i+N-1)%N;
                float normCoef = 1.f/(1e-20f + PFDist(points[iP], points[i]));
                cp0[i]  = normCoef * (cp0[i ]-points[i ]);
                cp1[iP] = normCoef * (cp1[iP]-points[iP]);
            }
            wasScaled = true;
        }
#endif
    };
    std::vector<Sub> subs;
    PF fMin, fMax;
    void clear() { subs.clear(); }
    void box() {
        for (int i=0; i<subs.size(); i++) {
            pfvBoundingBox(subs[i].points, subs[i].pMin, subs[i].pMax);
            if (i==0) { fMin = subs[i].pMin; fMax = subs[i].pMax; }
            else { fMin = PFMin(fMin, subs[i].pMin); fMax = PFMax(fMax, subs[i].pMax); }
        }
    }
    PF getMid() { return .5f * (fMin+fMax); }
    float getScale() {
        float maxDist = std::max(fMax.x-fMin.x, fMax.y - fMin.y);
        assert(maxDist>=0 && maxDist<1e10f);
        return 1.f / std::max(1e-30f, maxDist);

    }
};
struct GlyphPairMap {
    struct Sub {
        PFV map;
        vPair pair;
    };
    GlyphData *A, *B;
    std::vector<Sub> maps;
};

extern float pfvArea(PFV& pfv);
extern void interpolateGlyphData(GlyphData& A, GlyphData& B, GlyphPairMap& M, float ipCoef, GlyphData& C);
extern void mapGlyphDataPair(GlyphData& A, GlyphData& B, GlyphPairMap& pairObj, float shapeFactor=0.f);
extern void contourToGlyph(Utility::TTFCore::ContourData& contour, GlyphData& glyph);
extern void scaleGlyphData(GlyphData& glyph, float scale);
extern void addGlyphDataToCoordVector(GlyphData &G, std::vector<float>& dst, PF offset);

#endif /* FontMixer_hpp */
