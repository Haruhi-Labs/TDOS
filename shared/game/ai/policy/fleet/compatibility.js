import { RULESET_VERSION } from "../../../../protocol/ruleset-version.js";

// 朝比奈主舰的施法时机由执行器决定，沿用原战术、分舰模型的观测与动作。
export function compatibleWeights(rules) {
  return rules === RULESET_VERSION ||
    (rules === "ruleset-20261209-02" && RULESET_VERSION === "ruleset-20261222-05");
}
