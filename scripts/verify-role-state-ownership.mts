import assert from "node:assert/strict";

const { MatchSimulation } = await import("../shared/game-core.js");
const { activateKoizumiOrb, sampleKoizumiOrbMotion } = await import("../shared/game/characters/koizumi/orb.js");
const { consumeKoizumiBarrierHit } = await import("../shared/game/characters/koizumi/barrier.js");
const { applyHaruhiHeroPowerShock, resetHaruhiHeroPowerShock } = await import("../shared/game/characters/haruhi/hero-power.js");

const match = new MatchSimulation({ seed: 881, teamLoadouts: {
  A: { main: "koizumi", sub1: "kyon", sub2: "yuki" },
  B: { main: "shamisen", sub1: "koizumi", sub2: "haruhi" },
} });
const team = match.teamA;
const ship = match.teamB!.ships.sub1;
for (const [owner, key] of [[team, "koizumiBarrier"], [match.teamB, "shamisenHunt"], [ship, "heroPowerShock"]] as const) {
  // @ts-expect-error 外部写入必须被拒绝。
  assert.throws(() => { owner![key] = {}; }, TypeError);
  assert.ok(Object.isFrozen((owner! as typeof owner & Record<string, unknown>)[key]));
}
const barrier = team!.koizumiBarrier;
consumeKoizumiBarrierHit(team!, { x: 0, y: 0 } as Parameters<typeof consumeKoizumiBarrierHit>[1], "B");
assert.equal(barrier.remainingHits, 15);
assert.equal(team!.koizumiBarrier.remainingHits, 14);
applyHaruhiHeroPowerShock(ship, 0);
const shock = ship.heroPowerShock;
resetHaruhiHeroPowerShock(ship);
assert.equal(shock.recoveryUntil, 5);
assert.equal(ship.heroPowerShock.recoveryUntil, 0);
activateKoizumiOrb(ship);
const orb = ship.koizumiOrb;
// @ts-expect-error 检查接口未公开 hitAt。
assert.equal(orb!.hitAt, undefined, "命中历史不能通过查询获得");
// @ts-expect-error 冻结视图在运行时也必须拒绝写入。
assert.throws(() => { orb!.previousX = -1; }, TypeError);
ship.displaceTo(ship.x + 30, ship.y);
sampleKoizumiOrbMotion(ship);
assert.equal(ship.koizumiOrb!.previousX, ship.x);
assert.notEqual(orb!.previousX, ship.x);
console.log("角色状态所有权校验通过：护盾、猎杀、震慑和光球私有提交，查询不暴露命中历史或可写别名。");
