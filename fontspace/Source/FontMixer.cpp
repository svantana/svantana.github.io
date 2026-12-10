//
//  FontMixer.cpp
//  FontMix (App)
//
//  Created by Svante Stadler on 2018-03-18.
//

#include "FontMixer.h"

#include <math.h>
#include <algorithm>    // std::reverse

int wrap(int x, int i0, int i1) {
    while (x<i0) { x += (i1-i0); }
    while (x>=i1) { x -= (i1-i0); }
    return x;
}

void contourToGlyph(Utility::TTFCore::ContourData& contour, GlyphData& glyph)
{
    glyph.subs.clear();
    std::vector<int> endPointInds(1,-1);
    for (int i=0; i<contour.size(); i++) {
        if (contour[i].endPoint) {
            endPointInds.push_back(i);
        }
    }
    for (int s=0; s<endPointInds.size()-1; s++) {

        int i0 = endPointInds[s]+1, i1 = endPointInds[s+1]+1;
        int iStart = -1;
        for (int i=i0; i<i1; i++) { // find first
            if (contour[i].OnCurve()) {
                iStart=i; break;
            }
        }
        if (iStart<0 || i1<i0+2) { // not valid subglyph
            continue;
        }
        GlyphData::Sub S;
        const PF dummy(0.f,0.f);
        S.points.push_back(contour[iStart].pos);
        S.cp0.push_back(dummy);
        S.cp1.push_back(dummy);

        int i=iStart;
        do {
            int iPrev = i;
            i = wrap(i+1, i0,i1);
            PF pNew = contour[i].pos, pOld = S.points.back();
            if (contour[iPrev].OnCurve()) {
                if (contour[i].OnCurve()) { // linear
                    const float cpRatio = 0.33f;
                    S.cp1[S.cp1.size()-1] = cpRatio * pNew + (1-cpRatio)*pOld;
                    if (i!=iStart) {
                        S.points.push_back(pNew);
                        S.cp0.push_back(cpRatio * pOld + (1-cpRatio)*pNew);
                        S.cp1.push_back(dummy);
                    } else {
                        S.cp0[0] = (cpRatio * pOld + (1-cpRatio)*pNew);
                    }
                }
            } else {
                PF pMid = contour[iPrev].pos;
                if (contour[i].OnCurve()==false) { // add interpolated point
                    pNew = .5f * (pNew + pMid);
                }
                S.cp1[S.cp1.size()-1] = pOld + .6666f * (pMid-pOld);
                if (i!=iStart) {
                    S.points.push_back(pNew);
                    S.cp0.push_back(pNew + .6666f * (pMid-pNew));
                    S.cp1.push_back(dummy);
                } else {
                    S.cp0[0] = (pNew + .6666f * (pMid-pNew));
                }
            }
            assert(S.cp0.size()==S.points.size() && S.cp1.size()==S.points.size());
            assert(S.points.size()<=1+i1-i0);
        } while (i!=iStart);
        // close loop
        //int N = S.points.size();

#if DO_NORMALIZE_BEZIER
        S.scaleControls(); // scale control points
#endif

        // orientate polygon to clockwise
        float area = pfvArea(S.points);
        if (area>0) {
            S.reverse();
        }
        glyph.subs.push_back(S);
    }
}

void scaleGlyphData(GlyphData& glyph, float scale) {
    for (int s=0; s<glyph.subs.size(); s++) {
        GlyphData::Sub& S = glyph.subs[s];
        for (int i=0; i<S.points.size(); i++) {
            S.points[i] *= scale;
            S.cp0[i] *= scale;
            S.cp1[i] *= scale;
        }
    }
}

inline void addPFToCoordVector(PF p, std::vector<float>& dst) {
    dst.push_back(p.x);
    dst.push_back(p.y);
}
void addGlyphDataToCoordVector(GlyphData &G, std::vector<float>& dst, PF offset) {
    for (int s=0; s<G.subs.size(); s++) {
        GlyphData::Sub S = G.subs[s];
        if (S.wasReversed) {
            S.reverse();
        }
        int N = S.points.size();
        for (int i=0; i<N; i++) {
            int iN = (i+1)%N;
#if DO_NORMALIZE_BEZIER
            float L = PFDist(S.points[i],S.points[iN]);
            addPFToCoordVector(offset + S.points[i], dst);
            addPFToCoordVector(offset + S.points[i] + L*S.cp1[i], dst);
            addPFToCoordVector(offset + S.points[iN] + L*S.cp0[iN], dst);
#else
            addPFToCoordVector(offset + S.points[i], dst);
            addPFToCoordVector(offset + S.cp1[i], dst);
            addPFToCoordVector(offset + S.cp0[iN], dst);
#endif
        }
        dst.push_back(1e25f);
    }
}

