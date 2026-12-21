interface CooldownTarget {
  readonly classList: {
    contains(name: string): boolean;
    add(name: string): void;
    remove(name: string): void;
  };
  readonly style: {
    getPropertyValue(name: string): string;
    setProperty(name: string, value: string): void;
    removeProperty(name: string): void;
  };
}

interface CooldownLabelTarget {
  textContent: string | null;
  querySelector(selector: string): { textContent: string | null } | null;
}

interface CooldownState {
  remaining: number;
  visualRemaining: number;
  duration: number;
  cycleKey: string;
  ratio: number;
}

type CooldownValue = number | string | null | undefined;
type OptionalTarget = CooldownTarget | null | undefined;

interface CooldownDurationOptions {
  remaining?: CooldownValue;
  suggestedDuration?: CooldownValue;
  previousRemaining?: number;
  previousDuration?: number;
  active?: boolean;
}

const COOLDOWN_RESTART_EPSILON = 0.12;
const cooldownStateByButton = new WeakMap<CooldownTarget, CooldownState>();

function finiteNonNegative(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, number) : 0;
}

export function cooldownProgressRatio(remaining: CooldownValue, duration: CooldownValue): number {
  const safeRemaining = finiteNonNegative(remaining);
  const safeDuration = finiteNonNegative(duration);
  if (safeRemaining <= 0 || safeDuration <= 0) {
    return 0;
  }
  return Math.min(1, safeRemaining / safeDuration);
}

// 同一轮冷却跨过推断阈值时保留最初总时长；剩余时间上跳则视为新一轮冷却。
export function resolveCooldownDuration({
  remaining,
  suggestedDuration,
  previousRemaining = 0,
  previousDuration = 0,
  active = false,
}: CooldownDurationOptions = {}): number {
  const safeRemaining = finiteNonNegative(remaining);
  if (safeRemaining <= 0) {
    return 0;
  }
  const safeSuggested = finiteNonNegative(suggestedDuration);
  const safePreviousRemaining = finiteNonNegative(previousRemaining);
  const safePreviousDuration = finiteNonNegative(previousDuration);
  const sameCycle = active && safeRemaining <= safePreviousRemaining + COOLDOWN_RESTART_EPSILON;
  if (sameCycle) {
    return Math.max(safePreviousDuration, safeSuggested, safeRemaining);
  }
  return Math.max(safeSuggested, safeRemaining);
}

export function setCooldownButtonLabel(button: CooldownLabelTarget | null | undefined, text: string): void {
  if (!button) return;
  const label = button.querySelector(":scope > .cooldown-button-label");
  if (label) {
    label.textContent = text;
  } else {
    button.textContent = text;
  }
}

export function clearCooldownProgress(button: OptionalTarget): void {
  if (!button) return;
  button.classList.remove("has-cooldown-progress");
  button.style.removeProperty("--cooldown-progress");
  button.style.removeProperty("--cooldown-offset");
  cooldownStateByButton.delete(button);
}

export function setCooldownProgress(
  button: OptionalTarget,
  remaining: CooldownValue,
  suggestedDuration: CooldownValue,
  cycleKey: string | number = "",
): number {
  if (!button) return 0;
  const safeRemaining = finiteNonNegative(remaining);
  if (safeRemaining <= 0) {
    clearCooldownProgress(button);
    return 0;
  }

  const previous = cooldownStateByButton.get(button);
  const sameCycle = button.classList.contains("has-cooldown-progress")
    && previous?.cycleKey === String(cycleKey)
    && safeRemaining <= finiteNonNegative(previous?.remaining) + COOLDOWN_RESTART_EPSILON;
  const duration = resolveCooldownDuration({
    remaining: safeRemaining,
    suggestedDuration,
    previousRemaining: previous?.remaining,
    previousDuration: previous?.duration,
    active: sameCycle,
  });
  // 快照校时或浮点误差可能让剩余时间短暂上跳；同一轮冷却的遮罩只能单向退去，
  // 避免边缘在相邻帧之间左右往返。真正的新一轮冷却仍由阈值和 cycleKey 识别。
  const visualRemaining = sameCycle
    ? Math.min(safeRemaining, finiteNonNegative(previous?.visualRemaining ?? previous?.remaining))
    : safeRemaining;
  const ratio = cooldownProgressRatio(visualRemaining, duration);
  cooldownStateByButton.set(button, {
    remaining: safeRemaining,
    visualRemaining,
    duration,
    cycleKey: String(cycleKey),
    ratio,
  });
  const visualRatio = ratio.toFixed(4);
  const visualOffset = `${(-100 * (1 - ratio)).toFixed(3)}%`;
  if (button.style.getPropertyValue("--cooldown-progress") !== visualRatio) {
    button.style.setProperty("--cooldown-progress", visualRatio);
  }
  if (button.style.getPropertyValue("--cooldown-offset") !== visualOffset) {
    button.style.setProperty("--cooldown-offset", visualOffset);
  }
  button.classList.add("has-cooldown-progress");
  return ratio;
}

export function mirrorCooldownProgress(source: OptionalTarget, target: OptionalTarget): void {
  if (!source || !target) return;
  if (!source.classList.contains("has-cooldown-progress")) {
    clearCooldownProgress(target);
    return;
  }
  const sourceState = cooldownStateByButton.get(source);
  if (sourceState) {
    cooldownStateByButton.set(target, { ...sourceState });
  }
  const visualRatio = source.style.getPropertyValue("--cooldown-progress") || "0";
  const visualOffset = source.style.getPropertyValue("--cooldown-offset") || "-100%";
  if (target.style.getPropertyValue("--cooldown-progress") !== visualRatio) {
    target.style.setProperty("--cooldown-progress", visualRatio);
  }
  if (target.style.getPropertyValue("--cooldown-offset") !== visualOffset) {
    target.style.setProperty("--cooldown-offset", visualOffset);
  }
  target.classList.add("has-cooldown-progress");
}
