const base = new URL('../audioVM/web/', import.meta.url);

export class AudioEngine {
  constructor(status) {
    this.status = status;
    this.generation = 0;
    this.values = new Map();
    this.notes = new Map();
  }

  async enable() {
    if (this.enabling) return this.enabling;
    this.enabling = this.start();
    try { return await this.enabling; } finally { this.enabling = null; }
  }

  async start() {
    if (!this.context) this.context = new AudioContext();
    await this.context.resume();
    if (!this.node) {
      await this.context.audioWorklet.addModule(new URL('audiovm-worklet.js', base));
      this.node = new AudioWorkletNode(this.context, 'audiovm-processor', {
        numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2,
        channelCountMode: 'explicit', outputChannelCount: [2],
      });
      this.gain = this.context.createGain();
      this.gain.gain.value = 0.2;
      this.node.connect(this.gain).connect(this.context.destination);
      this.node.port.onmessage = ({data}) => {
        if (data.requestId && this.pending?.id === data.requestId) {
          const pending = this.pending; this.pending = null;
          data.type === 'error' ? pending.reject(new Error(data.message)) : pending.resolve();
        }
      };
    }
    if (!this.loaded) await this.load();
  }

  async pause() {
    this.release();
    if (this.context) await this.context.suspend();
  }

  configure(config) {
    this.release();
    this.config = config;
    this.values.clear();
    for (const kind of ['knob', 'slider']) {
      (config[kind + 's'] || []).forEach((item, index) => {
        if (item.audio?.control) this.values.set(item.audio.control, Number.isFinite(item.value) ? item.value : 0.5);
      });
    }
    const patch = config.audio?.patch;
    if (patch !== this.patch) {
      this.patch = patch;
      this.generation++;
      this.loaded = false;
      this.usesMidi = false;
      this.onchange?.();
      if (this.gain) this.gain.gain.value = 0;
      if (this.node) this.load().catch(e => this.status(e.message, true));
    } else if (this.loaded) this.sync();
  }

  async load() {
    const generation = this.generation;
    if (!this.patch) { this.gain.gain.value = 0; this.status('No sound on this preset'); return; }
    this.status('Loading sound…');
    const [graphResponse, wasmResponse] = await Promise.all([
      fetch(new URL(this.patch, location.href)), fetch(new URL('audiovm.wasm', base)),
    ]);
    if (!graphResponse.ok || !wasmResponse.ok) throw new Error('Could not load sound files');
    const graph = await graphResponse.json();
    const wasmBinary = await wasmResponse.arrayBuffer();
    if (generation !== this.generation) return;
    const containsMidi = value => typeof value === 'string' ? value.startsWith('midi.') : value && typeof value === 'object' && Object.values(value).some(containsMidi);
    this.usesMidi = graph.program.some(op => containsMidi(op.input) || op.type === 'kitPad' || op.type === 'midiBuffer');
    this.controls = new Map(graph.program.filter(op => op.type === 'control').map((op, index) => [op.id, { index, range: op.range || [0, 1] }]));
    const id = generation + 1;
    this.queue = (this.queue || Promise.resolve()).catch(() => {}).then(() => {
      if (generation !== this.generation) return;
      return new Promise((resolve, reject) => {
        this.pending = { id, resolve, reject };
        this.node.port.postMessage({ type: 'load', requestId: id, json: JSON.stringify(graph), wasmBinary }, [wasmBinary]);
      });
    });
    await this.queue;
    if (generation !== this.generation) return;
    this.loaded = true;
    this.sync();
    this.gain.gain.value = 0.2;
    this.status('');
    this.onchange?.();
  }

  sync() { for (const [name, value] of this.values) this.control(name, value); }
  control(name, value) {
    this.values.set(name, value);
    const control = this.controls?.get(name);
    if (!this.loaded || !control) return;
    const [min, max] = control.range;
    this.node.port.postMessage({ type: 'control', index: control.index, value: min + Math.max(0, Math.min(1, value)) * (max - min) });
  }
  change({kind, index, value}) {
    const binding = this.config?.[kind + 's']?.[index]?.audio;
    if (binding?.control) this.control(binding.control, value);
    if (Number.isInteger(binding?.note) && this.loaded) {
      const source = `panel:${kind}:${index}`;
      if (value) this.noteOn(source, binding.note, Math.round(127 * (binding.velocity ?? 0.8)));
      else this.noteOff(source);
    }
  }
  noteOn(source, note, velocity = 100) {
    if (!this.loaded || this.context?.state !== 'running' || this.notes.has(source)) return;
    const alreadyHeld = [...this.notes.values()].includes(note);
    this.notes.set(source, note);
    if (!alreadyHeld) this.node.port.postMessage({ type: 'midi', status: 144, data1: note, data2: velocity });
  }
  noteOff(source) {
    const note = this.notes.get(source);
    if (note === undefined) return;
    this.notes.delete(source);
    if (![...this.notes.values()].includes(note)) this.node?.port.postMessage({ type: 'midi', status: 128, data1: note, data2: 0 });
  }
  release() {
    for (const source of this.notes.keys()) this.noteOff(source);
  }
}
