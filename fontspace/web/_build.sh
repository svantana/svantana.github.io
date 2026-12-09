em++ fontMixEm.cpp ../Source/FontMixer.cpp ../Source/TTF.cpp -O2 -o fontMixer.js \
  -s EXPORTED_FUNCTIONS='["_malloc","_free","_loadFont","_loadFontFromBytes","_setString","_setMix","_bezierDataSize","_getBezierData"]' \
  -s EXPORTED_RUNTIME_METHODS='["cwrap","HEAPU8","HEAPF32"]' \
  -s ALLOW_MEMORY_GROWTH=1 \
  -std=c++11 -s FETCH=1 -fexceptions
