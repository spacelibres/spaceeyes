// Sound is driven by the rendered camera, independent of simulation time.
type Frame = Readonly<Record<string, unknown>>;
export type Cue = "hover" | "launch" | "arrive" | "cancel";

export class CameraCues {
  private target?: string;
  private hovered?: string;
  private lastHover = -Infinity;
  private lastPing?: string;
  private leftAt = -Infinity;
  private progress = 0;

  update(frame: Frame | undefined, now: number): Cue | undefined {
    const id =
      typeof frame?.focusedId === "string" ? frame.focusedId : undefined;
    const hover =
      typeof frame?.hoveredId === "string" ? frame.hoveredId : undefined;
    const changed = hover !== this.hovered;
    if (!hover && this.hovered && this.hovered === this.lastPing)
      this.leftAt = now;
    this.hovered = hover;
    const phase = frame?.flightProgress;
    if (id && typeof phase === "number" && phase >= 0 && phase < 1) {
      const launch = this.target !== id || phase < this.progress;
      this.target = id;
      this.progress = phase;
      return launch ? "launch" : undefined;
    }
    if (this.target) {
      const landed = id === this.target && phase === 1;
      this.target = undefined;
      return landed ? "arrive" : "cancel";
    }
    // A button press temporarily clears Bevy hover. Do not replay a ping
    // on release when the cursor is still over the same target.
    if (
      hover &&
      changed &&
      now - this.lastHover > 180 &&
      (this.lastPing !== hover || now - this.leftAt > 950)
    ) {
      this.lastPing = hover;
      this.lastHover = now;
      return "hover";
    }
  }
}

// Original slow 8-bar score. Frequencies are MIDI notes, voiced in open fifths.
const score = [
  [38, 45, 52, 53, 69],
  [38, 45, 53, 60, 64],
  [34, 41, 50, 57, 65],
  [34, 41, 48, 53, 60],
  [41, 48, 55, 57, 72],
  [36, 43, 50, 55, 67],
  [31, 38, 46, 53, 62],
  [33, 40, 50, 55, 64],
];
const hz = (note: number) => 440 * 2 ** ((note - 69) / 12);

export class SceneAudio {
  private ctx?: AudioContext;
  private bed?: GainNode;
  private fx?: GainNode;
  private air?: AudioBuffer;
  private sweep?: {
    gain: GainNode;
    air: AudioBufferSourceNode;
    filter: BiquadFilterNode;
  };
  private timer?: ReturnType<typeof setInterval>;
  private bar = 0;
  private next = 0;
  private music = false;
  private effects = false;
  private cues = new CameraCues();

  unlock() {
    try {
      if (!this.ctx) {
        const c = new AudioContext();
        this.ctx = c;
        this.bed = c.createGain();
        this.fx = c.createGain();
        this.bed.gain.value = this.fx.gain.value = 0;
        this.bed.connect(c.destination);
        this.fx.connect(c.destination);
        this.configure(this.music, this.effects);
      }
      if (this.ctx.state !== "running") void this.ctx.resume().catch(() => {});
    } catch {
      /* Web Audio unavailable: navigation still works. */
    }
  }

  configure(music: boolean, effects: boolean) {
    this.music = music;
    this.effects = effects;
    if (!this.ctx || !this.bed || !this.fx) return;
    const now = this.ctx.currentTime;
    this.bed.gain.setTargetAtTime(music ? 0.72 : 0, now, 0.08);
    this.fx.gain.setTargetAtTime(effects ? 1 : 0, now, 0.018);
    if (!effects) {
      this.stopSweep();
      this.cues = new CameraCues();
    }
    if (music && this.timer === undefined) {
      this.next = Math.max(this.next, now + 0.05);
      this.schedule();
      this.timer = setInterval(() => this.schedule(), 600);
    } else if (!music) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  private note(
    bus: GainNode,
    frequency: number,
    at: number,
    duration: number,
    attack: number,
    level: number,
    pan = 0,
  ) {
    const c = this.ctx!;
    const tone = c.createOscillator(),
      gain = c.createGain(),
      stereo = c.createStereoPanner();
    stereo.pan.value = pan;
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + attack);
    gain.gain.exponentialRampToValueAtTime(0.00001, at + duration);
    tone.connect(gain).connect(stereo).connect(bus);
    tone.start(at);
    tone.stop(at + duration);
  }

