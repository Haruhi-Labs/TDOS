
const { ScenarioSimulation, sampleScenarioTime } = await import("./core-tests/scenario-simulation.mjs");
import assert from "node:assert/strict";


const match = new ScenarioSimulation({ seed: 572, aiSeats: [], teamLoadouts: {
  A: { main: "kyon", sub1: "haruhi", sub2: "yuki" },
} });
const team = match.teamA;
team!.split(1);
const caster = team!.ships.sub1;
const target = match.teamB!.ships.main;
target.displaceTo(caster.x + 10, caster.y);
assert.equal(team!.castSubSkill("sub1"), true);
const charging = match.haruhiHeroPowerEffects[0];
assert.equal(charging.phase, "charge");
// @ts-expect-error 冻结视图在运行时也必须拒绝写入。
assert.throws(() => { charging.phase = "shock"; }, TypeError);
// @ts-expect-error 只读集合不能通过变更方法绕过保护。
assert.throws(() => charging.hitShipIds.push(target.id), TypeError);
// @ts-expect-error 只读集合不能通过变更方法绕过保护。
assert.throws(() => match.haruhiHeroPowerEffects.push({}), TypeError);
// @ts-expect-error 冻结视图在运行时也必须拒绝写入。
assert.throws(() => { match.haruhiHeroPowerEffects = []; }, TypeError);
sampleScenarioTime(match, { elapsed: charging.releaseAt });
match.updateHaruhiHeroPowers();
const released = match.haruhiHeroPowerEffects[0];
assert.equal(released.phase, "shock");
assert.equal(charging.phase, "charge", "实时推进不能回写已取得的历史读视图");
assert.ok(released.hitShipIds.includes(target.id));
assert.equal(target.canControl(), false);
const bursts = match.bursts.length;
match.updateHaruhiHeroPowers();
assert.equal(match.bursts.length, bursts, "同时间重复推进不得再次释放冲击");
const snapshot = match.serializeState();
(snapshot.haruhiHeroPowerEffects[0].hitShipIds as number[]).length = 0;
(snapshot.haruhiHeroPowerEffects as object[]).length = 0;
assert.ok(match.haruhiHeroPowerEffects[0].hitShipIds.includes(target.id));
sampleScenarioTime(match, { elapsed: (released as typeof released & { expiresAt: number }).expiresAt });
match.updateHaruhiHeroPowers();
assert.deepEqual(match.haruhiHeroPowerEffects, []);
match.queueHeroPower(caster, {} as Parameters<typeof match.queueHeroPower>[1]);
caster.retireWithoutLoss();
match.updateHaruhiHeroPowers();
assert.deepEqual(match.haruhiHeroPowerEffects, [], "施法者死亡必须取消尚未释放的事件");

// 施法者退回编队附着状态时同样取消蓄力事件，不产生残余冲击。
const attachMatch = new ScenarioSimulation({ seed: 573, aiSeats: [], teamLoadouts: {
  A: { main: "kyon", sub1: "haruhi", sub2: "yuki" },
} });
attachMatch.teamA!.split(1);
assert.equal(attachMatch.teamA!.castSubSkill("sub1"), true);
attachMatch.teamA!.configureFormation(0);
attachMatch.updateHaruhiHeroPowers();
assert.deepEqual(attachMatch.haruhiHeroPowerEffects, [], "施法者附着回编队必须取消蓄力中的勇者之力");
console.log("勇者之力所有权校验通过：私有队列、历史读视图、恰好一次释放、快照隔离和死亡取消。");
