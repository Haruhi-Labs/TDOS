import assert from "node:assert/strict";
import {
  MatchSimulation,
  TICK_DT,
  __resetEntityIds,
  randomAiLoadout,
} from "../../shared/game-core.js";
import { aiActions } from "../../shared/game/ai/actions.js";
import { createActionPort } from "../../shared/game/ai/bridge/action-port.js";
import { buildObservation, observeOwnShip } from "../../shared/game/ai/bridge/observation.js";
import { resolveAiParams } from "../../shared/game/ai/params/index.js";
import { RulePolicy } from "../../shared/game/ai/policy/rule-policy.js";
import wizardYukiProfile from "../../shared/game/ai/policy/characters/wizard-yuki.js";
import haruhiProfile from "../../shared/game/ai/policy/characters/haruhi.js";
import koizumiProfile from "../../shared/game/ai/policy/characters/koizumi.js";
import { IntelTracker } from "../../shared/game/ai/policy/state/intel-tracker.js";
import {
  infernoLaserDodgeTarget,
  visibleChannelingWizardYuki,
} from "../../shared/game/ai/policy/tactics/character-counterplay.js";
import {
  getInfernoCastCount,
  serializeHijackedDroneIds,
} from "../../shared/game/characters/wizard-yuki/inferno-runtime.js";
import { createSeededRng } from "../../shared/game/foundation/rng.js";
import { withSeededRandom } from "./helpers.mjs";
import { setScenarioField } from "./ship-fixture.mjs";

function placeShip(ship, x, y, angle) {
  setScenarioField(ship, "x", x);
  setScenarioField(ship, "y", y);
  setScenarioField(ship, "angle", angle);
}

const ALL_REPLICABLE_SUB_IDS = [
  "haruhi",
  "koizumi",
  "yuki",
  "future1096",
  "kyon",
  "tsuruya",
  "asakura",
  "shamisen",
  "bunny_haruhi",
];

function createRecordedPort(sim, seat) {
  const real = createActionPort(sim, seat);
  const actions = [];
  const rejected = [];
  const port = {
    seat,
    get strict() { return real.strict; },
    set strict(v) { real.strict = v; },
    get permissionRejections() { return real.permissionRejections; },
    invalidate: () => real.invalidate(),
    observe: () => real.observe(),
    enemySpawn: () => real.enemySpawn(),
    enemySpawns: () => real.enemySpawns(),
    submit(action) {
      const ok = real.submit(action);
      actions.push({ action, ok });
      if (!ok) rejected.push(action);
      return ok;
    },
  };
  return { port, actions, rejected };
}

function testRandomAiLoadoutExcludesWizardYuki() {
  for (let seed = 1; seed <= 40; seed++) {
    withSeededRandom(seed, () => {
      for (let i = 0; i < 20; i++) {
        const loadout = randomAiLoadout();
        assert.ok(!Object.values(loadout).includes("wizard_yuki"), "默认随机池必须继续排除 wizard_yuki");
      }
    });
  }
}

function testFlagshipActionPayloadExtension() {
  assert.deepEqual(aiActions.castFlagshipSkill(), { type: "cast_flagship_skill" });
  assert.deepEqual(aiActions.castFlagshipSkill(3), { type: "cast_flagship_skill", zoneId: 3 });
  assert.deepEqual(
    aiActions.castFlagshipSkill({ zoneId: 5, targetX: 600, targetY: 700 }),
    { type: "cast_flagship_skill", zoneId: 5, targetX: 600, targetY: 700 },
  );
}

