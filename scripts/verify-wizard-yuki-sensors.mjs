// 外星魔法使·长门纳米僚机与占卜水晶球传感器行为及隐私边界验证。
import assert from "node:assert/strict";
import { ScenarioSimulation, sampleScenarioTime } from "./core-tests/scenario-simulation.mjs";
import { setScenarioField } from "./core-tests/ship-fixture.mjs";
import { WIZARD_YUKI_CONFIG } from "../shared/game/characters/wizard-yuki/config.js";
import { DivinationRuntime } from "../shared/game/characters/wizard-yuki/divination-runtime.js";
import { advanceNanoWingmen, isNanoScout } from "../shared/game/characters/wizard-yuki/nano-runtime.js";
import { updateDivinationPassive } from "../shared/game/characters/wizard-yuki/extension.js";
import { convertZoneSupport } from "../shared/game/characters/interactions/support-conversion.js";

const NANO = WIZARD_YUKI_CONFIG.flagship.nano;
const DIV = WIZARD_YUKI_CONFIG.flagship.divination;

function createWizardMatch(seed = 301, sub1 = "yuki") {
  return new ScenarioSimulation({
    mode: "pvp",
    seed,
    teamLoadouts: {
      A: { main: "wizard_yuki", sub1, sub2: "kyon" },
      B: { main: "haruhi", sub1: "tsuruya", sub2: "asakura" },
    },
  });
}

// 1. 主舰单次 2 架、分离副舰单次 1 架，且复刻原版长门 apm上万 不转化为纳米僚机。
{
  const match = createWizardMatch(301, "yuki");
  const team = match.teamA;
  assert.equal(team.split(1), true);
  setScenarioField(team.ships.main, "energy", team.ships.main.maxEnergy);
  setScenarioField(team.ships.sub1, "energy", team.ships.sub1.maxEnergy);

  assert.equal(team.launchScout(5, { fromShipKey: "main" }), true);
  assert.equal(team.scouts.length, 2, "外星长门主舰派侦察应生成 2 架纳米僚机");
  for (const scout of team.scouts) {
    assert.equal(isNanoScout(scout), true);
    assert.equal(scout.vision, NANO.vision);
    assert.equal(scout.life, NANO.lifeSeconds);
    assert.equal(scout.combatCapable, false);
    assert.equal(scout.radius, NANO.radius);
    assert.equal(scout.speed, NANO.cruiseSpeed);
  }

  team.startCooldown("scout", 0);
  assert.equal(team.launchScout(5, { fromShipKey: "sub1" }), true);
  assert.equal(team.scouts.length, 3, "已分离副舰派侦察应只生成 1 架纳米僚机");
  assert.equal(isNanoScout(team.scouts[2]), true);

  setScenarioField(team.ships.main, "energy", team.ships.main.maxEnergy);
  team.startCooldown("flagship", 0);
  assert.equal(team.castFlagshipSkill(), true, "主舰复刻原版长门 apm上万 应成功释放");
  const burstScouts = team.scouts.filter((scout) => scout.pattern === "burst");
  assert.equal(burstScouts.length, 16, "apm上万 应释放 16 架环绕侦察机");
  assert.ok(burstScouts.every((scout) => !isNanoScout(scout)), "环绕侦察机绝不能转化为纳米僚机");
}

// 2. 单队纳米僚机并存上限 6 架，超出按 FIFO 顺序退役最早存活僚机。
{
  const match = createWizardMatch(302, "haruhi");
  const team = match.teamA;
  const createdIds = [];
  for (let cast = 0; cast < 4; cast += 1) {
    setScenarioField(team.ships.main, "energy", team.ships.main.maxEnergy);
    team.startCooldown("scout", 0);
    assert.equal(team.launchScout(5, { fromShipKey: "main" }), true);
    for (const scout of team.scouts) {
      if (isNanoScout(scout) && !createdIds.includes(scout.id)) {
        createdIds.push(scout.id);
      }
    }
  }
  assert.equal(createdIds.length, 8);
  const aliveNano = team.scouts.filter((scout) => scout.alive && isNanoScout(scout));
  assert.equal(aliveNano.length, NANO.maxActivePerTeam, "队内存活纳米僚机应封顶为 6 架");
  assert.deepEqual(
    aliveNano.map((scout) => scout.id),
    createdIds.slice(2),
    "应按 FIFO 顺序退役最早创建的 2 架纳米僚机",
  );
  assert.deepEqual(team.serialize().nanoScoutIds, createdIds.slice(2));
}

