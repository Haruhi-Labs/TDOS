import assert from "node:assert/strict";
import { MatchSimulation } from "../../shared/game-core.js";
import { applyStatePatch, createStatePatch, quantizeNetworkState } from "../../shared/network-patch.js";
import { Scout } from "../../shared/game/model/scout.js";
import { Projectile } from "../../shared/game/model/projectile.js";
import { convertZoneSupport } from "../../shared/game/characters/interactions/support-conversion.js";
import { activateKoizumiOrb } from "../../shared/game/characters/koizumi/orb.js";
import { advanceNanoWingmen, isNanoScout } from "../../shared/game/characters/wizard-yuki/nano-runtime.js";
import { castStarringInferno, getInfernoCastCount, getInfernoChannel, getInfernoShock, hasInfernoShock, isHijackImmune, isHijackedDrone } from "../../shared/game/characters/wizard-yuki/inferno-runtime.js";
import { advanceInfernoChannels, maintainHijackedDrones } from "../../shared/game/characters/wizard-yuki/inferno-runtime.js";
import { activateVisionWaveSkill, updateVisionWaveSkill } from "../../shared/game/characters/asakura/vision-wave.js";
import { koizumiBarrierGeometry, consumeKoizumiBarrierHit, koizumiBarrierBeamImpact } from "../../shared/game/characters/koizumi/barrier.js";
import { setScenarioField } from "./ship-fixture.mjs";
import { TICK_DT as FIXED_DT } from "../../shared/game/foundation/constants.js";

function createWizardSubMatch(seed = 101, options = {}) {
  const match = new MatchSimulation({
    mode: "pvp",
    seed,
    teamLoadouts: {
      A: options.loadoutA || { main: "haruhi", sub1: "wizard_yuki", sub2: "kyon" },
      B: options.loadoutB || { main: "haruhi", sub1: "kyon", sub2: "shamisen" },
    },
  });
  match.setCombatEnabled("A", false);
  match.setCombatEnabled("B", false);
  match.setAiEnabled("A", false);
  match.setAiEnabled("B", false);
  match.teamA.split(1);
  match.teamA.split(2);
  match.teamB.split(1);
  match.teamB.split(2);
  return match;
}

function advanceTicks(match, count) {
  for (let index = 0; index < count; index += 1) {
    match.update(FIXED_DT);
  }
}

function testNanoCapAfterTransfer() {
  const match = createWizardSubMatch(230, {
    loadoutA: { main: "wizard_yuki", sub1: "tsuruya", sub2: "kyon" },
    loadoutB: { main: "wizard_yuki", sub1: "haruhi", sub2: "kyon" },
  });
  const { teamA, teamB } = match;
  teamA.ships.main.displaceTo(520, 520);
  teamB.ships.main.displaceTo(920, 920);
  for (const team of [teamA, teamB]) {
    team.ships.main.clearRoute();
    team.ships.main.setFlightSpeed(0);
    team.ships.main.setThrottle(0);
  }
  for (let i = 0; i < 3; i++) {
    if (i) advanceTicks(match, 80);
    for (const team of [teamA, teamB]) assert.equal(team.launchScout(5), true);
  }
  const all = [...teamA.scouts, ...teamB.scouts].sort((a, b) => a.id - b.id);
  assert.equal(all.filter((scout) => scout.alive).length, 12);
  assert.equal(teamA.castFlagshipSkill({ zoneId: 5 }), true);
  assert.deepEqual(teamB.serialize().nanoScoutIds, []);
  assert.deepEqual(all.filter((scout) => scout.alive), all.slice(-6), "策反后只保留创建时间最晚的六架纳米机");
  assert.equal(teamA.serialize().nanoScoutIds.length, 6);
}

function testReturningNanoCapAndWingmanMission() {
  const match = createWizardSubMatch(232, {
    loadoutB: { main: "wizard_yuki", sub1: "haruhi", sub2: "kyon" },
  });
  const { teamA, teamB } = match;
  const caster = teamA.ships.sub1;
  caster.displaceTo(620, 720);
  teamB.ships.main.displaceTo(720, 720);
  assert.equal(teamB.launchScout(5), true);
  const oldest = [...teamB.scouts];
  assert.equal(teamB.launchWingman(1), true);
  const wingman = teamB.wingmen[0];
  const command = wingman.command;
  assert.equal(teamA.castSubSkill("sub1", { targetX: 1100, targetY: 720 }), true);
  assert.ok([...oldest, wingman].every(isHijackedDrone));
  for (let i = 0; i < 3; i++) {
    teamB.startCooldown("scout", 0);
    teamB.ships.main.restoreEnergy(28);
    assert.equal(teamB.launchScout(5), true);
  }
  const remaining = teamB.serialize().nanoScoutIds;
  assert.equal(remaining.length, 6);
  maintainHijackedDrones(match);
  assert.deepEqual(teamB.serialize().nanoScoutIds, remaining, "归还时按原创建顺序退役最早的两架");
  assert.ok(oldest.every((scout) => !scout.alive && !isHijackedDrone(scout)));
  assert.equal(wingman.team, teamB);
  assert.equal(wingman.zone.id, 1);
  assert.deepEqual(wingman.command, command);
}

function testScoutFallbackDuringChannel() {
  const match = createWizardSubMatch(231);
  const team = match.teamA;
  const caster = team.ships.sub1;
  team.ships.main.takeDamage(100000, match.teamB.ships.main, match);
  assert.equal(team.ships.main.alive, false);
  for (let beat = 1; beat <= 3; beat++) {
    if (beat > 1) advanceTicks(match, 365);
    assert.equal(team.castSubSkill("sub1", { targetX: caster.x, targetY: caster.y + 90 }), true);
  }
  assert.ok(getInfernoChannel(caster));
  const energy = caster.energy;
  assert.equal(team.launchScout(5, { fromShipKey: "sub1" }), false);
  assert.equal(team.launchScout(5), false, "省略槽位时也要检查实际发射舰");
  assert.equal(team.launchScout(5, { fromShipKey: "main" }), false);
  assert.equal(caster.energy, energy);
  team.configureAutoScout(true, 5);
  advanceTicks(match, 122);
  assert.equal(team.cooldowns.scout, 0, "自动侦察不得在引导中扣费或进入冷却");
  assert.equal(team.scouts.length, 0);
  advanceTicks(match, 3);
  assert.equal(team.scouts.length, 1, "引导结束后应自动恢复侦察");
}

