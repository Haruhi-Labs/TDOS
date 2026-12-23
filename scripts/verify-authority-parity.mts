import assert from "node:assert/strict";

const { createFixedStepClock } = await import("../shared/game/runtime/fixed-step-clock.js");
const { applyHaruhiHeroPowerShock } = await import("../shared/game/characters/haruhi/hero-power.js");
import { LOADOUTS, authorityActions, applyFlightControlScenario } from "./fixtures/authority-scenario.mjs";

const { createInputQueue } = await import("../server/input-queue.js");

const {
  DEFAULT_WORLD_SIZE,
  MatchSimulation,
  TICK_DT,
  __resetEntityIds,
} = await import("../shared/game-core.js");
const { matchActions } = await import("../shared/protocol/match-actions.js");

const ORIGINAL_RANDOM = Math.random;
let randomSeed = 0;

function resetRandomSeed() {
  randomSeed = 0x1096cafe;
}

function deterministicRandom() {
  randomSeed = (Math.imul(randomSeed, 1664525) + 1013904223) >>> 0;
  return randomSeed / 0x100000000;
}

const ACTIONS_BY_TICK = authorityActions(matchActions);

function createSimulation() {
  resetRandomSeed();
  __resetEntityIds();
  return new MatchSimulation({
    mode: "pvp",
    worldSize: DEFAULT_WORLD_SIZE,
    teamLoadouts: LOADOUTS,
  });
}

function replayDirect(tickCount: number) {
  const simulation = createSimulation();
  const states = [];
  for (let tick = 0; tick < tickCount; tick += 1) {
    for (const [seat, action] of ACTIONS_BY_TICK.get(tick) || []) {
      simulation.applyActionForSeat(seat, action as import('../shared/protocol/match-actions.js').MatchAction);
    }
    applyFlightControlScenario(simulation, tick, applyHaruhiHeroPowerShock);
    simulation.update(TICK_DT);
    states.push(JSON.stringify(simulation.serializeState()));
  }
  return states;
}

function replayThroughServerQueue(tickCount: number) {
  const simulation = createSimulation();
  const inputQueue = createInputQueue({ networkStats: { coalescedInputs: 0 } });
  const players = new Map<string, { id: string; inputSeq?: number; roomId?: string }>([
    ["player-a", { id: "player-a" }],
    ["player-b", { id: "player-b" }],
  ]);
  const sequences: Record<string, number> = { A: 0, B: 0 };
  const room = {
    seats: { A: "player-a", B: "player-b" },
    match: simulation,
  };
  const states = [];
  for (let tick = 0; tick < tickCount; tick += 1) {
    for (const [seat, action] of ACTIONS_BY_TICK.get(tick) || []) {
      sequences[seat] += 1;
      inputQueue.queueInput(players.get(room.seats[seat as 'A' | 'B'])!, { seq: sequences[seat], action });
    }
    inputQueue.applyQueuedInputs(room as typeof room & Parameters<typeof inputQueue.applyQueuedInputs>[0], (playerId) => players.get(playerId!) || null);
    applyFlightControlScenario(simulation, tick, applyHaruhiHeroPowerShock);
    simulation.update(TICK_DT);
    states.push(JSON.stringify(simulation.serializeState()));
  }
  return states;
}

Math.random = deterministicRandom;
try {
  const directStates = replayDirect(90);
  const queuedStates = replayThroughServerQueue(90);
  const beforeShock = JSON.parse(directStates[39]).teams.A.ships.sub1;
  const shocked = JSON.parse(directStates[40]).teams.A.ships.sub1;
  assert.equal(shocked.bladeQueen, true, "权威回放未覆盖刀锋女王");
  assert.equal(shocked.canControl, false, "权威回放未覆盖刀锋禁控");
  assert.ok(Math.hypot(shocked.x - beforeShock.x, shocked.y - beforeShock.y) > 0, "权威回放中刀锋禁控后停止飞行");
  const orbBefore = JSON.parse(directStates[39]).teams.A.ships.sub2;
  const orbAfter = JSON.parse(directStates[40]).teams.A.ships.sub2;
  assert.equal(orbAfter.koizumiOrb?.phase, "active", "权威回放未覆盖古泉飞行");
  assert.equal(orbAfter.canControl, true, "权威回放中的光球没有免疫震慑");
  assert.ok(Math.hypot(orbAfter.x - orbBefore.x, orbAfter.y - orbBefore.y) > 0, "权威回放中的光球受控停船");
  assert.equal(JSON.parse(directStates[50]).teams.A.ships.sub2.koizumiOrb, null, "权威回放中的净化未直接解除光球");
  assert.equal(directStates.length, queuedStates.length);
  for (let tick = 0; tick < directStates.length; tick += 1) {
    assert.equal(
      queuedStates[tick],
      directStates[tick],
      `单人直连与服务端输入队列在第 ${tick + 1} 个权威 tick 出现状态差异`,
    );
  }
} finally {
  Math.random = ORIGINAL_RANDOM;
}

const clockSteps: number[] = [];
const clock = createFixedStepClock({
  stepSeconds: 0.1,
  maxCatchupSteps: 2,
  initialTimeMs: 0,
});
assert.equal(clock.advance(50, (step) => clockSteps.push(step)), 0, "不足一个逻辑帧时不得提前更新");
assert.equal(clock.advance(100, (step) => clockSteps.push(step)), 1, "累计到逻辑帧边界时应更新一次");
assert.equal(clock.advance(1000, (step) => clockSteps.push(step)), 2, "长帧追赶必须受统一上限保护");
assert.equal(clock.getAccumulatorSeconds(), 0, "触发追帧上限后应丢弃过期积压");
assert.equal(clock.advance(1100, (step) => clockSteps.push(step), { active: false }), 0, "暂停状态不得推进逻辑");
assert.equal(clock.advance(1200, (step) => clockSteps.push(step)), 1, "恢复后不得补算暂停期间时间");
assert.deepEqual(clockSteps, [0.1, 0.1, 0.1, 0.1], "固定逻辑时钟传入的步长必须恒定");

console.log("权威一致性校验通过：90 个 tick 的本地直连与服务端队列状态逐帧一致，固定时钟行为稳定。");