// 3. 扑击自爆：16 技能伤害 + 3.0s 沉默 + 7.0s 抗性，净化沉默不清除抗性。
{
  const match = createWizardMatch(303, "haruhi");
  const teamA = match.teamA;
  const enemy = match.teamB.ships.main;
  match.teamB.split(1);
  match.teamB.split(2);
  enemy.displaceTo(700, 700);
  setScenarioField(teamA.ships.main, "energy", teamA.ships.main.maxEnergy);
  teamA.startCooldown("scout", 0);
  assert.equal(teamA.launchScout(5, { fromShipKey: "main" }), true);
  teamA.startCooldown("scout", 0);
  setScenarioField(teamA.ships.main, "energy", teamA.ships.main.maxEnergy);
  assert.equal(teamA.launchScout(5, { fromShipKey: "main" }), true);
  const [n1, n2, n3, n4] = teamA.scouts.filter((scout) => scout.alive && isNanoScout(scout));

  const hitDamage = NANO.contactDamage;
  // 第 1 架在 t=0s 撞击：16 技能伤害 + 3.0s 沉默（抗性至 t=7.0s）。
  n1.displaceTo(enemy.x, enemy.y);
  n2.displaceTo(100, 100);
  n3.displaceTo(100, 100);
  n4.displaceTo(100, 100);
  sampleScenarioTime(match, { elapsed: 0 });
  const hp0 = enemy.hp;
  advanceNanoWingmen(match);
  assert.equal(n1.alive, false);
  assert.ok(Math.abs(enemy.hp - (hp0 - hitDamage)) < 1e-6);
  assert.equal(enemy.effects.silencedUntil, 3.0);

  // 第 2 架在 t=1.0s 撞击：造成 16 技能伤害，但不续期沉默。
  sampleScenarioTime(match, { elapsed: 1.0 });
  n2.displaceTo(enemy.x, enemy.y);
  advanceNanoWingmen(match);
  assert.equal(n2.alive, false);
  assert.ok(Math.abs(enemy.hp - (hp0 - hitDamage * 2)) < 1e-6);
  assert.equal(enemy.effects.silencedUntil, 3.0, "抗性期内再次撞击不得延长沉默");

  // t=1.5s 友军净化沉默后，第 3 架在 t=4.0s（仍在 7.0s 抗性期内）撞击仍不沉默。
  sampleScenarioTime(match, { elapsed: 1.5 });
  assert.equal(enemy.clearNegativeEffects(), true);
  assert.equal(enemy.isSilenced(), false);
  sampleScenarioTime(match, { elapsed: 4.0 });
  n3.displaceTo(enemy.x, enemy.y);
  advanceNanoWingmen(match);
  assert.equal(n3.alive, false);
  assert.ok(Math.abs(enemy.hp - (hp0 - hitDamage * 3)) < 1e-6);
  assert.equal(enemy.isSilenced(), false, "净化沉默不得清除纳米沉默抗性窗口");

  // t=7.0s 抗性到期后第 4 架撞击应重新施加 3.0s 沉默。
  sampleScenarioTime(match, { elapsed: 7.0 });
  n4.displaceTo(enemy.x, enemy.y);
  advanceNanoWingmen(match);
  assert.equal(n4.alive, false);
  assert.ok(Math.abs(enemy.hp - (hp0 - hitDamage * 4)) < 1e-6);
  assert.equal(enemy.effects.silencedUntil, 10.0, "抗性到期后应重新施加 3.0s 沉默");
}

