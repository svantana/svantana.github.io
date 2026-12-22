import audioVM

vm = audioVM.VM()
midi = vm.midi()
kit = midi.kit(["kick", "clap", "snare", "tom", "hihat"])

fScale = vm.control("pitch", 1, range=[0.5, 2])
tScale = vm.control("length", 1, range=[0.1, 3])

mix = vm.op("buffer")
noise = vm.op("oscNoise")

onset = kit.kick.onset #### kick
envA = vm.op("envExp", {"reset": onset, "decay": tScale * 0.15})
with vm.when(envA > 1e-3):
  envF = vm.op("envExp", {"reset": onset, "decay": 0.02})
  x  = vm.op("oscSin", {"frequency": (40 + 80 * envF) * fScale, "reset": onset})
  x = vm.op("hardClip")(x * (3 * envA))
  mix += x * 0.7

onset = kit.clap.onset #### clap
envA = vm.op("envExp", {"reset": onset, "decay": tScale * 0.25})
with vm.when(envA > 1e-3):
  rand = vm.op("random", {"min": 0.66, "max": 5});
  envRep = vm.op("envExp", {"reset": onset + (rand < envA), "decay": 0.04})
  noi = vm.op("oscNoise") * (envRep + 0.3 * envA);
  noiF = vm.op("filterBP", {"frequency": fScale * 1.7e3, "Q": 2.5})(noi)
  mix += noiF

onset = kit.snare.onset #### snare
envA = vm.op("envExp", {"reset": onset, "decay": tScale * 0.15})
with vm.when(envA > 1e-3):
  mod = vm.op("oscSin", {"frequency": 1850 * fScale, "reset": onset})
  osc = vm.op("oscFM", {"frequency": 173 * fScale, "reset": onset})(mod * (envA * .1))
  noi = vm.op("oscNoise");
  noiF = vm.op("filterBP", {"frequency": 4e3, "Q": 2})(noi)
  mix += vm.op("vca", {"gain": envA * 0.7, "reset": onset})(osc)
  mix += vm.op("vca", {"gain": envA, "reset": onset})(noiF)

onset = kit.tom.onset #### tom
envA = vm.op("envExp", {"reset": onset, "decay": 0.25 * tScale})-0.1
with vm.when(envA > 1e-3):
  envF = vm.op("envExp", {"reset": onset, "decay": 0.05})
  freq0 = 100 * fScale + 50 * envF
  mod = vm.op("oscSin", {"frequency": freq0 * 1.71, "reset": onset})
  osc = vm.op("oscFM", {"frequency": freq0, "reset": onset})(mod * (envA*envA*.2))
  mix += vm.op("vca", {"gain": envA * 0.5, "reset": onset})(osc+mod)

onset = kit.hihat.onset #### hihat
envA = vm.op("envExp", {"reset": onset, "decay": 0.1 * tScale}) * 0.2
with vm.when(envA > 1e-3):
  mod = vm.op("oscSin", {"frequency": 1750 * fScale})
  osc = vm.op("oscFM", {"frequency": 2730 * fScale})(mod * 3)
  noi = vm.op("oscNoise");
  bp = vm.op("filterHP", {"frequency": 6e3, "Q": 3})(noi + osc)
  mix += vm.op("vca", {"gain": envA, "reset": onset})(bp)

vm.op("audioOut", mix)