function testNonPrivilegedRouteInvariance() {
  function runWithRouteEnd(endX, endY) {
    __resetEntityIds();
    const sim = new MatchSimulation({
      mode: "pvp",
      aiSeats: [],
      teamLoadouts: {
        A: { main: "wizard_yuki", sub1: "future1096", sub2: "kyon" },
        B: { main: "kyon", sub1: "haruhi", sub2: "yuki" },
      },
    });
    const mainA = sim.teamA.ships.main;
    const mainB = sim.teamB.ships.main;
    placeShip(mainA, 500, 720, 0);
    placeShip(mainB, 820, 720, Math.PI);
    setScenarioField(mainB, "speed", 30);
    mainB.setBezierRoute(undefined, undefined, endX, endY, 1, false);
    for (let i = 0; i < 75; i++) {
      sim.update(TICK_DT);
      placeShip(mainB, 820, 720, Math.PI);
      setScenarioField(mainB, "speed", 30);
      mainB.setBezierRoute(undefined, undefined, endX, endY, 1, false);
    }
    const obs = buildObservation(sim, "A");
    assert.equal(obs.self.radar?.mode, "divination", "主舰外星长门必须接收占卜模式私有回波");
    assert.ok(Array.isArray(obs.self.radar.contacts) && obs.self.radar.contacts.length > 0, "占卜回波应已捕获敌舰");
    for (const contact of obs.self.radar.contacts) {
      assert.equal(Object.hasOwn(contact, "route"), false, "占卜回波绝不得泄露 route");
    }

    const { port, actions } = createRecordedPort(sim, "A");
    const rng = createSeededRng(9911).fork("A");
    const policy = new RulePolicy(port, { rng, params: { difficulty: "master" } });
    policy.update(TICK_DT, sim.elapsed);
    return JSON.stringify(actions.map((item) => item.action));
  }

  const seqA = runWithRouteEnd(100, 100);
  const seqB = runWithRouteEnd(1300, 1300);
  assert.equal(seqA, seqB, "迷雾敌舰未执行的 route.p2 变更不得影响 AI 同帧动作序列");
}

function testDivinationPredictedLandingConsumed() {
  const obs = {
    time: 10,
    world: {
      size: 1440,
      zones: [{ id: 5, x: 480, y: 480, width: 480, height: 480 }],
    },
    self: {
      ships: { main: { id: 1, x: 500, y: 720, alive: true } },
      radar: null,
      visionSources: [],
    },
    enemy: { visible: [] },
  };
  const tracker = new IntelTracker({
    observe: () => obs,
    parameters: () => ({ params: resolveAiParams(), profile: { reactionScale: 1, reactionMin: 0, reactionMax: 1, memoryLeadMultiplier: 1 }, reactionMult: 1 }),
    contactZone: () => {},
  }, { id: 2, key: "main", slotKey: "main", x: 900, y: 720, angle: 0 });
  const divinationVector = tracker.predictEnemyVector({
    id: 2,
    kind: "ship",
    x: 700,
    y: 700,
    angle: 0,
    speed: 31,
    radarMode: "divination",
    predictedX: 700,
    predictedY: 850,
    horizonSeconds: 2.5,
    source: "radar",
  });
  assert.ok(divinationVector.y > 40 && Math.abs(divinationVector.x) < 1e-3, "占卜接触应使用 predictedX/predictedY 计算速度矢量");
  assert.ok(Math.abs(divinationVector.speed - 60) < 1e-3, "占卜外推速度应等于 (850-700)/2.5");
}

