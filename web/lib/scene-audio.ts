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
  private sweep?: {
    gain: GainNode;
    tone: OscillatorNode;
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
    this.sweep.tone.stop(now + 0.22);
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
      this.note(bus, 73.42, now, 0.68, 0.05, 0.14);
      const tone = c.createOscillator(),
        filter = c.createBiquadFilter(),
        gain = c.createGain();
      tone.type = "sawtooth";
      tone.frequency.value = 43;
      filter.frequency.value = 120;
      gain.gain.value = 0;
      tone.connect(filter).connect(gain).connect(bus);
      tone.start();
      tone.stop(now + 6);
      this.sweep = { tone, filter, gain };
    }
    if (this.sweep && typeof frame?.flightProgress === "number") {
      const phase = frame.flightProgress;
      const speed = Math.sin(Math.PI * phase);
      this.sweep.tone.frequency.setTargetAtTime(43 + 83 * phase, now, 0.04);
      this.sweep.filter.frequency.setTargetAtTime(
        120 + 1050 * speed,
        now,
        0.05,
      );
      this.sweep.gain.gain.setTargetAtTime(0.066 * speed, now, 0.035);
    }
    if (cue === "arrive") {
      this.note(bus, 293.66, now, 1.2, 0.025, 0.052, -0.25);
      this.note(bus, 440, now + 0.085, 1.4, 0.03, 0.037, 0.25);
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
