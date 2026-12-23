export type EffectKey = "reliableUntil" | "bladeQueenUntil" | "catPawUntil"
  | "silencedUntil" | "stunnedUntil" | "nextShotDamageMultiplier";
type Effects = Readonly<Record<EffectKey, number>>;

// 效果值与生效帧必须由同一所有者提交，避免净化绕过同帧保护。
export class ShipStatus {
  #effects: Effects = Object.freeze({ reliableUntil: 0, bladeQueenUntil: 0, catPawUntil: 0,
    silencedUntil: 0, stunnedUntil: 0, nextShotDamageMultiplier: 1 });
  #startedTicks = new Map<string, number>();
  get effects() { return this.#effects; }
  #write(key: EffectKey, value: number) { this.#effects = Object.freeze({ ...this.#effects, [key]: value }); }
  mark(key: string, tick: number) { this.#startedTicks.set(key, tick); }
  forget(key: string) { this.#startedTicks.delete(key); }
  activate(key: EffectKey, until: number, tick: number) { this.#write(key, until); this.mark(key, tick); }
  extend(key: EffectKey, until: number) { this.#write(key, Math.max(this.#effects[key] || 0, until)); }
  canClear(key: string, preserve: boolean, tick: number) { return !preserve || this.#startedTicks.get(key) !== tick; }
  clear(key: EffectKey, preserve: boolean, tick: number, now: number) {
    if (!this.canClear(key, preserve, tick)) return false;
    const active = Number(this.#effects[key] || 0) > now;
    this.#write(key, 0);
    this.forget(key);
    return active;
  }
  clearControl() {
    this.#effects = Object.freeze({ ...this.#effects, silencedUntil: 0, stunnedUntil: 0 });
  }
  charge(multiplier: number, tick: number) { this.#write("nextShotDamageMultiplier", multiplier); this.mark("nextShotDamageMultiplier", tick); }
  consumeCharge() {
    const multiplier = this.#effects.nextShotDamageMultiplier;
    this.#write("nextShotDamageMultiplier", 1);
    this.forget("nextShotDamageMultiplier");
    return multiplier;
  }
}
