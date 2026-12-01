from audioVM import VM

vm = VM()
midi = vm.midi("input")
output = vm.midi("output")
transport = vm.transport()

# The defaults retain the original 16th-note major arpeggio.
rate = vm.control("rate", 4, range=[1, 16])
gate = vm.control("gate", 0.55, range=[0.05, 1])
octave = vm.control("octave", 1, range=[0, 3])
transpose = vm.control("transpose", 0, range=[-24, 24])
velocity = vm.control("velocity", 1, range=[0, 1])

# Follow the host position while playing. When stopped, the ramp continues
# at the host tempo and restarts when a note arrives after an idle period.
previous_gate = vm.value(0)
restart = (transport.play == 0) * (previous_gate == 0) * midi.onset
previous_gate.write(midi.gate)
beat = vm.op("lfoRamp", {"rate": transport.bpm / 60,
                         "reset": vm.max(transport.play, restart),
                         "reset phase": (transport.beatPos % 1) * transport.play})
step = (beat * rate).floor() % 4
interval = (step == 0) * 0 + (step == 1) * 4 + (step == 2) * 7 + (step == 3) * (12 * octave)
phase = (beat * rate) % 1

with vm.when(midi.gate * (phase < gate)):
  vm.midi_event(output, {"type": "note", "note": midi.note + transpose + interval,
                         "velocity": midi.velocity * velocity, "length": gate / rate})
