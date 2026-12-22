import { RULESET_VERSION } from "../../../../protocol/ruleset-version.js";

// 简单档的让分由战斗规则处理，四档共用的快速分离模型输入维度和动作保持不变。
export function compatibleWeights(rules) {
  return rules === RULESET_VERSION ||
    (rules === "ruleset-20261209-02" && RULESET_VERSION === "ruleset-20261222-03");
}