// 通过真实 RulePolicy 实例与真实参数桶验证全部 9 种 sub1 复刻旗舰技均能通过判定并成功提交。
function testAllNineFlagshipReplicationsViaRealRulePolicy() {
  for (const sub1Id of ALL_REPLICABLE_SUB_IDS) {
    __resetEntityIds();
    const sub2Id = sub1Id === "kyon" ? "haruhi" : "kyon";
    const sim = new MatchSimulation({
      mode: "pvp",
      aiSeats: [],
      teamLoadouts: {
        A: { main: "wizard_yuki", sub1: sub1Id, sub2: sub2Id },
        B: { main: "haruhi", sub1: "kyon", sub2: "yuki" },
      },
    });
    const mainA = sim.teamA.ships.main;
    const mainB = sim.teamB.ships.main;
    placeShip(mainA, 500, 720, 0);
    placeShip(mainB, 660, 720, Math.PI);
    setScenarioField(mainA, "hp", mainA.maxHp * 0.65);
    setScenarioField(mainA, "energy", mainA.maxEnergy);
    if (sub1Id === "tsuruya") {
      sim.teamB.launchScout(5, { fromShipKey: "main" });
    }
    sim.teamA.computeVisibility(sim.teamB);

    const { port, actions, rejected } = createRecordedPort(sim, "A");
    const rng = createSeededRng(7331).fork(`rep-${sub1Id}`);
    const policy = new RulePolicy(port, { rng, params: { difficulty: "master" } });
    const estimate = {
      id: mainB.id,
      kind: "ship",
      x: mainB.x,
      y: mainB.y,
      angle: Math.PI,
      speed: 20,
      age: 0,
      visible: true,
      source: "visible",
      zoneId: 5,
    };
    const context = {
      focus: estimate,
      skillAggression: 1.5,
      combatUrgency: 1.5,
      scoutPriority: 1.5,
      trackableIntel: true,
      intelSolid: true,
      killWindow: true,
      emergencyCommit: true,
      conserveEnergy: false,
      energyRecoveryNeed: 0,
      energySurplus: 1,
      barrierTactics: { enemy: null, own: null, breachShipKey: null },
    };

    if (sub1Id === "koizumi" || sub1Id === "asakura") {
      assert.equal(policy.shouldCastFlagshipSkill(estimate, context), false, `${sub1Id} 未单飞前真实 RulePolicy 必须拒绝施放`);
      assert.equal(sim.teamA.split(1), true);
      assert.equal(sim.teamA.split(2), true);
      port.invalidate();
      sim.teamA.computeVisibility(sim.teamB);
    }

    assert.equal(policy.shouldCastFlagshipSkill(estimate, context), true, `${sub1Id} 真实 RulePolicy.shouldCastFlagshipSkill 应返回 true`);
    policy.scheduleSkillDecision("flagship", 0);
    policy.tryFlagshipSkill(context);
    const castActions = actions.filter((item) => item.action.type === "cast_flagship_skill");
    assert.equal(castActions.length, 1, `${sub1Id} 应提交一次旗舰技能动作`);
    assert.equal(castActions[0].ok, true, `${sub1Id} 复刻旗舰技必须通过真实 RulePolicy 与权威校验`);
    assert.equal(rejected.filter((a) => a.type === "cast_flagship_skill").length, 0, `${sub1Id} 不得有被拒绝的旗舰动作`);
  }
}

function testBlockedSkillOrders() {
  for (const [slot, loadout] of [
    ["flagship", { main: "wizard_yuki", sub1: "future1096", sub2: "kyon" }],
    ["sub1", { main: "haruhi", sub1: "wizard_yuki", sub2: "kyon" }],
    ["sub2", { main: "wizard_yuki", sub1: "future1096", sub2: "kyon" }],
  ]) {
    const sim = new MatchSimulation({ mode: "pvp", seed: 871, aiSeats: [], teamLoadouts: { A: loadout } });
    const team = sim.teamA;
    team.split(1);
    team.split(2);
    const key = slot === "flagship" ? "main" : slot;
    const ship = team.ships[key];
    const enemy = sim.teamB.ships.main;
    placeShip(ship, 500, 720, 0);
    placeShip(enemy, 640, 720, Math.PI);
    team.computeVisibility(sim.teamB);
    const { port, actions } = createRecordedPort(sim, "A");
    const policy = new RulePolicy(port, { rng: createSeededRng(871), params: { difficulty: "master" } });
    const focus = { id: enemy.id, kind: "ship", x: enemy.x, y: enemy.y, angle: Math.PI, speed: 0, age: 0, visible: true, source: "visible" };
    const context = { focus, skillAggression: 1.5, emergencyCommit: true };
    function attempt() {
      port.invalidate();
      policy.scheduleSkillDecision(slot, 0);
      if (slot === "flagship") policy.tryFlagshipSkill(context);
      else policy.trySubSkill(slot, context);
    }
    ship.silenceUntil(3, 3);
    attempt();
    assert.equal(actions.length, 0, `${slot} 沉默时不提交技能`);
    ship.clearNegativeEffects();
    team.setRestrictions({ skills: true });
    attempt();
    assert.equal(actions.length, 0, `${slot} 封印时不提交技能`);
    team.setRestrictions({ skills: false });
    team.startCooldown(slot, 0.1);
    attempt();
    assert.equal(actions.length, 0, `${slot} 仍在冷却时不提交技能`);
    team.startCooldown(slot, 0);
    attempt();
    assert.equal(actions.length, 1, `${slot} 限制解除后应立即允许施放`);
    assert.equal(actions[0].ok, true);
  }
}

