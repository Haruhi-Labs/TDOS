import { RULESET_VERSION } from "../../../../protocol/ruleset-version.js";

// 难度让分和猫爪印记倍率由战斗规则处理，模型输入和合法动作保持不变。
export function compatibleWeights(rules) {
  return rules === RULESET_VERSION ||
    (rules === "ruleset-20261209-02" && RULESET_VERSION === "ruleset-20261222-04");
}
