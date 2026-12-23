import assert from "node:assert/strict";

const { MatchSimulation } = await import("../shared/game-core.js");

const match = new MatchSimulation({ aiPolicy: "rules" as const, mode: "ai" as const, seed: 714931, aiDifficulty: "master" });
for (let tick = 0; tick < 120; tick += 1) match.update();
const bot = match.botBySeat("B") as import("../shared/game/ai/bot-controller.js").BotController;
for (const key of ["lastTacticalPlan", "lastScoutDecision", "lastSplitDecision", "currentContext", "mode", "modeTimer", "moveTimer", "stuckTimer"]) {
  // @ts-expect-error 外部写入必须被拒绝。
  assert.throws(() => { bot![key] = null; }, TypeError, `${key} 只能由策略协调器提交`);
}
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { bot!.lastTacticalPlan.orders.main = {}; }, TypeError);
assert.throws(() => { bot!.lastScoutDecision.action = "外部修改"; }, TypeError);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { bot!.lastSplitDecision.acted.push(2); }, TypeError);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { bot!.currentContext.shipThreats.main = {}; }, TypeError);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { bot!.lastFlagshipDecision = {}; }, TypeError);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { bot!.lastSubSkillDecision.sub1.action = "cast"; }, TypeError);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { bot!.scoutDoctrine.lastPlan = {}; }, TypeError);
const expected = bot!.serializeDebugState();
const history = structuredClone(expected);
const exposed = bot!.serializeDebugState();
function overwrite(value: Record<string, unknown>) {
  for (const key of Object.keys(value || {})) {
    if (value[key] && typeof value[key] === "object") overwrite(value[key] as Parameters<typeof overwrite>[0]);
    else if (typeof value[key] === "number") value[key] = -999;
    else if (typeof value[key] === "string") value[key] = "外部修改";
  }
}
overwrite(exposed);
assert.deepEqual(bot!.serializeDebugState(), expected, "修改投影不能污染后续读取");
for (let tick = 0; tick < 120; tick += 1) match.update();
assert.deepEqual(expected, history, "后续真实决策不得修改历史投影");
assert.notDeepEqual(bot!.serializeDebugState(), history, "对局确实推进到新的决策状态");
console.log("AI 计划所有权校验通过：外部与策略模块无字段写权，历史决策及调试投影相互隔离。");

const metricsHistory = bot!.decisionMetrics;
// @ts-expect-error 外部写入必须被拒绝。
assert.throws(() => { metricsHistory.scoutRetasks = -1; }, TypeError);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { bot!.decisionMetrics = {}; }, TypeError);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { bot!.unownedState = {}; }, TypeError);
const rejectionHistory = (match.aiRunners.B as ReturnType<typeof import("../shared/game/ai/bridge/runner.js").createAiRunner>).port.permissionRejections;
// @ts-expect-error 外部写入必须被拒绝。
assert.throws(() => { rejectionHistory.count = -1; }, TypeError);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { (match.aiRunners.B as ReturnType<typeof import("../shared/game/ai/bridge/runner.js").createAiRunner>).port.permissionRejections = {}; }, TypeError);

for (const field of ['port', 'rng']) {
  assert.equal(field in bot!, false, `策略不得向消费者泄露 ${field} 能力`);
  // @ts-expect-error 外部写入必须被拒绝。
  assert.throws(() => { bot![field] = {}; }, TypeError);
}
const observationPort = (match.aiRunners.B as ReturnType<typeof import("../shared/game/ai/bridge/runner.js").createAiRunner>).port;
bot!.strictObservation = true;
assert.equal(observationPort.strict, true);
const strictObservation = bot!.obs;
assert.ok(Object.isFrozen(strictObservation));
bot!.strictObservation = false;
assert.equal(observationPort.strict, false);
assert.notEqual(bot!.obs, strictObservation, '模式切换仍要使观察缓存失效');

const configured = bot!.setDifficulty(bot!.difficulty);
assert.equal(configured, bot, '链式配置必须返回同一个受校验门面');
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => configured!.energyProfile(match.teamB!.ships.main), /只接受观测数据/);
