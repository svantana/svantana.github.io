import audioVM

vm = audioVM.VM()
midi = vm.midi()
transport = vm.transport()

# semitone sequence, relative to the current base note
x = 999 # silence
seq = [0, x, 4, 7, x, 7, 4, 2, 0, 4, 7, 12, 11, 7, 4, 2]

# The latest note-on sets the base note of the sequence.
base = vm.value(60)
with vm.when(midi.onset):
    base.write(midi.note)

pRate = vm.control("rate", 4, range=[1, 16]).floor() # steps per beat
pGate = vm.control("gate", 0.6, range=[0.05, 1])     # fraction of each step

# Follow the host transport while it plays. When it is stopped, keep time
# locally so the melody still plays on its own.
phase = vm.value(0)
freePosition = phase + transport.bpm / 60 * pRate * vm.timestep
position = transport.beatPos * pRate * transport.play + freePosition * (transport.play == 0)
phase.write(position)

step = position.floor() % len(seq)
stepPhase = position % 1
 
note = vm.interp(vm.array(seq), step) + base
active = vm.max(midi.gate, transport.play)
gate = active * (stepPhase < pGate)

env = vm.op("envADSR", {"gate": gate, "a": .01, "d": .12, "s": .35, "r": .1})
osc = vm.op("oscAnalog", {"note": note})

vm.op("audioOut", osc * (env * 0.22))
