import assert from "node:assert/strict";

const { HullCollisionSystem } = await import("../shared/game/systems/collision-system.js");
const { MatchSimulation } = await import("../shared/game-core.js");

function hull(id: number, x: number) {
  return { id, x, y: 0, radius: 10, seat: id, participates: true, attached: false, slows: [] as number[][],
    displaceTo(x: number, y: number) { this.x = x; this.y = y; },
    applyCollisionSlow(until: number, floor: number) { this.slows.push([until, floor]); },
  };
}
const system = new HullCollisionSystem();
const a = hull(1, 0), b = hull(2, 10);
const resolve = (elapsed: number) => system.resolve({ ships: [a, b], elapsed } as {ships: ReturnType<typeof hull>[]} & Parameters<typeof system.resolve>[0]);
resolve(1);
assert.deepEqual(a.slows, [[4, 0.5]]);
assert.equal(b.x - a.x, 20);
b.x = a.x + 10;
resolve(2);
assert.equal(a.slows.length, 1, "持续重叠不得每帧续上减速");
b.x = a.x + 49;
resolve(3);
b.x = a.x + 10;
resolve(4);
assert.equal(a.slows.length, 1, "分开但未越过释放余量时保留历史");
b.x = a.x + 50;
resolve(5);
b.x = a.x + 10;
resolve(6);
assert.deepEqual(a.slows, [[4, 0.5], [9, 0.5]], "越过释放边界后重新碰撞才施加减速");
system.resolve({ ships: [a], elapsed: 7 } as {ships: ReturnType<typeof hull>[]} & Parameters<typeof system.resolve>[0]);
b.x = a.x + 10;
resolve(8);
assert.equal(a.slows.length, 3, "目标退出后清理历史，不遗留编号占用");
const other = new HullCollisionSystem();
b.x = a.x + 10;
other.resolve({ ships: [a, b], elapsed: 9 } as {ships: ReturnType<typeof hull>[]} & Parameters<typeof other.resolve>[0]);
assert.equal(a.slows.length, 4, "不同对局的历史不得串用");
// @ts-expect-error 检查接口未公开 contacts。
assert.equal(system.contacts, undefined);
// @ts-expect-error 检查接口未公开 _contactPairs。
assert.equal(new MatchSimulation({ seed: 3 })._contactPairs, undefined);
console.log("碰撞历史校验通过：持续接触、释放迟滞、离场清理和对局隔离。");
