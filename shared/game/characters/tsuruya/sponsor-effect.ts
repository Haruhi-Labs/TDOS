// 赞助的寿命、同帧保护与派生效果由同一状态所有者解释。
export class SponsorEffect {
  #expiresAt = 0;
  #startedTick: number | null = null;
  #port;

  constructor(port: {now(): number; tick(): number; activated(): void; restoreHullFraction(fraction: number, dt: number): void}) { this.#port = Object.freeze({ ...port }); }
  get expiresAt() { return this.#expiresAt; }
  active() { return this.#expiresAt > this.#port.now(); }
  cooldownStep(dt: number) { return dt * (this.active() ? 2 : 1); }

  activate(duration: number) {
    this.#expiresAt = this.#port.now() + duration;
    this.#startedTick = this.#port.tick();
    this.#port.activated();
  }

  regenerate(dt: number) {
    if (this.active()) this.#port.restoreHullFraction(0.01, dt);
  }

  clear({ preserveCurrentTick = true } = {}) {
    if (preserveCurrentTick && this.#startedTick === this.#port.tick()) return false;
    const cleared = this.active();
    this.#expiresAt = 0;
    this.#startedTick = null;
    return cleared;
  }
}
