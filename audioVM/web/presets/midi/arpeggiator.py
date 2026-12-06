from audioVM import VM

vm = VM()
midi = vm.midi("input")
output = vm.midi("output")
transport = vm.transport()

pRate = vm.control("rate", 4, range=[1, 16]).floor() # integer number of steps per beat
pLength = vm.control("length", 0.5, range=[0.05, 1]) # fraction of each step being note on
pCount = vm.control("count", 4, range=[1, 16]).floor() # number of arp notes
pInterval = vm.control("interval", 3.5, range=[0, 12]) # semitones between each arp step
pOffset = vm.control("offset", 0.3, range=[0, 0.99]) # semitones between each arp step

# Follow the host position while playing. When stopped, the ramp continues
# at the host tempo and restarts when a note arrives after an idle period
previous_gate = vm.value(0)
phase = vm.value(0)
previous_step = vm.value(-1)
restart = (transport.play == 0) * (previous_gate == 0) * midi.onset
previous_gate.write(midi.gate)

# Phase is measured in steps: rate sets the number of steps per beat, while
# count wraps the note index after that many steps. While stopped, retain and
# advance that position by the duration of each processed audio block.
hostStep = transport.beatPos * pRate
freeStep = phase + transport.bpm / 60 * pRate * vm.timestep
stoppedStep = freeStep * (restart == 0)
step = hostStep * transport.play + stoppedStep * (transport.play == 0)
phase.write(step)

stepInt = step.floor()
newStep = stepInt != previous_step
# Forget the last step while idle so the next held note starts immediately.
previous_step.write(stepInt * midi.gate + -1 * (midi.gate == 0))

arpStep = stepInt % pCount
with vm.when(midi.gate * newStep):
  note = midi.note + (arpStep * pInterval + pOffset).floor()
  vm.midi_event(output, {"type": "note", "note": note,
                         "velocity": midi.velocity, "length": pLength / pRate})
