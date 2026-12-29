import audioVM

vm = audioVM.VM()
midi = vm.midi()

pPos = vm.control("strike point", 0.12, [0.01, 0.5])
pDecay = vm.control("decay", 5, [0.1, 10])
pSize = vm.control("size", 2, [0.5, 5])
pBright = vm.control("brightness", 0.5)
pDetune = vm.control("detune", 4, [0, 20])

release = 0.1
maxCutoff = pBright * 12e3
combScale = 0.007 * pSize

mix = vm.op("buffer")
with vm.poly(count=8, timeOut=2*release):
  env = vm.op("envExp", {"reset": midi.onset, "decay": release + pDecay * midi.gate})
  osc = vm.op("oscAnalog", {"note": midi.note, "pulse amount": env*0.9, "pulse width": pPos, "unison count": 2.7, "unison spread": pDetune, "reset": midi.onset, "gain": env * 0.02})
  x = vm.op("combfilter", {"time": combScale * (2**(-1/12))**midi.note, "feedback": 0.9 * env, "max":0.1})(osc)
  filterHz = 10 + env**3 * maxCutoff
  x = vm.op("filterLP", {"frequency": filterHz, "Q": 0.5, "reset": midi.onset})(x+osc)
  mix += x

eq = vm.op("filterPeak", {"frequency": 1e3, "peakAmp": 5})(mix)
pChorus = vm.control("chorus", 0.25, range=[0,0.5])
mix = vm.add("../fx/stereo chorus.py", {"mix": pChorus, "depth": 0.4})(eq)

vm.op("audioOut", mix)
