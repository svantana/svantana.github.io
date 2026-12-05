import audioVM
vm = audioVM.VM()

x = vm.add("808.py")
x = vm.add("reverbFDN.py", {"mix": 0.3, "decay": 0.1})(x)
x = vm.add("compressor.py")(x)

pDrive = vm.control("drive", 2, range=[0.1, 10])
x = vm.op("saturation", {"pre-gain": pDrive, "post-gain": .3+1/pDrive})(x)

vm.op("audioOut", x)
