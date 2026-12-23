import assert from "node:assert/strict";

const { MatchSimulation } = await import("../shared/game-core.js");
const { SearchNavigation } = await import("../shared/game/ai/policy/state/search-navigation.js");

const match = new MatchSimulation({ aiPolicy: "rules" as const, mode: "ai" as const, seed: 912 });
const bot = match.bot as import("../shared/game/ai/bot-controller.js").BotController;
const before = bot!.searchZoneId;
const focus = { id: 123, key: "main", slotKey: "main" as const, x: 400, y: 400, angle: 0, speed: 0, source: "visible" as const, visible: true, age: 0, zoneId: 1 };
const main = bot!.obs.self.ships.main;
const zone = bot!.pickScoutZoneId(main, focus as typeof focus & Parameters<NonNullable<typeof bot>['pickScoutZoneId']>[1]);
for (let i = 0; i < 3; i += 1) {
  assert.equal(bot!.pickScoutZoneId(main, focus as typeof focus & Parameters<NonNullable<typeof bot>['pickScoutZoneId']>[1]), zone);
  assert.equal(bot!.acquireSearchCenter(main, focus as typeof focus & Parameters<NonNullable<typeof bot>['pickScoutZoneId']>[1]).zoneId, 1);
}
assert.equal(bot!.searchZoneId, before, "重复查询不能推进搜索意图");
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => { bot!.searchZoneId = 9; }, TypeError);
const search = new SearchNavigation(4, 0);
const input = { main: { x: 0, y: 0 }, focus, zones: match.zones };
const proposal = search.planCenter(input as typeof input & Parameters<typeof search.planCenter>[0]);
assert.equal(search.state.zoneId, 4);
// @ts-expect-error 冻结视图在运行时也必须拒绝写入。
assert.throws(() => { search.state.zoneId = 9; }, TypeError);
assert.throws(() => search.consume({ ...proposal }), /不属于/);
search.consume(proposal);
assert.equal(search.state.zoneId, 1);
assert.throws(() => search.consume(proposal), /失效/);
const stale = search.planCenter(input as typeof input & Parameters<typeof search.planCenter>[0]);
search.contact(8);
assert.throws(() => search.consume(stale), /失效/);
assert.equal(search.state.zoneId, 8);
console.log("AI 搜索所有权校验通过：纯查询、独占状态、显式消费及过期候选拒绝。");
