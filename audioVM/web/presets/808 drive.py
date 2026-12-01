import audioVM
vm = audioVM.VM()

audio = vm.add("808.py")

pDrive = vm.control("drive", 0.5, range=[0.1, 10])
audio = vm.op("saturation", {"pre-gain": pDrive, "post-gain": .2+.8/pDrive})(audio)

vm.op("audioOut", audio)