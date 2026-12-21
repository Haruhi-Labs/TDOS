import { cooldownProgressRatio } from "../../src/battle/cooldown-progress.js";
import { TICK_DT } from "../../shared/game/foundation/constants.js";

const base: string = import.meta.env.BASE_URL;
const progress: number = cooldownProgressRatio(TICK_DT, 1);
const button = document.createElement("button");
button.style.setProperty("--cooldown-progress", progress.toFixed(4));
button.dataset.base = base;

export const browserOnly: "process" extends keyof typeof globalThis ? never : true = true;
