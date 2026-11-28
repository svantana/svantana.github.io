import audioVM

vm = audioVM.VM()

# A long feedback loop around a chain of different allpass delays gives the
# reverb a dense, slowly evolving tail. Times are in seconds.
numMono, numStereo = 16, 4
pWet = vm.control("mix", 0.9, range=[0, 1])
size = vm.control("size", 0.5, range=[0.1, 1])
pGrav = vm.control("gravity", 0.618, range=[.1,.98])
pRate = vm.control("mod rate", 0.25, range=[0.01, 2])
pDepth = vm.control("mod depth", 0, range=[0, 5]) * 1e-3

dry = vm.op("audioIn", {"channels": 2})
phase = vm.op("lfoRamp", {"rate": pRate})

# Diffuse the mono sum first, then give each output channel its own final
# allpass stages. The latter use the remaining positions of the same spacing.
K = numMono + 2 * numStereo
mono = (dry[0] + dry[1]) * 0.5
signals = [mono, mono]
for n in range(K):
    stereo = n >= numMono
    ch = stereo * ((n - numMono) % 2)
    tMax = .025 * (1 + n*(n+1) / (K*(K+1)))
    tMod = vm.op("unitSin")(phase + n / K) * pDepth
    signals[ch] = vm.op("allpass", {"time": tMax * size + tMod, "max": tMax+0.01, "coefficient": pGrav})(signals[ch])
    signals[1] = signals[stereo]  # Share the mono chain until the stereo stages.

wet = vm.op("channels", signals)
vm.op("audioOut", dry * (1 - pWet) + wet * pWet)
