import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MatchSimulation } from "../shared/game/runtime/match-simulation.js";
import { AI_DIFFICULTY_IDS, aiHandicapFor, isValidAiDifficulty } from "../shared/game/ai/params/difficulty.js";
import { delayedObservation, fleetPace } from "../shared/game/ai/policy/fleet/pace.js";
import { formationDecision, formationWidth } from "../shared/game/ai/policy/fleet/formation.js";
import { controller } from "../shared/game/ai/policy/fleet/controller.js";
import { infer } from "../shared/game/ai/policy/fleet/network.js";
import { createDuelLine } from "../shared/game/ai/policy/fleet/duel-line.js";
import { encode, perceive } from "../shared/game/ai/policy/fleet/sensing.js";
import { createFleetPort } from "../shared/game/ai/bridge/fleet-port.js";
import { selectedModel } from "../shared/game/ai/policy/fleet/selected.js";
import { formats, scenario } from "../training/fleet/arena.mjs";
import { createExperiment } from "../training/fleet/runtime.mjs";

const read = name => JSON.parse(readFileSync(new URL("../training/fleet/" + name, import.meta.url), "utf8"));
const actor = { ...read("actor.json"), formation: read("formation-neutral.json") };
assert.deepEqual(selectedModel(), actor, "内置权重必须无损还原快速分离版");
assert.ok(Object.isFrozen(selectedModel().formation.w[0]));
assert.deepEqual(AI_DIFFICULTY_IDS, ["easy", "normal", "hard", "master"]);
assert.equal(isValidAiDifficulty("fleet"), false);
assert.deepEqual(aiHandicapFor("master"), { statMult: 1, focusLowHp: false });

for (const format of formats) {
  const seed = 53182;
  const { options, seats } = scenario({ format, seed, split: "test" });
  // 留一个真人席。倒序注册 AI，决策顺序仍应与训练时的拓扑顺序完全相同。
  const bots = seats.slice(1);
  const setup = { ...options, seed, mode: "pvp", ...(format === "duel" ? { teamNames: { A: "甲", B: "乙" } } : {}) };
  const easy = new MatchSimulation({ ...setup, aiSeats: bots, aiDifficulty: "easy" });
  for (const seat of seats) {
    assert.equal(easy.teamBySeat(seat).statMult, bots.includes(seat) ? 0.8 : 1);
    assert.equal(easy.teamBySeat(seat).aiFocusLowHp, false);
  }
  const reference = createExperiment(setup, bots, actor, format === "duel" ? createDuelLine : undefined);
  const game = new MatchSimulation({ ...setup, aiSeats: [...bots].reverse(), aiDifficulty: "master" });
  assert.deepEqual(new Set(game.aiSeats), new Set(bots));
  for (const seat of seats) assert.equal(game.teamBySeat(seat).statMult, 1);
  for (let tick = 0; tick < 720; tick++) {
    if (tick === 0 || tick === 20) {
      for (const world of [game, reference]) world.setAiEnabled(bots[0], tick === 20);
    }
    reference.update();
    game.update();
    if (tick === 0) assert.equal(game.teamBySeat(bots[0]).splitLevel, 0);
    if (tick % 10 === 0 || tick === 719) {
      // 参考程序从外部提交指令，只有席位登记信息不同。
      const state = game.serializeState({ includeBots: false });
      assert.deepEqual(state, { ...reference.serializeState({ includeBots: false }), aiSeats: game.aiSeats },
        format + " 第 " + tick + " 帧与赛制对应的外部控制器不一致");
      assert.ok(!Object.hasOwn(state, "bots"));
    }
  }
  assert.deepEqual(reference.rejectedOrders, {});
}

// 固定第 4 轮横切的开局、协同航点周期、探测边界和交战时间窗。
const trial = new MatchSimulation({ mode: "pvp", seed: 442, aiSeats: [] });
const obs = structuredClone(createFleetPort(trial, "A", {}).observe());
const line = createDuelLine(), memory = {};
const run = (tick, visible = []) => {
  obs.tick = tick;
  obs.time = tick / 30;
  obs.visibleHostiles = visible;
  const scene = perceive(obs, memory, "duel");
  return { scene, mode: line(scene, 0) };
};
const opening = run(0).scene;
assert.deepEqual(opening.search, { x: opening.center + 105.4316, y: opening.center - 52.5682 });
const enemy = { id: 10000, x: opening.lead.x + 150, y: opening.lead.y, kind: "ship",
  angle: 0, speed: 20, hp: 600, maxHp: 800, sourceSideId: "B" };
const first = run(10, [enemy]);
assert.equal(first.mode, 4);
const next = { ...enemy, y: enemy.y + 100 };
assert.deepEqual(run(20, [next]).scene.rally, first.scene.rally);
assert.notDeepEqual(run(60, [next]).scene.rally, first.scene.rally);
obs.hostileEffects.radarContacts = [{ id: enemy.id, x: enemy.x, y: enemy.y, detectedAt: 70 / 30 }];
assert.notEqual(run(70).mode, 4, "雷达或记忆目标不能维持横切");
assert.notEqual(run(80, [{ ...enemy, x: opening.lead.x + 600 }]).mode, 4);
assert.equal(run(3800, [enemy]).mode, 4);
assert.notEqual(run(3810, [enemy]).mode, 4, "战术窗口结束后应交回基础交战策略");

