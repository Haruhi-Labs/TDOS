import assert from "node:assert/strict";
import {
  CHARACTER_DEFS,
  MatchSimulation,
  randomAiLoadout,
} from "../../shared/game-core.js";
import {
  matchActions,
  validateMatchAction,
} from "../../shared/protocol/match-actions.js";
import { activateVisionWaveSkill } from "../../shared/game/characters/asakura/vision-wave.js";
import { WIZARD_YUKI_CONFIG } from "../../shared/game/characters/wizard-yuki/config.js";

const ALL_SUB_IDS = [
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

function createWizardMatch(sub1, { sub2 = null, enemyLoadout = null, seed = 401 } = {}) {
  const pickedSub2 = sub2 || (sub1 === "haruhi" ? "kyon" : "haruhi");
  const teamLoadouts = {
    A: { main: "wizard_yuki", sub1, sub2: pickedSub2 },
  };
  if (enemyLoadout) {
    teamLoadouts.B = enemyLoadout;
  }
  return new MatchSimulation({ seed, teamLoadouts });
}

function advanceMatch(match, seconds) {
  const steps = Math.max(1, Math.round(seconds / (1 / 30)));
  for (let i = 0; i < steps; i += 1) {
    match.update(1 / 30);
  }
}

function assertClose(actual, expected, epsilon = 1e-6, message = "") {
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `${message} 期望 ${expected}，实际 ${actual}`,
  );
}

function testProtocolAndRandomPool() {
  assert.deepEqual(
    matchActions.castFlagshipSkill(5),
    { type: "cast_flagship_skill", zoneId: 5 },
    "旧数字签名必须保持兼容",
  );
  assert.deepEqual(
    matchActions.castFlagshipSkill({ zoneId: 3, targetX: 400, targetY: 600 }),
    { type: "cast_flagship_skill", zoneId: 3, targetX: 400, targetY: 600 },
    "新对象签名必须透传目标坐标",
  );
  assert.equal(validateMatchAction(matchActions.castFlagshipSkill(5)).ok, true);
  assert.equal(
    validateMatchAction(matchActions.castFlagshipSkill({ zoneId: 5, targetX: 120, targetY: 340 })).ok,
    true,
  );
  assert.equal(
    validateMatchAction({ type: "cast_flagship_skill", zoneId: 5, cost: 0 }).ok,
    false,
    "必须拒绝未授权的额外字段",
  );
  assert.equal(
    validateMatchAction({ type: "cast_flagship_skill", zoneId: 5, targetX: Number.NaN }).ok,
    false,
    "必须拒绝 NaN 坐标",
  );
  assert.equal(
    validateMatchAction({ type: "cast_flagship_skill", zoneId: 5, targetY: Number.POSITIVE_INFINITY }).ok,
    false,
    "必须拒绝 Infinity 坐标",
  );
  assert.equal(
    validateMatchAction({ type: "cast_flagship_skill", zoneId: 5, targetX: null }).ok,
    false,
    "必须拒绝非数值坐标",
  );

  for (let i = 0; i < 40; i += 1) {
    const loadout = randomAiLoadout();
    assert.notEqual(loadout.main, "wizard_yuki");
    assert.notEqual(loadout.sub1, "wizard_yuki");
    assert.notEqual(loadout.sub2, "wizard_yuki");
  }
}

