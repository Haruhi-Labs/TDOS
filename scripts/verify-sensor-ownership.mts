
const { ScenarioSimulation, sampleScenarioTime } = await import("./core-tests/scenario-simulation.mjs");
const { updateRadarPassive } = await import("../shared/game/characters/yuki/radar-port.js");
import assert from "node:assert/strict";
const { activateVisionWaveSkill, cancelVisionWaveSkill } = await import("../shared/game/characters/asakura/vision-wave.js");

const match = new ScenarioSimulation({ seed: 76, teamLoadouts: { A: { main: "yuki", sub1: "koizumi", sub2: "kyon" } } });
const team = match.teamA;
// @ts-expect-error 检查接口未公开 radarPassive。
assert.equal(team!.radarPassive, undefined, "雷达内部回波 Map 不公开");
const enemy = match.teamB!.ships.main;
enemy.displaceTo(team!.ships.main.x + 500, team!.ships.main.y);
sampleScenarioTime(match, { elapsed: 3 });
updateRadarPassive(team!, match.teamB!, 3);
const radar = team!.serializeRadarPassive();
assert.ok(radar!.contacts.length > 0);
radar!.contacts[0].x = -100;
assert.notEqual(team!.serializeRadarPassive()!.contacts[0].x, -100);
activateVisionWaveSkill(team!);
const state = team!.visionWaveSkill;
assert.equal(team!.visionWaveSkill, state, "只读查询不重复复制未变化的波纹");
// @ts-expect-error 冻结视图在运行时也必须拒绝写入。
assert.throws(() => { state.waves[0].expiresAt = 999; }, TypeError);
// @ts-expect-error 只读集合不能通过变更方法绕过保护。
assert.throws(() => state.waves.pop(), TypeError);
// @ts-expect-error 冻结视图在运行时也必须拒绝写入。
assert.throws(() => { team!.visionWaveSkill = {}; }, TypeError);
cancelVisionWaveSkill(team!, { preserveCurrentTick: false });
assert.equal(state.waves.length, 1);
assert.equal(team!.visionWaveSkill.waves.length, 0);
// @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
assert.throws(() => team!.koizumiImpactWaves.push({}), TypeError);
// @ts-expect-error 检查接口未公开 koizumiImpactWaveSequence。
assert.equal(team!.koizumiImpactWaveSequence, undefined);
console.log("传感与波纹所有权校验通过：雷达存储不外泄、回波副本隔离、波纹历史深只读及取消操作生效。");
