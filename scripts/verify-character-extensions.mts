import assert from "node:assert/strict";

const { compileHooks, compileBattle, composeCapabilities, projectExtensions } = await import("../shared/game/characters/assembly/extension-contract.js");
const { CHARACTER_EXTENSIONS } = await import("../shared/game/characters/assembly/registry.js");
const { createTeamCharacters } = await import("../shared/game/characters/assembly/character-team.js");
const { createBattleCharacters } = await import("../shared/game/characters/assembly/character-battle.js");
const { MatchSimulation } = await import("../shared/game-core.js");
const calls: unknown[] = [];
const extra = {
  id: "验证角色",
  createTeam: () => ({ hooks: { afterMovement: [[5, () => calls.push("移动后")]] }, capabilities: { inspectOwn: () => 7 } }),
  createBattle: () => ({ operations: { custom: { phases: { afterHull: 5 }, run: () => calls.push("船体之后") } } }),
  projectShip: () => ({ customField: 7 }),
};
// @ts-expect-error 测试临时扩展不属于内置角色和效果表。
const team = createTeamCharacters({} as Parameters<typeof createTeamCharacters>[0], 0, [extra]);
// @ts-expect-error 测试临时扩展不属于内置角色和效果表。
assert.equal(team.inspectOwn(), 7);
team.afterMovement(1);
// @ts-expect-error 测试临时扩展不属于内置角色和效果表。
const battle = createBattleCharacters({} as Parameters<typeof createBattleCharacters>[0], [extra]);
battle.advance("afterHull", 1);
assert.deepEqual(calls, ["移动后", "船体之后"], "新增声明无需修改中央分派即可被消费");
assert.deepEqual(projectExtensions([extra], "projectShip", {}), { customField: 7 });
assert.throws(() => compileHooks([{ hooks: { illegal: [[1, () => {}]] } }], ["initialize"]), /未声明/);
assert.throws(() => compileHooks([{ hooks: { initialize: [[1, () => {}], [1, () => {}]] } }], ["initialize"]), /冲突/);
assert.throws(() => composeCapabilities([{ capabilities: { foo: 1 } }, { capabilities: { foo: 2 } }]), /重复/);
assert.throws(() => projectExtensions([extra, extra], "projectShip", {}), /重复/);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => compileBattle([{ operations: { x: { phases: { unknown: 1 }, run() {} } } }]), /未声明/);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => createTeamCharacters({}, 0, [{ createTeam: () => ({ capabilities: { afterMovement() {} } }) }]), /覆盖/);
assert.ok(Object.isFrozen(CHARACTER_EXTENSIONS));
for (const extension of CHARACTER_EXTENSIONS) assert.ok(Object.isFrozen(extension));
const sim = new MatchSimulation({ seed: 89 });
const actual = compileBattle(CHARACTER_EXTENSIONS.filter((x) => x.createBattle).map((x) => x.createBattle!(sim))).schedule;
assert.deepEqual(actual, {
  beforeAi: ["sustain", "companions", "hunts"],
  afterTeams: ["heroPower", "barrierRam", "orbContacts", "impactWaves", "haruhiRam", "bunnyRam"],
  afterHull: ["bladeContacts"], beforeVisibility: ["stages", "purges", "sourceCleanup"],
  beforeBeams: ["radar"], afterVisuals: ["companionCleanup", "sourceCleanup", "stageVisibility"],
});
console.log("角色扩展契约通过：独立接入、冲突拒绝、冻结声明与完整同帧顺序");

const { orderedProjection } = await import("../shared/game/projection/projection-order.js");
assert.throws(() => orderedProjection({ hp: 100 }, { hp: 1 }, ["hp"]), /覆盖基础字段/);
assert.deepEqual(orderedProjection({ hp: 100 }, { added: 1 }, ["hp"]), { hp: 100, added: 1 });