function testDegenerateAimRefund() {
  const match = createWizardSubMatch(201);
  const yuki = match.teamA.ships.sub1;
  setScenarioField(yuki, "energy", 100);
  const beforeEnergy = yuki.energy;
  const ok = match.teamA.castSubSkill("sub1", { targetX: yuki.x, targetY: yuki.y });
  assert.equal(ok, false, "退化瞄准方向应施放失败");
  assert.equal(yuki.energy, beforeEnergy, "退化瞄准应全额退款");
  assert.equal(getInfernoCastCount(yuki), 0, "退化瞄准不得推进节拍计数");
  assert.equal(match.teamA.cooldowns.sub1, 0, "退化瞄准不得进入冷却");
}

function testThreeBeatCycleAndLaserPulses() {
  const match = createWizardSubMatch(202);
  const yuki = match.teamA.ships.sub1;
  const enemyMain = match.teamB.ships.main;
  const enemySub = match.teamB.ships.sub1;

  setScenarioField(yuki, "x", 300);
  setScenarioField(yuki, "y", 720);
  setScenarioField(yuki, "energy", 170);
  setScenarioField(enemyMain, "x", 600);
  setScenarioField(enemyMain, "y", 720);
  enemyMain.setThrottle(0);
  enemyMain.setFlightSpeed(0);
  enemyMain.clearRoute();
  setScenarioField(enemySub, "x", 650);
  setScenarioField(enemySub, "y", 720);
  enemySub.setThrottle(0);
  enemySub.setFlightSpeed(0);
  enemySub.clearRoute();

  const mainStartHp = enemyMain.hp;
  const subStartHp = enemySub.hp;
  assert.equal(match.teamA.castSubSkill("sub1", { targetX: 900, targetY: 720 }), true);
  assert.equal(getInfernoCastCount(yuki), 1);
  assert.ok(Math.abs(mainStartHp - enemyMain.hp - enemyMain.maxHp * 0.1) < 1e-6, "第 1 拍闪电应命中最近单舰造成 10% 最大生命伤害");
  assert.equal(enemySub.hp, subStartHp, "分离后的后方第二艘敌舰不应被单体闪电直接命中");

  // 复位冷却以连续验证第 2 拍和第 3 拍。
  match.teamA.startCooldown("sub1", 0);
  setScenarioField(yuki, "energy", 170);
  const beforeSecond = enemyMain.hp;
  assert.equal(match.teamA.castSubSkill("sub1", { targetX: 900, targetY: 720 }), true);
  assert.equal(getInfernoCastCount(yuki), 2);
  assert.ok(Math.abs(beforeSecond - enemyMain.hp - enemyMain.maxHp * 0.1) < 1e-6, "第 2 拍闪电应再次造成 10% 最大生命伤害");

  match.teamA.startCooldown("sub1", 0);
  setScenarioField(yuki, "energy", 170);
  setScenarioField(enemyMain, "hp", enemyMain.maxHp);
  setScenarioField(enemySub, "x", 200);
  setScenarioField(enemySub, "y", 200);
  setScenarioField(match.teamB.ships.sub2, "x", 200);
  setScenarioField(match.teamB.ships.sub2, "y", 250);
  const beforeLaserHp = enemyMain.hp;

  assert.equal(match.teamA.castSubSkill("sub1", { targetX: 900, targetY: 720 }), true);
  assert.equal(getInfernoCastCount(yuki), 3);
  assert.ok(getInfernoChannel(yuki), "第 3 拍应进入超粗激光独占引导态");
  assert.equal(yuki.effectiveSpeed(), 0, "激光引导期间自身有效航速必须为 0");
  assert.equal(yuki.canControl(), false, "激光引导期间禁止操控");

  // 推进超过 1.09s 蓄力 + 3.00s 照射。
  advanceTicks(match, 130);
  assert.equal(getInfernoChannel(yuki), null, "激光结束后引导态应自动清除");
  const totalDamage = beforeLaserHp - enemyMain.hp;
  assert.ok(Math.abs(totalDamage - enemyMain.maxHp * 0.27) < 1e-4, `单舰吃满 6 跳应为 27% 最大生命，实际=${totalDamage / enemyMain.maxHp}`);
}