function testAllSub1Replications() {
  const expectedTable = {
    haruhi: { cooldown: 9.0, cost: 48, solo: false },
    koizumi: { cooldown: 13.5, cost: 40, solo: true },
    yuki: { cooldown: 21.6, cost: 48, solo: false },
    future1096: { cooldown: 10.8, cost: 59, solo: false },
    kyon: { cooldown: 16.2, cost: 34, solo: false },
    tsuruya: { cooldown: 21.6, cost: 53, solo: false },
    asakura: { cooldown: 18.0, cost: 42, solo: true },
    shamisen: { cooldown: 19.8, cost: 42, solo: false },
    bunny_haruhi: { cooldown: 27.0, cost: 48, solo: false },
  };

  for (const sub1 of ALL_SUB_IDS) {
    const expected = expectedTable[sub1];
    const match = createWizardMatch(sub1);
    const team = match.teamA;
    const main = team.ships.main;
    const meta = team.flagshipSkillMeta();

    assert.equal(meta.sourceCharacterId, sub1, `${sub1} 复刻来源应匹配`);
    assert.equal(meta.cooldown, expected.cooldown, `${sub1} 折算冷却应匹配`);
    assert.equal(meta.cost, expected.cost, `${sub1} 折算能耗应匹配`);
    assert.equal(meta.requiresSoloMain, expected.solo, `${sub1} 单飞门禁应匹配`);

    // 对于鹤屋需要在目标战区放入一架敌方侦察机以保证施放成功。
    let options = { zoneId: 5, targetX: main.x + 240, targetY: main.y };
    if (sub1 === "tsuruya") {
      assert.equal(match.teamB.launchScout(5), true);
      const enemyScout = match.teamB.scouts[0];
      const zone = match.zoneById(5);
      enemyScout.displaceTo(zone.x + zone.width * 0.5, zone.y + zone.height * 0.5);
      options = { zoneId: 5 };
    }

    const energyBefore = team.availableEnergyForShip("main");
    if (expected.solo) {
      assert.equal(team.castFlagshipSkill(options), false, `${sub1} 未单飞时应拒绝施放`);
      assertClose(team.availableEnergyForShip("main"), energyBefore, 1e-6, `${sub1} 拒绝时不应扣费`);
      assert.equal(team.cooldowns.flagship, 0, `${sub1} 拒绝时不应进冷却`);
      assert.equal(team.split(1), true);
      assert.equal(team.split(2), true);
    }

    const castEnergyBefore = team.availableEnergyForShip("main");
    assert.equal(team.castFlagshipSkill(options), true, `${sub1} 满足条件时应成功施放`);
    assertClose(team.cooldowns.flagship, expected.cooldown, 1e-6, `${sub1} 冷却应按折算值设置`);
    if (sub1 === "bunny_haruhi") {
      assertClose(
        main.energy,
        Math.min(main.maxEnergy, castEnergyBefore - expected.cost + main.maxEnergy * WIZARD_YUKI_CONFIG.flagship.guitarEncore.energyRestoreRatio),
        1e-6,
        "激奏共鸣应扣费并恢复 20% 最大能量",
      );
    } else if (expected.solo) {
      assertClose(main.energy, castEnergyBefore - expected.cost, 1e-6, `${sub1} 单飞时应从主舰精确扣费`);
    } else {
      assertClose(team.availableEnergyForShip("main"), castEnergyBefore - expected.cost, 1e-6, `${sub1} 未分离时应精确扣费`);
    }

    if (sub1 === "koizumi") {
      assert.ok(main.koizumiOrb, "复刻古泉应使单飞主舰进入光球态");
      team.startCooldown("flagship", 0);
      assert.equal(team.castFlagshipSkill(options), false, "光球独占移动态期间应禁止再次施放旗舰技");
    }
    if (sub1 === "asakura") {
      assert.equal(main.hasEffect("bladeQueenUntil"), true, "复刻朝仓应激活主舰刀锋女王");
    }
    if (sub1 === "yuki") {
      assert.equal(team.scouts.length, 16, "复刻长门应发射 16 架普通高速侦察机");
    }
    if (sub1 === "kyon") {
      assert.equal(main.hasEffect("reliableUntil"), true, "复刻阿虚应激活主舰靠谱的普通人");
    }
  }
}

function testPermanentAfterSub1Death() {
  const match = createWizardMatch("haruhi");
  const team = match.teamA;
  assert.equal(team.split(1), true);
  assert.equal(team.split(2), true);
  team.ships.sub1.takeDamage(team.ships.sub1.maxHp * 10, match, null);
  assert.equal(team.ships.sub1.alive, false);

  assert.equal(team.flagshipSkillMeta().sourceCharacterId, "haruhi");
  assert.equal(team.castFlagshipSkill(), true, "sub1 阵亡后主舰仍应永久保留复刻技能");
  assertClose(team.cooldowns.flagship, 9.0, 1e-6);

  // 古泉复刻在附着 sub1 阵亡导致主舰单飞后也应可用。
  const koizumiMatch = createWizardMatch("koizumi");
  const koizumiTeam = koizumiMatch.teamA;
  koizumiTeam.ships.sub1.applyHullDamage(koizumiTeam.ships.sub1.hp, 0);
  koizumiTeam.ships.sub1.retireAfterDamage();
  koizumiTeam.ships.sub2.applyHullDamage(koizumiTeam.ships.sub2.hp, 0);
  koizumiTeam.ships.sub2.retireAfterDamage();
  koizumiTeam.resolvePostCasualtyState();
  assert.equal(koizumiTeam.fleetMemberCountForShip("main"), 1);
  assert.equal(koizumiTeam.castFlagshipSkill(), true, "附着副舰阵亡使主舰单飞后应可施放古泉复刻");
}

function testRefundsOnFailure() {
  const beamMatch = createWizardMatch("future1096");
  const beamTeam = beamMatch.teamA;
  const beamEnergyBefore = beamTeam.availableEnergyForShip("main");
  const main = beamTeam.ships.main;
  assert.equal(
    beamTeam.castFlagshipSkill({ targetX: main.x, targetY: main.y }),
    false,
    "1096 光线方向退化时应施放失败",
  );
  assertClose(beamTeam.availableEnergyForShip("main"), beamEnergyBefore, 1e-6, "1096 失败应精确退还折算能耗");
  assert.equal(beamTeam.cooldowns.flagship, 0, "1096 失败不应进入冷却");

  const bribeMatch = createWizardMatch("tsuruya");
  const bribeTeam = bribeMatch.teamA;
  const bribeEnergyBefore = bribeTeam.availableEnergyForShip("main");
  assert.equal(
    bribeTeam.castFlagshipSkill({ zoneId: 1 }),
    false,
    "钞能力对无敌机战区应施放失败",
  );
  assertClose(bribeTeam.availableEnergyForShip("main"), bribeEnergyBefore, 1e-6, "钞能力失败应精确退还折算能耗");
  assert.equal(bribeTeam.cooldowns.flagship, 0, "钞能力失败不应进入冷却");
}

