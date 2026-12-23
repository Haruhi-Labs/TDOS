import "tsx/esm";

const { runHaruhiSupportSuite } = await import("./core-tests/haruhi-support-suite.mjs");

const { runAiSuite } = await import("./core-tests/ai-suite.mjs");
const { runRulesSuite } = await import("./core-tests/rules-suite.mjs");
const { runTutorialSuite } = await import("./core-tests/tutorial-suite.mjs");
const { runBunnyHaruhiSuite } = await import("./core-tests/bunny-haruhi-suite.mjs");
const { runBunnyHaruhiIntegrationSuite } = await import("./core-tests/bunny-haruhi-integration-suite.mjs");
const { runBunnyCompanionSuite } = await import("./core-tests/bunny-companion-suite.mjs");
const { runBunnyAiSuite } = await import("./core-tests/bunny-ai-suite.mjs");
const { runRngSuite } = await import("./core-tests/rng-suite.mjs");
const { runAiObservationSuite } = await import("./core-tests/ai-observation-suite.mjs");
const { runAiActionsSuite } = await import("./core-tests/ai-actions-suite.mjs");
const { runAiParamsSuite } = await import("./core-tests/ai-params-suite.mjs");
const { runAiPolicySuite } = await import("./core-tests/ai-policy-suite.mjs");

const suites = new Map([
  ["rules", runRulesSuite],
  ["ai", runAiSuite],
  ["tutorial", runTutorialSuite],
  ["bunny-haruhi", runBunnyHaruhiSuite],
  ["haruhi-support", runHaruhiSupportSuite],
  ["bunny-haruhi-integration", runBunnyHaruhiIntegrationSuite],
  ["bunny-companion", runBunnyCompanionSuite],
  ["bunny-ai", runBunnyAiSuite],
  ["rng", runRngSuite],
  ["ai-observation", runAiObservationSuite],
  ["ai-actions", runAiActionsSuite],
  ["ai-params", runAiParamsSuite],
  ["ai-policy", runAiPolicySuite],
]);
const requestedSuites = process.argv.slice(2);
const suiteNames = requestedSuites.length > 0 ? requestedSuites : [...suites.keys()];

for (const name of suiteNames) {
  const runSuite = suites.get(name);
  if (!runSuite) {
    throw new Error(`未知核心测试领域：${name}`);
  }
  runSuite();
  console.log(`核心测试通过：${name}`);
}
console.log("核心战斗逻辑校验通过");