function testBarrierTruncationAndBreakthrough() {
  // 满层 15 层护盾：6 跳全截断，剩 9 层，盾内敌舰 0 受伤。
  const fullMatch = createWizardSubMatch(203, {
    loadoutB: { main: "koizumi", sub1: "kyon", sub2: "shamisen" },
  });
  const yukiA = fullMatch.teamA.ships.sub1;
  const enemyMainA = fullMatch.teamB.ships.main;
  setScenarioField(yukiA, "x", 300);
  setScenarioField(yukiA, "y", 720);
  setScenarioField(yukiA, "energy", 170);
  setScenarioField(enemyMainA, "x", 680);
  setScenarioField(enemyMainA, "y", 720);
  enemyMainA.setThrottle(0);
  enemyMainA.setFlightSpeed(0);
  enemyMainA.clearRoute();
  setScenarioField(fullMatch.teamB.ships.sub1, "x", 200);
  setScenarioField(fullMatch.teamB.ships.sub1, "y", 200);
  setScenarioField(fullMatch.teamB.ships.sub2, "x", 200);
  setScenarioField(fullMatch.teamB.ships.sub2, "y", 260);
  // 将节拍推至第 2 拍（朝反方向打空，不消耗护盾）后直接发第 3 拍。
  assert.equal(castStarringInferno(yukiA, { targetX: 100, targetY: 720 }, { cost: 56 }), true);
  assert.equal(castStarringInferno(yukiA, { targetX: 100, targetY: 720 }, { cost: 56 }), true);
  const startHpA = enemyMainA.hp;
  assert.equal(castStarringInferno(yukiA, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
  advanceTicks(fullMatch, 130);
  assert.equal(koizumiBarrierGeometry(fullMatch.teamB).remainingHits, 9, "满层屏障被 6 跳击中后应剩余 9 层");
  assert.equal(enemyMainA.hp, startHpA, "屏障存活期间盾内敌舰不应受到激光伤害");

  // 仅剩 2 层护盾：前 2 跳破盾，后 4 跳穿透伤害敌舰。
  const thinMatch = createWizardSubMatch(204, {
    loadoutB: { main: "koizumi", sub1: "kyon", sub2: "shamisen" },
  });
  const yukiB = thinMatch.teamA.ships.sub1;
  const enemyMainB = thinMatch.teamB.ships.main;
  setScenarioField(yukiB, "x", 300);
  setScenarioField(yukiB, "y", 720);
  setScenarioField(yukiB, "energy", 170);
  setScenarioField(enemyMainB, "x", 680);
  setScenarioField(enemyMainB, "y", 720);
  enemyMainB.setThrottle(0);
  enemyMainB.setFlightSpeed(0);
  enemyMainB.clearRoute();
  setScenarioField(thinMatch.teamB.ships.sub1, "x", 200);
  setScenarioField(thinMatch.teamB.ships.sub1, "y", 200);
  setScenarioField(thinMatch.teamB.ships.sub2, "x", 200);
  setScenarioField(thinMatch.teamB.ships.sub2, "y", 260);
  const probeBeam = { x1: 300, y1: 720, x2: 980, y2: 720 };
  for (let i = 0; i < 13; i += 1) {
    const impact = koizumiBarrierBeamImpact(probeBeam, thinMatch.teamB);
    consumeKoizumiBarrierHit(thinMatch.teamB, impact, "A");
  }
  assert.equal(koizumiBarrierGeometry(thinMatch.teamB).remainingHits, 2);
  assert.equal(castStarringInferno(yukiB, { targetX: 100, targetY: 720 }, { cost: 56 }), true);
  assert.equal(castStarringInferno(yukiB, { targetX: 100, targetY: 720 }, { cost: 56 }), true);
  const startHpB = enemyMainB.hp;
  assert.equal(castStarringInferno(yukiB, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
  advanceTicks(thinMatch, 130);
  assert.equal(koizumiBarrierGeometry(thinMatch.teamB).remainingHits, 0, "剩余 2 层屏障应被前 2 跳击破");
  assert.ok(Math.abs((startHpB - enemyMainB.hp) - enemyMainB.maxHp * 0.045 * 4) < 1e-4, "破盾后应穿透结算剩余 4 跳伤害");
}

function testLaserPurgeSafetyAndHardCcInterrupt() {
  const match = createWizardSubMatch(205, {
    loadoutA: { main: "asakura", sub1: "wizard_yuki", sub2: "kyon" },
  });
  const yuki = match.teamA.ships.sub1;
  setScenarioField(yuki, "x", 500);
  setScenarioField(yuki, "y", 500);
  setScenarioField(match.teamA.ships.main, "x", 500);
  setScenarioField(match.teamA.ships.main, "y", 500);
  assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 500 }, { cost: 56 }), true);
  assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 500 }, { cost: 56 }), true);
  assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 500 }, { cost: 56 }), true);

  // 友方朝仓视野波在 charge 期扫过有希：不得打断。
  activateVisionWaveSkill(match.teamA, { duration: 4, interval: 1 });
  advanceTicks(match, 5);
  assert.ok(getInfernoChannel(yuki), "友方视野波在蓄力期不得打断有希激光");
  assert.equal(yuki.clearNegativeEffects(), false, "自身独占引导不得被视为负面效果");

  // 推进至 fire 期再验证友方视野波同样不打断。
  advanceTicks(match, 35);
  assert.equal(getInfernoChannel(yuki)?.phase, "fire");
  assert.equal(yuki.clearNegativeEffects(), false);
  assert.ok(getInfernoChannel(yuki), "友方视野波在照射期不得打断有希激光");

  // 敌方硬控眩晕：当帧立即中断。
  yuki.stunUntil(match.elapsed + 1.0);
  advanceInfernoChannels(match, FIXED_DT);
  assert.equal(getInfernoChannel(yuki), null, "硬控眩晕必须立即打断有希激光");

  // 击退同样立即中断。
  assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 500 }, { cost: 56 }), true);
  assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 500 }, { cost: 56 }), true);
  assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 500 }, { cost: 56 }), true);
  setScenarioField(yuki, "forcedKnockback", { vx: 50, vy: 0, remaining: 0.2 });
  advanceInfernoChannels(match, FIXED_DT);
  assert.equal(getInfernoChannel(yuki), null, "强制击退必须立即打断有希激光");
}

