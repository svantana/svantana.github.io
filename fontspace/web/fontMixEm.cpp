#include <math.h>
#include <stdio.h>
#include <algorithm>
#include <vector>
#include <emscripten/fetch.h>
#include <emscripten.h>

#include "../Source/FontMixer.h"

int gLoadCounter = 0;
const int kMaxNumFonts = 2;
Utility::TTFCore::Font *gFontPtrs[kMaxNumFonts] = {0};
std::vector<float> gBezierData;
char gString[512] = {0};
float gMixCoef = .5f;



void makeBezierData() {
    if (gFontPtrs[0]==0 || gFontPtrs[1]==0) {
        printf("Error: both fonts not initialized, aborting bezier generation.\n");
        return;
    }
    gBezierData.clear();
    int numChars = 0;
    while (gString[numChars]!=0) { numChars++; }

    // Contour every glyph of both fonts first, so that the bounds of what each font
    // actually draws can be measured before anything is mixed.
    std::vector<GlyphData> glyphsA(numChars), glyphsB(numChars);
    PF aMin, aMax, bMin, bMax;
    bool hasA=false, hasB=false;
    for (int i=0; i<numChars; i++) {
        Utility::TTFCore::ContourData contours;
        Utility::TTFCore::CodePoint cp = Utility::TTFCore::CodePoint(gString[i]);
        gFontPtrs[0]->GetGlyphContour(cp, contours);
        contourToGlyph(contours, glyphsA[i]);
        contours.clear();
        gFontPtrs[1]->GetGlyphContour(cp, contours);
        contourToGlyph(contours, glyphsB[i]);

        if (glyphsA[i].subs.size()>0) {
            glyphsA[i].box();
            if (!hasA) { aMin = glyphsA[i].fMin; aMax = glyphsA[i].fMax; hasA = true; }
            else { aMin = PFMin(aMin, glyphsA[i].fMin); aMax = PFMax(aMax, glyphsA[i].fMax); }
        }
        if (glyphsB[i].subs.size()>0) {
            glyphsB[i].box();
            if (!hasB) { bMin = glyphsB[i].fMin; bMax = glyphsB[i].fMax; hasB = true; }
            else { bMin = PFMin(bMin, glyphsB[i].fMin); bMax = PFMax(bMax, glyphsB[i].fMax); }
        }
    }

    // Normalize both renders to the same size, so that neither font dominates the mix.
    const PF aSize = aMax-aMin, bSize = bMax-bMin;
    const float aExtent = std::max(aSize.x, aSize.y), bExtent = std::max(bSize.x, bSize.y);
    const float scaleA = (hasA && aExtent>0.f) ? 1.f/aExtent : 1.f;
    const float scaleB = (hasB && bExtent>0.f) ? 1.f/bExtent : 1.f;

    Utility::TTFCore::vec2f offset(0.f,0.f);
    Utility::TTFCore::CodePoint currCP(0), prevCP(0);
    for (int i=0; i<numChars; i++) {
        GlyphData &glyphA = glyphsA[i], &glyphB = glyphsB[i], glyphI;
        GlyphPairMap glyphMap;

        scaleGlyphData(glyphA, scaleA);
        scaleGlyphData(glyphB, scaleB);

        mapGlyphDataPair(glyphA, glyphB , glyphMap);
        interpolateGlyphData(glyphA , glyphB, glyphMap, gMixCoef, glyphI);
        currCP = Utility::TTFCore::CodePoint(gString[i]);
        if (i>0) {
            Utility::TTFCore::vec2f k0 = gFontPtrs[0]->GetKerning(prevCP, currCP);
            Utility::TTFCore::vec2f k1 = gFontPtrs[1]->GetKerning(prevCP, currCP);
            k0 *= scaleA;
            k1 *= scaleB;
            offset += (1-gMixCoef)*k0 + gMixCoef*k1;
        }
        addGlyphDataToCoordVector(glyphI, gBezierData, offset);
        prevCP = currCP;
    }
    //printf("Contoured %d glyphs.\n",i);
}

void downloadSucceeded(emscripten_fetch_t *fetch) {
    gLoadCounter++;
    long long userInt = (long long) fetch->userData;
    printf("Finished downloading %llu bytes from URL %s with id=%lld\n", fetch->numBytes, fetch->url, userInt);
    // The data is now available at fetch->data[0] through fetch->data[fetch->numBytes-1];
    if (userInt>=0 && userInt<kMaxNumFonts) {
        try {
            gFontPtrs[userInt] = new Utility::TTFCore::Font(fetch->data, fetch->numBytes);
            makeBezierData();
        } catch(...) {
            printf("Error: font load failed!\n");
        }
    }
    else {
        printf("Error: unknown userData=%lld, aborting font load.\n", userInt);
    }
    emscripten_fetch_close(fetch); // Free data associated with the fetch.
    emscripten_run_script("downloadFinished();");
}

void downloadFailed(emscripten_fetch_t *fetch) {
    gLoadCounter++;
    printf("Downloading %s failed, HTTP failure status code: %d, loadCounter=%d\n", fetch->url, fetch->status, gLoadCounter);
    emscripten_fetch_close(fetch); // Also free data on failure.
}


// apparently 'The int_sqrt() function to be compiled is wrapped in extern "C" to prevent C++ name mangling.'
extern "C" {
    int bezierDataSize() {
        return gBezierData.size();
    }
    int getBezierData(float *data, int dataSize)
    {
        if (dataSize<gBezierData.size()) {
            return 0;
        }
        for (int i=0; i<gBezierData.size(); i++) {
            data[i] = gBezierData[i];
            //printf("%d: %f\n", i, gBezierData[i]);
        }
        return gBezierData.size();
    }
    int setString(char *str) {
        int i=0;
        for (; str[i]!=0 && i<(int)sizeof(gString)-1; i++) { gString[i] = str[i]; }
        gString[i] = 0;
        printf("New string: %s\n", gString);
        makeBezierData();
        return i;
    }
    int setMix(float mix) {
        gMixCoef = mix;
        makeBezierData();
        return 0;
    }
    size_t loadFont(int fontIndex, char *url) {
        if (gLoadCounter>20) {
            return 0;
        }
        emscripten_fetch_attr_t attr;
        emscripten_fetch_attr_init(&attr);
        strcpy(attr.requestMethod, "GET");
        attr.attributes = EMSCRIPTEN_FETCH_LOAD_TO_MEMORY;
        attr.onsuccess = downloadSucceeded;
        //attr.onerror = downloadFailed;
        attr.userData = (void*)fontIndex;
        emscripten_fetch(&attr, url);
        return 0;
    }
    int loadFontFromBytes(int fontIndex, unsigned char* bytes, int numBytes) {
        if (fontIndex<0 || fontIndex>=kMaxNumFonts) {
            printf("Error: unknown font ID=%d, aborting font load.\n", fontIndex);
            return 2;
        }
        try {
            int sum=0;
            for (int i=0; i<numBytes; i++) {
                int intVal = bytes[i];
                assert(intVal>=0 && intVal<=255);
                sum += intVal;
            }
            printf("Loading font from %d bytes, starting with %d, %d, %d, %d, sum=%d\n", numBytes, bytes[0], bytes[1], bytes[2], bytes[3], sum);
            gFontPtrs[fontIndex] = new Utility::TTFCore::Font(bytes, numBytes);
            makeBezierData();
        } catch(...) {
            printf("Error: font %d load failed!\n", fontIndex);
            return -1;
        }
        return 0;
    }
}

int main()
{
    printf("Emscripten main...\n");
    printf("Emscripten main exit\n");
    return 0;
}