float pfvArea(PFV& pfv) {
    int N = pfv.size();
    float area = (pfv[0].x - pfv[N-1].x)*(pfv[0].y + pfv[N-1].y); //(x2 − x1)(y2 + y1)
    for (int n=1; n<N; n++) {
        area += (pfv[n].x - pfv[n-1].x)*(pfv[n].y + pfv[n-1].y);
    }
    return area;
}
PF PFMin(PF& a, PF& b) {
    return PF(std::min(a.x, b.x), std::min(a.y, b.y) );
}
PF PFMax(PF& a, PF& b) {
    return PF(std::max(a.x, b.x), std::max(a.y, b.y) );
}
float PFDist(PF& a, PF& b) {
    PF d = a-b;
    return sqrtf(d.x*d.x + d.y*d.y);
}
void PFSwap(PF& a, PF& b) {
    PF tmp=a; a=b; b=tmp;
}

// =================================================== xOut = (xIn-mean)/std =================================
void pfvBoundingBox(PFV& x, PF& pMin, PF& pMax) {
    int N = x.size();
    if (N<1) { return; }
    pMin = x[0], pMax = x[0];
    for (int i=1; i<N; i++) {
        pMin = PFMin(x[i], pMin);
        pMax = PFMax(x[i], pMax);
    }
}
float PFmax(PF p) { return std::max(p.x, p.y); }
void normalizePFVPair(PFV& A, PFV& B, PFV& Aout, PFV& Bout) {
    PF aMin, aMax, bMin, bMax;
    pfvBoundingBox(A, aMin, aMax);
    pfvBoundingBox(B, bMin, bMax);
    PF aMid = .5f * (aMin+aMax), bMid = .5f * (bMin + bMax);
    PF aSize = aMax-aMin, bSize = bMax-bMin;
    float aMult = 1.f / PFmax(aSize);
    float bMult = 1.f / PFmax(bSize);
    
}

void normalizeSub(GlyphData::Sub& subIn, GlyphData::Sub& subOut) {
    int N = subIn.points.size();
    subOut = subIn;
    if (N<1) { return; }
#if 1
    PF pMin, pMax;
    pfvBoundingBox(subIn.points, pMin, pMax);
    PF pMid = .5f * (pMin+pMax);

    PF pScale = PF(1.f,1.f) * (1.f / std::max(pMax.x-pMin.x, pMax.y-pMin.y));
    for (int i=0; i<N; i++) {
        subOut.points[i] = (subIn.points[i]-pMid) * pScale;
        subOut.cp0[i] = (subIn.cp0[i]-pMid) * pScale;
        subOut.cp1[i] = (subIn.cp1[i]-pMid) * pScale;
    }
#else
    PF sum1(0.f, 0.f), sum2(0.f, 0.f);
    //PF pPrev = pvfIn.back();
    for (int i=0; i<pfvIn.size(); i++) {
        sum1 += pfvIn[i];
        sum2 += pfvIn[i] * pfvIn[i];
    }
    PF mean = sum1 * (1.f/pfvIn.size());
    PF var  = sum2 * (1.f/pfvIn.size()) - mean*mean;

    for (int i=0; i<N; i++) {
        pfvOut[i] = PF((pfvIn[i].x - mean.x)/sqrtf(var.x), (pfvIn[i].y - mean.y)/sqrtf(var.y));
    }
#endif

#if 0
    std::vector<float> lineProgress(N);
    lineProgress[0] = 0.f;
    for (int i=1; i<N; i++) {
        lineProgress[i] = lineProgress[i-1] + PFDist(pfvOut[i-1], pfvOut[i]);
    }
    float totLineLength = lineProgress[N-1] + PFDist(pfvOut[N-1], pfvOut[0]);
    float normCoef = 1.f / (1e-25f + totLineLength);
    for (int i=0; i<N; i++) {
        lineProgress[i] *= normCoef;
    }
    PFV filt(N);
    for (int i=0; i<N; i++) {
        PF filtSum = PF(0.f,0.f); float wSum = 0.f;
        for (int k=0; k<N; k++) {
            float dist = std::min(fabsf(lineProgress[k]-lineProgress[i]), fabsf(1.f + lineProgress[k]-lineProgress[i]));
            float w = 1.f / (.2f + dist);
            filtSum += w * pfvOut[k];
            wSum += w;
        }
        filt[i] = pfvOut[i] - (.6f/wSum) * filtSum;
    }
    pfvOut = filt;
#endif
}