const { compileActiveSkills } = await import("../shared/game/characters/assembly/extension-contract.js");
const effectCalls: unknown[] = [];
// @ts-expect-error 测试临时扩展不属于内置角色和效果表。
const skills = compileActiveSkills([{ id: "验证技能", activeSkills: { sub: (port, meta) => { port.submit(meta); return true; } } }]);
// @ts-expect-error 测试临时扩展不属于内置角色和效果表。
assert.equal(skills.execute("sub", "验证技能", { submit: (meta: unknown) => effectCalls.push(meta) } as Parameters<typeof skills.execute>[2], 7), true);
assert.deepEqual(effectCalls, [7]);
// @ts-expect-error 测试临时扩展不属于内置角色和效果表。
assert.equal(skills.execute("flagship", "未注册角色", {} as Parameters<typeof skills.execute>[2], {}), false);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => compileActiveSkills([{ id: "重复" }, { id: "重复" }]), /编号重复/);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => compileActiveSkills([{ id: "非法", activeSkills: { arbitrary() {} } }]), /未声明/);

// 清理是广播：第一个角色报告成功，也不能跳过后续接收者。
const { createShipEffects } = await import("../shared/game/characters/assembly/ship-effects.js");
const cleansed: unknown[] = [];
const receivers = [20, 10].map((order) => ({ ship: { hooks: {
  clearNegative: [[order, () => { cleansed.push(order); return true; }]],
} } }));
createShipEffects(receivers as typeof receivers & Parameters<typeof createShipEffects>[0]).clearNegative({} as import("../shared/game/model/ship.js").Ship);
assert.deepEqual(cleansed, [10, 20], "多个角色负面效果应依次净化，不因首个成功而短路");

const { createStatusProjector } = await import("../shared/game/projection/status-effects.js");
const sample = { alive: true, team: { match: { elapsed: 4 } } };
// @ts-expect-error 独立扩展无需注册角色也能验证状态投影的顺序。
const project = createStatusProjector([
  { statusEffects: [[20, (_ship, { add }) => add("persistent")]] },
  { statusEffects: [[10, (_ship, { timed }) => timed("custom", 10, 3)]] },
// @ts-expect-error 测试临时扩展不属于内置角色和效果表。
] as Parameters<typeof createStatusProjector>[0], { custom: {}, persistent: {} });
const beforeSample = JSON.stringify(sample);
const projected = project(sample as Parameters<typeof project>[0]);
assert.deepEqual(projected, [
  { id: "custom", expiresAt: 10, duration: 6, remaining: 6 },
  { id: "persistent", expiresAt: null, duration: null, remaining: null },
], "新效果只登记角色声明与展示元数据即可输出，不修改中央投影分支");
projected[0].remaining = 100;
assert.equal(project(sample as Parameters<typeof project>[0])[0].remaining, 6, "投影不能保留前次输出别名");
assert.equal(JSON.stringify(sample), beforeSample, "投影不能消费时间或修改输入");
assert.deepEqual(project({ ...sample, alive: false } as Parameters<typeof project>[0]), []);
assert.deepEqual(project({ ...sample, team: { match: { elapsed: 10 } } } as Parameters<typeof project>[0]), [projected[1]], "到期边界不再输出定时图标");
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => createStatusProjector([{ statusEffects: [[1, (_ship, { add }) => add("missing")]] }])(sample), /未声明/);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => createStatusProjector([{ statusEffects: [[1, () => {}], [1, () => {}]] }]), /冲突/);

const { ShipStatus } = await import("../shared/game/systems/ship-status.js");
const status = new ShipStatus();
// @ts-expect-error 测试临时扩展不属于内置角色和效果表。
status.activate("newEffectUntil", 9, 1);
const effectOwner = { clearTimedEffect: (key: string, preserve: boolean) => status.clear(key as Parameters<typeof status.clear>[0], preserve, 1, 2) };
// @ts-expect-error 测试临时扩展不属于内置角色和效果表。
const effectExtension = createShipEffects([{ positiveTimedEffects: ["newEffectUntil"] }]);
assert.equal(effectExtension.clearPositive(effectOwner as Parameters<typeof effectExtension.clearPositive>[0], true), false, "新效果自动沿用同帧保护");
// @ts-expect-error 测试临时扩展不属于内置角色和效果表。
assert.equal(status.effects.newEffectUntil, 9);
assert.equal(effectExtension.clearPositive(effectOwner as Parameters<typeof effectExtension.clearPositive>[0], false), true);
// @ts-expect-error 测试临时扩展不属于内置角色和效果表。
assert.equal(status.effects.newEffectUntil, 0, "新效果无需修改通用净化列表");
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => createShipEffects([{ positiveTimedEffects: ["same", "same"] }]), /重复/);
