import audioVM
vm = audioVM.VM()

# A long feedback loop around a chain of different allpass delays gives the
# reverb a dense, slowly evolving tail. Times are in seconds.
numMono, numTotal = 16, 24
pWet = vm.control("mix", 0.9, range=[0, 1])
size = vm.control("size", 0.5, range=[0.1, 1])
pGrav = vm.control("gravity", 0.618, range=[.1,.98])
pRate = vm.control("mod rate", 0.25, range=[0.01, 2])
pDepth = vm.control("mod depth", 0, range=[0, 5]) * 1e-3

dry = vm.op("audioIn", {"channels": 2})
lfoPhase = vm.op("lfoRamp", {"rate": pRate})

mono = (dry[0] + dry[1]) * 0.5
pair = [mono, mono]

for n in range(numTotal):
    ch = (n >= numMono) * ((n - numMono) % 2)
    tMax = .025 * (1 + n**2 / numTotal**2)
    tMod = vm.op("unitSin")(lfoPhase + n / numTotal) * pDepth
    pair[ch] = vm.op("allpass", {"time": tMax * size + tMod, "max": tMax+0.01, "feedback": pGrav})(pair[ch])
    pair[1] = pair[n >= numMono]  # Share the mono chain until the stereo stages.

wet = vm.op("channels", pair)
vm.op("audioOut", dry * (1 - pWet) + wet * pWet)
