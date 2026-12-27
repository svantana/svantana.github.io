import createAudioVM from './audiovm.js';

const decodeUtf8 = bytes => {
  if (typeof TextDecoder === 'function') return new TextDecoder().decode(bytes);

  let text = '';
  for (let index = 0; index < bytes.length;) {
    const first = bytes[index++];
    if (first < 0x80) {
      text += String.fromCharCode(first);
      continue;
    }
    const continuation = () => index < bytes.length ? bytes[index++] & 0x3f : 0;
    let codePoint;
    if ((first & 0xe0) === 0xc0) {
      codePoint = (first & 0x1f) << 6 | continuation();
    } else if ((first & 0xf0) === 0xe0) {
      codePoint = (first & 0x0f) << 12 | continuation() << 6 | continuation();
    } else if ((first & 0xf8) === 0xf0) {
      codePoint = (first & 0x07) << 18 | continuation() << 12 | continuation() << 6 | continuation();
    } else {
      text += '\ufffd';
      continue;
    }
    text += String.fromCodePoint(codePoint);
  }
  return text;
};

class AudioVMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.wasmReady = null;
    this.processor = 0;
    this.inputPointer = 0;
    this.outputPointer = 0;
    this.heap = null;
    this.blockSize = 128;
    this.inputChannels = 2;
    this.outputChannels = 2;
    // Some AudioWorklet implementations do not expose performance. Use the
    // best available clock and average measurements over multiple callbacks.
    this.now = typeof globalThis.performance?.now === 'function'
      ? () => globalThis.performance.now()
      : () => Date.now();
    this.cpuBusyMilliseconds = 0;
    this.cpuAudioMilliseconds = 0;
    this.lastStatsTime = 0;
    this.transportBpm = 120;
    this.transportPlay = false;
    this.transportLoopBeats = 4;
    this.metronomeVolume = 0;
    this.lastBeatIndex = -1;
    this.clickEnv = 0;
    this.clickPhase = 0;
    this.clickFreq = 1000;
    this.fadeSamplesTotal = Math.max(1, Math.round(sampleRate * 0.004));
    this.fadeSamplesRemaining = 0;
    this.port.onmessage = event => this.handleMessage(event.data);
    this.port.postMessage({ type: 'status', message: 'Audio worklet ready' });
  }

  applyTransport(processor, transport) {
    if (Number.isFinite(transport.bpm)) {
      this.transportBpm = transport.bpm;
      this.wasm._audiovm_set_bpm(processor, transport.bpm);
    }
    if (typeof transport.play === 'boolean') {
      this.transportPlay = transport.play;
      if (!transport.play) this.lastBeatIndex = -1;
      this.wasm._audiovm_set_play(processor, transport.play ? 1 : 0);
    }
    if (Number.isFinite(transport.beatPos)) {
      this.lastBeatIndex = -1;
      this.wasm._audiovm_set_beat_pos(processor, transport.beatPos);
    }
    if (Number.isFinite(transport.loopBeats)) {
      this.transportLoopBeats = transport.loopBeats;
      this.wasm._audiovm_set_loop(processor, transport.loopBeats);
    }
    if (Number.isFinite(transport.metronome)) {
      this.metronomeVolume = Math.max(0, Math.min(1, transport.metronome));
    }
  }

  writeString(text) {
    const bytes = [];
    for (let index = 0; index < text.length; ++index) {
      let codePoint = text.codePointAt(index);
      if (codePoint > 0xffff) ++index;
      if (codePoint <= 0x7f) {
        bytes.push(codePoint);
      } else if (codePoint <= 0x7ff) {
        bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f));
      } else if (codePoint <= 0xffff) {
        bytes.push(0xe0 | (codePoint >> 12), 0x80 | ((codePoint >> 6) & 0x3f), 0x80 | (codePoint & 0x3f));
      } else {
        bytes.push(
          0xf0 | (codePoint >> 18),
          0x80 | ((codePoint >> 12) & 0x3f),
          0x80 | ((codePoint >> 6) & 0x3f),
          0x80 | (codePoint & 0x3f),
        );
      }
    }
    bytes.push(0);
    const pointer = this.wasm._malloc(bytes.length);
    this.wasm.HEAPU8.set(bytes, pointer);
    return pointer;
  }

  readString(pointer) {
    let end = pointer;
    while (this.wasm.HEAPU8[end]) ++end;
    return decodeUtf8(this.wasm.HEAPU8.subarray(pointer, end));
  }

  async handleMessage(message) {
    try {
      if (message.type === 'load') {
        this.port.postMessage({ type: 'status', message: 'Loading AudioVM WASM…' });
        if (!this.wasmReady) this.wasmReady = createAudioVM({
          wasmBinary: message.wasmBinary,
          locateFile: path => path,
        });
        this.wasm = await this.wasmReady;
        this.port.postMessage({ type: 'status', message: 'Configuring AudioVM…' });
        const nextProcessor = this.wasm._audiovm_create();
        this.wasm._audiovm_setup(nextProcessor, sampleRate, this.inputChannels, this.outputChannels, this.blockSize);
        const jsonPointer = this.writeString(message.json);
        let loaded = 0;
        try {
          loaded = this.wasm._audiovm_load_from_json(nextProcessor, jsonPointer);
        } finally {
          this.wasm._free(jsonPointer);
        }
        if (!loaded) {
          const errorMessage = this.readString(this.wasm._audiovm_get_last_error());
          this.wasm._audiovm_destroy(nextProcessor);
          throw new Error(errorMessage || 'AudioVM rejected the patch.');
        }
        if (Array.isArray(message.controls)) {
          const numControls = this.wasm._audiovm_get_num_controls(nextProcessor);
          for (const [index, value] of message.controls) {
            if (Number.isInteger(index) && index >= 0 && index < numControls && Number.isFinite(value)) {
              this.wasm._audiovm_set_control_value(nextProcessor, index, value);
            }
          }
        }
        if (message.transport) {
          this.applyTransport(nextProcessor, message.transport);
        }
        if (!this.inputPointer) {
          this.inputPointer = this.wasm._malloc(this.blockSize * this.inputChannels * 4);
        }
        if (!this.outputPointer) {
          this.outputPointer = this.wasm._malloc(this.blockSize * this.outputChannels * 4);
        }
        const previousProcessor = this.processor;
        this.processor = nextProcessor;
        this.fadeSamplesRemaining = this.fadeSamplesTotal;
        if (previousProcessor) this.wasm._audiovm_destroy(previousProcessor);
        this.heap = new Float32Array(this.wasm.HEAPU8.buffer);
        this.lastBeatIndex = -1;
        this.clickEnv = 0;
        this.port.postMessage({ type: 'loaded', requestId: message.requestId, sampleRate, blockSize: this.blockSize,
          voiceCapacity: this.wasm._audiovm_get_voice_capacity(this.processor) });
      } else if (message.type === 'control' && this.processor) {
        this.wasm._audiovm_set_control_value(this.processor, message.index, message.value);
      } else if (message.type === 'midi' && this.processor) {
        this.wasm._audiovm_midi_event(this.processor, message.status, message.data1, message.data2);
      } else if (message.type === 'transport' && this.processor) {
        this.applyTransport(this.processor, message);
      }
    } catch (cause) {
      this.port.postMessage({ type: 'error', requestId: message.requestId, message: cause.message || String(cause) });
    }
  }

  process(inputs, outputs) {
    const output = outputs[0];
    if (!this.processor || !this.wasm || !this.inputPointer || !this.outputPointer) {
      output.forEach(channel => channel.fill(0));
      return true;
    }

    const frames = output[0].length;
    const input = inputs[0] || [];
    const start = this.now();
    let heap = this.heap;
    // A module compiled with memory growth can replace its backing buffer.
    if (heap.buffer !== this.wasm.HEAPU8.buffer) {
      heap = this.heap = new Float32Array(this.wasm.HEAPU8.buffer);
    }
    for (let channel = 0; channel < this.inputChannels; ++channel) {
      const inputOffset = (this.inputPointer >> 2) + channel * frames;
      const source = input[channel] || input[0];
      heap.fill(0, inputOffset, inputOffset + frames);
      if (source) heap.set(source.subarray(0, frames), inputOffset);
    }
    const beatStart = this.wasm._audiovm_get_beat_pos(this.processor);
    this.wasm._audiovm_process(this.processor, this.inputPointer, this.outputPointer, frames, this.inputChannels, this.outputChannels);
    if (heap.buffer !== this.wasm.HEAPU8.buffer) {
      heap = this.heap = new Float32Array(this.wasm.HEAPU8.buffer);
    }
    for (let channel = 0; channel < output.length; ++channel) {
      const offset = (this.outputPointer >> 2) + channel * frames;
      output[channel].set(heap.subarray(offset, offset + frames));
    }
    if (this.fadeSamplesRemaining > 0) {
      for (let i = 0; i < frames && this.fadeSamplesRemaining > 0; ++i) {
        const gain = 1 - this.fadeSamplesRemaining / this.fadeSamplesTotal;
        for (let channel = 0; channel < output.length; ++channel) {
          output[channel][i] *= gain;
        }
        --this.fadeSamplesRemaining;
      }
    }
    if ((this.transportPlay && this.metronomeVolume > 0) || this.clickEnv > 1e-4) {
      const beatsPerSample = this.transportPlay ? this.transportBpm / (60 * sampleRate) : 0;
      const decay = Math.exp(-1 / (sampleRate * 0.008));
      for (let i = 0; i < frames; ++i) {
        if (this.transportPlay && this.metronomeVolume > 0) {
          let sampleBeat = beatStart + i * beatsPerSample;
          if (this.transportLoopBeats > 0) sampleBeat %= this.transportLoopBeats;
          const beatIndex = Math.floor(sampleBeat);
          if (beatIndex !== this.lastBeatIndex) {
            this.lastBeatIndex = beatIndex;
            const isDownbeat = beatIndex % 4 === 0;
            this.clickFreq = isDownbeat ? 1568 : 1046;
            this.clickEnv = isDownbeat ? 1.0 : 0.7;
            this.clickPhase = 0;
          }
        }
        if (this.clickEnv > 1e-4) {
          const click = Math.sin(2 * Math.PI * this.clickPhase) * this.clickEnv * this.metronomeVolume * 0.8;
          for (let channel = 0; channel < output.length; ++channel) {
            output[channel][i] += click;
          }
          this.clickPhase += this.clickFreq / sampleRate;
          if (this.clickPhase >= 1) this.clickPhase -= 1;
          this.clickEnv *= decay;
        }
      }
    }

    this.cpuBusyMilliseconds += Math.max(0, this.now() - start);
    this.cpuAudioMilliseconds += frames * 1000 / sampleRate;
    if (currentTime - this.lastStatsTime >= 0.25) {
      const cpu = this.cpuAudioMilliseconds > 0
        ? 100 * this.cpuBusyMilliseconds / this.cpuAudioMilliseconds
        : 0;
      this.port.postMessage({
        type: 'stats', cpu: Math.max(0, cpu), sampleRate, blockSize: frames,
        beatPos: this.wasm._audiovm_get_beat_pos(this.processor),
        activeVoices: this.wasm._audiovm_get_active_voice_count(this.processor),
        voiceCapacity: this.wasm._audiovm_get_voice_capacity(this.processor),
      });
      this.cpuBusyMilliseconds = 0;
      this.cpuAudioMilliseconds = 0;
      this.lastStatsTime = currentTime;
    }
    return true;
  }
}

registerProcessor('audiovm-processor', AudioVMProcessor);