function testShamisenCatPawReplication() {
  const match = createWizardMatch("shamisen", {
    enemyLoadout: { main: "haruhi", sub1: "kyon", sub2: "yuki" },
  });
  const team = match.teamA;
  const main = team.ships.main;
  const enemyMain = match.teamB.ships.main;
  const baseFireRate = main.effectiveFireRate();

  assert.equal(team.castFlagshipSkill(), true);
  assert.equal(main.hasEffect("catPawUntil"), true);
  assertClose(
    main.effectiveFireRate(),
    baseFireRate * CHARACTER_DEFS.shamisen.subSkill.fireRateMultiplier,
    1e-6,
    "复刻猫爪乱舞应提升主舰射速",
  );

  // 将敌主舰拉至射程内并确认主舰能直射命中。
  enemyMain.displaceTo(main.x + 120, main.y);
  enemyMain.restoreHull(enemyMain.maxHp);
  main.setFlightHeading(0);
  main.resetAttackCycle(0);
  team.computeVisibility(match.teamB);

  // 逐发模拟 4 次猫爪命中并验证第 4 发触发 80 额外爆发伤害。
  const hpStart = enemyMain.hp;
  const shotDamage = main.effectiveDamage();
  for (let hit = 1; hit <= 4; hit += 1) {
    main.resetAttackCycle(0);
    main.tryAttack(match, match.teamB);
    advanceMatch(match, 0.4);
  }
  const expectedBurst = CHARACTER_DEFS.shamisen.subSkill.burstDamage;
  assert.ok(
    enemyMain.hp <= hpStart - expectedBurst + 1e-6,
    `4 发猫爪命中应至少引爆 ${expectedBurst} 额外伤害（总扣血 ${hpStart - enemyMain.hp}，单发约 ${shotDamage}）`,
  );
  assert.equal(enemyMain.activeClawMarks().stacks, 0, "引爆后抓痕层数应清零");
}

function testBunnyEncoreAndPurge() {
  const match = createWizardMatch("bunny_haruhi", {
    enemyLoadout: { main: "asakura", sub1: "kyon", sub2: "yuki" },
  });
  const team = match.teamA;
  const main = team.ships.main;
  assert.equal(team.split(1), true);
  assert.equal(team.split(2), true);
  const baseSpeed = main.effectiveSpeed();
  const baseTurnRate = main.effectiveTurnRate();
  const baseDamage = main.effectiveDamage();
  const baseFireRate = main.effectiveFireRate();

  main.drainHull(main.maxHp * 0.5);
  main.spendEnergy(main.energy - 60);
  const hpBefore = main.hp;
  const energyBefore = main.energy;

  assert.equal(team.castFlagshipSkill(), true);
  assertClose(main.hp, hpBefore + main.maxHp * 0.12, 1e-6, "激奏共鸣应立即回复 12% 最大生命");
  assertClose(main.energy, energyBefore - 48 + main.maxEnergy * 0.2, 1e-6, "激奏共鸣应扣除 48 并回复 20% 最大能量");
  assert.equal(main.hasEffect("guitarEncoreUntil"), true);

  assertClose(main.effectiveSpeed(), baseSpeed * 1.18, 1e-6, "激奏共鸣航速倍率应为 1.18");
  assertClose(main.effectiveTurnRate(), baseTurnRate * 1.18, 1e-6, "激奏共鸣转向倍率应为 1.18");
  assertClose(main.effectiveDamage(), baseDamage * 1.18, 1e-6, "激奏共鸣伤害倍率应为 1.18");
  assertClose(main.effectiveFireRate(), baseFireRate * 1.18, 1e-6, "激奏共鸣射速倍率应为 1.18");

  // 推进超过同帧保护后由敌方朝仓视野波扫过，验证正面增益被涤除。
  advanceMatch(match, 0.2);
  match.teamB.ships.main.displaceTo(main.x + 30, main.y);
  assert.equal(activateVisionWaveSkill(match.teamB, { duration: 6, interval: 1 }), true);
  advanceMatch(match, 0.4);
  assert.equal(main.hasEffect("guitarEncoreUntil"), false, "敌方视野波应涤除激奏共鸣增益");
}

function testActionDispatchWithCoordinates() {
  const match = createWizardMatch("future1096");
  const team = match.teamA;
  const main = team.ships.main;
  const ok = match.applyActionForSeat(
    "A",
    matchActions.castFlagshipSkill({ zoneId: 5, targetX: main.x + 300, targetY: main.y }),
  );
  assert.equal(ok, true, "动作分发应透传旗舰目标坐标");
  assert.equal(team.beams.length, 1, "复刻 1096 光线应成功排队发射");
}

export function runWizardYukiFlagshipSuite() {
  testProtocolAndRandomPool();
  testAllSub1Replications();
  testPermanentAfterSub1Death();
  testRefundsOnFailure();
  testShamisenCatPawReplication();
  testBunnyEncoreAndPurge();
  testActionDispatchWithCoordinates();
}