function testHijackExemptionsAndResonance() {
  const match = createWizardSubMatch(206);
  const yuki = match.teamA.ships.sub1;
  const enemyMain = match.teamB.ships.main;
  const zone5 = match.zoneById(5);
  setScenarioField(yuki, "x", 600);
  setScenarioField(yuki, "y", 720);
  setScenarioField(enemyMain, "x", 760);
  setScenarioField(enemyMain, "y", 720);
  setScenarioField(match.teamB.ships.sub1, "x", 200);
  setScenarioField(match.teamB.ships.sub1, "y", 200);

  const enemyScout = new Scout(match.teamB, 720, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
  match.teamB.addScout(enemyScout);

  assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
  assert.equal(enemyScout.team, match.teamA, "第 1 拍应劫持 260 圈内的敌方侦察机");
  assert.equal(isHijackedDrone(enemyScout), true);

  // 豁免敌方常规选敌。
  match.teamB.computeVisibility(match.teamA);
  const fireTargets = match.teamB.fireCandidates(enemyMain, match.teamA);
  assert.equal(fireTargets.some((item) => item.target === enemyScout), false, "敌方常规舰炮不应锁定木马机");

  // 豁免敌方流弹命中。
  const bullet = new Projectile({
    team: match.teamB,
    source: enemyMain,
    x: enemyScout.x,
    y: enemyScout.y,
    targetX: enemyScout.x,
    targetY: enemyScout.y,
    damage: 100,
  });
  bullet.resolveImpact(match);
  assert.equal(enemyScout.alive, true, "敌方流弹不应命中木马机");

  // 豁免侦察机互撞。
  const rivalScout = new Scout(match.teamB, enemyScout.x, enemyScout.y, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
  match.teamB.addScout(rivalScout);
  match.resolveScoutClashes();
  assert.equal(enemyScout.alive, true, "木马机应豁免侦察机互撞");
  assert.equal(rivalScout.alive, true);

  // 补齐同战区第 3 架无人机（已有木马机 + rivalScout + 己方 1 架）触发共振。
  const ownScout = new Scout(match.teamA, 740, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
  match.teamA.addScout(ownScout);
  setScenarioField(enemyMain, "x", 740);
  setScenarioField(enemyMain, "y", 720);
  maintainHijackedDrones(match);

  assert.equal(enemyMain.isControlLocked(), true, "同战区 >= 3 架无人机且含木马机距敌 <= 220 应触发过载失速禁控");
  assert.equal(enemyScout.team, match.teamB, "共振引爆后木马机应归还原队");
  assert.equal(isHijackImmune(enemyScout), true, "归还后的无人机应永久免疫再次劫持");

  // 第 2 拍脉冲无法再次劫持同一架飞机。
  setScenarioField(enemyScout, "x", 700);
  setScenarioField(enemyScout, "y", 720);
  assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
  assert.equal(enemyScout.team, match.teamB, "带有 hijackImmune 的飞机不得被再次劫持");
}

function testHijackReturnAndDispel() {
  const match = createWizardSubMatch(207, {
    loadoutB: { main: "asakura", sub1: "kyon", sub2: "shamisen" },
  });
  const yuki = match.teamA.ships.sub1;
  const zone5 = match.zoneById(5);
  setScenarioField(yuki, "x", 700);
  setScenarioField(yuki, "y", 700);
  setScenarioField(match.teamB.ships.main, "x", 740);
  setScenarioField(match.teamB.ships.main, "y", 700);

  // 飞出 520 射程归还。
  const farScout = new Scout(match.teamB, 760, 700, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
  match.teamB.addScout(farScout);
  assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 700 }, { cost: 56 }), true);
  assert.equal(farScout.team, match.teamA);
  farScout.displaceTo(yuki.x + 600, yuki.y);
  maintainHijackedDrones(match);
  assert.equal(farScout.team, match.teamB, "飞出施法者射程外应自动归还");

  // 敌方朝仓视野波扫中提前归还。
  const waveScout = new Scout(match.teamB, 760, 700, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
  match.teamB.addScout(waveScout);
  assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 700 }, { cost: 56 }), true);
  assert.equal(waveScout.team, match.teamA);
  activateVisionWaveSkill(match.teamB, { duration: 4, interval: 1 });
  updateVisionWaveSkill(match.teamB);
  match.update(FIXED_DT);
  assert.equal(waveScout.team, match.teamB, "敌方朝仓视野波扫过应立即驱散劫持归还");
}