float PFangleUnit(PF p) {
    return 0.63661977f * atan2f(p.x, p.y);
}
float subAngle(GlyphData::Sub& S, int i) {
    int N = S.points.size();
    int iP = (i+N-1)%N, iN = (i+1)%N;
    float angle = PFangleUnit(S.points[iN]-S.points[i]) - PFangleUnit(S.points[i]-S.points[iP]);
    return angle - roundf(angle);
}

inline float vertDist(GlyphData::Sub& A, GlyphData::Sub& B, int a, int b, float shapeFactor) {
    PFV &pA = A.points, &pB = B.points;
    float dist = PFDist(pA[a], pB[b]);
    float turnDist = fabsf(subAngle(A,a)-subAngle(B,b));
    return (1-shapeFactor)*dist + shapeFactor*turnDist;
}
inline float vertDist(PFV& A, PFV& B, float iA, float iB) {
    int nA = A.size(), nB = B.size();
    int iA0 = iA, iB0 = iB;
    float iAd = iA-iA0, iBd = iB-iB0;
    PF aIP = (1.f-iAd) * A[iA0] + iAd * A[(iA0+1)%nA];
    PF bIP = (1.f-iBd) * B[iB0] + iBd * A[(iB0+1)%nB];
    float dist = PFDist(aIP, bIP);
    return dist;
}
float projectInterval(PF& a0, PF& a1, PF& b, float clampLo=0.f, float clampHi=1.f) {
    PF a1n = a1-a0, bn = b-a0;
    float pos = dot(a1n, bn) / (1e-25f + dot(a1n, a1n));
    float posClamped = std::max(clampLo, std::min(clampHi, pos));
    return posClamped;
}

void pfvFilter(PFV& I, PFV& O, float range, float lpGain) {
    int N = I.size();
    O.resize(N);
    std::vector<float> P(N), W(N);
    P[0] = PFDist(I[0], I[N-1]);
    for (int i=1; i<N; i++) {
        P[i] = P[i-1] + PFDist(I[i],I[i-1]);
    }
    W[0] = P[1], W[N-1] = P[0] + P[N-1]-P[N-2];
    for (int i=1; i<N-1; i++) {
        W[i] = P[i+1]-P[i-1];
    }
    // TODO
}

PF pfvCenter(PFV& P) {
    int N = P.size();
    PF pfSum(0.f,0.f);
    float wSum = 0.f;
    float prevDist = PFDist(P[0], P[N-1]);
    for (int i=0; i<N; i++) {
        float dist = PFDist(P[i+1],P[i-1]);
        float w = .5f * (dist + prevDist);
        pfSum = w * P[i];
        wSum += w;
        prevDist = dist;
    }
    return pfSum * (1.f/wSum);
}

