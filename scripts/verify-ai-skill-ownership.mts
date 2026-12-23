import assert from "node:assert/strict";

const { SkillDecisionCycle } = await import("../shared/game/ai/policy/state/skill-decision-cycle.js");
const { resolveAiParams } = await import("../shared/game/ai/params/index.js");
const { MatchSimulation } = await import("../shared/game-core.js");

const params = resolveAiParams();
const cycle = new SkillDecisionCycle({ flagship: 0, sub1: 0, sub2: 0, now: 0 });
const target = { id: 1, detail: { x: 10 } };
let casts = 0;
let cooldown = 0;
const actions = {
  shouldCast: () => true,
  cast: () => { casts += 1; cooldown = 7; return true; },
  cooldown: () => cooldown,
  randomRange: (min: number) => min,
  describeTarget: () => target,
};
cycle.tryFlagship({ T: params.skills.flagshipTimers, now: 1, characterId: "haruhi" } as { now: number; T: object } & Parameters<typeof cycle.tryFlagship>[0], actions as typeof actions & Parameters<typeof cycle.trySub>[1]);
assert.equal(casts, 1);
assert.equal(cycle.timers.flagship, 7, "成功后读取新冷却，不能使用施放前的零值");
const history = cycle.decisions;
target.detail.x = 90;
assert.equal(((cycle.decisions.flagship.target as typeof cycle.decisions.flagship.target & typeof target).detail).x, 10, "端口返回数据不得成为私有状态的可写别名");
// @ts-expect-error 冻结视图在运行时也必须拒绝写入。
assert.throws(() => { cycle.timers.sub1 = 0; }, TypeError);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { history.flagship.target!.detail!.x = 3; }, TypeError);
cycle.advance(7);
assert.equal(cycle.timers.flagship, 0);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => cycle.schedule("main", 0), /合法技能槽/);
const result = cycle.trySub({ T: params.skills.subTimers, now: 8, shipKey: "sub1",
  ship: { alive: true, attached: false, characterId: "kyon" },
  context: { barrierTactics: { enemy: { active: true }, breachShipKey: "sub1" } },
} as { now: number; T: object } & Parameters<typeof cycle.trySub>[0], actions as typeof actions & Parameters<typeof cycle.trySub>[1]);
assert.equal(result, true, "破盾只返回重规划结果，由上层消费");
assert.equal(history.sub1.action, "idle", "组件推进不改变已发布历史");
const unavailable = cycle.trySub({ T: params.skills.subTimers, now: 9, shipKey: "sub2", ship: null! } as { ship: null } & Parameters<typeof cycle.trySub>[0], actions as typeof actions & Parameters<typeof cycle.trySub>[1]);
assert.equal(unavailable, undefined);
assert.equal(casts, 2, "不可用槽位不能触发施放");
assert.equal(cycle.decisions.sub2.action, "unavailable");
const bot = new MatchSimulation({ aiPolicy: "rules" as const, mode: "ai" as const, seed: 891 }).botBySeat("B") as import("../shared/game/ai/bot-controller.js").BotController;
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { bot!.flagshipTimer = 0; }, TypeError);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { bot!.subTimers.sub1 = 0; }, TypeError);
bot!.scheduleSkillDecision("sub1", 3);
assert.equal(bot!.subTimers.sub1, 3);
console.log("AI 技能所有权校验通过：私有计时、决策输入隔离、历史不可变、施放后冷却和破盾结果消费。");