function testRealPolicyFlagshipSimulations() {
  // future1096 复刻：主舰应实际发射带 targetX/targetY 的光线且零非法拒绝
  for (const seed of [811, 812]) withSeededRandom(seed, () => {
    __resetEntityIds();
    const sim = new MatchSimulation({
      mode: "pvp",
      aiSeats: [],
      teamLoadouts: {
        A: { main: "wizard_yuki", sub1: "future1096", sub2: "kyon" },
        B: { main: "kyon", sub1: "haruhi", sub2: "yuki" },
      },
    });
    const { port, actions, rejected } = createRecordedPort(sim, "A");
    const policy = new RulePolicy(port, { rng: createSeededRng(seed).fork("A"), params: { difficulty: "master" } });
    for (let i = 0; i < 3600 && !sim.winnerSeat; i++) {
      policy.update(TICK_DT, sim.elapsed);
      sim.update(TICK_DT);
      port.invalidate();
    }
    const flagshipCasts = actions.filter((item) => item.action.type === "cast_flagship_skill");
    assert.ok(flagshipCasts.length >= 1, "future1096 复刻仿真中 AI 主舰应实际施放旗舰技");
    assert.ok(
      flagshipCasts.some((item) => item.ok && Number.isFinite(item.action.targetX) && Number.isFinite(item.action.targetY)),
      "future1096 复刻应提交带有限 targetX/targetY 的旗舰动作并被接受",
    );
    assert.equal(
      rejected.filter((a) => a.type === "cast_flagship_skill" || a.type === "cast_sub_skill").length,
      0,
      `future1096 复刻仿真中技能动作应零非法拒绝，种子 ${seed}，拒绝记录 ${JSON.stringify(rejected)}`,
    );
  });

  // koizumi 复刻：先完成二级分离再开启主舰光球，未单飞前零被拒旗舰动作
  withSeededRandom(812, () => {
    __resetEntityIds();
    const sim = new MatchSimulation({
      mode: "pvp",
      aiSeats: [],
      teamLoadouts: {
        A: { main: "wizard_yuki", sub1: "koizumi", sub2: "kyon" },
        B: { main: "kyon", sub1: "haruhi", sub2: "yuki" },
      },
    });
    const { port, actions, rejected } = createRecordedPort(sim, "A");
    const policy = new RulePolicy(port, { rng: createSeededRng(812).fork("A"), params: { difficulty: "master" } });
    let sawSplitLevel2BeforeCast = false;
    let sawMainOrbActive = false;
    for (let i = 0; i < 3600 && !sim.winnerSeat; i++) {
      const prevFlagshipCount = actions.length;
      policy.update(TICK_DT, sim.elapsed);
      for (let j = prevFlagshipCount; j < actions.length; j++) {
        if (actions[j].action.type === "cast_flagship_skill" && actions[j].ok && sim.teamA.splitLevel >= 2) {
          sawSplitLevel2BeforeCast = true;
        }
      }
      sim.update(TICK_DT);
      port.invalidate();
      if (sim.teamA.ships.main.isKoizumiOrbActive()) {
        sawMainOrbActive = true;
      }
    }
    assert.ok(sawSplitLevel2BeforeCast && sawMainOrbActive, "koizumi 复刻应先完成二级分离再开启主舰光球");
    assert.equal(rejected.filter((a) => a.type === "cast_flagship_skill").length, 0, "未单飞前不应提交被拒旗舰动作");
  });

  // bunny_haruhi 复刻：验证 AI 主舰实际触发激奏共鸣（guitarEncoreUntil）
  withSeededRandom(813, () => {
    __resetEntityIds();
    const sim = new MatchSimulation({
      mode: "pvp",
      aiSeats: [],
      teamLoadouts: {
        A: { main: "wizard_yuki", sub1: "bunny_haruhi", sub2: "kyon" },
        B: { main: "kyon", sub1: "haruhi", sub2: "yuki" },
      },
    });
    const { port, rejected } = createRecordedPort(sim, "A");
    const policy = new RulePolicy(port, { rng: createSeededRng(813).fork("A"), params: { difficulty: "master" } });
    let sawEncore = false;
    for (let i = 0; i < 3600 && !sim.winnerSeat; i++) {
      policy.update(TICK_DT, sim.elapsed);
      sim.update(TICK_DT);
      port.invalidate();
      if ((sim.teamA.ships.main.effects?.guitarEncoreUntil || 0) > sim.elapsed) {
        sawEncore = true;
      }
    }
    assert.ok(sawEncore, "bunny_haruhi 复刻仿真中 AI 主舰应实际触发激奏共鸣");
    assert.equal(
      rejected.filter((a) => a.type === "cast_flagship_skill" || (a.type === "cast_sub_skill" && a.shipKey === "sub1")).length,
      0,
      "bunny_haruhi 复刻仿真中旗舰与 sub1 技能动作应零非法拒绝",
    );
  });
}

