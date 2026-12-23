type RuleBot = import("../shared/game/ai/bot-controller.js").BotController;
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const { MULTI_FLEET_OBSERVATION_SCHEMA } = await import("../shared/game/ai/bridge/observation.js");
const { isNonContactPrior } = await import("../shared/game/ai/policy/algorithms/evaluation.js");

const { HistoricalRuleSimulation } = await import("./core-tests/rule-simulation.mjs");
const { TICK_DT, __resetEntityIds } = await import("../shared/game-core.js");
const { MAX_SIMULATION_SECONDS, SCENARIOS } = await import("./fixtures/multifleet-scenarios.mjs");

function digestTick(simulation: InstanceType<typeof HistoricalRuleSimulation>, aiSeats: readonly string[]) {
  const hash = createHash("sha256");
  hash.update(JSON.stringify(simulation.serializeState()));
  for (const seat of aiSeats) {
    hash.update(JSON.stringify(simulation.botBySeat(seat)!.serializeDebugState()));
  }
  return hash.digest("hex");
}

function runScenario(scenario: typeof SCENARIOS[number], { collectTickDigests = false } = {}) {
  __resetEntityIds(1);
  const fleetsInput = scenario.fleets.map((fleet) => ({
    seat: fleet.seat,
    sideId: fleet.sideId,
    name: fleet.name,
    loadout: { ...fleet.loadout },
    spawn: { ...fleet.spawn },
  }));

  const simulation = new HistoricalRuleSimulation({
    mode: "pvp",
    battleMode: scenario.battleMode,
    formatId: scenario.formatId,
    seed: scenario.seed,
    aiDifficulty: "master",
    fleets: fleetsInput,
    aiSeats: [...scenario.aiSeats],
  });

  // 验证开局 0 时刻全部 AI 席位均无初始敌方接触、无特权泄露、使用非接触搜索先验。
  for (const seat of scenario.aiSeats) {
    const bot = simulation.botBySeat(seat) as RuleBot;
    assert.ok(bot, `${scenario.id} 席位 ${seat} 必须挂载 AI 控制器`);
    const obs0 = bot.obs;
    assert.equal(obs0.schema, MULTI_FLEET_OBSERVATION_SCHEMA);
    assert.equal(obs0.privileged, null, `${scenario.id} 多席观测不得包含 privileged`);
    assert.equal(obs0.publicEnemySpawns, null, `${scenario.id} 默认不得公开敌方出生坐标`);
    assert.equal(obs0.visibleHostiles.length, 0, `${scenario.id} 开局应无初始敌方可见接触`);
    assert.equal(bot.rememberedMain, null, `${scenario.id} 开局未知敌方主舰时 rememberedMain 应为 null`);
    const est0 = bot.primaryEnemyEstimate();
    assert.equal(est0.id, null);
    assert.equal(isNonContactPrior(est0), true);
  }

  let flagshipCasts = 0;
  let subCasts = 0;
  let scoutLaunches = 0;
  for (const seat of scenario.aiSeats) {
    const team = simulation.teamBySeat(seat);
    const origFlagship = team!.castFlagshipSkill.bind(team);
    team!.castFlagshipSkill = (...args) => {
      const ok = origFlagship(...args);
      if (ok) flagshipCasts += 1;
      return ok;
    };
    const origSub = team!.castSubSkill.bind(team);
    team!.castSubSkill = (...args) => {
      const ok = origSub(...args);
      if (ok) subCasts += 1;
      return ok;
    };
    const origScout = team!.launchScout.bind(team);
    team!.launchScout = (...args) => {
      const ok = origScout(...args);
      if (ok) scoutLaunches += 1;
      return ok;
    };
  }

  const seenMainSeatsByAi = new Map(scenario.aiSeats.map((seat) => [seat, new Set()]));
  const contactPhaseByAi = new Map(scenario.aiSeats.map((seat) => [seat, "none"]));
  let lostAndReengagedCount = 0;
  let multiSourceEffectTicks = 0;
  let radarContactTicks = 0;
  let barrierCounterplayTicks = 0;
  const eliminatedSeats = new Set();
  let intermediateEliminations = 0;
  const tickDigests: string[] | null = collectTickDigests ? [] : null;

  const maxTicks = Math.ceil(MAX_SIMULATION_SECONDS / TICK_DT);
  for (let tick = 1; tick <= maxTicks && simulation.phase === "running"; tick += 1) {
    const actionsAtTick = scenario.scriptedActions?.get(tick);
    if (actionsAtTick) {
      for (const [seat, action] of actionsAtTick) {
        simulation.applyActionForSeat(seat, action);
      }
    }

    simulation.update(TICK_DT);

    for (const team of simulation.allTeams()) {
      const aliveShips = team.getAllShips().filter((ship) => ship.alive);
      if (aliveShips.length === 0 && !eliminatedSeats.has(team.seat) && simulation.phase === "running") {
        eliminatedSeats.add(team.seat);
        intermediateEliminations += 1;
      }
      for (const ship of aliveShips) {
        assert.ok(
          [ship.x, ship.y, ship.hp, ship.energy, ship.speed, ship.angle].every(Number.isFinite),
          `${scenario.id} 在 tick=${tick} 出现非有限舰船数值（席位 ${team.seat}）`,
        );
        assert.ok(ship.energy >= -1e-7, `${scenario.id} 在 tick=${tick} 出现负能量`);
      }
    }

    for (const seat of scenario.aiSeats) {
      const bot = simulation.botBySeat(seat) as RuleBot;
      const obs = bot!.obs;
      const visibleShips = obs.visibleHostiles!.filter((item) => item.kind === "ship");
      const phase = contactPhaseByAi.get(seat);
      if (visibleShips.length > 0) {
        if (phase === "lost") {
          lostAndReengagedCount += 1;
        }
        contactPhaseByAi.set(seat, "engaged");
      } else if (phase === "engaged") {
        contactPhaseByAi.set(seat, "lost");
      }

      const mainSet = seenMainSeatsByAi.get(seat);
      for (const contact of bot!.rememberedContacts) {
        if (contact.slotKey === "main" && typeof contact.sourceSeat === "string") {
          mainSet!.add(contact.sourceSeat);
        }
      }

      const fx = obs.hostileEffects;
      if (
        fx!.visionWaves.length >= 2
        || fx!.huntedBy.length >= 2
        || fx!.visibleTeamBuffs.length >= 2
        || new Set(obs.visibleHostiles!.map((h) => h.sourceSeat)).size >= 2
      ) {
        multiSourceEffectTicks += 1;
      }
      if (fx!.radarContacts.length > 0) {
        radarContactTicks += 1;
      }
      const barrierTactics = bot!.currentContext?.barrierTactics;
      if (
        barrierTactics?.enemy?.active
        && (barrierTactics.breachShipKey || barrierTactics.infiltration?.shipKeys?.length)
      ) {
        barrierCounterplayTicks += 1;
      }
    }

    if (tickDigests) {
      tickDigests.push(digestTick(simulation, scenario.aiSeats));
    }
  }

  // 超时必须报告为失败，绝不强写胜者。
  assert.equal(
    simulation.phase,
    "finished",
    `${scenario.id} 在 ${MAX_SIMULATION_SECONDS}s 上限内未自然终局（elapsed=${simulation.elapsed.toFixed(2)}s）`,
  );
  assert.ok(simulation.outcome, `${scenario.id} 终局必须生成结构化 outcome`);
  assert.ok(
    simulation.outcome.type === "win" || simulation.outcome.type === "draw",
    `${scenario.id} 终局 outcome.type 非法：${String(simulation.outcome?.type)}`,
  );

  let visionWaveBuffDeferrals = 0;
  let scoutRetasks = 0;
  let multiMainAiCount = 0;
  for (const seat of scenario.aiSeats) {
    const bot = simulation.botBySeat(seat) as RuleBot;
    visionWaveBuffDeferrals += bot!.decisionMetrics.visionWaveBuffDeferrals;
    scoutRetasks += bot!.decisionMetrics.scoutRetasks;
    if (seenMainSeatsByAi.get(seat)!.size >= 2) {
      multiMainAiCount += 1;
    }
  }

  return {
    id: scenario.id,
    formatId: scenario.formatId,
    fleetCount: scenario.fleets.length,
    aiCount: scenario.aiSeats.length,
    ticks: simulation.tick,
    durationSeconds: Number(simulation.elapsed.toFixed(2)),
    result: simulation.outcome.type,
    winnerSideId: simulation.outcome.winnerSideId,
    winnerSeats: simulation.outcome.winnerSeats,
    multiMainAiCount,
    lostAndReengagedCount,
    intermediateEliminations,
    multiSourceEffectTicks,
    radarContactTicks,
    barrierCounterplayTicks,
    visionWaveBuffDeferrals,
    flagshipCasts,
    subCasts,
    scoutLaunches,
    scoutRetasks,
    tickDigests,
  };
}