// ===================================================  map from A to B so that A[map[b]] ~= B[b], b~[0,nB-1] ==============
void makeSubPairMap(GlyphData::Sub& A, GlyphData::Sub& B, PFV& map, float shapeFactor=0.f) {
    PFV &pA = A.points, &pB = B.points;
    int nA = pA.size(), nB = pB.size();
    map.resize(nB);
#if 0
    vPair stepSizes[] = {vPair(1,0), vPair(0,1)};
    float stepCostMult[] = {1.f, 1.f};
#else
    vPair stepSizes[] = {vPair(1,0), vPair(0,1), vPair(1,1)};
    float stepCostMult[] = {1.f, 1.f, 1.f};
#endif
    const int kNumSteps = sizeof(stepSizes)/sizeof(stepSizes[0]);

    int mA = 2*nA, mB = nB+1;
    //#define _i2pair(i) (vPair((i)%mA, (i)/mA))
    std::vector< std::vector<float> > distMat(mA, std::vector<float>(mB));
    for (int a=0; a<nA; a++) {
        for (int b=0; b<nB; b++) {
            distMat[a][b] = distMat[nA+a][b] = (1-shapeFactor) * PFDist(pA[a],pB[b]) + shapeFactor;
        }
        distMat[a][nB] = distMat[nA+a][nB] = PFDist(pA[a], pB[0]);
    }
    std::vector< std::vector<float> > distAcc(mA, std::vector<float>(mB));
    std::vector< std::vector<vPair> > backPtrs(mA, std::vector<vPair>(mB));
    std::vector<vPair> optPath(nA+nB+2); int numPathSteps=0;
    float minCost = 1e25f;
    for (int a0=0; a0<nA; a0++) {
        for (int a=0; a<mA; a++) { for (int b=0; b<mB; b++) { distAcc[a][b] = 1e25f; backPtrs[a][b] = vPair(-10000,-10000); }} // for debugging purposes, not needed!
        
        int a = a0;
        distAcc[a][0] = distMat[a][0]*0.f; // we're gonna count this again at the end, let's not double
        for (int b=1; b<nB; b++) {
            //int ind = _ab2i(a,b), indP = _ab2i(a,b-1);
            distAcc [a][b] = distMat[a][b] + distAcc[a][b-1];
            backPtrs[a][b] = vPair(a,b-1);
        }
        for (int a=a0+1; a<=a0+nA; a++)
        {
            //int ind = _ab2i(a,0);
            distAcc[a][0] = distMat[a][0] + distAcc[a-1][0];
            backPtrs[a][0] = vPair(a-1,0);
            for (int b=1; b<=nB; b++)
            {
                vPair minPrevPair = vPair(-1,-1);
                float minVal = 1e25f;
                for (int s=0; s<kNumSteps; s++)
                {
                    vPair pairPrev = vPair(a,b) - stepSizes[s];
                    float accVal = distAcc[pairPrev.x][pairPrev.y] + stepCostMult[s] * distMat[a][b];
                    if (accVal<minVal)
                    {
                        minVal = accVal;
                        minPrevPair = pairPrev;
                    }
                }
                assert(minPrevPair != vPair(a,b)); // we have to move!
                distAcc[a][b] = minVal;
                backPtrs[a][b] = minPrevPair;
            }
        }
        //int lastInd = (nB-1)*nA + ((a0+nA-1)%nA);
        vPair lastPair(a0+nA,nB);
        float totCost = distAcc[lastPair.x][lastPair.y];
        if (totCost<minCost) {
            minCost = totCost;
            // ============ follow backPtrs
            vPair pair = lastPair;
            vPair pair0(a0,0);
            optPath[0] = pair;
            int step = 1;
            while (pair!=pair0) {
                assert(pair != backPtrs[pair.x][pair.y]);
                pair = backPtrs[pair.x][pair.y];
                if ((pair.x>=0 && pair.x<=a0+nA && pair.y>=0 && pair.y<=nB && step<optPath.size())==false) {
                    printf("Invalid backPtr: pair = <%d,%d>, a0=%d, nA=%d, nB=%d, step=%d, optPathSize=%d\n", pair.x, pair.y, a0,nA,nB,step,(int)optPath.size());
                    assert(false);
                }
                optPath[step] = pair;
                step++;
            }
            numPathSteps = step;
        }
    }
    while (numPathSteps>0 && (optPath[numPathSteps-1].x%nA)==(optPath[0].x%nA) && (optPath[numPathSteps-1].y%nB)==(optPath[0].y%nB)) { // shouldn't happen but this is more safe & convenient than the "real" fix :)
        numPathSteps--;
    }
    map.resize(numPathSteps);
    for (int i=0; i<numPathSteps; i++) {
        vPair P = optPath[numPathSteps-1-i];
        map[i] = PF(P.x % nA, P.y % nB);
    }
    if (numPathSteps==0) {
        printf("Warning: map from %d to %d verts gave mapSize=0\n", nA,nB);
        return;
    }

    // safety: check for duplicates
    for (int i=0; i<numPathSteps; i++) {
        int i1 = (i+1)%numPathSteps;
        assert( map[i] != map[i1] );
    }

    // interpolate
    int ind0 = 0;
    int procDim = -1;
    for (int i=numPathSteps-1; i>0 && (map[i].x == map[0].x || map[i].y == map[0].y); i--) {
        ind0 = i;
        procDim = (map[i].x == map[0].x) ? 0 : 1;
    }
    //int lastInd = (ind0==0) ? numPathSteps : ind0;
    int ind1 = (ind0==0) ? 1 : 0;
    while (ind1<numPathSteps)
    {
        while (ind1<numPathSteps && (map[ind1].x == map[ind0].x || map[ind1].y == map[ind0].y)) {
            procDim = (map[ind1].x == map[ind0].x) ? 0 : 1;
            ind1++;
        }
        assert(procDim<0 || ((ind1-ind0+numPathSteps)%numPathSteps)>1);
        if (procDim==0) { // =========================================== work on A
            int a = map[ind0].x;
            float minVal=1e25f; int minInd=-1;
            // 1. find midpoint
            for (int i=ind0; i!=(ind1%numPathSteps); i=(i+1)%numPathSteps) {
                assert(map[i].x==a);
                float dist = distMat[a][map[i].y];
                if (dist < minVal) {
                    minVal = dist;
                    minInd = i;
                }
            }
            PF Amid = pA[a], Anext = pA[(a+1)%nA], Aprev = pA[(a+nA-1)%nA];
            float posLim = .49f;
            for (int i=ind0; i!=minInd; i=(i+1)%numPathSteps) {
                float pos = projectInterval(Amid, Aprev, pB[map[i].y], std::min(posLim,.01f), posLim);
                map[i].x = map[i].x - pos;
                posLim = .99f * pos;
            }
            posLim = .49f;
            for (int i = (ind1+numPathSteps-1)%numPathSteps; i!=minInd; i=(i+numPathSteps-1)%numPathSteps ) {
                float pos = projectInterval(Amid, Anext, pB[map[i].y], std::min(posLim,.01f), posLim);
                map[i].x = map[i].x + pos;
                posLim = .99f * pos;
            }
        }
        if (procDim==1) { // work on B
            int b = map[ind0].y;
            float minVal=1e25f; int minInd=-1;
            // 1. find midpoint
            for (int i=ind0; i!=(ind1%numPathSteps); i=(i+1)%numPathSteps) {
                assert(map[i].y==b);
                float dist = distMat[map[i].x][b];
                if (dist < minVal) {
                    minVal = dist;
                    minInd = i;
                }
            }
            PF Bmid = pB[b], Bnext = pB[(b+1)%nB], Bprev = pB[(b+nB-1)%nB];
            float posLim = .49f;
            for (int i=ind0; i!=minInd; i=(i+1)%numPathSteps) {
                float pos = projectInterval(Bmid, Bprev, pA[map[i].x], std::min(posLim,.01f), posLim);
                map[i].y = map[i].y - pos;
                posLim = .99f * pos;
            }
            posLim = .49f;
            for (int i = (ind1+numPathSteps-1)%numPathSteps; i!=minInd; i=(i+numPathSteps-1)%numPathSteps ) {
                float pos = projectInterval(Bmid, Bnext, pA[map[i].x], std::min(posLim,.01f), posLim);
                map[i].y = map[i].y + pos;
                posLim = .99f * pos;
            }
        }
        ind0 = (procDim<0) ? ind1 : ind1-1;
        ind1 = ind0+1;
        procDim = -1;
    }

    // wrap in data points to [0,nX)
    for (int i=0; i<numPathSteps; i++) {
        map[i].x = fmodf(map[i].x+nA, nA);
        map[i].y = fmodf(map[i].y+nB, nB);
    }

    // check strict monotonicity!
    for (int i=0; i<numPathSteps; i++) {
        int iN = (i+1)%numPathSteps;
        float stepX = map[iN].x - map[i].x;
        float stepY = map[iN].y - map[i].y;
        assert( stepX!=0 && stepY != 0 );
        assert(stepX<2 && (stepX>=0 || stepX<-nA/2));
        assert(stepY<2 && (stepY>=0 || stepY<-nB/2));
    }

}

