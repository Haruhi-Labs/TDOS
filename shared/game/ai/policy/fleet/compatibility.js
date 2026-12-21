import { RULESET_VERSION } from "../../../../protocol/ruleset-version.js";

// 四档共用快速分离模型，输入维度、动作与倍率沿用训练时的同数值配置。
export function compatibleWeights(rules) {
  return rules === RULESET_VERSION ||
    (rules === "ruleset-20261209-02" && RULESET_VERSION === "ruleset-20261222-02");
}