  private schedule() {
    const c = this.ctx!,
      bus = this.bed!;
    if (this.next > c.currentTime + 1.2) return;
    const t = Math.max(this.next, c.currentTime);
    const chord = score[this.bar++ % score.length];
    this.next = t + 6;
    chord.slice(0, 4).forEach((m, i) => {
      const f = hz(m),
        side = i % 2 ? 0.48 : -0.48;
      this.note(bus, f, t, 14, 2.8, i ? 0.041 : 0.078, side);
      this.note(bus, f * 1.003, t + 0.18, 12, 3.3, 0.026, -side);
    });
    for (let i = 0; i < 4; i++)
      this.note(bus, hz(chord[0]) / 2, t + i * 1.5, 1.45, 0.14, 0.055);
    this.note(bus, hz(chord[4]), t + 1.5, 5.8, 0.09, 0.014, 0.55);
    this.note(bus, hz(chord[4] + 7), t + 3.75, 4.2, 0.14, 0.008, -0.55);
  }

  private stopSweep() {
    if (!this.sweep || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.sweep.gain.gain.setTargetAtTime(0, now, 0.036);
    this.sweep.air.stop(now + 0.22);
    this.sweep = undefined;
  }

  frame(frame?: Frame) {
    try {
      this.render(frame);
    } catch {
      // A failed audio device must never abort the host animation loop.
      this.effects = false;
    }
  }

  private render(frame?: Frame) {
    const c = this.ctx,
      bus = this.fx;
    if (!c || !bus || !this.effects || c.state !== "running") return;
    const now = c.currentTime;
    const cue = this.cues.update(frame, now * 1000);
    if (cue === "hover") {
      this.note(bus, 880, now, 0.13, 0.008, 0.029);
      this.note(bus, 1320, now + 0.018, 0.1, 0.009, 0.009);
    }
    if (cue === "launch" || cue === "cancel" || cue === "arrive")
      this.stopSweep();
    if (cue === "launch") {
      // One reusable stereo noise bed. Independent channels keep the pass wide.
      if (!this.air) {
        this.air = c.createBuffer(2, c.sampleRate, c.sampleRate);
        for (let channel = 0; channel < 2; channel++) {
          const samples = this.air.getChannelData(channel);
          for (let i = 0; i < samples.length; i++)
            samples[i] = Math.random() * 2 - 1;
        }
      }
      const air = c.createBufferSource(),
        filter = c.createBiquadFilter(),
        gain = c.createGain();
      air.buffer = this.air;
      air.loop = true;
      filter.type = "bandpass";
      filter.Q.value = 0.85;
      filter.frequency.value = 520;
      gain.gain.value = 0;
      air.connect(filter).connect(gain).connect(bus);
      // Let the open fifth breathe through the same envelope on interruption.
      this.note(gain, hz(57), now, 2.8, 0.42, 0.22, -0.38);
      this.note(gain, hz(64), now + 0.09, 3, 0.52, 0.14, 0.38);
      air.start(now);
      air.stop(now + 6);
      this.sweep = { air, filter, gain };
    }
    if (this.sweep && typeof frame?.flightProgress === "number") {
      const speed = Math.sin(Math.PI * frame.flightProgress);
      this.sweep.filter.frequency.setTargetAtTime(
        520 + 1160 * speed,
        now,
        0.12,
      );
      this.sweep.gain.gain.setTargetAtTime(0.072 * speed * speed, now, 0.08);
    }
    if (cue === "arrive") {
      this.note(bus, hz(62), now, 2.2, 0.14, 0.022, -0.3);
      this.note(bus, hz(69), now + 0.11, 2.4, 0.19, 0.014, 0.3);
      this.note(bus, hz(76), now + 0.32, 2.6, 0.28, 0.005, -0.48);
    }
  }

  hidden(hidden: boolean) {
    if (!this.ctx) return;
    if (hidden) {
      this.stopSweep();
      this.cues = new CameraCues();
      void this.ctx.suspend().catch(() => {});
    } else void this.ctx.resume().catch(() => {});
  }

  dispose() {
    clearInterval(this.timer);
    if (this.ctx) void this.ctx.close().catch(() => {});
  }
}