void splitBezier(PF p1, PF p2, PF p3, PF p4, float t, PF& p2t, PF& p3t, PF& p4t) {
    assert(t>=0.f && t<=1.f);
    p2t = (p2-p1)*t+p1;
    PF p23 = (p3-p2)*t+p2;
    PF p34 = (p4-p3)*t+p3;
    p3t = (p23-p2t)*t+p2t;
    PF p234 = (p34-p23)*t+p23;
    p4t = (p234-p3t)*t+p3t;
}
void subBezier(PF p1, PF p2, PF p3, PF p4, float t0, float t1, PF& p1t, PF& p2t, PF& p3t, PF& p4t) {
    assert(t1>=t0);
    PF p20, p30, p40;
    splitBezier(p4,p3,p2,p1, 1-t0, p30, p20, p1t); // reverse split
    splitBezier(p1t,p20,p30,p4,(t1-t0)/((1-t0)+1e-20f), p2t, p3t, p4t);
}
void subBezier(GlyphData::Sub& S, float t0, float t1, PF& p1t, PF& p2t, PF& p3t, PF& p4t) {
    int N = (int)S.points.size();
    int i0 = (int)t0, iN = (i0+1)%N;
    float d0 = t0-i0;
    float d1 = (t1<t0) ? t1+N-i0 : t1-i0;
    assert(i0<N && d1<=1.f);
    subBezier(S.points[i0], S.cp1[i0], S.cp0[iN], S.points[iN], d0, d1, p1t, p2t, p3t, p4t);
}

