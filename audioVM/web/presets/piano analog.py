import audioVM

vm = audioVM.VM()
midi = vm.midi()

pDecay = vm.control("decay", 3, [0.1, 10])
pSize = vm.control("size", 2, [0.5, 5])
pBright = vm.control("brightness", 0.5)
pDetune = vm.control("detune", 4, [0, 20])

release = 0.1
maxCutoff = pBright * 10e3

mix = vm.op("buffer")
with vm.poly(count=8, timeOut=2*release):
  env = vm.op("envExp", {"gate": midi.gate, "decay": release + pDecay * midi.gate})
  osc = vm.op("oscAnalog", {"note": midi.note, "pulse amount": .9, "pulse width": 0.18, "unison count": 1.8, "unison spread": pDetune, "reset": midi.onset, "gain": env * 0.2})
  envL = env ** 3
  oscL = vm.op("oscAnalog", {"note": midi.note + 60-pSize*7, "unison count": 2.5, "unison spread": 8, "reset": midi.onset, "gain": envL * 0.05})
  
  oscMix = osc + oscL
  filterHz = 200 + envL * maxCutoff
  filtered = vm.op("filterLP", {"frequency": filterHz, "Q": 0.5})(oscMix)
  mix += filtered

mix = vm.add("stereo chorus.py", {"mix": 0.25})(mix)

vm.op("audioOut", mix)