function testNetworkPatchRoundTrip() {
  const match = createWizardSubMatch(208);
  const yuki = match.teamA.ships.sub1;
  const enemyMain = match.teamB.ships.main;
  const zone5 = match.zoneById(5);
  setScenarioField(yuki, "x", 600);
  setScenarioField(yuki, "y", 720);
  setScenarioField(yuki, "energy", 170);
  setScenarioField(enemyMain, "x", 760);
  setScenarioField(enemyMain, "y", 720);
  enemyMain.setThrottle(0);
  enemyMain.setFlightSpeed(0);
  enemyMain.clearRoute();

  let sawLightning = false;
  let sawHijackPulse = false;
  let sawResonance = false;
  let sawCharge = false;
  let sawBeam = false;

  let previous = quantizeNetworkState(match.serializeState());
  for (let tick = 0; tick < 360; tick += 1) {
    if (tick === 20) {
      setScenarioField(yuki, "x", 600);
      setScenarioField(yuki, "y", 720);
      setScenarioField(enemyMain, "x", 760);
      setScenarioField(enemyMain, "y", 720);
      // 在第 20 tick 当帧生成 2 架敌机与 1 架己机，确保第 1 拍劫持后同帧触发共振冲击。
      const liveE1 = new Scout(match.teamB, 720, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
      const liveE2 = new Scout(match.teamB, 750, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
      const liveOwn1 = new Scout(match.teamA, 740, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
      match.teamB.addScout(liveE1);
      match.teamB.addScout(liveE2);
      match.teamA.addScout(liveOwn1);
      match.teamA.startCooldown("sub1", 0);
      setScenarioField(yuki, "energy", 170);
      assert.equal(match.teamA.castSubSkill("sub1", { targetX: 900, targetY: 720 }), true);
    } else if (tick === 40) {
      match.teamA.startCooldown("sub1", 0);
      setScenarioField(yuki, "energy", 170);
      assert.equal(match.teamA.castSubSkill("sub1", { targetX: 900, targetY: 720 }), true);
    } else if (tick === 60) {
      match.teamA.startCooldown("sub1", 0);
      setScenarioField(yuki, "energy", 170);
      assert.equal(match.teamA.castSubSkill("sub1", { targetX: 900, targetY: 720 }), true);
    }
    match.update(FIXED_DT);
    const rawState = match.serializeState();
    const effects = rawState.teams.A.wizardInfernoEffects || [];
    for (const fx of effects) {
      if (fx.kind === "lightning") sawLightning = true;
      if (fx.kind === "hijack_pulse") sawHijackPulse = true;
      if (fx.kind === "resonance_shock") sawResonance = true;
      if (fx.kind === "laser_charge") sawCharge = true;
      if (fx.kind === "laser_beam") sawBeam = true;
    }
    const current = quantizeNetworkState(rawState);
    const patch = createStatePatch(previous, current);
    const restored = applyStatePatch(previous, patch);
    assert.deepEqual(restored, current, `tick=${tick} 差量往返必须完全一致`);
    previous = current;
  }
  assert.equal(sawLightning, true, "差量往返应覆盖闪电特效");
  assert.equal(sawHijackPulse, true, "差量往返应覆盖劫持脉冲特效");
  assert.equal(sawResonance, true, "差量往返应覆盖共振冲击特效");
  assert.equal(sawCharge, true, "差量往返应覆盖激光蓄力态");
  assert.equal(sawBeam, true, "差量往返应覆盖激光照射态");

  // 只读纯度：重复调用 serializeState() 不得修改权威状态。
  const puritySnap = JSON.stringify(match.serializeState());
  for (let i = 0; i < 3; i += 1) {
    assert.equal(JSON.stringify(match.serializeState()), puritySnap, "重复序列化不得修改内部状态");
  }

  // 旧阵容零新增字段。
  const legacy = new MatchSimulation({
    mode: "pvp",
    seed: 209,
    teamLoadouts: {
      A: { main: "haruhi", sub1: "koizumi", sub2: "kyon" },
      B: { main: "haruhi", sub1: "yuki", sub2: "shamisen" },
    },
  });
  const legacyState = legacy.serializeState();
  assert.equal("wizardYuki" in legacyState.teams.A.ships.main, false);
  assert.equal("hijackedDroneIds" in legacyState.teams.A, false);
  assert.equal("wizardInfernoEffects" in legacyState.teams.A, false);
}

function testLaserHeadingLockAndPositionHold() {
  const match = createWizardSubMatch(210);
  const yuki = match.teamA.ships.sub1;
  setScenarioField(match.teamA.ships.main, "x", 200);
  setScenarioField(match.teamA.ships.main, "y", 200);
  setScenarioField(match.teamA.ships.sub2, "x", 200);
  setScenarioField(match.teamA.ships.sub2, "y", 280);
  setScenarioField(yuki, "x", 400);
  setScenarioField(yuki, "y", 720);
  setScenarioField(yuki, "angle", Math.PI);
  setScenarioField(yuki, "speed", 45);
  yuki.setThrottle(1);
  // 预先指向别处的航线。
  yuki.navigateTo({ x: 100, y: 200 });
  const startX = yuki.x;
  const startY = yuki.y;

  // 推到第 3 拍向正东 (+x, angle=0) 施放超粗激光。
  assert.equal(castStarringInferno(yuki, { targetX: 100, targetY: 720 }, { cost: 56 }), true);
  assert.equal(castStarringInferno(yuki, { targetX: 100, targetY: 720 }, { cost: 56 }), true);
  assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
  assert.ok(Math.abs(yuki.angle - 0) < 1e-6, "施放第 3 拍应立即将朝向锁定为施法方向");

  for (let tick = 0; tick < 25; tick += 1) {
    match.update(FIXED_DT);
    assert.ok(Math.abs(yuki.angle - 0) < 1e-6, `tick=${tick} 引导期朝向必须锁定为施法方向`);
    assert.ok(Math.abs(yuki.x - startX) < 1e-6 && Math.abs(yuki.y - startY) < 1e-6, `tick=${tick} 引导期船体不应位移`);
  }

  // 蓄力期船体被微推后，蓄力线终点应随当前坐标刷新。
  const chBefore = getInfernoChannel(yuki);
  assert.equal(chBefore?.phase, "charge");
  yuki.displaceTo(startX + 12, startY - 8);
  advanceInfernoChannels(match, FIXED_DT);
  const chAfter = getInfernoChannel(yuki);
  assert.ok(Math.abs(chAfter.beamEndX - (startX + 12 + chAfter.dirX * 820)) < 1e-6 || chAfter.beamEndX > startX + 12);
  assert.ok(Math.abs((chAfter.beamEndY - (startY - 8)) - 0) < 1e-6, "蓄力线终点 Y 应随船体偏移同步刷新");
}

function testLaserMultiTargetDecayAndAircraftClear() {
  // 2 舰命中：每跳 3.8%，6 跳 22.8%。
  {
    const match = createWizardSubMatch(211);
    const yuki = match.teamA.ships.sub1;
    const e1 = match.teamB.ships.main;
    const e2 = match.teamB.ships.sub1;
    const e3 = match.teamB.ships.sub2;
    setScenarioField(yuki, "x", 300);
    setScenarioField(yuki, "y", 720);
    for (const [ship, x] of [[e1, 600], [e2, 700]]) {
      setScenarioField(ship, "x", x);
      setScenarioField(ship, "y", 720);
      ship.setThrottle(0);
      ship.setFlightSpeed(0);
      ship.clearRoute();
      setScenarioField(ship, "hp", ship.maxHp);
    }
    setScenarioField(e3, "x", 200);
    setScenarioField(e3, "y", 200);
    const hp1 = e1.hp;
    const hp2 = e2.hp;
    assert.equal(castStarringInferno(yuki, { targetX: 100, targetY: 720 }, { cost: 56 }), true);
    assert.equal(castStarringInferno(yuki, { targetX: 100, targetY: 720 }, { cost: 56 }), true);
    assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
    advanceTicks(match, 130);
    assert.ok(Math.abs((hp1 - e1.hp) - e1.maxHp * 0.038 * 6) < 1e-4, "2 舰命中每跳应为 3.8%");
    assert.ok(Math.abs((hp2 - e2.hp) - e2.maxHp * 0.038 * 6) < 1e-4, "2 舰命中每跳应为 3.8%");
  }

  // 3 舰命中：每跳 3.2%，6 跳 19.2%；且残血第一艘阵亡时同跳后续仍按 3 舰档位结算。
  {
    const match = createWizardSubMatch(212);
    const yuki = match.teamA.ships.sub1;
    const [e1, e2, e3] = [match.teamB.ships.main, match.teamB.ships.sub1, match.teamB.ships.sub2];
    setScenarioField(yuki, "x", 300);
    setScenarioField(yuki, "y", 720);
    for (const [ship, x] of [[e1, 550], [e2, 650], [e3, 750]]) {
      setScenarioField(ship, "x", x);
      setScenarioField(ship, "y", 720);
      ship.setThrottle(0);
      ship.setFlightSpeed(0);
      ship.clearRoute();
      setScenarioField(ship, "hp", ship.maxHp);
    }
    const [hp1, hp2, hp3] = [e1.hp, e2.hp, e3.hp];
    assert.equal(castStarringInferno(yuki, { targetX: 100, targetY: 720 }, { cost: 56 }), true);
    assert.equal(castStarringInferno(yuki, { targetX: 100, targetY: 720 }, { cost: 56 }), true);
    assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
    advanceTicks(match, 130);
    assert.ok(Math.abs((hp1 - e1.hp) - e1.maxHp * 0.032 * 6) < 1e-4, "3 舰命中每跳应为 3.2%");
    assert.ok(Math.abs((hp2 - e2.hp) - e2.maxHp * 0.032 * 6) < 1e-4, "3 舰命中每跳应为 3.2%");
    assert.ok(Math.abs((hp3 - e3.hp) - e3.maxHp * 0.032 * 6) < 1e-4, "3 舰命中每跳应为 3.2%");
  }

  // 残血第一艘阵亡 + 全场航空无差别净空 + 不误伤友军舰船。
  {
    const match = createWizardSubMatch(213);
    const yuki = match.teamA.ships.sub1;
    const ally = match.teamA.ships.main;
    const [e1, e2, e3] = [match.teamB.ships.main, match.teamB.ships.sub1, match.teamB.ships.sub2];
    const zone5 = match.zoneById(5);
    setScenarioField(yuki, "x", 300);
    setScenarioField(yuki, "y", 720);
    setScenarioField(ally, "x", 480);
    setScenarioField(ally, "y", 720);
    ally.setThrottle(0);
    ally.setFlightSpeed(0);
    ally.clearRoute();
    const allyHpBefore = ally.hp;

    for (const [ship, x] of [[e1, 560], [e2, 660], [e3, 760]]) {
      setScenarioField(ship, "x", x);
      setScenarioField(ship, "y", 720);
      ship.setThrottle(0);
      ship.setFlightSpeed(0);
      ship.clearRoute();
      setScenarioField(ship, "hp", ship.maxHp);
    }
    // 将第一艘压到 1 HP，首跳必死。
    setScenarioField(e1, "hp", 1);
    const hp2Before = e2.hp;
    const hp3Before = e3.hp;

    // 场上放置己方无人机、敌方无人机、木马机。
    const ownScout = new Scout(match.teamA, 500, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
    const enemyScout = new Scout(match.teamB, 520, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
    const trojanScout = new Scout(match.teamB, 420, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
    match.teamA.addScout(ownScout);
    match.teamB.addScout(enemyScout);
    match.teamB.addScout(trojanScout);

    // 第 1 拍劫持 trojanScout（移远避开 e1），再推到第 3 拍照射。
    assert.equal(castStarringInferno(yuki, { targetX: 100, targetY: 720 }, { cost: 56 }), true);
    assert.equal(isHijackedDrone(trojanScout), true);
    trojanScout.displaceTo(540, 720);
    assert.equal(castStarringInferno(yuki, { targetX: 100, targetY: 720 }, { cost: 56 }), true);
    assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
    // 推进至首跳结算完成（约 1.15s）。
    advanceTicks(match, 38);
    assert.equal(e1.alive, false, "残血第一艘敌舰应在首跳阵亡");
    assert.ok(Math.abs((hp2Before - e2.hp) - e2.maxHp * 0.032) < 1e-4, "同跳第一艘阵亡后第二艘仍按 3 舰 3.2% 档位结算");
    assert.ok(Math.abs((hp3Before - e3.hp) - e3.maxHp * 0.032) < 1e-4, "同跳第一艘阵亡后第三艘仍按 3 舰 3.2% 档位结算");
    assert.equal(ownScout.alive, false, "超粗激光应无差别摧毁己方无人机");
    assert.equal(enemyScout.alive, false, "超粗激光应无差别摧毁敌方无人机");
    assert.equal(trojanScout.alive, false, "超粗激光应无差别摧毁木马机");
    assert.equal(ally.hp, allyHpBefore, "超粗激光绝不得误伤友军舰船");
  }
}

function testHijackBurstPatrolAndNanoNavigation() {
  const match = createWizardSubMatch(214, {
    loadoutB: { main: "wizard_yuki", sub1: "kyon", sub2: "shamisen" },
  });
  const yuki = match.teamA.ships.sub1;
  const enemyMain = match.teamB.ships.main;
  const zone1 = match.zoneById(1);
  setScenarioField(yuki, "x", 600);
  setScenarioField(yuki, "y", 720);
  setScenarioField(enemyMain, "x", 740);
  setScenarioField(enemyMain, "y", 720);

  // 1. burst/orbit 侦察机与 patrol 侦察机导航测试（保持同战区无人机 < 3，避免提前触发共振归还）。
  const burstScout = new Scout(match.teamB, 700, 720, {
    pattern: "burst",
    anchor: { x: 740, y: 720 },
    anchorRadius: 22,
    speed: 112,
    life: 20,
  });
  const patrolScout = new Scout(match.teamB, 680, 720, {
    pattern: "zone",
    zone: zone1,
    speed: 62,
    life: 28,
  });
  match.teamB.addScout(burstScout);
  match.teamB.addScout(patrolScout);
  patrolScout.assignMission(zone1, { mission: "search", patrolCenter: { x: 160, y: 220 }, patrolRadius: 60 });
  const originalCommand = patrolScout.command;
  const originalTimer = patrolScout.patrolTimer;

  assert.equal(castStarringInferno(yuki, { targetX: 1000, targetY: 720 }, { cost: 56 }), true);
  for (const drone of [burstScout, patrolScout]) {
    assert.equal(drone.team, match.teamA, "应成功劫持敌方 burst/patrol 无人机");
    assert.equal(isHijackedDrone(drone), true);
    assert.equal(drone.pattern, "zone", "劫持后应脱离 burst/orbit");
    assert.equal(drone.speed, 88, "劫持后航速应为 88");
  }

  // 维护时在 240 内追击可见敌舰，保持 88 航速。
  match.teamA.computeVisibility(match.teamB);
  maintainHijackedDrones(match);
  assert.equal(patrolScout.speed, 88);
  assert.equal(burstScout.speed, 88);
  assert.equal(patrolScout.command.x, enemyMain.x, "240 内有可见敌舰时木马机应追击该敌舰");
  assert.equal(patrolScout.command.y, enemyMain.y);

  advanceTicks(match, 152);
  assert.equal(burstScout.team, match.teamB);
  assert.equal(burstScout.pattern, "burst", "归还后恢复原环绕任务");
  assert.equal(burstScout.zone, null);
  assert.equal(burstScout.speed, 112);
  assert.equal(patrolScout.team, match.teamB);
  assert.equal(patrolScout.zone.id, 1);
  assert.equal(patrolScout.mission, "search");
  assert.deepEqual(patrolScout.patrolCenter, { x: 160, y: 220 });
  assert.equal(patrolScout.patrolRadius, 60);
  assert.deepEqual(patrolScout.command, originalCommand);
  assert.equal(patrolScout.patrolTimer, originalTimer);
  assert.ok(patrolScout.life < 24, "归还不能回滚寿命");

  // 2. 单独验证劫持敌方外星长门产出的纳米僚机时，不被纳米逻辑改速（即使在敌舰 156 扑击圈内）。
  const nanoMatch = createWizardSubMatch(2141, {
    loadoutB: { main: "wizard_yuki", sub1: "kyon", sub2: "shamisen" },
  });
  const nanoYuki = nanoMatch.teamA.ships.sub1;
  const nanoEnemyMain = nanoMatch.teamB.ships.main;
  setScenarioField(nanoYuki, "x", 600);
  setScenarioField(nanoYuki, "y", 720);
  setScenarioField(nanoEnemyMain, "x", 740);
  setScenarioField(nanoEnemyMain, "y", 720);
  setScenarioField(nanoEnemyMain, "energy", nanoEnemyMain.maxEnergy);
  assert.equal(nanoMatch.teamB.launchScout(5, { fromShipKey: "main" }), true);
  const nano = nanoMatch.teamB.scouts.find((s) => isNanoScout(s));
  assert.ok(nano, "应成功生成敌方纳米僚机");
  nano.displaceTo(660, 720);
  assert.equal(castStarringInferno(nanoYuki, { targetX: 1000, targetY: 720 }, { cost: 56 }), true);
  assert.equal(isHijackedDrone(nano), true);
  assert.equal(nano.speed, 88);
  advanceNanoWingmen(nanoMatch, isHijackedDrone);
  assert.equal(nano.speed, 88, "处于木马劫持态的纳米僚机不应被纳米逻辑改为 98 航速");
}

function testHijackExpiryHaruhiAndTsuruya() {
  // 1. 满 5.0s 到期归还。
  {
    const match = createWizardSubMatch(215);
    const yuki = match.teamA.ships.sub1;
    const zone5 = match.zoneById(5);
    setScenarioField(yuki, "x", 600);
    setScenarioField(yuki, "y", 720);
    const scout = new Scout(match.teamB, 720, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
    match.teamB.addScout(scout);
    assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
    assert.equal(scout.team, match.teamA);
    advanceTicks(match, 152);
    assert.equal(scout.team, match.teamB, "木马机满 5.0s 到期应自动归还原队");
    assert.equal(isHijackImmune(scout), true);
  }

  // 2. 被敌方春日勇者之力摧毁。
  {
    const match = createWizardSubMatch(216, {
      loadoutB: { main: "kyon", sub1: "haruhi", sub2: "shamisen" },
    });
    const yuki = match.teamA.ships.sub1;
    const enemyHaruhi = match.teamB.ships.sub1;
    const zone5 = match.zoneById(5);
    setScenarioField(yuki, "x", 600);
    setScenarioField(yuki, "y", 720);
    setScenarioField(enemyHaruhi, "x", 720);
    setScenarioField(enemyHaruhi, "y", 720);
    setScenarioField(enemyHaruhi, "energy", enemyHaruhi.maxEnergy);
    const scout = new Scout(match.teamB, 720, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
    match.teamB.addScout(scout);
    assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
    assert.equal(scout.team, match.teamA);
    assert.equal(match.teamB.castSubSkill("sub1"), true);
    advanceTicks(match, 45);
    assert.equal(scout.alive, false, "敌方春日勇者之力应能摧毁木马机");
  }

  // 3. 被鹤屋钞能力永久收买覆盖临时劫持。
  {
    const match = createWizardSubMatch(217, {
      loadoutB: { main: "haruhi", sub1: "tsuruya", sub2: "kyon" },
    });
    const yuki = match.teamA.ships.sub1;
    const zone5 = match.zoneById(5);
    setScenarioField(yuki, "x", 600);
    setScenarioField(yuki, "y", 720);
    const scout = new Scout(match.teamB, 720, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
    match.teamB.addScout(scout);
    assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
    assert.equal(scout.team, match.teamA);
    assert.equal(isHijackedDrone(scout), true);

    assert.equal(convertZoneSupport(match.teamB.ships.sub1, 5), true);
    assert.equal(scout.team, match.teamB, "鹤屋钞能力应永久收买木马机");
    assert.equal(isHijackedDrone(scout), false, "永久收买后应解除临时木马状态");
    assert.equal(isHijackImmune(scout), true, "永久收买后应免疫再次劫持");
    // 再推进 6 秒也不应归还或再变动。
    advanceTicks(match, 180);
    assert.equal(scout.team, match.teamB);
  }
}

function testOverloadShockCurveCleanseAndOrbImmunity() {
  // 1. 过载失速 1.0s 禁控 + 2.5s 线性航速恢复 + 净化后仍保留 10.0s 免疫 ICD。
  {
    const match = createWizardSubMatch(218, {
      loadoutB: { main: "asakura", sub1: "kyon", sub2: "shamisen" },
    });
    const yuki = match.teamA.ships.sub1;
    const enemyMain = match.teamB.ships.main;
    const zone5 = match.zoneById(5);
    setScenarioField(yuki, "x", 600);
    setScenarioField(yuki, "y", 720);
    setScenarioField(enemyMain, "x", 740);
    setScenarioField(enemyMain, "y", 720);
    const e1 = new Scout(match.teamB, 720, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
    const e2 = new Scout(match.teamB, 750, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
    const own1 = new Scout(match.teamA, 740, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
    match.teamB.addScout(e1);
    match.teamB.addScout(e2);
    match.teamA.addScout(own1);

    assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
    maintainHijackedDrones(match);
    const shock = getInfernoShock(enemyMain);
    assert.ok(shock, "应施加过载失速");
    assert.ok(Math.abs((shock.lockUntil - shock.hitAt) - 1.0) < 1e-6, "过载失速禁控应为 1.0s");
    assert.ok(Math.abs((shock.recoverUntil - shock.lockUntil) - 2.5) < 1e-6, "过载失速线性恢复应为 2.5s");
    assert.equal(enemyMain.isControlLocked(), true);

    // 推进 0.5s：仍在禁控期。
    advanceTicks(match, 15);
    assert.equal(enemyMain.isControlLocked(), true);
    assert.equal(hasInfernoShock(enemyMain), true);

    // 推进到禁控结束后的恢复期中点（约 t = 2.25s）：航速恢复系数约 0.5。
    advanceTicks(match, 52);
    assert.equal(enemyMain.isControlLocked(), false);
    const midSpeed = enemyMain.effectiveSpeed();
    const base = enemyMain.baseSpeed();
    assert.ok(midSpeed > 0 && midSpeed < base, `恢复期内航速应介于 0 与基础航速之间，实际=${midSpeed}/${base}`);

    // 友方朝仓视野波提前净化。
    activateVisionWaveSkill(match.teamB, { duration: 4, interval: 1 });
    updateVisionWaveSkill(match.teamB);
    match.update(FIXED_DT);
    assert.equal(hasInfernoShock(enemyMain), false, "友方视野波应提前净化过载失速");

    // 仍在 10.0s 免疫 ICD 内，再次触发共振不应施加过载失速。
    const e3 = new Scout(match.teamB, 720, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
    match.teamB.addScout(e3);
    assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
    maintainHijackedDrones(match);
    assert.equal(hasInfernoShock(enemyMain), false, "净化后 10.0s 免疫 ICD 内不应再次被施加过载失速");
  }

  // 2. 古泉光球免控免疫过载失速。
  {
    const match = createWizardSubMatch(219, {
      loadoutB: { main: "haruhi", sub1: "koizumi", sub2: "kyon" },
    });
    const yuki = match.teamA.ships.sub1;
    const koizumi = match.teamB.ships.sub1;
    const zone5 = match.zoneById(5);
    setScenarioField(yuki, "x", 600);
    setScenarioField(yuki, "y", 720);
    setScenarioField(koizumi, "x", 740);
    setScenarioField(koizumi, "y", 720);
    assert.equal(activateKoizumiOrb(koizumi, 8), true);
    assert.equal(koizumi.isControlImmune(), true);

    const e1 = new Scout(match.teamB, 720, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
    const e2 = new Scout(match.teamB, 750, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
    const own1 = new Scout(match.teamA, 740, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
    match.teamB.addScout(e1);
    match.teamB.addScout(e2);
    match.teamA.addScout(own1);

    assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
    maintainHijackedDrones(match);
    assert.equal(hasInfernoShock(koizumi), false, "古泉光球免控期间应免疫过载失速");
    assert.equal(koizumi.isControlLocked(), false);
  }
}

export function runWizardYukiInfernoSuite() {
  testNanoCapAfterTransfer();
  testReturningNanoCapAndWingmanMission();
  testScoutFallbackDuringChannel();
  testDegenerateAimRefund();
  testThreeBeatCycleAndLaserPulses();
  testBarrierTruncationAndBreakthrough();
  testLaserPurgeSafetyAndHardCcInterrupt();
  testHijackExemptionsAndResonance();
  testHijackReturnAndDispel();
  testLaserHeadingLockAndPositionHold();
  testLaserMultiTargetDecayAndAircraftClear();
  testHijackBurstPatrolAndNanoNavigation();
  testHijackExpiryHaruhiAndTsuruya();
  testOverloadShockCurveCleanseAndOrbImmunity();
  testNetworkPatchRoundTrip();
}