const summaries = [];
for (const scenario of SCENARIOS) {
  const first = runScenario(scenario, { collectTickDigests: true });
  const second = runScenario(scenario, { collectTickDigests: true });
  assert.equal(
    second.ticks,
    first.ticks,
    `${scenario.id} 相同种子重放的总 tick 数不一致`,
  );
  assert.deepEqual(
    second.tickDigests,
    first.tickDigests,
    `${scenario.id} 相同种子、阵容与出生点重放必须逐 tick 完全一致`,
  );
  const { tickDigests: _ignored, ...publicSummary } = first;
  summaries.push(publicSummary);
}

const aggregate = {
  scenarios: summaries.length,
  allFinishedNaturally: summaries.every((item) => item.ticks > 0),
  wins: summaries.filter((item) => item.result === "win").length,
  draws: summaries.filter((item) => item.result === "draw").length,
  maxDurationSeconds: Math.max(...summaries.map((item) => item.durationSeconds)),
  multiMainAiCount: summaries.reduce((sum, item) => sum + item.multiMainAiCount, 0),
  lostAndReengagedCount: summaries.reduce((sum, item) => sum + item.lostAndReengagedCount, 0),
  intermediateEliminations: summaries.reduce((sum, item) => sum + item.intermediateEliminations, 0),
  multiSourceEffectTicks: summaries.reduce((sum, item) => sum + item.multiSourceEffectTicks, 0),
  radarContactTicks: summaries.reduce((sum, item) => sum + item.radarContactTicks, 0),
  barrierCounterplayTicks: summaries.reduce((sum, item) => sum + item.barrierCounterplayTicks, 0),
  visionWaveBuffDeferrals: summaries.reduce((sum, item) => sum + item.visionWaveBuffDeferrals, 0),
  flagshipCasts: summaries.reduce((sum, item) => sum + item.flagshipCasts, 0),
  subCasts: summaries.reduce((sum, item) => sum + item.subCasts, 0),
  scoutLaunches: summaries.reduce((sum, item) => sum + item.scoutLaunches, 0),
  scoutRetasks: summaries.reduce((sum, item) => sum + item.scoutRetasks, 0),
  matches: summaries,
};

console.log(JSON.stringify(aggregate, null, 2));

assert.ok(aggregate.wins >= 7, `多席仿真自然分出胜负场次不足：${aggregate.wins}/${aggregate.scenarios}`);
assert.ok(aggregate.multiMainAiCount > 0, "多席仿真必须覆盖同一 AI 记忆多个敌对舰队主舰的场景");
assert.ok(aggregate.lostAndReengagedCount > 0, "多席仿真必须覆盖接敌后失联并再次搜索接敌的场景");
assert.ok(aggregate.intermediateEliminations > 0, "多席仿真必须覆盖中途淘汰部分舰队后继续决出终局的场景");
assert.ok(aggregate.multiSourceEffectTicks > 0, "多席仿真必须覆盖同时消费多来源敌对视野/技能效果的场景");
assert.ok(aggregate.radarContactTicks > 0, "多席仿真必须覆盖长门私有雷达跨敌队扫描");
assert.ok(aggregate.barrierCounterplayTicks > 0, "多席仿真必须覆盖古泉能量圈针对性突破或突入");
assert.ok(aggregate.flagshipCasts > 0 && aggregate.subCasts > 0 && aggregate.scoutLaunches > 0, "多席 AI 必须正常释放主副舰技能与侦察机");
