import { CHARACTER_ORDER } from "../../../characters/catalog.js";
import { RULESET_VERSION } from "../../../../protocol/ruleset-version.js";

// 既有训练权重快照固定使用 9 角色特征编码；新角色接入前不改变旧输入维度。
export const MODEL_CHARACTER_ORDER = Object.freeze(CHARACTER_ORDER.filter((id) => id !== "wizard_yuki"));

// 朝比奈主舰的施法时机由执行器决定，沿用原战术、分舰模型的观测与动作。
export function compatibleWeights(rules) {
  return rules === RULESET_VERSION ||
    (rules === "ruleset-20261209-02" && RULESET_VERSION === "ruleset-20261229-02");
}
