import audioVM

vm = audioVM.VM()
midi = vm.midi()

pDecay = vm.control("decay", 5, [0.1, 10])
pSize = vm.control("size", 2.4, [0.5, 5])
pBright = vm.control("brightness", 0.5)
pDetune = vm.control("detune", 4, [0, 20])

release = 0.1
maxCutoff = pBright * 12e3

mix = vm.op("buffer")
with vm.poly(count=8, timeOut=2*release):
  env = vm.op("envExp", {"reset": midi.onset, "decay": release + pDecay * midi.gate})
  osc = vm.op("oscAnalog", {"note": midi.note, "pulse amount": env*0.9, "pulse width": 0.18, "unison count": 2.5, "unison spread": pDetune, "reset": midi.onset, "gain": env * 0.05})
  envL = env ** 2
  oscL = vm.op("oscAnalog", {"note": midi.note + 60-pSize*7, "unison count": 2.5, "unison spread": 8, "reset": midi.onset, "gain": envL * 0.025, "sync note": midi.note, "sync amount": 0.5})
  
  oscMix = osc + oscL
  filterHz = 100 + envL * maxCutoff
  filtered = vm.op("filterLP", {"frequency": filterHz, "Q": 0.5})(oscMix)
  mix += filtered

eq = vm.op("filterPeak", {"frequency": 1e3, "peakAmp": 5})(mix)
pChorus = vm.control("chorus", 0.25, range=[0,0.5])
mix = vm.add("../fx/stereo chorus.py", {"mix": pChorus, "depth": 0.4})(eq)

vm.op("audioOut", mix)
