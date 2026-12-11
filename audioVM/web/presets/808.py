import audioVM

vm = audioVM.VM()
midi = vm.midi()
kit = midi.kit(["kick", "rimshot", "snare", "clap", "tom_lo", "tom_hi", "chh", "ohh", "cymbal", "cowbell"])

unitPitch = vm.control("pitch", 0.5)
unitLength = vm.control("length", 0.3)

mix = vm.op("buffer")
noise = vm.op("oscNoise")

# bass
onset = kit.kick.onset
envA = vm.op("envExp", {"gate": onset, "decay": (.01 + unitLength)})
with vm.when(envA > 1e-3):
  envF = vm.op("envExp", {"gate": onset, "decay": 0.05})
  sin  = vm.op("oscSin", {"frequency": (60 + 100 * envF) * (.5 + unitPitch), "reset": onset})
  mix += sin * (envA * 0.7)

# rimshot
onset = kit.rimshot.onset
envA = vm.op("envExp", {"gate": onset, "decay": .015})
with vm.when(envA > 1e-3):
  osc1 = vm.op("oscSin", {"frequency": 460, "reset": onset})
  osc2 = vm.op("oscSin", {"frequency": 1.7e3, "reset": onset})
  rim = osc1 + osc2 * envA # double envelope
  rim = vm.op("saturation", {"pre-gain": 3.0 * envA, "post-gain": 0.5})(rim)
  rim = vm.op("filterHP", {"frequency": 500, "Q": 0.5})(rim)
  mix += rim

# snare
onset = kit.snare.onset
envA = vm.op("envExp", {"gate": onset, "decay": (.01 + 0.5 * unitLength)})
with vm.when(envA > 1e-3):
  freq = 100 + 200 * unitPitch
  sin  = vm.op("oscSin", {"frequency": freq, "reset": onset})
  sin2  = vm.op("oscSin", {"frequency": 1.97 * freq, "reset": onset})
  env2 = vm.op("envExp", {"gate": onset, "decay": (.01 + 0.1 * unitLength)})
  noiBP = vm.op("filterBP", {"frequency": 3.5e3, "Q": 2, "reset": onset})(noise)
  mix += (sin + noiBP) * (envA * 0.5) + sin2 * (env2 * 0.5)

# clap
onset = kit.clap.onset
envA = vm.op("envExp", {"gate": onset, "decay": (.01 + 0.3 * unitLength), "repeats": 2, "repeatTime": 0.028})
with vm.when(envA > 1e-3):
  noiBP = vm.op("filterBP", {"frequency": 1e3 + 1e3 * unitPitch, "Q": 2, "reset": onset})(noise)
  mix += noiBP * envA

# toms
for t in range(2):
  onset = kit.tom_lo.onset if t==0 else kit.tom_hi.onset
  envA = vm.op("envExp", {"gate": onset, "decay": (.05 + 0.4 * unitLength)})
  with vm.when(envA > 1e-3):
    sin  = vm.op("oscSin", {"frequency": 100 + 85*t, "reset": onset})
    mix += sin * envA

# hihats, cymbal and cowbell (shares oscillators)
oscCB = vm.op("oscAnalog", {"frequency": 565, "pulse amount": 1.0, "pulse width": 0.45, "color":0.8, "unison count": 2, "unison spread": 670})
oscHH = vm.op("oscAnalog", {"frequency": 205, "pulse amount": 1.0, "pulse width": 0.45, "color":0.8, "unison count": 4, "unison spread": 520})
sumHH = oscCB * 0.5 + oscHH + noise

ch_on, oh_on = kit.chh.onset, kit.ohh.onset
hatOpen = vm.value(0)
with vm.when(oh_on):
  hatOpen.write(1)
with vm.when(ch_on):
  hatOpen.write(0)

envA = vm.op("envExp", {"gate": ch_on + oh_on, "decay": (.01 + hatOpen + 0.1 * unitLength)})
with vm.when(envA > 1e-3):
  # Both hats use exactly the same noise source and filter; only decay differs.
  hhBP = vm.op("filterHP", {"frequency": 8e3, "Q": 3, "reset": onset})(sumHH)
  mix += hhBP * (envA * 0.2)

envA = vm.op("envExp", {"gate": kit.cymbal.onset, "decay": (5.0 * unitLength)})
with vm.when(envA > 1e-3):
  BP = vm.op("filterHP", {"frequency": 7e3, "Q": 0.5, "reset": onset})(oscHH)
  mix += BP * (envA * 0.5)

# cowbell
onset = kit.cowbell.onset
envA = vm.op("envExp", {"gate": onset, "decay": (.07 + 0.5 * unitLength)})
with vm.when(envA > 1e-3):
  env2 = vm.op("envExp", {"gate": onset, "decay": .02})
  bp = vm.op("filterBP", {"frequency": 1e3, "Q": 1, "reset": onset})(oscCB)
  mix += bp * (envA * 0.1  + env2 * 0.2)

vm.op("audioOut", mix)

