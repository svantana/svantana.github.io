// The audio engine: a lookahead scheduler that loops a beat, and the per-beat
// node graph it plays through. Scheduling runs on the AudioContext clock with a
// short look-ahead, so timing does not depend on the frame rate.
import { clamp } from '../rng.js';
import { renderKit } from './drums.js';
import { createSynth, driveCurve } from './synths.js';

const LOOKAHEAD = 0.18; // seconds of audio scheduled ahead of the clock
const TICK = 30; // ms between scheduler runs

// Stereo noise that fades out: a cheap reverb impulse response.
function impulse(ctx, seconds) {
  const sr = ctx.sampleRate;
  const n = Math.round(seconds * sr);
  const buf = ctx.createBuffer(2, n, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      lp += 0.35 * (Math.random() * 2 - 1 - lp); // darker as it goes
      d[i] = lp * Math.pow(1 - i / n, 2.4) * (1 - Math.exp(-i / (sr * 0.004)));
    }
  }
  return buf;
}

export class Engine {
  constructor() {
    this.ctx = null;
    this.beat = null;
    this.graph = null;
    this.playing = false;
    this.visual = []; // { t, lane, v, step } hits, for the picture, in context time
    this.muted = false;
  }

  // Browsers only allow sound after a user gesture; call this from one.
  async unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      if (navigator.audioSession) navigator.audioSession.type = 'playback'; // ignore the silent switch
      this.ctx = new AC({ latencyHint: 'interactive' });
      this.buildMaster();
    }
    if (this.ctx.state !== 'running') await this.ctx.resume().catch(() => {});
    return this.ctx.state === 'running';
  }

  get latency() {
    const c = this.ctx;
    if (!c) return 0;
    const l = (c.outputLatency || 0) + (c.baseLatency || 0);
    return Number.isFinite(l) ? clamp(l, 0, 0.5) : 0;
  }

  buildMaster() {
    const ctx = this.ctx;
    this.input = ctx.createGain();
    this.input.gain.value = 0.8;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 24;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.knee.value = 10;
    comp.ratio.value = 3;
    comp.attack.value = 0.005;
    comp.release.value = 0.16;
    const clip = ctx.createWaveShaper();
    clip.curve = driveCurve(1.6);
    clip.oversample = '2x';
    this.master = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.wave = new Uint8Array(this.analyser.fftSize);
    this.input.connect(hp);
    hp.connect(comp);
    comp.connect(clip);
    clip.connect(this.master);
    this.master.connect(this.analyser);
    this.analyser.connect(ctx.destination);

    // one reverb and one noise buffer, shared by every beat
    this.reverb = ctx.createConvolver();
    this.reverb.buffer = impulse(ctx, 2);
    const revOut = ctx.createGain();
    revOut.gain.value = 0.55;
    this.reverb.connect(revOut);
    revOut.connect(this.input);

    this.noise = ctx.createBuffer(1, Math.round(ctx.sampleRate * 2), ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let s = 12345;
    for (let i = 0; i < d.length; i++) {
      s ^= s << 13;
      s ^= s >>> 17;
      s ^= s << 5;
      d[i] = (s >>> 0) / 2147483648 - 1;
    }
  }

  // Start `beat` from the top of its loop. Replaces whatever is playing.
  play(beat) {
    if (!this.ctx) return;
    this.stop(0.05);
    const ctx = this.ctx;
    const now = ctx.currentTime;
    this.beat = beat;
    this.stepDur = 60 / beat.bpm / 4;
    this.graph = this.build(beat);
    this.events = [];
    beat.lanes.forEach((lane, li) => {
      for (const n of lane.notes) this.events.push({ t: n.t, li, n });
    });
    this.events.sort((a, b) => a.t - b.t);
    this.ei = 0;
    this.loopStart = now + 0.12;
    this.playing = true;
    this.visual.length = 0;
    this.graph.out.gain.setValueAtTime(0, now);
    this.graph.out.gain.linearRampToValueAtTime(1, this.loopStart + 0.02);
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), TICK);
    this.tick();
  }

  stop(fade = 0.1) {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = 0;
    }
    const g = this.graph;
    this.graph = null;
    this.beat = null;
    this.playing = false;
    if (!g || !this.ctx) return;
    const now = this.ctx.currentTime;
    const end = now + fade + 0.03;
    g.out.gain.cancelScheduledValues(now);
    g.out.gain.setTargetAtTime(0, now, Math.max(0.005, fade / 4));
    g.revBus.gain.setTargetAtTime(0, now, Math.max(0.005, fade / 4));
    for (const s of g.synths) s.allOff(end);
    for (const src of g.holders) src.stop(end);
    setTimeout(() => g.dispose(), (fade + 0.6) * 1000);
  }

  // Playhead position in steps (0..steps), or null when nothing plays.
  position() {
    if (!this.playing) return null;
    const t = this.ctx.currentTime + this.latency - this.loopStart;
    return t < 0 ? 0 : (t / this.stepDur) % this.beat.steps;
  }

  // Recent loudness, 0..1.
  level() {
    if (!this.analyser) return 0;
    this.analyser.getByteTimeDomainData(this.wave);
    let sum = 0;
    for (let i = 0; i < this.wave.length; i++) {
      const v = (this.wave[i] - 128) / 128;
      sum += v * v;
    }
    return Math.sqrt(sum / this.wave.length);
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.02);
  }

  // Low-pass the playing beat as it is dragged away: 0 = open, 1 = muffled.
  setSweep(amount) {
    if (!this.graph || !this.ctx) return;
    const f = 18000 * Math.pow(0.012, clamp(amount, 0, 1));
    this.graph.sweep.frequency.setTargetAtTime(f, this.ctx.currentTime, 0.03);
  }

  muteLane(li, muted) {
    const lane = this.graph && this.beat && this.graph.lanes[li];
    if (!lane) return;
    lane.gain.gain.setTargetAtTime(muted ? 0 : this.beat.lanes[li].mix.gain, this.ctx.currentTime, 0.012);
  }

  tick() {
    const ctx = this.ctx;
    const g = this.graph;
    if (!g || ctx.state !== 'running') return;
    const horizon = ctx.currentTime + LOOKAHEAD;
    const events = this.events;
    const latency = this.latency;
    let guard = 0;
    while (guard++ < 4096) {
      if (this.ei >= events.length) {
        this.loopStart += this.beat.loopDur;
        this.ei = 0;
      }
      const ev = events[this.ei];
      const when = this.loopStart + this.timeOf(ev.t);
      if (when > horizon) break;
      this.ei++;
      if (when < ctx.currentTime - 0.03) continue; // already passed: let it go rather than fire late
      this.schedule(g, ev, when);
      this.visual.push({ t: when + latency, lane: ev.li, v: ev.n.v, step: Math.floor(ev.n.t) });
    }
  }

  // Seconds into the loop for a step position, with swing applied to off-16ths.
  timeOf(t) {
    const step = Math.floor(t);
    const swing = step % 2 === 1 ? this.beat.swing * 2 : 0;
    return (t + swing) * this.stepDur;
  }

  schedule(g, ev, when) {
    const lane = this.beat.lanes[ev.li];
    const n = ev.n;
    const out = g.lanes[ev.li].gain;
    if (lane.muted) return;
    if (lane.drum) {
      this.drum(g, lane, n, when, this.ei - 1, out);
    } else if (lane.fx) {
      this.effect(g, lane, n, when, out);
    } else if (lane.synth) {
      const synth = g.synths[ev.li];
      if (n.ps) {
        // spread a chord's level so wide voicings are not louder than narrow ones
        const vel = n.v / Math.sqrt(n.ps.length);
        n.ps.forEach((m, i) => synth.note(when + i * (n.strum || 0), m, n.d * this.stepDur, vel, false));
      } else {
        synth.note(when, n.p, n.d * this.stepDur, n.v, n.slide);
      }
    }
    if (lane.id === 'kick' && g.duck) {
      const d = this.beat.sidechain;
      g.duck.gain.setTargetAtTime(1 - d.depth, when, 0.006);
      g.duck.gain.setTargetAtTime(1, when + 0.02, d.release / 3);
    }
  }

  drum(g, lane, n, when, index, out) {
    const ctx = this.ctx;
    const name = lane.drum;
    const buffer = g.kit.buffers[name];
    if (!buffer) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    let rate = 1;
    if (n.p != null) rate *= Math.pow(2, (n.p - g.kit.base[name]) / 12);
    // a little pitch scatter keeps repeated cymbals from sounding machine-gunned
    if (name === 'hat' || name === 'ohat' || name === 'snare' || name === 'rim') rate *= 1 + (((index * 2654435761) >>> 0) % 1000 / 1000 - 0.5) * 0.03;
    src.playbackRate.value = rate;
    const gain = ctx.createGain();
    gain.gain.value = Math.pow(n.v, 1.5);
    src.connect(gain);
    gain.connect(out);
    src.start(when);
  }

  effect(g, lane, n, when, out) {
    const ctx = this.ctx;
    if (lane.fx === 'vinyl') {
      const buffer = g.kit.buffers.vinyl;
      if (!buffer) return;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = 0.55 * n.v;
      src.connect(gain);
      gain.connect(out);
      src.start(when);
      g.holders.push(src); // loops forever: has to be stopped by hand
    } else if (lane.fx === 'riser') {
      const dur = n.d * this.stepDur;
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.Q.value = 1.4;
      band.frequency.setValueAtTime(160, when);
      band.frequency.exponentialRampToValueAtTime(8000, when + dur);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(0.45 * n.v, when + dur * 0.94);
      gain.gain.linearRampToValueAtTime(0, when + dur);
      src.connect(band);
      band.connect(gain);
      gain.connect(out);
      src.start(when);
      src.stop(when + dur + 0.02);
    }
  }

  // Nodes for one playing beat. Everything routes into `out`, then the master.
  build(beat) {
    const ctx = this.ctx;
    const g = { nodes: [], lanes: [], synths: [], holders: [], kit: renderKit(beat, ctx.sampleRate) };
    const track = (n) => {
      g.nodes.push(n);
      return n;
    };
    const gain = (v) => {
      const n = track(ctx.createGain());
      n.gain.value = v;
      return n;
    };

    g.out = gain(0);
    const sweep = track(ctx.createBiquadFilter());
    sweep.type = 'lowpass';
    sweep.frequency.value = 18000;
    sweep.Q.value = 0.4;
    const bus = gain(1);
    let front = sweep;
    if (beat.lofi) {
      // tape: a slow wobble on a short delay line, then a soft top end
      const wow = track(ctx.createDelay(0.05));
      wow.delayTime.value = 0.02;
      const lfo = track(ctx.createOscillator());
      lfo.frequency.value = 0.6;
      const depth = gain(0.0007);
      lfo.connect(depth);
      depth.connect(wow.delayTime);
      const lp = track(ctx.createBiquadFilter());
      lp.type = 'lowpass';
      lp.frequency.value = beat.master.lowpass || 6500;
      wow.connect(lp);
      lp.connect(sweep);
      front = wow;
      lfo.start();
      g.holders.push(lfo);
    }
    bus.connect(front);
    front.connect(sweep);
    sweep.connect(g.out);
    g.out.connect(this.input);
    g.sweep = sweep;

    // ping-pong delay, locked to a dotted eighth
    const time = Math.min(1.9, (90 / beat.bpm) * 2);
    const dlyBus = gain(1);
    const dL = track(ctx.createDelay(2));
    const dR = track(ctx.createDelay(2));
    dL.delayTime.value = time;
    dR.delayTime.value = time;
    const fbA = gain(0.42);
    const fbB = gain(0.42);
    const dampA = track(ctx.createBiquadFilter());
    const dampB = track(ctx.createBiquadFilter());
    for (const d of [dampA, dampB]) {
      d.type = 'lowpass';
      d.frequency.value = 3200;
    }
    const panL = track(ctx.createStereoPanner());
    const panR = track(ctx.createStereoPanner());
    panL.pan.value = -0.75;
    panR.pan.value = 0.75;
    dlyBus.connect(dL);
    dL.connect(fbA);
    fbA.connect(dampA);
    dampA.connect(dR);
    dR.connect(fbB);
    fbB.connect(dampB);
    dampB.connect(dL);
    dL.connect(panL);
    dR.connect(panR);
    panL.connect(bus);
    panR.connect(bus);

    g.revBus = gain(1);
    g.revBus.connect(this.reverb);
    const duck = beat.sidechain ? gain(1) : null;

    for (const lane of beat.lanes) {
      const mix = lane.mix;
      const lg = gain(mix.gain);
      const pan = track(ctx.createStereoPanner());
      pan.pan.value = mix.pan;
      if (mix.duck && duck) {
        lg.connect(duck);
        duck.connect(pan);
      } else {
        lg.connect(pan);
      }
      pan.connect(bus);
      if (mix.rev > 0) {
        const send = gain(mix.rev);
        pan.connect(send);
        send.connect(g.revBus);
      }
      if (mix.dly > 0) {
        const send = gain(mix.dly);
        pan.connect(send);
        send.connect(dlyBus);
      }
      if (lane.synth) g.synths[lane.index] = createSynth(ctx, lg, lane.synth);
      g.lanes[lane.index] = { gain: lg };
    }
    g.duck = duck;
    g.dispose = () => {
      for (const n of g.nodes) n.disconnect();
    };
    return g;
  }
}
