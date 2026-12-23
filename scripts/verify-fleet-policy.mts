import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { AI_DIFFICULTY_IDS, aiHandicapFor, isValidAiDifficulty } = await import("../shared/game/ai/params/difficulty.js");

const { MatchSimulation } = await import("../shared/game/runtime/match-simulation.js");
const { selectedModel } = await import("../shared/game/ai/policy/fleet/selected.js");
const { formats, scenario } = await import("../training/fleet/arena.mjs");
const { createExperiment } = await import("../training/fleet/runtime.mjs");

const read = (name: string) => JSON.parse(readFileSync(new URL("../training/fleet/" + name, import.meta.url), "utf8"));
const actor = { ...read("actor.json"), formation: read("formation-neutral.json") };
assert.deepEqual(selectedModel(), actor, "内置权重必须无损还原快速分离版");
assert.ok(Object.isFrozen(selectedModel().formation!.w[0]));
assert.deepEqual(AI_DIFFICULTY_IDS, ["easy", "normal", "hard", "master"]);
assert.equal(isValidAiDifficulty("fleet"), false);
assert.deepEqual(aiHandicapFor("master"), { statMult: 1, focusLowHp: false });

for (const format of formats) {
  const seed = 53182;
  const { options, seats } = scenario({ format, seed, split: "test" });
  // 留一个真人席。倒序注册 AI，决策顺序仍应与训练时的拓扑顺序完全相同。
  const bots = seats.slice(1);
  const setup = { ...options, seed, mode: "pvp" as const, ...(format === "duel" ? { teamNames: { A: "甲", B: "乙" } } : {}) };
  const reference = createExperiment(setup, bots, actor);
  const game = new MatchSimulation({ ...setup, aiSeats: [...bots].reverse(), aiDifficulty: "master" });
  assert.deepEqual(new Set(game.aiSeats), new Set(bots));
  for (const seat of seats) assert.equal(game.teamBySeat(seat)!.statMult, 1);
  for (let tick = 0; tick < 720; tick++) {
    if (tick === 0 || tick === 20) {
      for (const world of [game, reference]) world.setAiEnabled(bots[0], tick === 20);
    }
    reference.update();
    game.update();
    if (tick === 0) assert.equal(game.teamBySeat(bots[0])!.splitLevel, 0);
    if (tick % 10 === 0 || tick === 719) {
      // 参考程序从外部提交指令，只有席位登记信息不同。
      const state = game.serializeState({ includeBots: false });
      assert.deepEqual(state, { ...reference.serializeState({ includeBots: false }), aiSeats: game.aiSeats },
        format + " 第 " + tick + " 帧与快速分离版不一致");
      assert.ok(!Object.hasOwn(state, "bots"));
    }
  }
  assert.deepEqual(reference.rejectedOrders, {});
}

const mirrored = { main: "kyon", sub1: "asakura", sub2: "yuki" };
const solo = new MatchSimulation({ mode: "ai", aiDifficulty: "master", seed: 17,
  teamLoadouts: { A: mirrored, B: mirrored } });
assert.deepEqual(solo.aiSeats, ["B"]);
assert.equal(solo.teamB!.statMult, 1);
assert.equal(solo.teamB!.aiFocusLowHp, false);
for (const key of ["main", "sub1", "sub2"]) {
  const player = solo.teamA!.ships[key as import("../shared/protocol/match-actions.js").ShipKey], opponent = solo.teamB!.ships[key as import("../shared/protocol/match-actions.js").ShipKey];
  assert.equal(opponent.maxHp, player.maxHp);
  assert.equal(opponent.hp, player.hp);
  assert.equal(opponent.effectiveDamage(), player.effectiveDamage());
}
const defaultMatch = new MatchSimulation({ mode: "ai", seed: 17 });
defaultMatch.update();
assert.deepEqual(defaultMatch.bot!.serializeDebugState(), { seat: "B", policy: "fleet", lastTick: 0 });
assert.equal(new MatchSimulation({ mode: "ai", aiDifficulty: "hard" }).teamB!.statMult, 1.2);
const tutorial = new MatchSimulation({ mode: "ai", aiDifficulty: "master", tutorialMode: true });
assert.ok(tutorial.botBySeat("B"), "教程仍使用规则策略");
console.log("强化学习权重、倍率、开关、七种赛制决策帧、单人和教程隔离通过");
