import {
  clearCooldownProgress,
  cooldownProgressRatio,
  mirrorCooldownProgress,
  resolveCooldownDuration,
  setCooldownButtonLabel,
  setCooldownProgress,
} from "../../src/battle/cooldown-progress.js";
import { TICK_DT } from "../../shared/game/foundation/constants.js";

const base: string = import.meta.env.BASE_URL;
const progress: number = cooldownProgressRatio(TICK_DT, 1);
const button = document.createElement("button");
button.style.setProperty("--cooldown-progress", progress.toFixed(4));
button.dataset.base = base;

const minimalButton = {
  classList: { contains: () => false, add() {}, remove() {} },
  style: { getPropertyValue: () => "", setProperty() {}, removeProperty() {} },
};
const duration: number = resolveCooldownDuration({ remaining: 2 });
setCooldownProgress(button, 1, duration);
setCooldownProgress(minimalButton, 1, duration, "sub1");
mirrorCooldownProgress(button, minimalButton);
clearCooldownProgress(null);
setCooldownButtonLabel(button, "就绪");

export const browserOnly: "process" extends keyof typeof globalThis ? never : true = true;
