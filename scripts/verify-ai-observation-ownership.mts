import assert from "node:assert/strict";

const { MatchSimulation } = await import("../shared/game-core.js");
const { createActionPort } = await import("../shared/game/ai/bridge/action-port.js");
const { ObservationView } = await import("../shared/game/ai/policy/observation-view.js");

for (const strict of [false, true]) {
  const match = new MatchSimulation({ mode: "pvp" as const, seed: 910, aiSeats: [] });
  const port = createActionPort(match, "A");
  port.strict = strict;
  const observation = port.observe();
  const hp = observation.self.ships.main.hp;
  // @ts-expect-error 冻结视图在运行时也必须拒绝写入。
  assert.throws(() => { observation.self.ships.main.hp = 13; }, TypeError);
  // @ts-expect-error 冻结视图在运行时也必须拒绝写入。
  assert.throws(() => { observation.world.zones[0].x = 13; }, TypeError);
  assert.equal(port.observe(), observation, "未失效的采样可安全复用");
  assert.equal(port.observe().self.ships.main.hp, hp);
  const view = new ObservationView();
  const ships = view.ships(observation);
  // @ts-expect-error 只读集合不能通过变更方法绕过保护。
  assert.throws(() => ships.pop(), TypeError);
  // @ts-expect-error 检查接口未公开 add。
  assert.equal(view.visible(observation).add, undefined);
  assert.equal(view.ship(observation, ships[0].id), ships[0]);
  // @ts-expect-error 检查接口未公开 shipById。
  assert.equal(view.shipById, undefined, "可写索引不能发布");
  match.teamA!.ships.main.takeDamage(10, null, match);
  // @ts-expect-error 验证非法动作不能影响观测。
  port.submit({ type: "invalid" });
  const next = port.observe();
  assert.notEqual(next, observation, "拒绝动作后也要重新采样");
  assert.equal(observation.self.ships.main.hp, hp, "历史观测保持稳定");
  assert.equal(view.ship(next, ships[0].id)!.hp, match.teamA!.ships.main.hp);
}
console.log("AI 观测所有权校验通过：深只读、私有索引、历史稳定和动作后失效。");
