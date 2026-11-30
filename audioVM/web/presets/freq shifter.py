import audioVM

vm = audioVM.VM()

# Each repeat travels through the stereo Bode frequency shifter before it is
# written back to its delay line.  The direct signal starts each delay line
# without adding another mix control.
shift = vm.control("shift", 120, range=[-2000, 2000])
delay_time = vm.control("delay", 0.25, range=[0.01, 1.0])
feedback = vm.control("feedback", 0.6, range=[0, 0.99])
mix = vm.control("mix", 0.5, range=[0, 1])

dry = vm.op("audioIn", {"channels": 2})
left_delay = vm.delay({"time": delay_time, "max": 1.0}, id="left delay")
right_delay = vm.delay({"time": delay_time, "max": 1.0}, id="right delay")

delayed = vm.op("channels", [left_delay, right_delay])
shifted = vm.op("bodeShift", {"input": delayed, "frequency": shift})

left_delay.write(dry[0] - shifted[0] * feedback)
right_delay.write(dry[1] - shifted[1] * feedback)

vm.op("audioOut", dry * (1 - mix) + shifted * mix)
