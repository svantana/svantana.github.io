import audioVM
import math

vm = audioVM.VM()

# Track the sung pitch, snap it to the nearest semitone, and correct the
# original signal with PSOLA so its formants stay intact.
pAmount = vm.control("amount", 1, range=[0, 1])
pGlide = vm.control("glide", 0.01, range=[0, 0.2])
pFormant = vm.control("formant", 1, range=[0.25, 2])

fLow, fHigh, fStep = 80, 800, 2
freqToNote = [
    round(69 + 12 * math.log2(frequency / 440), 4)
    for frequency in range(fLow, fHigh + 1, fStep)
]
noteLookup = vm.array(freqToNote)

dry = vm.op("audioIn", {"channels": 2})
channels = []
for channel in range(2):
    signal = dry[channel]
    tracked = vm.op("pitchTrack", {"input": signal})
    valid = tracked > 0

    # Hold the last voiced pitch while the input is unvoiced or silent.
    heldF0 = vm.value(220)
    with vm.when(valid):
        heldF0.write(tracked)
    f0 = vm.min(vm.max(vm.op("value", heldF0), fLow), fHigh)

    measuredNote = vm.interp(noteLookup, (f0 - fLow) / fStep)
    snappedNote = measuredNote.round()
    targetNote = measuredNote + (snappedNote - measuredNote) * pAmount
    targetFreq = 440 * (2 ** ((targetNote - 69) / 12))
    ratio = 1 + ((targetFreq / f0) - 1) * valid

    # Smooth the correction ratio; glide 0 retunes instantly.
    coeff = vm.timestep / (vm.timestep + 0.25 * pGlide)
    ratioState = vm.value(1)
    previous = vm.op("value", ratioState)
    smoothed = previous + (ratio - previous) * coeff
    ratioState.write(smoothed)

    shifted = vm.op("pitchShift", {
        "input": signal,
        "pitch": smoothed,
        "f0": f0,
        "formant": pFormant,
    })
    channels.append(shifted)

vm.op("audioOut", vm.op("channels", channels))
