import audioVM

vm = audioVM.VM()
midi = vm.midi()

pBias = vm.control("bias", 0.1, range=[0,0.5])
pSharp = vm.control("sharp", 1, range=[0,10])
pDecay = vm.control("decay", 2, [0.1, 5])
pClean = vm.control("body", 0.1, range=[0, 0.5])

release = 0.1
fade = 10
xBias = pBias / (1 + fade * pBias**2)

mix = vm.op("buffer")
with vm.poly(count=8, timeOut=2*release):
  env = vm.op("envExp", {"gate": midi.gate, "decay": release + pDecay * midi.gate})
  x = vm.op("oscSin", {"note": midi.note, "reset": midi.onset})
  x = vm.op("vca", {"gain": env, "reset": midi.onset})(x)
  o = pSharp * x + pBias
  x = pClean * x + o / (1 + fade * o * o) - xBias
  mix += x

#mix = vm.op("filterHP", {"frequency": 50, "Q": 0.6})(mix)
vm.op("audioOut", mix)
