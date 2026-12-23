import assert from "node:assert/strict";

const { MatchSimulation } = await import("../shared/game-core.js");
const { IntelTracker } = await import("../shared/game/ai/policy/state/intel-tracker.js");
const { resolveAiParams } = await import("../shared/game/ai/params/index.js");
const { SearchBelief } = await import("../shared/game/ai/policy/state/belief.js");

const match = new MatchSimulation({ aiPolicy: "rules" as const, mode: "ai" as const, seed: 9142 });
const bot = match.botBySeat("B") as import("../shared/game/ai/bot-controller.js").BotController;
// @ts-expect-error 检查接口未公开 enemyIntel。
assert.equal(bot!.enemyIntel, undefined, "策略不得公开可变情报仓库");
// @ts-expect-error 检查接口未公开 pendingSightings。
assert.equal(bot!.pendingSightings, undefined, "待确认队列必须归情报组件所有");
// @ts-expect-error 检查接口未公开 belief。
assert.equal(bot!.belief, undefined, "概率网格不得暴露给策略或消费者");
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { bot!.rememberedMain.x = -1; }, TypeError);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { bot!.rememberedContacts.push({}); }, TypeError);

let time = 0;
const params = resolveAiParams({ difficulty: "master" });
const zones = bot!.obs.world.zones;
const spawn = { id: 8, key: "main", slotKey: "main", x: 200, y: 200, angle: 0 };
const published = [];
const intel = new IntelTracker({
  observe: () => ({ time, world: { size: 1440, zones }, self: { ships: { main: { x: 700, y: 700 } } }, enemy: { visible: [] } } as { time: number; world: object; self: object; enemy: object } & ReturnType<ReturnType<typeof import("../shared/game/ai/bridge/runner.js").createAiRunner>["port"]["observe"]>),
  parameters: () => ({ params, profile: params.profile, reactionMult: 1 }),
  contactZone: (zone) => published.push(zone),
}, spawn);
const input = { ...spawn, kind: "ship", tactics: { detail: { value: 4 } } };
time = 1;
intel.queueSighting(input as typeof input & Parameters<typeof intel.queueSighting>[0]);
input.x = 900;
input.tactics.detail.value = 10;
intel.flushPendingSightings();
assert.equal(intel.contactCount, 0, "反应窗口结束前不能提交接触");
time = 2;
intel.flushPendingSightings();
assert.equal(intel.main!.x, 200);
assert.equal((intel.main! as typeof intel.main & {detail: {value: number}}).detail.value, 4, "入队时必须隔离嵌套输入");
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { intel.contacts[0].detail.value = 20; }, TypeError);
assert.equal(intel.pendingCount, 0);
assert.equal(published.length, 1);
const remembered = intel.main;
time = 30;
intel.refreshIntel();
assert.equal(intel.contactCount, 0, "过期接触由组件淘汰");
assert.equal(intel.main, remembered, "旗舰历史锚点保留原有语义");

const belief = new SearchBelief(1440, spawn);
const peak = belief.peak();
peak!.x = -1;
assert.notEqual(belief.peak()!.x, -1);
const weights = belief.zoneWeights(zones);
weights.clear();
assert.equal(belief.zoneWeights(zones).size, 9, "搜索输出不得泄露概率存储");
console.log("AI 情报所有权校验通过：延迟确认、输入隔离、不可变记录、过期淘汰和搜索结果隔离。");

const { ScoutDoctrine } = await import("../shared/game/ai/policy/tactics/yuki-scout.js");
const doctrine = new ScoutDoctrine();
const plan = { mode: "screen", mission: "screen", zoneId: 1, primaryZoneId: 1, predictedZoneId: 2,
  coverageZoneIds: [1, 2], commitment: 5 };
let plansBuilt = 0;
const select = (now: number) => doctrine.selectPlan({ enabled: true, now, scoutDue: false, refreshInterval: 10 }, (() => {
  plansBuilt += 1;
  return plan;
}) as (() => typeof plan) & Parameters<typeof doctrine.selectPlan>[1]);
const cached = select(0);
doctrine.retask(cached, { now: 0, scouts: [], zones }, () => { throw new Error("空编组不能提交任务"); });
assert.equal(select(1), cached);
assert.equal(plansBuilt, 1, "重编组窗口内复用计划");
doctrine.deployed(cached!, 1);
const doctrineSnapshot = doctrine.snapshot;
plan.coverageZoneIds.push(3);
assert.deepEqual(cached!.coverageZoneIds, [1, 2]);
assert.deepEqual(doctrineSnapshot.lastPlan!.coverageZoneIds, [1, 2]);
// @ts-expect-error 冻结视图在运行时也必须拒绝写入。
assert.throws(() => { doctrineSnapshot.nextRetaskAt = 0; }, TypeError);
assert.equal(doctrineSnapshot.deployments, 1);
select(1.2);
assert.equal(plansBuilt, 2, "重编组到期必须重算计划");
console.log("侦察条令所有权校验通过：计划缓存、重编组窗口、部署消费和只读历史互相隔离。");

// 纯外推缓存仅在观测、参数与不可变接触都未改变时复用。
const contact = bot!.rememberedMain;
const projection = bot!.projectContact(contact, 1.8);
// 外部门面会先刷新观测；直接组件测试固定其采样身份。
let observation: { time: number; world: object; self: object } = Object.freeze({ time: 1, world: { size: 1440, zones }, self: { ships: { main: { x: 700, y: 700 } } } });
let configured = params;
const memo = new IntelTracker({ observe: () => observation as typeof observation & ReturnType<ReturnType<typeof import('../shared/game/ai/bridge/runner.js').createAiRunner>['port']['observe']>,
  parameters: () => ({ params: configured, profile: configured.profile, reactionMult: 1 }), contactZone() {},
}, spawn);
const projected = memo.projectContact(memo.main, 1.8);
assert.equal(memo.projectContact(memo.main, 1.8), projected);
assert.throws(() => { projected!.x = -1; }, TypeError);
observation = { ...observation, time: 5 };
assert.notEqual(memo.projectContact(memo.main, 1.8), projected);
const later = memo.projectContact(memo.main, 1.8);
configured = resolveAiParams({ difficulty: "easy" });
assert.notEqual(memo.projectContact(memo.main, 1.8), later);
assert.equal(projected!.age, 0);
assert.ok(projection);