function testCounterplayDodgeAndInterrupt() {
  __resetEntityIds();
  const sim = new MatchSimulation({
    mode: "pvp",
    aiSeats: [],
    teamLoadouts: {
      A: { main: "haruhi", sub1: "wizard_yuki", sub2: "kyon" },
      B: { main: "kyon", sub1: "haruhi", sub2: "koizumi" },
    },
  });
  assert.equal(sim.teamA.split(1), true);
  const caster = sim.teamA.ships.sub1;
  const victim = sim.teamB.ships.main;
  placeShip(caster, 400, 720, 0);
  placeShip(victim, 540, 720, Math.PI);
  for (let beat = 1; beat <= 3; beat++) {
    setScenarioField(caster, "energy", caster.maxEnergy);
    sim.teamA.startCooldown("sub1", 0);
    assert.equal(sim.teamA.castSubSkill("sub1", { targetX: victim.x, targetY: victim.y }), true);
  }
  sim.teamB.computeVisibility(sim.teamA);
  const obsB = buildObservation(sim, "B");
  const casterView = obsB.enemy.visible.find((entity) => entity.id === caster.id);
  assert.equal(casterView?.tactics?.infernoChanneling, true, "敌方可见时必须观测到激光引导态");

  const dodge = infernoLaserDodgeTarget(obsB.self.ships.main, obsB.enemy.visible, obsB.world.size, 32);
  assert.ok(dodge, "处于光束危险带内应算出横向法线避让点");
  assert.ok(Math.abs(dodge.y - victim.y) > 40, "避让点应沿光束法线（Y 轴）横向脱离");

  // 引导锁止感知：引导期间观测中 channeling 不为空且不可操控
  const casterObs = observeOwnShip(caster);
  assert.ok(casterObs.wizardYuki?.channeling, "引导期间本舰观测应包含 channeling");
  assert.equal(casterObs.canControl, false, "引导期间本舰 canControl 应为 false");

  // 近距春日与古泉硬控打断判断
  assert.equal(sim.teamB.split(1), true);
  assert.equal(sim.teamB.split(2), true);
  placeShip(sim.teamB.ships.sub1, 520, 720, Math.PI);
  placeShip(sim.teamB.ships.sub2, 560, 720, Math.PI);
  sim.teamB.computeVisibility(sim.teamA);
  const obsB2 = buildObservation(sim, "B");
  assert.ok(visibleChannelingWizardYuki(obsB2.self.ships.sub1, obsB2.enemy.visible, 240));
  const shouldHaruhiInterrupt = haruhiProfile.sub.shouldCast(
    { obs: obsB2, mode: "press", energyHigh: false },
    {
      K: { haruhiShockRadiusDivisor: 6, haruhiFocusAge: 2, haruhiFocusRange: 1.1, haruhiAggression: 99 },
      ship: obsB2.self.ships.sub1,
      estimate: { x: caster.x, y: caster.y, age: 0, visible: true, source: "visible" },
      context: { skillAggression: 0 },
      dist: 120,
    },
  );
  assert.equal(shouldHaruhiInterrupt, true, "近距春日面对正在引导激光的外星长门应果断打断");

  const shouldKoizumiInterrupt = koizumiProfile.sub.shouldCast(
    { obs: obsB2, mode: "press", energyHigh: false },
    {
      K: { koizumiAge: 2, koizumiRange: 1.5, koizumiAggression: 99 },
      ship: obsB2.self.ships.sub2,
      estimate: { x: caster.x, y: caster.y, age: 0, visible: true, source: "visible" },
      context: { skillAggression: 0 },
      dist: 160,
      assignedToBreach: false,
      breachDistance: 160,
    },
  );
  assert.equal(shouldKoizumiInterrupt, true, "古泉面对视野内正在引导激光的外星长门应优先开光球打断");

  // 确认古泉光球本身不被误判为“硬控锁止目标”
  const laserHoldAgainstOrb = wizardYukiProfile.sub.shouldCast(
    { obs: obsB2, mode: "press", energyHigh: true },
    {
      ship: { ...casterObs, wizardYuki: { ...casterObs.wizardYuki, nextMode: "laser", channeling: null }, canControl: true, hp: 100, maxHp: 720 },
      estimate: { x: 520, y: 720, age: 0, visible: true, source: "visible", koizumiOrbRemaining: 3 },
      dist: 120,
      blockedByBarrier: false,
      assignedToBreach: false,
    },
  );
  assert.equal(laserHoldAgainstOrb, false, "古泉光球态不得被误判为锁止态强行低血原地开激光");
}