void upsampleSub(GlyphData::Sub& S) {
    PFV &P = S.points, &C0 = S.cp0, &C1 = S.cp1;
    PF pMin, pMax;
    int N = S.points.size();
    pfvBoundingBox(S.points, pMin, pMax);
    float maxDist = PFmax(pMax-pMin);
    GlyphData::Sub U;
    U.wasReversed = S.wasReversed;
    U.points.push_back(P[0]); U.cp0.push_back(C0[0]); U.cp1.push_back(C1[0]);
    int u = 0;
    for (int i=0; i<N; i++) {
        int iN = (i+1)%N;
        float length = PFDist(C1[i],P[i]) + PFDist(C1[i],C0[iN]) + PFDist(C0[iN],P[iN]);
        float bezFactor = length / PFDist(P[i],P[iN])-1.f;
        int numDiv = std::max(1, (int)(length * 5 / maxDist + .5f));
        if (numDiv==1 && bezFactor>.2f) {
            numDiv = 2;
        }
        for (int d=0; d<numDiv; d++) {
            U.points.push_back(P[0]); U.cp0.push_back(C0[0]); U.cp1.push_back(C1[0]);
            float d0 = d/(float)numDiv, d1 = (d+1)/(float)numDiv;
            subBezier(S, i+d0, i+d1, U.points[u], U.cp1[u], U.cp0[u+1], U.points[u+1]);
            u++;
        }
    }
    U.cp0[0] = U.cp0[u];
    U.points.resize(u); U.cp0.resize(u); U.cp1.resize(u);
    S = U;
}

void mapGlyphDataPair(GlyphData& A, GlyphData& B, GlyphPairMap& pairObj, float shapeFactor)
{
    int nA = A.subs.size(), nB = B.subs.size();
    A.box(); PF aMid = A.getMid(); float aScale = A.getScale();
    B.box(); PF bMid = B.getMid(); float bScale = B.getScale();
    std::vector< std::vector<float> > pairCost(nA,std::vector<float>(nB));
    std::vector<float> aCost0(nA), bCost0(nB);
    for (int a=0; a<nA; a++) {
        PF aMinN = aScale * (A.subs[a].pMin-aMid);
        PF aMaxN = aScale * (A.subs[a].pMax-aMid);
        for (int b=0; b<nB; b++) {
            PF bMinN = bScale * (B.subs[b].pMin-bMid);
            PF bMaxN = bScale * (B.subs[b].pMax-bMid);
            pairCost[a][b] = PFDist(aMinN,bMinN) + PFDist(aMaxN,bMaxN);
            if (a==0) {
                bCost0[b] = 3.f * PFDist(bMinN,bMaxN);
            }
        }
        aCost0[a] = 3.f * PFDist(aMinN,aMaxN);
    }
    float minCost = 1e25f;
    std::vector<vPair> pairs(nA+nB), bestPairs(nA+nB);
    for (int i0=0; i0<nA+nB; i0++) {
        std::vector<unsigned char> remA(nA), remB(nB);
        for (int a=0; a<nA; a++) { remA[a] = a; }
        for (int b=0; b<nB; b++) { remB[b] = b; }
        int pairCount = 0;
        int srcIsB = i0>=nA, srcInd = i0-srcIsB*nA;
        float totCost = 0.f;
        while (remA.size()>0 || remB.size()>0) {
            if (srcIsB) {
                if (srcInd>=remB.size()) { srcIsB=0; srcInd=0; continue; }
                int b = remB[srcInd];
                float pairMin = bCost0[b]; int aOpt=-1, dstIndOpt=-1;
                for (int dstInd=0; dstInd<remA.size(); dstInd++) {
                    int a = remA[dstInd];
                    if (pairCost[a][b] < pairMin) {
                        pairMin = pairCost[a][b];
                        aOpt = a; dstIndOpt = dstInd;
                    }
                }
                totCost += pairMin;
                pairs[pairCount++] = vPair(aOpt, b);
                remB.erase(remB.begin()+srcInd);
                if (dstIndOpt>=0) { remA.erase(remA.begin()+dstIndOpt); }
            } else {
                if (srcInd>=remA.size()) { srcIsB=1; srcInd=0; continue; }
                int a = remA[srcInd];
                float pairMin = aCost0[a]; int bOpt=-1, dstIndOpt=-1;
                for (int dstInd=0; dstInd<remB.size(); dstInd++) {
                    int b = remB[dstInd];
                    if (pairCost[a][b] < pairMin) {
                        pairMin = pairCost[a][b];
                        bOpt = b; dstIndOpt = dstInd;
                    }
                }
                totCost += pairMin;
                pairs[pairCount++] = vPair(a, bOpt);
                remA.erase(remA.begin()+srcInd);
                if (dstIndOpt>=0) { remB.erase(remB.begin()+dstIndOpt); }
            }
        }
        if (totCost<minCost) {
            minCost = totCost;
            bestPairs = std::vector<vPair>(&pairs[0], &pairs[pairCount]);
        }
    }

    int nPairs = bestPairs.size();
    pairObj.maps.resize(nPairs);
    for (int pair=0; pair<nPairs; pair++) {
        vPair P = bestPairs[pair];
        pairObj.maps[pair].pair = P;
        if (P.x>=0 && P.y>=0) {
#if 1
            upsampleSub(A.subs[P.x]);
            upsampleSub(B.subs[P.y]);
#endif
            GlyphData::Sub aN, bN;
            normalizeSub(A.subs[P.x], aN);
            normalizeSub(B.subs[P.y], bN);
            makeSubPairMap(aN, bN, pairObj.maps[pair].map, shapeFactor);
        }
    }
}

