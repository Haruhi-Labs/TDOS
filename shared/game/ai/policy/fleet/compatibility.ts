import { RULESET_VERSION } from "../../../../protocol/ruleset-version.js";

// 极限采用已验证的快速分离模型，输入、动作与倍率沿用训练时的同数值配置。
export function compatibleWeights(rules: unknown) {
  return rules === RULESET_VERSION ||
    (rules === "ruleset-20261209-02" && RULESET_VERSION === "ruleset-20261220-02");
}
