import audioVM
vm = audioVM.VM()

audio = vm.add("808.py")
audio = vm.add("reverbFDN.py", {"mix": 0.3, "decay": 0.1})(audio)
audio = vm.add("compressor.py")(audio)

pDrive = vm.control("drive", 2, range=[0.1, 10])
audio = vm.op("saturation", {"pre-gain": pDrive, "post-gain": .3+1/pDrive})(audio)

vm.op("audioOut", audio)