// 4. 敌方鹤屋钞能力永久策反纳米僚机后，自动以 98 航速反向扑击外星长门舰队并注射沉默。
{
  const match = createWizardMatch(304, "haruhi");
  const teamA = match.teamA;
  const teamB = match.teamB;
  const mainA = teamA.ships.main;
  teamA.split(1);
  teamA.split(2);
  mainA.displaceTo(720, 720);
  setScenarioField(mainA, "energy", mainA.maxEnergy);
  assert.equal(teamA.launchScout(5, { fromShipKey: "main" }), true);
  const [captured, spare] = teamA.scouts;
  captured.displaceTo(720 + 100, 720);
  spare.displaceTo(100, 100);
  assert.equal(convertZoneSupport(teamB.ships.sub1, 5), true, "敌方鹤屋应成功策反战区 5 内的纳米僚机");
  assert.equal(captured.team, teamB);
  assert.ok(teamB.serialize().nanoScoutIds.includes(captured.id), "策反方应按需投影纳米僚机 ID");

  sampleScenarioTime(match, { elapsed: 0.5 });
  advanceNanoWingmen(match);
  assert.equal(captured.speed, NANO.pounceSpeed, "被策反纳米僚机应以 98 航速反向扑击外星长门");
  assert.equal(captured.command.x, mainA.x);
  assert.equal(captured.command.y, mainA.y);

  const hpBefore = mainA.hp;
  captured.displaceTo(mainA.x, mainA.y);
  advanceNanoWingmen(match);
  assert.equal(captured.alive, false);
  assert.equal(mainA.hp, hpBefore - NANO.contactDamage);
  assert.equal(mainA.effects.silencedUntil, 0.5 + NANO.silenceSeconds);
}