void interpolatePFV(PFV& A, PFV& B, PFV& map, float ipCoef, PFV& C)
{
    int nA = A.size(), nB = B.size();
    int numMap = map.size();
    C.resize(numMap);
    for (int i=0; i<numMap; i++) {
        int a0 = map[i].x, b0 = map[i].y;
        float da = map[i].x-a0, db = map[i].y - b0;
        C[i] = (1-ipCoef) * ((1-da)*A[a0]+da*A[(a0+1)%nA]) + ipCoef*((1-db)*B[b0] + db*B[(b0+1)%nB]);
    }
}
void scalePFV(PFV& A, PF offset, float scale, PFV& C) {
    int nA = A.size();
    C.resize(nA);
    if (nA==0) { return; }
    PF pMin = A[0], pMax = A[0];
    for (int i=0; i<nA; i++) { pMin = PFMin(pMin,A[i]); pMax = PFMax(pMax, A[i]); }
    PF pMid = .5f * (pMax+pMin);
    for (int i=0; i<nA; i++) { C[i] = offset + pMid + scale * (A[i]-pMid); }
}

inline PF cubicSpline(PF& p0, PF& p1, PF& c0, PF& c1, float t) {
    float ti=1.f-t;
    PF pNew = (ti*ti*ti)*p0 + (3*ti*ti*t)*c0 + (3*ti*t*t)*c1 + (t*t*t)*p1;
    return pNew;
}
inline PF cubicSplineNorm(PF& p0, PF& p1, PF& c0n, PF& c1n, float t) {
    float ti=1.f-t;
    float dp = PFDist(p0,p1);
    PF c0 = p0 + dp*c0n, c1 = p1+dp*c1n;
    PF pNew = (ti*ti*ti)*p0 + (3*ti*ti*t)*c0 + (3*ti*t*t)*c1 + (t*t*t)*p1;
    assert(fabsf(pNew.x)<1e4f && fabsf(pNew.y)<1e4f);
    return pNew;
}

