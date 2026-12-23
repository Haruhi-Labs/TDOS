import { THROTTLE_GEAR_VALUES, throttleForGear, throttleGearForValue } from "../../shared/game/rules/throttle.js";
import { t } from "../i18n.js";

type ThrottleSource = { readonly throttle?: number } | null | undefined;
type ShortcutEvent = Pick<KeyboardEvent, "code"> & Partial<Pick<KeyboardEvent,
  "isComposing" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"
>>;

export interface ThrottleControls {
  readonly powerValue?: HTMLElement | null;
  readonly powerGearButtons?: Iterable<HTMLButtonElement>;
  readonly mobileThrottleButtons?: Iterable<HTMLButtonElement>;
}

export function throttleGearLabel(gear: number): string {
  const safeGear = Math.max(0, Math.min(THROTTLE_GEAR_VALUES.length - 1, Math.round(Number(gear) || 0)));
  return safeGear === 0 ? t("P档") : t("前进{gear}", { gear: safeGear });
}

export function throttleLabelForValue(throttle: number | undefined): string {
  return throttleGearLabel(throttleGearForValue(throttle));
}

export function syncThrottleGearControls(ui: ThrottleControls, throttle: number | undefined): number {
  const gear = throttleGearForValue(throttle);
  if (ui.powerValue) {
    ui.powerValue.textContent = throttleGearLabel(gear);
    const hint = ui.powerValue.closest?.(".throttle-wrap")?.querySelector(".throttle-energy-hint");
    if (hint) hint.textContent = [t("快速回能"), t("高效回能"), t("稳定回能"), t("巡航·小幅回能"), t("超速·持续耗能")][gear];
  }
  for (const button of [...(ui.powerGearButtons || []), ...(ui.mobileThrottleButtons || [])]) {
    const active = Number(button.dataset.gear) === gear;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  }
  return gear;
}

// 单人动作会先更新本地权威模拟，显示快照要到下一个固定逻辑帧才刷新。
// 控制链必须优先读取即时控制投影，否则同帧续设航线会把旧显示档位写回权威状态。
export function localThrottleForShip(controlState: ThrottleSource, renderedShip: ThrottleSource = null): number {
  const throttle = controlState?.throttle ?? renderedShip?.throttle;
  return throttleValueForGear(throttleGearForValue(throttle));
}

// 保留现有 1/2/3 切舰快捷键：档位直达使用 Shift+1–4，Q/E 用于逐档切换。
export function throttleGearFromShortcut(event: ShortcutEvent | null | undefined, currentThrottle: number): number | null {
  if (!event || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) {
    return null;
  }
  if (event.code === "KeyP") {
    return 0;
  }
  if (event.shiftKey) {
    const directGear = ({
      Digit1: 1,
      Digit2: 2,
      Digit3: 3,
      Digit4: 4,
    } as Partial<Record<string, number>>)[event.code];
    return directGear ?? null;
  }
  const currentGear = throttleGearForValue(currentThrottle);
  if (event.code === "KeyQ") {
    return Math.max(0, currentGear - 1);
  }
  if (event.code === "KeyE") {
    return Math.min(THROTTLE_GEAR_VALUES.length - 1, currentGear + 1);
  }
  return null;
}

export function throttleValueForGear(gear: Parameters<typeof throttleForGear>[0]): number {
  return throttleForGear(gear);
}
