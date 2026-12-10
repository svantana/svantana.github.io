import audioVM

vm = audioVM.VM()
midi = vm.midi()

# Control ids mirror the front panel sections, left to right.
# MODULATOR
pLfoRate = vm.control("MODULATOR.RATE", 5, range=[0.1, 20])
pLfoWave = vm.control("MODULATOR.WAVEFORM", 0).round()  # 0 triangle, 1 square
pLfoMod = vm.control("MODULATOR.MOD", 0, range=[0, 2]).round()  # 0 VCO, 1 VCF, 2 PWM
pLfoTrig = vm.control("MODULATOR.TRIG", 0).round()  # restart the LFO on every note-on
pLfoDepth = vm.control("MODULATOR.DEPTH", 0)

# VCO
pRange = vm.control("VCO.RANGE", 0, range=[-1, 2]).round()  # 16' 8' 4' 2'
pWidth = vm.control("VCO.PULSE WIDTH", 0.5, range=[0.5, 0.9])

# SOURCE MIXER
pPulse = vm.control("SOURCE MIXER.PULSE", 1)
pSaw = vm.control("SOURCE MIXER.SAW", 0)
pSub = vm.control("SOURCE MIXER.SUB OSC", 0)
pNoise = vm.control("SOURCE MIXER.NOISE", 0)

# VCF
pCutoff = vm.control("VCF.CUTOFF", 0.5)
pReso = vm.control("VCF.RESONANCE", 0.2)
pEnvAmt = vm.control("VCF.ENV MOD", 0.4, range=[-1, 1])
pKey = vm.control("VCF.KEY FOLLOW", 0.3)

# ENV
pA = vm.control("ENV.ATTACK", 0.002, range=[0.001, 1])
pD = vm.control("ENV.DECAY", 0.4, range=[0.01, 5])
pS = vm.control("ENV.SUSTAIN", 0.6)
pR = vm.control("ENV.RELEASE", 0.2, range=[0.01, 5])

# CONTROLLERS
pVolume = vm.control("CONTROLLERS.VOLUME", 0.7)
pPort = vm.control("CONTROLLERS.PORTAMENTO", 0.05, range=[0, 1])

# LFO: a triangle or square wave, restarted on note-on when lfo trig is on.
phase = vm.op("lfoRamp", {"rate": pLfoRate, "reset": midi.onset * pLfoTrig})
triangle = 1 - 4 * vm.max(phase - 0.5, 0.5 - phase)
square = (phase < 0.5) * 2 - 1
lfo = triangle * (1 - pLfoWave) + square * pLfoWave

toVco, toVcf, toPwm = (pLfoMod == 0), (pLfoMod == 1), (pLfoMod == 2)

# The SH-101 glides only between legato notes, so a new note after a
# release jumps straight to its pitch.
prevGate = vm.value(0)
legato = midi.gate <= prevGate
prevGate.write(midi.gate)
note = vm.op("smoother", {"time": pPort * legato})(midi.note)
pitch = note + 12 * pRange + lfo * (toVco * pLfoDepth * 2)

width = vm.min(0.95, vm.max(0.05, pWidth + lfo * (toPwm * pLfoDepth * 0.2)))
# One oscillator, as on the hardware: pulse amount morphs saw into pulse, so the
# ratio of the two mixer sliders sets the blend and their sum sets the level.
level = pPulse + pSaw
vco = vm.op("oscAnalog", {"note": pitch, "color": 0.5,
                          "pulse amount": pPulse / vm.max(level, 1e-6),
                          "pulse width": width, "gain": level})
sub = vm.op("oscAnalog", {"note": pitch - 12, "color": 0.5, "pulse amount": 1,
                          "pulse width": 0.5})
mix = vco + sub * pSub + vm.op("oscNoise") * (pNoise * 0.5)

env = vm.op("envADSR", {"gate": midi.gate, "a": pA, "d": pD, "s": pS, "r": pR})

# 24 dB/oct: two 12 dB/oct stages, the resonance concentrated in the first.
octaves = (10 * pCutoff + 4 * pEnvAmt * env + pKey * (note - 60) / 12
           + lfo * (toVcf * pLfoDepth * 3))
cutoffHz = 20 * 2 ** vm.min(10, vm.max(0, octaves))
vcf = vm.op("filterLP", {"frequency": cutoffHz, "Q": 0.7 + 4 * pReso})(mix)
vcf = vm.op("filterLP", {"frequency": cutoffHz, "Q": 0.7})(vcf)

vm.op("audioOut", vcf * (env * pVolume * 0.3))