void interpolateGlyphData(GlyphData& A, GlyphData& B, GlyphPairMap& M, float ipCoef, GlyphData& C) {
    int nSubs = M.maps.size();
    C.subs.resize(nSubs);
    for (int s=0; s<nSubs; s++) {
        vPair P = M.maps[s].pair;
        if (P.x>=0 && P.y>=0) {
            PFV &pA = A.subs[P.x].points, &c0A = A.subs[P.x].cp0, &c1A = A.subs[P.x].cp1;
            PFV &pB = B.subs[P.y].points, &c0B = B.subs[P.y].cp0, &c1B = B.subs[P.y].cp1;
            PFV &map = M.maps[s].map;
            int nA = pA.size(), nB = pB.size(), nC = map.size();
            C.subs[s].points.resize(nC); C.subs[s].cp0.resize(nC); C.subs[s].cp1.resize(nC);
            PFV &pC = C.subs[s].points, &c0C = C.subs[s].cp0, &c1C = C.subs[s].cp1;
            C.subs[s].wasReversed = (ipCoef<.5f) ? A.subs[P.x].wasReversed : B.subs[P.y].wasReversed;
            for (int c=0; c<nC; c++) {
                int cN = (c+1)%nC;
                PF m = map[c], mN = map[cN];
#if DO_NORMALIZE_BEZIER
                int a0 = (int)m.x, b0 = (int)m.y;
                float da = m.x-a0, db = m.y - b0; // interpolation factor
                assert(da>=0.f && db>=0.f && ea<=1.f && eb <= 1.f);
                PF pa, c0a, c1a, pb, c0b, c1b;
                if (da==0.f) {
                    pa = pA[a0]; c0a = c0A[a0]; c1a = c1A[a0];
                } else {
                    int a1 = (a0+1)%nA;
                    pa = cubicSplineNorm(pA[a0], pA[a1], c1A[a0], c0A[a1], da);
                    c1a = (1.f-da)*c1A[a0] - da*c0A[a1]; c0a = -c1a;
                }
                if (db==0.f) {
                    pb = pB[b0]; c0b = c0B[b0]; c1b = c1B[b0];
                } else {
                    int b1 = (b0+1)%nB;
                    pb = cubicSplineNorm(pB[b0], pB[b1], c1B[b0], c0B[b1], db);
                    c1b = (1.f-db)*c1B[b0] - db*c0B[b1]; c0b = -c1b;
                }
                pC[c]  = (1-ipCoef) * pa  + ipCoef*pb;
                c0C[c] = (1-ipCoef) * c0a + ipCoef*c0b;
                c1C[c] = (1-ipCoef) * c1a + ipCoef*c1b;
                assert(fabsf(pC[c].x)<1e10f && fabsf(pC[c].y)<1e10f);
#else
                PF aP, aPn, aC0n, aC1;
                PF bP, bPn, bC0n, bC1;
                subBezier(A.subs[P.x], m.x, mN.x, aP, aC1, aC0n, aPn);
                subBezier(B.subs[P.y], m.y, mN.y, bP, bC1, bC0n, bPn);
                PF cP  = (1-ipCoef) * aP  + ipCoef*bP;
                PF cPn = (1-ipCoef) * aPn + ipCoef*bPn;
                float da = 1.f/(1e-20f+PFDist(aP,aPn)), db = 1.f/(1e-20f+PFDist(bP,bPn)), dc = PFDist(cP,cPn);

                c1C[c]  = cP  + dc*(da*(1-ipCoef) * (aC1 - aP ) + db*ipCoef*(bC1 -bP ));
                c0C[cN] = cPn + dc*(da*(1-ipCoef) * (aC0n- aPn) + db*ipCoef*(bC0n-bPn));
                pC[cN]  = cPn;
                //assert(PFDist(c1C[c],pC[cN])<10.f*PFDist(pC[cN],pC[c])+1);
#endif
            }
        }
        else
        {
            GlyphData::Sub *src = (P.x>=0) ? &A.subs[P.x] : &B.subs[P.y];
            float scale = (P.x>=0) ? 1-ipCoef : ipCoef;
            PF origin = (P.x>=0) ? A.fMin : B.fMin;
            C.subs[s].wasReversed = src->wasReversed;

            scalePFV(src->points, ((1-ipCoef)*A.fMin + ipCoef*B.fMin)-origin ,scale, C.subs[s].points);
#if DO_NORMALIZE_BEZIER
            C.subs[s].cp0 = src->cp0;
            C.subs[s].cp1 = src->cp1;
#else
            scalePFV(src->cp0, ((1-ipCoef)*A.fMin + ipCoef*B.fMin)-origin ,scale, C.subs[s].cp0);
            scalePFV(src->cp1, ((1-ipCoef)*A.fMin + ipCoef*B.fMin)-origin ,scale, C.subs[s].cp1);
#endif
        }
    }
}


