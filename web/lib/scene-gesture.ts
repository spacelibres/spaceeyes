export type ScenePointer = {
  pointerId: number;
  clientX: number;
  clientY: number;
  button: number;
  isPrimary: boolean;
};

/** Input classification only. Coordinates and hit authority stay in Rust. */
export class SceneGesture {
  #start: ScenePointer | undefined;
  begin(event: ScenePointer): void {
    this.#start =
      event.isPrimary &&
      event.button === 0 &&
      Number.isFinite(event.clientX) &&
      Number.isFinite(event.clientY)
        ? { ...event }
        : undefined;
  }
  move(event: ScenePointer): void {
    const start = this.#start;
    if (
      start &&
      (event.pointerId !== start.pointerId ||
        !event.isPrimary ||
        !Number.isFinite(event.clientX) ||
        !Number.isFinite(event.clientY) ||
        Math.hypot(
          event.clientX - start.clientX,
          event.clientY - start.clientY,
        ) > 6)
    )
      this.cancel();
  }
  cancel(): void {
    this.#start = undefined;
  }
  end(event: ScenePointer): [number, number] | undefined {
    this.move(event);
    const start = this.#start;
    this.cancel();
    if (start && event.button === 0) return [event.clientX, event.clientY];
    return undefined;
  }
}

// Use the OS double-click interval via MouseEvent.detail. Both releases must
// be genuine taps on the same projected target, even when the scene moves.
export class FlightClick {
  private previous?: string;
  private tap = false;
  release(valid: boolean) {
    this.tap = valid;
    if (!valid) this.previous = undefined;
  }
  click(count: number, id?: string) {
    const fly = this.tap && count === 2 && !!id && id === this.previous;
    this.previous = this.tap && count === 1 ? id : undefined;
    this.tap = false;
    return fly;
  }
}
