import audioVM
vm = audioVM.VM()
midi = vm.midi()
vm.set("blocksize", 32)

pPluck = vm.control("excite.pluck", 0.5)
pPos = vm.control("excite.position", 0.2)
pFriction = vm.control("excite.friction", 0.5)

pSustain  = vm.control("string.sustain", 0.9)
pDamp     = vm.control("string.damping", 0.2)
pReflex = vm.control("string.reflection", -1, range=[-1,1])
pStiff = vm.control("string.stiffness", 0.1, range=[0,2])
pVibHz = vm.control("string.vib rate", 4, range=[0.1,20])
pVibCent = vm.control("string.vib amount", 0, range=[0,20])

pFreq = vm.control("body.mid Hz", 600, range=[100,3e3])
pQ = vm.control("body.Q", 0.5, range=[0.1, 4])

dampFreq = 20e3 * (1 - pDamp)
mix = vm.op("buffer")
with vm.poly(count=8, timeOut=None) as voice:
  fbGain = .8 + 0.1 * pSustain + 0.1 * midi.gate 
  lag = (2**(69/12)/440) * (2**(-1/12)) ** midi.note
  lfo = vm.op("lfo", {"rate":pVibHz})
  lagMod = lag * (1 + 0.001 * pVibCent * lfo) / (1 + .75*pStiff)
  delay = vm.delay({"time": lagMod, "gain": fbGain, "cutoff": dampFreq, "max": 0.1})
  ap = vm.op("filterAP", {"frequency": 1/(pStiff*lag+1e-20), "Q": .5})(delay)
  sum = vm.op("buffer")
  with vm.when(midi.onset, timeOut=0.1):
    envA = vm.op("envExp", {"reset": midi.onset, "decay": 0.01 + 0.1 * pFriction}) / (0.5 + pFriction)
    excite = vm.op("oscNoise") * (envA * (1 - pPluck)) + pPluck * envA
    excite = vm.op("filterBP", {"frequency": pFreq, "Q": pQ, "reset": midi.onset})(excite)
    sum += excite
    sum += pReflex * vm.op("delay", {"time": lag * (.05 + .9 * pPos), "max": 0.1})(excite)

  sum += ap
  delay.write(sum)
  mix += sum
  ms = vm.op("meanSquare")(sum)
  voice.kill(ms < 1e-8, timeOut=0.10)

vm.op("audioOut", mix)