function testSubThreeBeatSimulationAndZeroInvalidNav() {
  withSeededRandom(517, () => {
    __resetEntityIds();
    const sim = new MatchSimulation({
      mode: "pvp",
      aiSeats: [],
      teamLoadouts: {
        A: { main: "kyon", sub1: "wizard_yuki", sub2: "haruhi" },
        B: { main: "haruhi", sub1: "kyon", sub2: "yuki" },
      },
    });
    const { port, rejected } = createRecordedPort(sim, "A");
    const policy = new RulePolicy(port, { rng: createSeededRng(517).fork("A"), params: { difficulty: "master" } });
    const policyB = new RulePolicy(createActionPort(sim, "B"), { rng: createSeededRng(517).fork("B"), params: { difficulty: "master" } });
    const sub1 = sim.teamA.ships.sub1;
    let maxCastCount = 0;
    for (let i = 0; i < 4200 && !sim.winnerSeat; i++) {
      policy.update(TICK_DT, sim.elapsed);
      policyB.update(TICK_DT, sim.elapsed);
      sim.update(TICK_DT);
      port.invalidate();
      maxCastCount = Math.max(maxCastCount, getInfernoCastCount(sub1));
    }
    assert.ok(maxCastCount >= 3, `外星长门分舰 AI 应在完整对局中打出强化激光（当前计数：${maxCastCount}）`);
    assert.equal(
      rejected.filter((a) => (a.type === "set_route" || a.type === "set_throttle" || a.type === "route_end") && a.shipKey === "sub1").length,
      0,
      "引导锁止态下不应反复下发被拒绝的 sub1 导航/换档动作",
    );
  });
}