// 5. 占卜水晶球：私有回波零泄漏、不提供真实视野、不读取敌舰 route.p2。
{
  const matchA = createWizardMatch(305, "haruhi");
  const matchB = createWizardMatch(305, "haruhi");

  for (const [m, p2] of [[matchA, { x: 1200, y: 1200 }], [matchB, { x: 200, y: 1200 }]]) {
    const main = m.teamA.ships.main;
    const enemy = m.teamB.ships.main;
    main.displaceTo(360, 360);
    enemy.displaceTo(360 + 350, 360);
    setScenarioField(enemy, "angle", 0);
    setScenarioField(enemy, "speed", 30);
    enemy.setBezierRoute(enemy.x + 200, enemy.y - 200, p2.x, p2.y, 3, false);
    sampleScenarioTime(m, { elapsed: 2.0, tick: 60 });
    m.teamA.computeVisibility(m.teamB);
    updateDivinationPassive(m.teamA, m.teamB, 2.0);
  }

  const passiveA = matchA.teamA.serializeRadarPassive();
  const passiveB = matchB.teamA.serializeRadarPassive();
  assert.equal(passiveA.mode, "divination");
  assert.equal(passiveA.maxRadius, DIV.maxRadius);
  assert.equal(passiveA.contacts.length, 1);
  assert.equal(passiveA.contacts[0].kind, "prophecy");
  assert.equal(passiveA.contacts[0].characterId, null);
  assert.equal(passiveA.contacts[0].predictedX, passiveB.contacts[0].predictedX, "修改未走完的 route.p2 不得影响 predictedX");
  assert.equal(passiveA.contacts[0].predictedY, passiveB.contacts[0].predictedY, "修改未走完的 route.p2 不得影响 predictedY");

  const publicState = matchA.serializeState();
  assert.equal(publicState.teams.A.visibleEnemyIds.includes(matchA.teamB.ships.main.id), false, "占卜水晶球不提供真实视野");
  assert.equal(Object.hasOwn(publicState.teams.A.radarSweep, "contacts"), false, "公开扫线绝不能包含私有回波");
  assert.equal(publicState.teams.A.radarSweep.mode, "divination");

  // 重复只读查询不推进角度、不清理状态。
  const snapshotBefore = JSON.stringify(publicState);
  const passiveBefore = JSON.stringify(passiveA);
  for (let i = 0; i < 3; i += 1) {
    assert.equal(JSON.stringify(matchA.serializeState()), snapshotBefore);
    assert.equal(JSON.stringify(matchA.teamA.serializeRadarPassive()), passiveBefore);
  }

  // 主舰阵亡后占卜停止并清空回波；存活副舰后续侦察退回普通侦察机。
  matchA.teamA.split(1);
  matchA.teamA.split(2);
  matchA.teamA.ships.main.takeDamage(99999, matchA.teamB.ships.main, matchA);
  updateDivinationPassive(matchA.teamA, matchA.teamB, 0.1);
  assert.equal(matchA.teamA.serializeRadarPassive(), null);
  assert.equal(matchA.serializeState().teams.A.radarSweep, null);
  matchA.teamA.startCooldown("scout", 0);
  setScenarioField(matchA.teamA.ships.sub1, "energy", matchA.teamA.ships.sub1.maxEnergy);
  assert.equal(matchA.teamA.launchScout(5, { fromShipKey: "sub1" }), true);
  const fallbackScout = matchA.teamA.scouts.at(-1);
  assert.equal(isNanoScout(fallbackScout), false, "主舰阵亡后副舰新派侦察机应退回普通侦察机");
  assert.equal(fallbackScout.vision, 95);
  // 雾中 <= 240 的不可见敌舰应生成 afterimage 回波并触发 nameRevealed。
  const closeMatch = createWizardMatch(306, "haruhi");
  const closeMain = closeMatch.teamA.ships.main;
  const closeEnemy = closeMatch.teamB.ships.main;
  closeMain.displaceTo(360, 360);
  closeEnemy.displaceTo(360 + 200, 360);
  sampleScenarioTime(closeMatch, { elapsed: 2.0, tick: 60 });
  closeMatch.teamA.computeVisibility(closeMatch.teamB);
  assert.equal(closeMatch.teamA.visibleEnemyIds.has(closeEnemy.id), false, "验证前提：敌舰应处于战争迷雾中");
  updateDivinationPassive(closeMatch.teamA, closeMatch.teamB, 2.0);
  const closePassive = closeMatch.teamA.serializeRadarPassive();
  assert.equal(closePassive.contacts.length, 1);
  assert.equal(closePassive.contacts[0].kind, "afterimage");
  assert.equal(closePassive.contacts[0].characterId, closeEnemy.characterId);
  assert.equal(closeEnemy.nameRevealed, true, "雾中 240 内被扫到的不可见敌舰应触发名称揭示");
}

// 6. DivinationRuntime 纯运行时只读性与边界。
{
  const runtime = new DivinationRuntime(0);
  const revealed = runtime.advance({
    source: { x: 400, y: 400 },
    targets: [
      { id: 1, x: 520, y: 400, angle: 0, speed: 30, alive: true, characterId: "kyon", visible: true },
      { id: 2, x: 580, y: 400, angle: 0, speed: 30, alive: true, characterId: "haruhi", visible: false },
      { id: 3, x: 960, y: 400, angle: 0, speed: 30, alive: true, characterId: "asakura", visible: false },
    ],
    now: 2.0,
    tick: 60,
    worldSize: 1440,
  }, 2.0);
  assert.deepEqual(revealed, [1, 2], "240 内真实可见敌舰与雾中 afterimage 敌舰均应触发名称识别");
  const snap = runtime.snapshot(10, 2.0);
  assert.deepEqual(snap.contacts.map((c) => c.targetId), [2], "超出 480 的敌舰不应进入占卜回波");
  assert.equal(snap.contacts[0].kind, "afterimage");
  assert.equal(snap.contacts[0].characterId, "haruhi");
  assert.equal(Object.hasOwn(runtime.sweep(10, 2.0), "contacts"), false);
  assert.deepEqual(runtime.snapshot(10, 2.0), snap);
}

console.log("外星魔法使·长门传感器校验通过：纳米僚机上限/抗性/策反与占卜水晶球私有通道均符合契约。");