const mirrored = { main: "kyon", sub1: "asakura", sub2: "yuki" };
const outcomes = new Set();
for (const difficulty of AI_DIFFICULTY_IDS) {
  const options = { mode: "ai", aiDifficulty: difficulty, seed: 17, teamLoadouts: { A: mirrored, B: mirrored } };
  const solo = new MatchSimulation(options);
  const online = new MatchSimulation({ ...options, mode: "pvp", aiSeats: ["B"] });
  assert.deepEqual(solo.aiSeats, ["B"]);
  assert.equal(solo.bot.difficulty, difficulty);
  const scale = difficulty === "easy" ? 0.8 : 1;
  assert.equal(solo.teamA.statMult, 1);
  assert.equal(solo.teamB.statMult, scale);
  assert.equal(online.teamA.statMult, 1);
  assert.equal(online.teamB.statMult, scale);
  assert.equal(solo.teamB.aiFocusLowHp, false);
  for (const key of ["main", "sub1", "sub2"]) {
    const player = solo.teamA.ships[key], opponent = solo.teamB.ships[key];
    assert.equal(opponent.maxHp, Math.round(player.maxHp * scale));
    assert.equal(opponent.hp, Math.min(opponent.maxHp, player.hp * scale));
    assert.equal(opponent.effectiveDamage(), player.effectiveDamage() * scale);
    assert.equal(opponent.effectiveFireRate(), player.effectiveFireRate());
    assert.equal(opponent.effectiveRange(), player.effectiveRange());
  }
  for (let tick = 0; tick < 480; tick++) {
    solo.update();
    online.update();
    if (tick % 60 === 0) {
      assert.deepEqual(solo.bot.serializeDebugState(), { seat: "B", policy: "fleet", lastTick: tick });
      assert.deepEqual(solo.serializeState().teams, online.serializeState().teams);
    }
  }
  outcomes.add(JSON.stringify(solo.teamB.ships.main.route));
}
assert.equal(outcomes.size, 4, "四档的实际航线应有区分");

for (const format of formats) assert.equal(fleetPace(format, "master"), undefined);
for (const pace of ["duel", "2v2", "ffa4"].flatMap(format =>
  ["easy", "normal", "hard"].map(level => fleetPace(format, level)))) {
  const delay = delayedObservation(pace);
  const frame = (step, enemies) => delay({ ...obs, tick: step * 10, visibleHostiles: enemies });
  for (let i = 0; i < pace.delay; i++) assert.deepEqual(frame(i, [enemy]).visibleHostiles, []);
  const [known] = frame(pace.delay, [next]).visibleHostiles;
  assert.equal(known.y, enemy.y);
  assert.equal(known.speed, enemy.speed * pace.lead);
  assert.deepEqual(frame(pace.delay + 1, []).visibleHostiles, [], "不可继续横切已离开视野的敌舰");
  assert.deepEqual(frame(pace.delay + 4, [next]).visibleHostiles, [], "重新启用 AI 后不可沿用旧缓存");
}
// 调高温度后仍由同一网络选择。概率更分散，不改变首选或可释放上限。
const formationInput = Array(formationWidth).fill(0);
const head = selectedModel().formation;
const natural = formationDecision(head, formationInput, 1);
const softened = formationDecision(head, formationInput, 1, undefined, fleetPace("duel", "easy").formationTemperature);
assert.equal(softened.action, natural.action);
assert.equal(softened.probabilities.length, 2);
assert.ok(Math.max(...softened.probabilities) < Math.max(...natural.probabilities));

const input = encode(first.scene);
// 各档采样共用训练网络的动作掩码，只有一个合法动作时也必须服从掩码。
for (const probability of [0, 0.2, 0.55, 0.999]) {
  const result = infer(selectedModel(), input, undefined, () => probability);
  assert.ok(input.mask[result.action]);
}
const best = infer(selectedModel(), input).action;
input.mask = input.mask.map((_, index) => +(index === best));
assert.equal(infer(selectedModel(), input, undefined, () => 0.8).action, best);
// 以同一种子独立重算网络输出，保证降档没有在战术选择后插入强制动作。
for (const level of AI_DIFFICULTY_IDS) {
  const game = new MatchSimulation({ mode: "pvp", aiSeats: [], seed: 117 });
  const port = createFleetPort(game, "B", {});
  const pace = fleetPace("duel", level);
  const checkRandom = game.rng.fork("tactic:B").next;
  let previous, count = 0;
  const decide = controller({
    format: "duel", weights: selectedModel(), pace,
    tacticRandom: game.rng.fork("tactic:B").next,
    formationRandom: game.rng.fork("formation:B").next,
    maneuver: createDuelLine(pace),
    onDecision(step) {
      const sample = pace && checkRandom() < pace.sample ? checkRandom : undefined;
      const expected = infer(selectedModel(), step, previous, sample);
      assert.equal(step.action, expected.action);
      previous = expected.hidden;
      count++;
    },
  });
  for (let tick = 0; tick < 480; tick++) {
    if (tick % 10 === 0) decide(port);
    game.update();
  }
  assert.equal(count, Math.ceil(480 / (pace?.tactic ?? 60)));
}
const defaultMatch = new MatchSimulation({ mode: "ai", seed: 17 });
defaultMatch.update();
assert.deepEqual(defaultMatch.bot.serializeDebugState(), { seat: "B", policy: "fleet", lastTick: 0 });
const tutorial = new MatchSimulation({ mode: "ai", aiDifficulty: "master", tutorialMode: true });
assert.ok(tutorial.botBySeat("B"), "教程仍使用规则策略");
console.log("强化学习权重、倍率、开关、决斗横切、七种赛制决策帧、单人和教程隔离通过");