function testMultiTopologyNaturalEnd() {
  const teamSpawns = defaultTeamSpawnsForTest("2v2", 1440);
  const ffaSpawns = defaultFfaSpawnsForTest(3, 1440);
  const configs = [
    {
      name: "1v1",
      options: {
        mode: "pvp",
        aiSeats: ["A", "B"],
        teamLoadouts: {
          A: { main: "wizard_yuki", sub1: "future1096", sub2: "kyon" },
          B: { main: "kyon", sub1: "wizard_yuki", sub2: "yuki" },
        },
      },
    },
    {
      name: "2v2",
      options: {
        battleMode: "team_elimination",
        formatId: "2v2",
        aiSeats: ["P1", "P2", "P3", "P4"],
        fleets: [
          { seat: "P1", sideId: "side1", name: "P1", loadout: { main: "wizard_yuki", sub1: "koizumi", sub2: "kyon" }, spawn: teamSpawns.side1[0] },
          { seat: "P2", sideId: "side1", name: "P2", loadout: { main: "haruhi", sub1: "wizard_yuki", sub2: "yuki" }, spawn: teamSpawns.side1[1] },
          { seat: "P3", sideId: "side2", name: "P3", loadout: { main: "kyon", sub1: "asakura", sub2: "tsuruya" }, spawn: teamSpawns.side2[0] },
          { seat: "P4", sideId: "side2", name: "P4", loadout: { main: "yuki", sub1: "future1096", sub2: "shamisen" }, spawn: teamSpawns.side2[1] },
        ],
      },
    },
    {
      name: "ffa",
      options: {
        battleMode: "ffa_elimination",
        formatId: "ffa",
        aiSeats: ["P1", "P2", "P3"],
        fleets: [
          { seat: "P1", sideId: "side1", name: "P1", loadout: { main: "wizard_yuki", sub1: "bunny_haruhi", sub2: "haruhi" }, spawn: ffaSpawns[0] },
          { seat: "P2", sideId: "side2", name: "P2", loadout: { main: "kyon", sub1: "wizard_yuki", sub2: "koizumi" }, spawn: ffaSpawns[1] },
          { seat: "P3", sideId: "side3", name: "P3", loadout: { main: "asakura", sub1: "tsuruya", sub2: "yuki" }, spawn: ffaSpawns[2] },
        ],
      },
    },
  ];

  for (const cfg of configs) {
    withSeededRandom(612, () => {
      __resetEntityIds();
      const sim = new MatchSimulation(cfg.options);
      for (let i = 0; i < 18000 && !sim.winnerSeat && !sim.outcome; i++) {
        sim.update(TICK_DT);
      }
      assert.ok(
        Boolean(sim.winnerSeat || sim.outcome),
        `${cfg.name} 全 AI 仿真应在合理步数内自然终局`,
      );
      for (const team of sim.allTeams()) {
        for (const ship of team.getAllShips()) {
          assert.ok([ship.x, ship.y, ship.hp, ship.energy].every(Number.isFinite), `${cfg.name} 舰船数值必须有限`);
        }
        for (const id of serializeHijackedDroneIds(team)) {
          assert.ok(team.hasLivingShips(), `${cfg.name} 已淘汰舰队不得残留劫持无人机（id=${id}）`);
        }
      }
    });
  }
}

import { defaultFfaSpawns, defaultTeamSpawns } from "../../shared/game/runtime/match-topology.js";
function defaultTeamSpawnsForTest(formatId, worldSize) {
  return defaultTeamSpawns(formatId, worldSize);
}
function defaultFfaSpawnsForTest(count, worldSize) {
  return defaultFfaSpawns(count, worldSize);
}

export function runWizardYukiAiSuite() {
  testRandomAiLoadoutExcludesWizardYuki();
  testFlagshipActionPayloadExtension();
  testNonPrivilegedRouteInvariance();
  testDivinationPredictedLandingConsumed();
  testAllNineFlagshipReplicationsViaRealRulePolicy();
  testBlockedSkillOrders();
  testRealPolicyFlagshipSimulations();
  testCounterplayDodgeAndInterrupt();
  testSubThreeBeatSimulationAndZeroInvalidNav();
  testMultiTopologyNaturalEnd();
}
