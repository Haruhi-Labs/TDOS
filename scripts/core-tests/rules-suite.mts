import { ScenarioSimulation, sampleScenarioTime } from "./scenario-simulation.mjs";
import { discardScenarioProjectiles } from "./projectile-fixture.mjs";
import { updateRadarPassive } from "../../shared/game/characters/yuki/radar-port.js";
import { setScenarioField, assignScenario } from './ship-fixture.mjs';
import { sampleVisibility } from "./visibility-fixture.mjs";
import { unlockSupport } from "../../shared/game/characters/haruhi/support.js";
import {
  AUTO_SCOUT_COOLDOWN_MULTIPLIER,
  CHARACTER_DEFS,
  MatchSimulation,
  ENERGY_GEAR_PROFILES,
  MANUAL_SCOUT_COOLDOWN,
  THROTTLE_GEAR_VALUES,
  TICK_DT,
  YUKI_RADAR_ROTATION_SECONDS,
  energyRateForThrottle,
  normalizeThrottleToGear,
  throttleForGear,
  throttleGearForValue,
} from "../../shared/game-core.js";
import { HARUHI_OTHERWORLDER_AURA_FORWARD_RADIUS_MULTIPLIER } from "../../shared/game/rules/contact-geometry.js";
import { BLADE_QUEEN_RANGE_MULTIPLIER } from "../../shared/game/characters/interactions/character-contacts.js";
import {
  HARUHI_ESPER_ORBIT_SPEED,
  HARUHI_OTHERWORLDER_DAMAGE_RATIO,
  HARUHI_OTHERWORLDER_KNOCKBACK_DURATION,
  HARUHI_SUPPORTS,
  haruhiOtherworlderReady,
} from "../../shared/game/characters/haruhi/flagship.js";
import { disruptKoizumiBarrier, KOIZUMI_BARRIER_DISABLE_SECONDS, KOIZUMI_BARRIER_MAX_HITS } from "../../shared/game/characters/koizumi/barrier.js";
import { sampleKoizumiOrbMotion, beginKoizumiOrbReturn, updateKoizumiImpactWaves } from "../../shared/game/characters/koizumi/orb.js";
import { serializeShipStatusEffects } from "../../shared/game/projection/status-effects.js";
import { DAMAGE_KIND } from "../../shared/game/rules/damage.js";
import { applyHaruhiHeroPowerShock, resetHaruhiHeroPowerShock } from "../../shared/game/characters/haruhi/hero-power.js";
import { applyMatchAction } from "../../shared/game/runtime/action-dispatcher.js";
import { matchActions } from "../../shared/protocol/match-actions.js";
import { assert, runSteps } from "./helpers.mjs";

function closeRangeCombatCheck() {
  const sim = new MatchSimulation({ mode: "pvp", worldSize: 1440 });

  const aMain = sim.teamA!.ships.main;
  const bMain = sim.teamB!.ships.main;

  setScenarioField(aMain, 'x', 650);
  setScenarioField(aMain, 'y', 720);
  aMain.followTarget({ ...aMain.command, x: aMain.x });
  aMain.followTarget({ ...aMain.command, y: aMain.y });
  aMain.clearRoute();
  setScenarioField(aMain, 'throttle', 0.25);

  setScenarioField(bMain, 'x', 770);
  setScenarioField(bMain, 'y', 720);
  bMain.followTarget({ ...bMain.command, x: bMain.x });
  bMain.followTarget({ ...bMain.command, y: bMain.y });
  bMain.clearRoute();
  setScenarioField(bMain, 'throttle', 0.25);

  for (const ship of [sim.teamA!.ships.sub1, sim.teamA!.ships.sub2]) {
    setScenarioField(ship, 'x', aMain.x - 16);
    setScenarioField(ship, 'y', aMain.y + (ship.key === "sub1" ? 12 : -12));
    ship.followTarget({ ...ship.command, x: ship.x });
    ship.followTarget({ ...ship.command, y: ship.y });
    ship.clearRoute();
    setScenarioField(ship, 'throttle', 0.25);
  }
  for (const ship of [sim.teamB!.ships.sub1, sim.teamB!.ships.sub2]) {
    setScenarioField(ship, 'x', bMain.x + 16);
    setScenarioField(ship, 'y', bMain.y + (ship.key === "sub1" ? 12 : -12));
    ship.followTarget({ ...ship.command, x: ship.x });
    ship.followTarget({ ...ship.command, y: ship.y });
    ship.clearRoute();
    setScenarioField(ship, 'throttle', 0.25);
  }

  runSteps(sim, 10);

  assert(sim.teamA!.visibleEnemyIds.size > 0, "近距离场景下，A队未建立敌方可见集");
  assert(sim.teamB!.visibleEnemyIds.size > 0, "近距离场景下，B队未建立敌方可见集");
  assert(sim.teamA!.hullRatio() < 0.995 || sim.teamB!.hullRatio() < 0.995, "近距离场景下未出现有效伤害");
}

function speedAndEnergyRuleCheck() {
  const sim = new MatchSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: {
        main: "haruhi",
        sub1: "yuki",
        sub2: "future1096",
      },
      B: {
        main: "kyon",
        sub1: "tsuruya",
        sub2: "koizumi",
      },
    },
  });
  const teamA = sim.teamA;

  assert(Math.round(teamA!.ships.main.effectiveSpeed()) === 31, "未分离时主舰队航速未按最慢成员计算");
  const combinedEnergy = teamA!.ships.main.energy + teamA!.ships.sub1.energy + teamA!.ships.sub2.energy;
  assert(Math.round(teamA!.availableEnergyForShip(teamA!.ships.main)) === Math.round(combinedEnergy), "未分离时舰队能量未按全队加总");

  teamA!.split(1);
  assert(Math.round(teamA!.ships.main.effectiveSpeed()) === 33, "一级分离后主舰队航速未改为主舰队内最慢者");
  assert(Math.round(teamA!.ships.sub1.effectiveSpeed()) === 31, "一级分离后独立副舰航速异常");
  assert(Math.round(teamA!.availableEnergyForShip(teamA!.ships.sub1)) === Math.round(teamA!.ships.sub1.energy), "分离后副舰能量未独立计算");

  teamA!.split(2);
  assert(Math.round(teamA!.ships.sub2.effectiveSpeed()) === 37, "二级分离后1096独立航速异常");
}

function throttleGearCheck() {
  assert(
    JSON.stringify(THROTTLE_GEAR_VALUES) === JSON.stringify([0, 0.4, 0.7, 1, 1.4]),
    "统一推进档位映射发生漂移",
  );
  assert(throttleForGear(0) === 0 && throttleForGear(4) === 1.4, "档位转推进值异常");
  assert(throttleGearForValue(0.68) === 2, "推进值未归入最近档位");
  assert(normalizeThrottleToGear(1.22) === 1.4, "连续推进值未归一到合法档位");
  assert(normalizeThrottleToGear(undefined, 0) === 0, "无效输入未保留当前P档");
  assert(ENERGY_GEAR_PROFILES.length === THROTTLE_GEAR_VALUES.length, "能量曲线与推进档位数量不一致");

  for (const character of Object.values(CHARACTER_DEFS)) {
    const rates = THROTTLE_GEAR_VALUES.map((throttle) => (
      energyRateForThrottle(character.stats.energyRegen, character.stats.moveDrain, throttle)
    ));
    for (let gear = 1; gear < rates.length; gear += 1) {
      assert(rates[gear - 1] > rates[gear], `${character.name}的能量净变化未随档位严格下降`);
    }
    assert(rates[3] > 0, `${character.name}在前进3档无法小幅回能`);
    assert(rates[4] < 0, `${character.name}在前进4档没有持续耗能`);
    assert(rates[0] >= 13 && rates[0] <= 19, `${character.name}的P档回能超出合理范围`);
  }

  const sim = new MatchSimulation({ mode: "pvp", worldSize: 1440 });
  const main = sim.teamA!.ships.main;
  const parked = sim.applyActionForSeat("A", { type: "set_throttle", shipKey: "main", throttle: 0 });
  assert(parked && main.throttle === 0, "P档动作未被权威模拟接受");

  // @ts-expect-error 档位不能传入非数值内容。
  const invalid = sim.applyActionForSeat("A", { type: "set_throttle", shipKey: "main", throttle: "无效" });
  assert(!invalid && main.throttle === 0, "非法推进动作未被拒绝或破坏了当前档位");

  const routed = sim.applyActionForSeat("A", {
    type: "set_route",
    shipKey: "main",
    endX: main.x + 400,
    endY: main.y,
    throttle: 0,
  });
  assert(routed && main.route && main.throttle === 0, "P档下未能保留待执行航线");
  const startX = main.x;
  const startRouteProgress = main.route!.t;
  runSteps(sim, 0.5);
  assert(Math.abs(main.x - startX) < 0.01, "P档舰船仍在移动");
  assert(Math.abs(main.route!.t - startRouteProgress) < 1e-9, "P档仍在暗中推进航线进度");

  const forward = sim.applyActionForSeat("A", { type: "set_throttle", shipKey: "main", throttle: 1.22 });
  assert(forward && main.throttle === 1.4, "前进档未在服务端归一为合法档位");
  runSteps(sim, 0.5);
  assert(main.x > startX, "从P档切入前进档后未沿原航线恢复航行");

  setScenarioField(main, 'energy', 50);
  setScenarioField(main, 'throttle', throttleForGear(0));
  sim.teamA!.updateEnergy(1);
  const parkedEnergy = main.energy;
  assert(
    Math.abs(parkedEnergy - 50 - energyRateForThrottle(main.baseEnergyRegen(), main.moveEnergyDrain(), 0)) < 1e-6,
    "权威模拟未按P档曲线回能",
  );
  setScenarioField(main, 'energy', 50);
  setScenarioField(main, 'throttle', throttleForGear(4));
  sim.teamA!.updateEnergy(1);
  assert(main.energy < 50, "权威模拟中的前进4档未实际消耗能量");
}

function boundaryRouteThrottleCheck() {
  const sim = new MatchSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: { main: "haruhi", sub1: "shamisen", sub2: "yuki" },
    },
  });
  sim.setCombatEnabled("A", false);
  sim.setCombatEnabled("B", false);
  sim.teamA!.configureFormation(1);

  const ship = sim.teamA!.ships.sub1;
  setScenarioField(ship, 'x', 386.8224975466728);
  setScenarioField(ship, 'y', 81.78382992744446);
  setScenarioField(ship, 'angle', -1.8277443451855133);
  setScenarioField(ship, 'speed', 39.80041355709545);
  ship.setBezierRoute(
    792.2996597643942,
    472.72552649490535,
    48,
    366.6995639011146,
    throttleForGear(2),
    false,
  );
  runSteps(sim, 3.1);

  assert(ship.route?.p1.y! < 8, "边界换挡回归场景未生成地图外控制点");
  assert(
    sim.teamA!.availableEnergyForShip(ship) >= ship.maxEnergy * 0.99,
    "边界换挡回归场景没有保持满能量",
  );
  const startX = ship.x;
  const startY = ship.y;
  const shifted = sim.applyActionForSeat("A", {
    type: "set_throttle",
    shipKey: "sub1",
    throttle: throttleForGear(3),
  });
  assert(shifted && ship.throttle === throttleForGear(3), "三味线分舰切入前进3档失败");
  runSteps(sim, 0.5);
  assert(
    Math.hypot(ship.x - startX, ship.y - startY) >= 8,
    "地图外航线前视点令满能量三味线换挡后视觉停转",
  );
}

function removedBrakeCheck() {
  const sim = new MatchSimulation({ mode: "pvp", worldSize: 1440 });
  const ship = sim.teamA!.ships.main;
  setScenarioField(ship, 'speed', ship.effectiveSpeed());
  ship.followTarget({ x: ship.x + 420, y: ship.y });
  const before = JSON.stringify(sim.serializeState());
  // @ts-expect-error 旧急刹动作必须被拒绝。
  assert(!sim.applyActionForSeat("A", { type: "emergency_brake", shipKey: "main" }), "移除后旧急刹动作必须被拒绝");
  assert(JSON.stringify(sim.serializeState()) === before, "旧急刹动作不能扣能量、减速或写入冷却");
  // @ts-expect-error 旧急刹方法不得回到正式接口。
  assert(typeof sim.teamA!.emergencyBrake === "undefined", "权威队伍不应残留急刹接口");
  for (const state of Object.values(sim.serializeState().teams.A.ships)) {
    assert(!("braking" in state) && !("brakeCooldown" in state), "公开快照不应残留急刹状态");
  }
  assert(!("brakeUntil" in ship.effects) && !("brakeCooldownUntil" in ship.effects), "舰船不应残留急刹计时器");
  assert(sim.applyActionForSeat("A", { type: "set_throttle", shipKey: "main", throttle: 0 }), "移除急刹后 P 档必须仍然可用");
  ship.update(0.1);
  assert(ship.speed > 0 && ship.speed < ship.effectiveSpeed(), "P 档应沿原推进逻辑自然减速");
  assert(sim.applyActionForSeat("A", { type: "set_throttle", shipKey: "main", throttle: 1 }), "前进档位必须仍可恢复");
}

function autoScoutCheck() {
  const manualSim = new MatchSimulation({ mode: "pvp", worldSize: 1440 });
  const manualOk = manualSim.applyActionForSeat("A", { type: "launch_scout", zoneId: 3 });
  assert(manualOk, "手动侦察机释放失败");
  assert(Math.abs(manualSim.teamA!.cooldowns.scout - MANUAL_SCOUT_COOLDOWN) < 1e-6, "手动侦察机冷却异常");

  const autoSim = new MatchSimulation({ mode: "pvp", worldSize: 1440 });
  const autoConfigOk = autoSim.applyActionForSeat("A", { type: "configure_auto_scout", enabled: true, zoneId: 7 });
  assert(autoConfigOk, "自动侦察开关配置失败");

  runSteps(autoSim, TICK_DT * 1.5);

  assert(autoSim.teamA!.scouts.length >= 1, "自动侦察未在可释放时自动派出");
  assert(autoSim.teamA!.scouts[0].zone?.id === 7, "自动侦察未飞向指定战区");
  assert(Math.abs(autoSim.teamA!.cooldowns.scout - MANUAL_SCOUT_COOLDOWN * AUTO_SCOUT_COOLDOWN_MULTIPLIER) < 0.08, "自动侦察未使用双倍冷却");
  const serialized = autoSim.serializeState().teams.A.autoScout;
  assert(serialized?.enabled && serialized.zoneId === 7, "自动侦察状态未序列化到战斗快照");
}

function yukiBurstScoutStabilityCheck() {
  const sim = new MatchSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: { main: "haruhi", sub1: "yuki", sub2: "koizumi" },
      B: { main: "kyon", sub1: "haruhi", sub2: "tsuruya" },
    },
  });
  sim.setCombatEnabled("A", false);
  sim.setCombatEnabled("B", false);
  sim.teamA!.split(1);
  assert(sim.teamA!.castSubSkill("sub1"), "长门副舰侦察机技能释放失败");
  assert(sim.teamA!.scouts.length === 16, "长门副舰技能未生成完整侦察机群");

  const scout = sim.teamA!.scouts[0];
  runSteps(sim, 2.5);
  assert(scout.mode === "orbit", "长门副舰侦察机未进入环绕阶段");
  assert(
    Math.abs(scout.orbitSpeed) >= 2.4 && Math.abs(scout.orbitSpeed) <= 4.8,
    "长门副舰侦察机未保持高速环绕角速度",
  );

  let stoppedFrames = 0;
  let maxStep = 0;
  let maxRadiusError = 0;
  for (let index = 0; index < 60; index += 1) {
    const previousX = scout.x;
    const previousY = scout.y;
    sim.update(TICK_DT);
    const step = Math.hypot(scout.x - previousX, scout.y - previousY);
    if (step < 0.05) stoppedFrames += 1;
    maxStep = Math.max(maxStep, step);
    maxRadiusError = Math.max(
      maxRadiusError,
      Math.abs(Math.hypot(scout.x - scout.anchor!.x, scout.y - scout.anchor!.y) - scout.anchorRadius),
    );
  }

  assert(stoppedFrames === 0, "长门副舰侦察机环绕仍出现走一帧停一帧的抖动");
  assert(maxStep < 3, "长门副舰侦察机环绕单帧位移仍存在异常跳变");
  assert(maxRadiusError < 1e-6, "长门副舰侦察机未沿稳定圆轨道运动");
}

function yukiFlagshipCombatScoutCheck() {
  const yukiSim = new MatchSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: { main: "yuki", sub1: "haruhi", sub2: "koizumi" },
      B: { main: "kyon", sub1: "tsuruya", sub2: "future1096" },
    },
  });
  const yukiTeam = yukiSim.teamA;
  const yukiStats = CHARACTER_DEFS.yuki.stats;
  assert(yukiTeam!.launchScout(5, { fromShipKey: "sub1" }), "长门旗舰队伍未能从副舰释放侦察机");
  assert(yukiTeam!.scouts.length === 1, "长门旗舰每次没有释放一架战斗僚机");
  const [combatScout] = yukiTeam!.scouts;
  for (const scout of yukiTeam!.scouts) {
    assert(scout.combatCapable, "长门旗舰未将己方侦察机强化为战斗僚机");
    assert(scout.vision === yukiStats.vision, "长门战斗僚机视野未提升到普通舰船级别");
    assert(scout.attackRange === scout.vision, "长门战斗僚机射程未与自身视野保持一致");
    assert(scout.effectiveDamage() === 16, "长门战斗僚机基础伤害不是16");
    assert(
      Math.abs(scout.effectiveFireRate() - yukiStats.fireRate) < 1e-9,
      "长门战斗僚机射速不是常规舰炮射速",
    );
  }
  assert(
    combatScout.x === yukiTeam!.ships.sub1.x && combatScout.y === yukiTeam!.ships.sub1.y,
    "长门战斗僚机没有从指定舰船位置发射",
  );

  const enemyMain = yukiSim.teamB!.ships.main;
  for (const [index, scout] of yukiTeam!.scouts.entries()) {
    setScenarioField(scout, 'x', 680);
    setScenarioField(scout, 'y', 712 + index * 16);
    scout.resetAttackCycle(0);
  }
  setScenarioField(enemyMain, 'x', 800);
  setScenarioField(enemyMain, 'y', 720);
  for (const ship of yukiTeam!.getAllShips()) ship.resetAttackCycle(999);
  sampleVisibility(yukiTeam!, [...yukiTeam!.visibleEnemyIds, enemyMain.id]);
  discardScenarioProjectiles(yukiSim);
  yukiTeam!.stepCombat(yukiSim.teamB!);
  assert(yukiSim.projectiles.length === 1, "长门战斗僚机未通过权威战斗循环开火");
  assert(
    new Set(yukiSim.projectiles.map((projectile) => projectile.sourceId)).size === 1,
    "长门战斗僚机的弹丸来源标记错误",
  );
  assert(yukiSim.projectiles.every((projectile) => projectile.damage === 16), "长门战斗僚机弹丸伤害不是16");
  for (const scout of yukiTeam!.scouts) {
    assert(
      Math.abs(scout.cooldown - 1 / yukiStats.fireRate) < 1e-9,
      "长门战斗僚机攻击间隔不是常规舰炮频率",
    );
  }
  yukiTeam!.stepCombat(yukiSim.teamB!);
  assert(yukiSim.projectiles.length === 1, "长门战斗僚机无视攻击冷却连续开火");

  for (const scout of yukiTeam!.scouts) scout.resetAttackCycle(0);
  setScenarioField(enemyMain, 'x', combatScout.x + combatScout.vision + 10);
  setScenarioField(enemyMain, 'y', combatScout.y);
  discardScenarioProjectiles(yukiSim);
  yukiTeam!.stepCombat(yukiSim.teamB!);
  assert(
    yukiSim.projectiles.length === 0,
    "长门战斗僚机向自身视野外目标开火",
  );

  const normalSim = new MatchSimulation({ mode: "pvp", worldSize: 1440 });
  const normalTeam = normalSim.teamA;
  assert(normalTeam!.launchScout(5), "普通旗舰队伍未能释放对照侦察机");
  assert(normalTeam!.scouts.length === 1, "非长门旗舰队伍也一次释放了多架侦察机");
  const normalScout = normalTeam!.scouts[0];
  assert(!normalScout.combatCapable, "非长门旗舰的侦察机被错误强化为战斗僚机");
  assert(normalScout.vision === 95, "非长门旗舰的普通侦察机视野被意外改动");
  setScenarioField(normalScout, 'x', 680);
  setScenarioField(normalScout, 'y', 720);
  const normalEnemy = normalSim.teamB!.ships.main;
  setScenarioField(normalEnemy, 'x', 800);
  setScenarioField(normalEnemy, 'y', 720);
  for (const ship of normalTeam!.getAllShips()) ship.resetAttackCycle(999);
  sampleVisibility(normalTeam!, [...normalTeam!.visibleEnemyIds, normalEnemy.id]);
  discardScenarioProjectiles(normalSim);
  normalTeam!.stepCombat(normalSim.teamB!);
  assert(normalSim.projectiles.length === 0, "非长门旗舰的普通侦察机错误开火");
}

function splitFormationCheck() {
  const sim = new MatchSimulation({ mode: "pvp", worldSize: 1440 });
  const teamA = sim.teamA;
  const main = teamA!.ships.main;
  const sub1 = teamA!.ships.sub1;
  const sub2 = teamA!.ships.sub2;

  main.setBezierRoute(undefined, undefined, 980, 720, 1, true);
  runSteps(sim, 1.2);
  teamA!.split(1);
  runSteps(sim, 3);

  const sub1Distance = Math.hypot(sub1.x - main.x, sub1.y - main.y);
  const sub2Distance = Math.hypot(sub2.x - main.x, sub2.y - main.y);

  assert(!sub1.isAttached() && sub1.route, "一级分离后副舰一应进入独立散开航线");
  assert(sub2.isAttached(), "一级分离后副舰二应保持附着");
  assert(!sub2.route, "一级分离后副舰二不应被额外分配散开航线");
  assert(sub2Distance < 28, "一级分离后未被释放的副舰二不应明显散开");
  assert(sub1Distance > sub2Distance + 35, "一级分离后应只有被释放的副舰一明显脱离编队");
}

function initialSpawnPositionCheck() {
  const worldSize = 1440;
  const zoneWidth = worldSize / 3;
  const retreatDistance = zoneWidth * 0.25;
  const sim = new MatchSimulation({ mode: "pvp", worldSize });
  const aMain = sim.teamA!.ships.main;
  const bMain = sim.teamB!.ships.main;
  const zoneIdAt = (ship: import("../../shared/game/model/ship.js").Ship) => sim.zones.find((zone) => (
    ship.x >= zone.x
    && ship.x <= zone.x + zone.width
    && ship.y >= zone.y
    && ship.y <= zone.y + zone.height
  ))?.id;

  assert(Math.abs(aMain.x - (worldSize * 0.35 - retreatDistance)) < 1e-9, "A方未向己方后方移动四分之一战区");
  assert(Math.abs(bMain.x - (worldSize * 0.65 + retreatDistance)) < 1e-9, "B方未向己方后方移动四分之一战区");
  assert(Math.abs(aMain.y - worldSize * 0.5) < 1e-9, "A方出生点纵坐标发生意外变化");
  assert(Math.abs(bMain.y - worldSize * 0.5) < 1e-9, "B方出生点纵坐标发生意外变化");
  assert(Math.abs((worldSize - bMain.x) - aMain.x) < 1e-9, "双方出生点不再关于地图中心对称");
  assert(zoneIdAt(aMain) === 4, "A方出生点未落入己方中路战区");
  assert(zoneIdAt(bMain) === 6, "B方出生点未落入己方中路战区");
}

function initialFormationStabilityCheck() {
  const loadout = {
    main: "future1096",
    sub1: "haruhi",
    sub2: "kyon",
  };
  const sim = new MatchSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: { A: loadout, B: loadout },
  });

  const formationError = (team: import("../../shared/game/model/team.js").Team, ship: import("../../shared/game/model/ship.js").Ship) => {
    const main = team.ships.main;
    const scale = 0.5;
    const ox = ship.formationOffset.x * scale;
    const oy = ship.formationOffset.y * scale;
    const cos = Math.cos(main.angle);
    const sin = Math.sin(main.angle);
    const expectedX = main.x + ox * cos - oy * sin;
    const expectedY = main.y + ox * sin + oy * cos;
    return Math.hypot(ship.x - expectedX, ship.y - expectedY);
  };

  for (const seat of ["A", "B"] as const) {
    const team = sim.teamBySeat(seat);
    for (const ship of [team!.ships.sub1, team!.ships.sub2, ...team!.extraShips]) {
      assert(formationError(team!, ship) < 0.01, `${seat}队附着舰未按自身朝向生成在编队位置`);
    }
  }

  runSteps(sim, 3);
  for (const seat of ["A", "B"] as const) {
    const team = sim.teamBySeat(seat);
    for (const ship of [team!.ships.sub1, team!.ships.sub2, ...team!.extraShips]) {
      assert(formationError(team!, ship) < 0.5, `${seat}队静止开局时附着舰异常散开`);
      assert(ship.speed < 0.2, `${seat}队静止开局时附着舰仍在自行推进`);
    }
  }
}

function future1096FormSwitchCheck() {
  const sim = new MatchSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: {
        main: "future1096",
        sub1: "haruhi",
        sub2: "koizumi",
      },
      B: {
        main: "kyon",
        sub1: "tsuruya",
        sub2: "yuki",
      },
    },
  });
  const teamA = sim.teamA;
  const ships = teamA!.getPlayerShips();
  for (const ship of ships) {
    setScenarioField(ship, 'speed', ship.baseSpeed() * 0.8);
  }
  const baseline = new Map(ships.map((ship) => [ship.id, {
    maxHp: ship.maxHp,
    hp: ship.hp,
    speed: ship.baseSpeed(),
    actualSpeed: ship.speed,
    fireRate: ship.effectiveFireRate(),
  }]));

  assert(teamA!.future1096Form === null, "1096 旗舰开局不应预设形态");
  assert(teamA!.extraShips.length === 0, "1096 旧版双舰被动仍在生成僚舰");
  for (const ship of ships) ship.resetAttackCycle(0.8);

  assert(sim.applyActionForSeat("A", { type: "cast_flagship_skill" } as import("../../shared/protocol/match-actions.js").MatchAction), "1096 首次切换A形态失败");
  assert(teamA!.future1096Form === "A", "1096 首次使用未进入A形态");
  assert(teamA!.cooldowns.flagship === 10, "1096 旗舰技能冷却不是10秒");
  assert(!teamA!.castFlagshipSkill(), "1096 旗舰技能在冷却中仍可切换形态");
  for (const ship of ships) {
    const base = baseline.get(ship.id);
    assert(ship.maxHp === base!.maxHp, "A形态不应再改变全队生命上限");
    assert(ship.hp === base!.hp, "A形态切换不应改变全队当前生命");
    assert(Math.abs(ship.damageTakenMultiplier() - 2) < 1e-9, "A形态未使全队受到伤害变为200%");
    assert(Math.abs(ship.baseSpeed() / base!.speed - 1.5) < 1e-9, "A形态未使全队航速变为150%");
    assert(Math.abs(ship.speed / base!.actualSpeed - 1.5) < 1e-9, "A形态未立即把全队实际航速提升50%");
    assert(Math.abs(ship.effectiveFireRate() / base!.fireRate - 2) < 1e-9, "A形态未使全队射速变为200%");
    assert(Math.abs(ship.cooldown - 0.4) < 1e-9, "A形态未同步换算当前攻击间隔");
    const hpBeforeDamage = ship.hp;
    ship.takeDamage(20, null, sim, false);
    assert(Math.abs(hpBeforeDamage - ship.hp - 40) < 1e-9, "A形态易伤未在最终承伤阶段生效");
    setScenarioField(ship, 'hp', ship.maxHp * 0.4);
    ship.resetAttackCycle(0.25);
  }

  const maxHpDamageProbe = teamA!.ships.main;
  setScenarioField(maxHpDamageProbe, 'hp', maxHpDamageProbe.maxHp);
  maxHpDamageProbe.takeDamage(maxHpDamageProbe.maxHp * 0.1, null, sim, false);
  assert(
    Math.abs(maxHpDamageProbe.hp - maxHpDamageProbe.maxHp * 0.8) < 1e-9,
    "A形态未对按最大生命值结算的伤害应用易伤，或仍在改写生命上限",
  );
  setScenarioField(maxHpDamageProbe, 'hp', maxHpDamageProbe.maxHp * 0.4);

  const movingMain = teamA!.ships.main;
  const movingMainBase = baseline.get(movingMain.id);
  const startX = movingMain.x;
  movingMain.followTarget({ ...movingMain.command, x: movingMain.x + 600 });
  movingMain.followTarget({ ...movingMain.command, y: movingMain.y });
  runSteps(sim, 0.25);
  assert(
    movingMain.x - startX > movingMainBase!.actualSpeed * 0.25 * 1.25,
    "A形态切换后的短时实际位移未体现显著提速",
  );
  // 还原为切换瞬间的状态，隔离后续 B 形态倍率断言。
  for (const ship of ships) {
    const base = baseline.get(ship.id);
    setScenarioField(ship, 'speed', base!.actualSpeed * 1.5);
    ship.resetAttackCycle(0.25);
  }

  teamA!.startCooldown("flagship", 0);
  assert(teamA!.castFlagshipSkill(), "1096 切换B形态失败");
  assert(teamA!.future1096Form === "B", "1096 第二次使用未进入B形态");
  for (const ship of ships) {
    const base = baseline.get(ship.id);
    assert(ship.maxHp === base!.maxHp, "B形态不应再改变全队生命上限");
    assert(Math.abs(ship.hp / ship.maxHp - 0.4) < 1e-9, "B形态切换不应改变当前生命");
    assert(Math.abs(ship.damageTakenMultiplier() - 0.5) < 1e-9, "B形态未使全队受到伤害降为50%");
    assert(Math.abs(ship.baseSpeed() / base!.speed - 0.5) < 1e-9, "B形态未使全队航速变为50%");
    assert(Math.abs(ship.speed / base!.actualSpeed - 0.5) < 1e-9, "B形态未立即把全队实际航速降为50%");
    assert(Math.abs(ship.effectiveFireRate() / base!.fireRate - 0.5) < 1e-9, "B形态未使全队射速变为50%");
    assert(Math.abs(ship.cooldown - 1) < 1e-9, "B形态未同步换算当前攻击间隔");
    const hpBeforeDamage = ship.hp;
    ship.takeDamage(20, null, sim, false);
    assert(Math.abs(hpBeforeDamage - ship.hp - 10) < 1e-9, "B形态减伤未在最终承伤阶段生效");
  }

  assert(teamA!.serialize().future1096Form === "B", "1096 当前形态未进入权威快照");
  teamA!.startCooldown("flagship", 0);
  assert(teamA!.castFlagshipSkill() && teamA!.future1096Form === "A", "1096 后续使用没有交替回到A形态");
  for (const ship of ships) {
    const base = baseline.get(ship.id);
    assert(ship.maxHp === base!.maxHp, "B形态切回A形态时生命上限发生变化");
    assert(Math.abs(ship.damageTakenMultiplier() - 2) < 1e-9, "B形态切回A形态时易伤没有恢复");
    assert(Math.abs(ship.speed / base!.actualSpeed - 1.5) < 1e-9, "B形态切回A形态时实际航速没有同步恢复");
  }
}

function flagshipLossAutoSplitCheck() {
  const sim = new MatchSimulation({ mode: "pvp", worldSize: 1440 });
  const teamA = sim.teamA;
  const main = teamA!.ships.main;

  main.takeDamage(main.maxHp * 2, null, sim);

  assert(teamA!.splitLevel === 2, "主舰被击毁后剩余舰队未自动完成分离");
  assert(!teamA!.ships.sub1.isAttached(), "主舰被击毁后副舰一仍处于附着状态");
  assert(!teamA!.ships.sub2.isAttached(), "主舰被击毁后副舰二仍处于附着状态");
  assert(teamA!.ships.sub1.route && teamA!.ships.sub2.route, "主舰被击毁后自动分离未为剩余副舰生成脱离航线");
}

function skippedSplitLevelCheck() {
  const sim = new MatchSimulation({ mode: "pvp", worldSize: 1440 });
  const teamA = sim.teamA;
  const sub1 = teamA!.ships.sub1;
  const sub2 = teamA!.ships.sub2;

  sub1.takeDamage(sub1.maxHp * 2, null, sim);

  assert(teamA!.splitLevel === 1, "副舰一未分离时被击毁后，分离层级未自动跳到一级已完成");
  assert(!teamA!.split(1), "副舰一已阵亡时不应仍允许一级分离");
  assert(teamA!.split(2), "副舰一已阵亡时应直接允许二级分离");
  assert(!sub2.isAttached(), "副舰一已阵亡后，二级分离未正确释放副舰二");
}

function yukiPassiveCheck() {
  const sim = new ScenarioSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: {
        main: "yuki",
        sub1: "haruhi",
        sub2: "koizumi",
      },
      B: {
        main: "kyon",
        sub1: "tsuruya",
        sub2: "future1096",
      },
    },
  });
  const teamA = sim.teamA;
  const main = teamA!.ships.main;
  const enemyMain = sim.teamB!.ships.main;
  const zoneWidth = sim.zones[0].width;

  assert(!teamA!.areSkillsDisabled(), "长门新雷达被动仍错误封印全队技能");
  const initialRadar = sim.serializeRadarForSeat("A");
  assert(initialRadar?.active, "长门旗舰雷达未在开局自动启用");
  assert(Math.abs(initialRadar!.rotationSeconds - 2.2) < 1e-9, "长门雷达没有以2.2秒一圈旋转");
  assert(initialRadar!.angularVelocity < 0, "长门雷达没有沿画布视觉逆时针方向旋转");

  const originalMainPose = { x: main.x, y: main.y, angle: main.angle };
  const angleBeforeMovement = initialRadar!.angle;
  setScenarioField(main, 'x', main.x + (180));
  setScenarioField(main, 'y', main.y - (110));
  setScenarioField(main, 'angle', main.angle + (1.7));
  sampleScenarioTime(sim, { elapsed: sim.elapsed + (1) });
  updateRadarPassive(teamA!, sim.teamB!, 1);
  const angleAfterMovement = sim.serializeRadarForSeat("A")!.angle;
  const sweptAfterMovement = (angleBeforeMovement - angleAfterMovement + Math.PI * 2) % (Math.PI * 2);
  assert(
    Math.abs(sweptAfterMovement - (Math.PI * 2) / YUKI_RADAR_ROTATION_SECONDS) < 1e-9,
    "长门雷达角速度受到旗舰位移、转向或速度状态影响",
  );
  assignScenario(main, originalMainPose);

  const alignRadarToBearingZero = () => {
    // 时间推进到出生朝向对应的下一整圈，让真实扫线从零方位扫过目标。
    const phase = sim.serializeRadarForSeat("A")!.angle;
    const speed = (Math.PI * 2) / YUKI_RADAR_ROTATION_SECONDS;
    sampleScenarioTime(sim, { elapsed: sim.elapsed + (((phase + Math.PI * 2) % (Math.PI * 2)) / speed + YUKI_RADAR_ROTATION_SECONDS) });
    updateRadarPassive(teamA!, sim.teamB!, 0);
    sampleScenarioTime(sim, { elapsed: sim.elapsed + (TICK_DT) });
  };

  // 出生点间距属于对局平衡参数；雷达分档测试显式摆到「一个战区内」的适中距离，
  // 避免出生点调整意外改变本用例要验证的雷达语义。
  setScenarioField(enemyMain, 'x', main.x + zoneWidth * 0.85);
  setScenarioField(enemyMain, 'y', main.y);
  const energyBeforeScan = main.energy;
  alignRadarToBearingZero();
  teamA!.computeVisibility(sim.teamB!);
  assert(!teamA!.visibleEnemyIds.has(enemyMain.id), "长门雷达测试前置敌舰应在常规视野外");
  updateRadarPassive(teamA!, sim.teamB!, TICK_DT);
  const mediumRadar = sim.serializeRadarForSeat("A");
  const mediumContact = mediumRadar!.contacts.find((contact) => contact.targetId === enemyMain.id);
  assert(mediumContact, "长门雷达波扫过视野外敌舰时未生成回波");
  assert(mediumContact!.kind === "afterimage", "适中距离的雷达回波未显示为舰队残影");
  assert(mediumContact!.characterId === enemyMain.characterId, "适中距离的雷达残影未携带角色身份");
  assert(Math.hypot(enemyMain.x - main.x, enemyMain.y - main.y) <= zoneWidth, "角色识别测试目标不在一个战区宽度内");
  assert(main.energy === energyBeforeScan, "长门被动雷达错误消耗了能量");
  assert(!teamA!.visibleEnemyIds.has(enemyMain.id), "长门雷达回波错误转化成了真实视野");

  setScenarioField(enemyMain, 'x', main.x + zoneWidth + 1);
  setScenarioField(enemyMain, 'y', main.y);
  alignRadarToBearingZero();
  teamA!.computeVisibility(sim.teamB!);
  updateRadarPassive(teamA!, sim.teamB!, TICK_DT);
  const outsideIdentifyContact = sim.serializeRadarForSeat("A")!.contacts.find((contact) => contact.targetId === enemyMain.id);
  assert(outsideIdentifyContact?.kind === "disturbance", "超过一个战区宽度后仍显示可辨识的舰队残影");
  assert(outsideIdentifyContact!.characterId === null, "超过一个战区宽度后仍泄露角色身份");

  setScenarioField(enemyMain, 'x', sim.worldSize - 10);
  setScenarioField(enemyMain, 'y', main.y);
  alignRadarToBearingZero();
  teamA!.computeVisibility(sim.teamB!);
  updateRadarPassive(teamA!, sim.teamB!, TICK_DT);
  const farContact = sim.serializeRadarForSeat("A")!.contacts.find((contact) => contact.targetId === enemyMain.id);
  assert(farContact?.kind === "disturbance", "远距离雷达回波未降级为水面扰动");
  assert(farContact!.characterId === null, "远距离雷达扰动错误泄露了角色身份");
  assert(farContact!.uncertainty > mediumContact!.uncertainty, "雷达距离变远后误差范围没有增大");
  assert(farContact!.clarity < mediumContact!.clarity, "雷达距离变远后清晰度没有降低");
  assert(
    Math.hypot(farContact!.x - enemyMain.x, farContact!.y - enemyMain.y) <= farContact!.uncertainty + 1e-6,
    "雷达估算位置超出了声明的误差范围",
  );

  setScenarioField(enemyMain, 'x', main.x + 100);
  setScenarioField(enemyMain, 'y', main.y);
  alignRadarToBearingZero();
  teamA!.computeVisibility(sim.teamB!);
  assert(teamA!.visibleEnemyIds.has(enemyMain.id), "近距离敌舰未进入任意常规视野");
  updateRadarPassive(teamA!, sim.teamB!, TICK_DT);
  assert(
    !sim.serializeRadarForSeat("A")!.contacts.some((contact) => contact.targetId === enemyMain.id),
    "已在常规视野内的敌舰仍显示雷达扫描效果",
  );
  assert(enemyMain.nameRevealed, "长门雷达扫过真实视野内敌舰后未永久确认角色名");

  setScenarioField(enemyMain, 'x', main.x + zoneWidth + 120);
  teamA!.computeVisibility(sim.teamB!);
  assert(!teamA!.visibleEnemyIds.has(enemyMain.id), "角色名持续显示测试中的敌舰未离开真实视野");
  assert(
    sim.teamB!.serialize().ships.main.nameRevealed,
    "敌舰离开真实视野后，长门雷达确认的角色名未沿用持续显示状态",
  );

  main.takeDamage(main.maxHp * 2, null, sim);
  assert(!main.alive, "旧版长门复活效果未从新雷达被动中移除");
  assert(sim.serializeRadarForSeat("A") === null, "长门旗舰被击毁后雷达仍从无来源位置工作");
}

function koizumiFlagshipBarrierCheck() {
  const sim = new ScenarioSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: {
        main: "koizumi",
        sub1: "haruhi",
        sub2: "yuki",
      },
      B: {
        main: "kyon",
        sub1: "tsuruya",
        sub2: "future1096",
      },
    },
  });
  const teamA = sim.teamA;
  const teamB = sim.teamB;
  const main = teamA!.ships.main;
  const attacker = teamB!.ships.main;
  sim.setCombatEnabled("A", false);
  sim.setCombatEnabled("B", false);
  setScenarioField(main, 'x', 720);
  setScenarioField(main, 'y', 720);
  setScenarioField(main, 'previousX', main.x);
  setScenarioField(main, 'previousY', main.y);
  main.followTarget({ x: main.x, y: main.y });
  main.clearRoute();

  const initialBarrier = (teamA!.serialize().koizumiBarrier as NonNullable<import("../../shared/protocol/battle-state.types.js").BattleTeam["koizumiBarrier"]>);
  assert(CHARACTER_DEFS.koizumi.flagshipSkill.name === "超能力屏障", "古泉旗舰技能名称未更新");
  assert(CHARACTER_DEFS.koizumi.subSkill.name === "超能力粒子", "古泉分舰技能名称未更新");
  assert(CHARACTER_DEFS.koizumi.flagshipSkill.type === "passive", "古泉旗舰技能没有改为被动技能");
  assert(!teamA!.castFlagshipSkill(), "古泉被动旗舰技能仍可主动释放");
  assert(initialBarrier?.active, "古泉主舰没有自动生成能量圈");
  assert(
    Math.abs(initialBarrier.radius - main.effectiveVision()) < 1e-9,
    "古泉能量圈没有贴合主舰视野边界",
  );

  setScenarioField(attacker, 'x', main.x + initialBarrier.radius + 90);
  setScenarioField(attacker, 'y', main.y);
  setScenarioField(attacker, 'angle', Math.PI / 2);
  attacker.followTarget({ x: attacker.x, y: attacker.y });
  attacker.clearRoute();
  attacker.resetAttackCycle(0);
  sampleVisibility(teamB!, [main.id]);
  const hullBeforeShell = teamA!.getAllShips().reduce((sum, ship) => sum + ship.hp, 0);
  attacker.tryAttack(sim, teamA!);
  assert(sim.projectiles.length === 1, "古泉能量圈测试未生成圈外炮弹");
  sim.updateProjectiles(2);
  assert(sim.projectiles.length === 0, "古泉能量圈没有吸收从圈外进入的炮弹");
  assert(
    teamA!.getAllShips().reduce((sum, ship) => sum + ship.hp, 0) === hullBeforeShell,
    "圈外炮弹穿过古泉能量圈造成了伤害",
  );
  assert(
    sim.koizumiBarrierImpacts.some((impact) => impact.kind === "projectile"),
    "炮弹被能量圈吸收时没有生成专属受击状态",
  );

  // 密集火力仍逐颗结算拦截，但表现层状态必须有稳定上限；否则单人会堆积绘制，
  // 多人还会把每个受击火花加入快照差量与插值列表。
  const visualSim = new ScenarioSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: { main: "koizumi", sub1: "yuki", sub2: "tsuruya" },
      B: { main: "kyon", sub1: "haruhi", sub2: "future1096" },
    },
  });
  let peakProjectileImpacts = 0;
  for (let tick = 0; tick < 120; tick += 1) {
    for (let shot = 0; shot < 100; shot += 1) {
      visualSim.spawnKoizumiBarrierImpact({
        kind: "projectile",
        teamSeat: "A",
        sourceSeat: "B",
        x: 720,
        y: 540,
        centerX: 540,
        centerY: 540,
        radius: 180,
        angle: 0,
        normalX: 1,
        normalY: 0,
      });
    }
    peakProjectileImpacts = Math.max(
      peakProjectileImpacts,
      visualSim.koizumiBarrierImpacts.length,
    );
    visualSim.updateVisualEffects(1 / 30);
    sampleScenarioTime(visualSim, { elapsed: visualSim.elapsed + (1 / 30) });
  }
  assert(
    peakProjectileImpacts <= 10,
    `密集火力令古泉护盾受击状态失控：峰值${peakProjectileImpacts}`,
  );

  const hullBeforeBeam = teamA!.getAllShips().reduce((sum, ship) => sum + ship.hp, 0);
  assert(teamB!.queueBeamDirection(attacker, -1, 0), "古泉能量圈测试未生成圈外射线");
  teamB!.advanceBeams(teamB!.beams.at(-1)!.maxLife);
  teamB!.resolveChargedBeams(teamA!);
  const beam = teamB!.beams.at(-1);
  assert(beam!.blockedByBarrier, "古泉能量圈没有截断圈外射线");
  assert(
    Math.abs(beam!.x2 - (main.x + initialBarrier.radius)) < 1,
    "被拦截射线的终点没有落在能量圈上",
  );
  assert(
    teamA!.getAllShips().reduce((sum, ship) => sum + ship.hp, 0) === hullBeforeBeam,
    "被能量圈截断的射线仍伤害了圈内舰船",
  );
  assert(
    sim.koizumiBarrierImpacts.some((impact) => impact.kind === "beam"),
    "射线被能量圈截断时没有生成专属受击状态",
  );

  // 已经进入圈内的攻击不应被反向吞掉，保证能量圈是边界防护而非全域无敌。
  discardScenarioProjectiles(sim);
  setScenarioField(attacker, 'x', main.x + initialBarrier.radius * 0.5);
  setScenarioField(attacker, 'y', main.y);
  setScenarioField(attacker, 'angle', Math.PI / 2);
  attacker.resetAttackCycle(0);
  const hullBeforeInsideShot = teamA!.getAllShips().reduce((sum, ship) => sum + ship.hp, 0);
  attacker.tryAttack(sim, teamA!);
  assert(sim.projectiles.length === 1, "古泉能量圈测试未生成圈内炮弹");
  sim.updateProjectiles(1);
  assert(
    teamA!.getAllShips().reduce((sum, ship) => sum + ship.hp, 0) < hullBeforeInsideShot,
    "古泉能量圈错误吸收了从圈内发出的攻击",
  );

  const createRamScenario = (ramKind: string) => {
    const haruhiRam = ramKind === "haruhi_otherworlder";
    const subCharacter = ramKind === "blade_queen" ? "asakura" : "koizumi";
    const ramSim = new ScenarioSimulation({
      mode: "pvp",
      worldSize: 1440,
      teamLoadouts: {
        A: { main: "koizumi", sub1: "yuki", sub2: "tsuruya" },
        B: haruhiRam
          ? { main: "haruhi", sub1: "yuki", sub2: "kyon" }
          : { main: "kyon", sub1: subCharacter, sub2: "yuki" },
      },
    });
    ramSim.setCombatEnabled("A", false);
    ramSim.setCombatEnabled("B", false);
    const defendingTeam = ramSim.teamA;
    const defendingMain = defendingTeam!.ships.main;
    setScenarioField(defendingMain, 'x', 720);
    setScenarioField(defendingMain, 'y', 720);
    setScenarioField(defendingMain, 'previousX', defendingMain.x);
    setScenarioField(defendingMain, 'previousY', defendingMain.y);
    defendingMain.followTarget({ x: defendingMain.x, y: defendingMain.y });
    defendingMain.clearRoute();

    const attackingTeam = ramSim.teamB;
    const source = haruhiRam ? attackingTeam!.ships.main : attackingTeam!.ships.sub1;
    if (!haruhiRam) {
      attackingTeam!.split(1);
      assert(attackingTeam!.castSubSkill("sub1"), `${ramKind}破盾测试未能释放分舰技能`);
    } else {
      unlockSupport(attackingTeam!, ["otherworlder"], ramSim.elapsed, () => 0);
    }

    const barrierRadius = defendingMain.effectiveVision();
    setScenarioField(source, 'angle', Math.PI);
    setScenarioField(source, 'previousAngle', source.angle);
    setScenarioField(source, 'y', defendingMain.y);
    setScenarioField(source, 'previousY', source.y);
    const contactPadding = haruhiRam ? source.radius + 5 : source.radius;
    setScenarioField(source, 'previousX', defendingMain.x + barrierRadius + contactPadding + 8);
    setScenarioField(source, 'x', defendingMain.x + barrierRadius + contactPadding - 2);
    source.followTarget({ x: source.x - 300, y: source.y });
    source.clearRoute();
    if (haruhiRam) {
      setScenarioField(source, 'speed', source.effectiveSpeed() * throttleForGear(2) + 1);
    }
    const hullBeforeRam = defendingTeam!.getAllShips().reduce((sum, ship) => sum + ship.hp, 0);
    ramSim.resolveKoizumiBarrierRamContacts();
    const serialized = (defendingTeam!.serialize().koizumiBarrier as NonNullable<import("../../shared/protocol/battle-state.types.js").BattleTeam["koizumiBarrier"]>);
    assert(!serialized.active, `${ramKind}冲撞没有令古泉能量圈失效`);
    assert(
      Math.abs(serialized.disabledRemaining - KOIZUMI_BARRIER_DISABLE_SECONDS) < 1e-9,
      `${ramKind}冲撞后的能量圈失效时间不是5秒`,
    );
    assert(
      defendingTeam!.getAllShips().reduce((sum, ship) => sum + ship.hp, 0) === hullBeforeRam,
      `${ramKind}破盾本身错误造成了额外舰体伤害`,
    );
    const impact = ramSim.koizumiBarrierImpacts.at(-1);
    assert(impact?.kind === "ram" && impact.ramKind === ramKind, `${ramKind}没有生成对应的破盾交互动画状态`);
    assert(
      ramSim.floatingTexts.some((item) => item.textKey === "能量圈失效"),
      `${ramKind}破盾没有显示失效反馈`,
    );
    if (haruhiRam) {
      assert(!haruhiOtherworlderReady(attackingTeam!), "异世界人撞破能量圈后没有进入原有8秒碰撞冷却");
    }
    sampleScenarioTime(ramSim, { elapsed: ramSim.elapsed + (KOIZUMI_BARRIER_DISABLE_SECONDS + 0.01) });
    ramSim.updateProjectiles(0);
    assert((defendingTeam!.serialize().koizumiBarrier as NonNullable<import("../../shared/protocol/battle-state.types.js").BattleTeam["koizumiBarrier"]>).active, `${ramKind}破盾5秒后能量圈没有自动恢复`);
  };

  for (const ramKind of ["blade_queen", "koizumi_orb", "haruhi_otherworlder"]) {
    createRamScenario(ramKind);
  }

  const normalSim = new ScenarioSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: { main: "koizumi", sub1: "yuki", sub2: "tsuruya" },
      B: { main: "kyon", sub1: "haruhi", sub2: "yuki" },
    },
  });
  const normalBarrierMain = normalSim.teamA!.ships.main;
  const normalShip = normalSim.teamB!.ships.main;
  setScenarioField(normalBarrierMain, 'previousX', normalBarrierMain.x);
  setScenarioField(normalBarrierMain, 'previousY', normalBarrierMain.y);
  setScenarioField(normalShip, 'angle', Math.PI);
  setScenarioField(normalShip, 'previousAngle', normalShip.angle);
  setScenarioField(normalShip, 'y', normalBarrierMain.y);
  setScenarioField(normalShip, 'previousY', normalShip.y);
  setScenarioField(normalShip, 'previousX', normalBarrierMain.x + normalBarrierMain.effectiveVision() + normalShip.radius + 8);
  setScenarioField(normalShip, 'x', normalBarrierMain.x + normalBarrierMain.effectiveVision() + normalShip.radius - 2);
  normalSim.resolveKoizumiBarrierRamContacts();
  assert((normalSim.teamA!.serialize().koizumiBarrier as NonNullable<import("../../shared/protocol/battle-state.types.js").BattleTeam["koizumiBarrier"]>).active, "普通舰船接触错误击破了古泉能量圈");
  assert(normalSim.koizumiBarrierImpacts.length === 0, "普通舰船接触错误生成了破盾动画");
}

function koizumiBarrierChargesCheck() {
  const createScenario = () => {
    const sim = new ScenarioSimulation({ mode: "pvp", teamLoadouts: {
      A: { main: "koizumi", sub1: "yuki", sub2: "tsuruya" },
      B: { main: "kyon", sub1: "haruhi", sub2: "future1096" },
    } });
    sim.setCombatEnabled("A", false);
    sim.setCombatEnabled("B", false);
    const main = sim.teamA!.ships.main;
    setScenarioField(main, 'x', setScenarioField(main, 'previousX', 720));
    setScenarioField(main, 'y', setScenarioField(main, 'previousY', 720));
    const attacker = sim.teamB!.ships.main;
    setScenarioField(attacker, 'x', main.x + main.effectiveVision() + 90);
    setScenarioField(attacker, 'y', main.y);
    setScenarioField(attacker, 'angle', Math.PI / 2);
    sampleVisibility(sim.teamB!, [main.id]);
    const shot = (start = main.effectiveVision() + 40, end = 0, team = sim.teamB, y = 0) => {
      attacker.resetAttackCycle(0);
      const previousCount = sim.projectiles.length;
      attacker.tryAttack(sim, sim.teamA!);
      assert(sim.projectiles.length === previousCount + 1, "次数盾测试未生成真实炮弹");
      const projectile = sim.projectiles.at(-1);
      setScenarioField(projectile!, 'x', main.x + start);
      setScenarioField(projectile!, 'y', main.y + y);
      projectile!.targetX = main.x + end;
      projectile!.targetY = main.y + y;
      setScenarioField(projectile!, 'speed', 1000);
      projectile!.team = team!;
      return projectile;
    };
    return { sim, main, attacker, shot, barrier: () => (sim.teamA!.serialize().koizumiBarrier as NonNullable<import("../../shared/protocol/battle-state.types.js").BattleTeam["koizumiBarrier"]>) };
  };
  const { sim, main, shot, barrier } = createScenario();
  const hullBefore = main.hp;
  assert(barrier().remainingHits === KOIZUMI_BARRIER_MAX_HITS, "古泉开局护盾不是15次");
  for (let i = 0; i < 14; i += 1) shot();
  sim.updateProjectiles(0.1);
  assert(barrier().active && barrier().remainingHits === 1, "同一帧14颗子弹没有逐颗扣除盾次数");
  assert(main.hp === hullBefore && sim.projectiles.length === 0, "前14颗子弹没有完整拦截");
  shot();
  shot();
  sim.updateProjectiles(0.1);
  assert(!barrier().active && barrier().remainingHits === 0, "第15颗子弹没有击破次数盾");
  assert(sim.projectiles.length === 1, "缓存几何令破盾后同帧第16颗子弹仍被吸收");
  assert(main.hp === hullBefore, "第15次拦截仍应保护舰体");
  sim.updateProjectiles(0.2);
  assert(main.hp < hullBefore, "破盾后第16颗子弹没有伤害圈内舰船");
  assert(sim.koizumiBarrierImpacts.some((impact) => impact.kind === "break"), "次数耗尽未生成破盾反馈");

  sampleScenarioTime(sim, { elapsed: 4.9 });
  shot();
  sim.updateProjectiles(0.1);
  assert(Math.abs(barrier().disabledRemaining - 5) < 1e-9, "敌弹入圈没有重新开始完整5秒静默计时");
  sampleScenarioTime(sim, { elapsed: 5 });
  sim.updateProjectiles(0);
  assert(!barrier().active, "原破盾5秒截止时忽略了后续敌弹穿越");
  discardScenarioProjectiles(sim);
  sampleScenarioTime(sim, { elapsed: 8 });
  shot(main.effectiveVision() - 30, main.effectiveVision() + 30);
  sim.updateProjectiles(0.1);
  assert(sim.teamA!.koizumiBarrier.disabledUntil === 13, "敌弹从圈内向外穿越没有重置修复计时");
  sampleScenarioTime(sim, { elapsed: 12.9 });
  shot(main.effectiveVision() - 30, main.effectiveVision() + 30, sim.teamA);
  sim.updateProjectiles(0.1);
  assert(sim.teamA!.koizumiBarrier.disabledUntil === 13, "己方子弹穿越错误阻止修复");
  sampleScenarioTime(sim, { elapsed: 12.95 });
  shot(60, 70);
  shot(main.effectiveVision() + 30, main.effectiveVision() + 30, sim.teamB, 200);
  sim.updateProjectiles(0.01);
  assert(sim.teamA!.koizumiBarrier.disabledUntil === 13, "圈内飞行或圈外未相交子弹错误重置静默计时");
  discardScenarioProjectiles(sim);
  sampleScenarioTime(sim, { elapsed: 13 });
  assert(!barrier().active && sim.teamA!.koizumiBarrier.remainingHits === 0, "几何查询或序列化提前写回护盾修复状态");
  sim.updateProjectiles(0);
  assert(barrier().active && barrier().remainingHits === 15, "连续5秒无敌弹穿越后未恢复完整15次");

  const crossing = createScenario();
  disruptKoizumiBarrier(crossing.sim.teamA!, { x: crossing.main.x, y: crossing.main.y, normalX: 1, normalY: 0 } as Parameters<typeof disruptKoizumiBarrier>[1]);
  sampleScenarioTime(crossing.sim, { elapsed: 4.99 });
  crossing.shot(crossing.main.effectiveVision() + 30, -crossing.main.effectiveVision() - 30);
  crossing.sim.updateProjectiles(1);
  assert(Math.abs(crossing.barrier().disabledRemaining - 5) < 1e-9, "单帧贯穿整个护盾圆的高速敌弹没有阻止修复");
  discardScenarioProjectiles(crossing.sim);
  sampleScenarioTime(crossing.sim, { elapsed: crossing.sim.teamA!.koizumiBarrier.disabledUntil });
  crossing.shot();
  crossing.sim.updateProjectiles(0.1);
  assert(!crossing.barrier().active, "修复截止帧仍有敌弹穿越时提前恢复了护盾");
  discardScenarioProjectiles(crossing.sim);
  sampleScenarioTime(crossing.sim, { elapsed: crossing.sim.elapsed + (1) });
  setScenarioField(crossing.main, 'previousX', crossing.main.x);
  setScenarioField(crossing.main, 'x', crossing.main.x + (60));
  const movingShot = crossing.shot(130, 130);
  setScenarioField(movingShot!, 'speed', 0);
  crossing.sim.updateProjectiles(0.1);
  assert(Math.abs(crossing.barrier().disabledRemaining - 5) < 1e-9, "移动护盾边界扫过敌弹没有重置计时");
  discardScenarioProjectiles(crossing.sim);
  setScenarioField(crossing.main, 'previousX', crossing.main.x);
  sampleScenarioTime(crossing.sim, { elapsed: crossing.sim.elapsed + (1) });
  const smallCrossing = crossing.shot();
  const contactRadius = crossing.main.effectiveVision() + smallCrossing!.radius;
  setScenarioField(smallCrossing!, 'x', crossing.main.x + contactRadius + 0.1);
  smallCrossing!.targetX = crossing.main.x + contactRadius - 0.1;
  crossing.sim.updateProjectiles(0.01);
  assert(Math.abs(crossing.barrier().disabledRemaining - 5) < 1e-9, `贴近边界的小幅敌弹穿越被入圈容差漏计：${crossing.barrier().disabledRemaining}`);

  const beams = createScenario();
  for (let hit = 0; hit < 16; hit += 1) {
    assert(beams.sim.teamB!.queueBeamDirection(beams.attacker, -1, 0), "次数盾测试未生成射线");
    beams.sim.teamB!.advanceBeams(beams.sim.teamB!.beams.at(-1)!.maxLife);
    beams.sim.teamB!.resolveChargedBeams(beams.sim.teamA!);
    const beam = beams.sim.teamB!.beams.at(-1);
    assert(Boolean(beam!.blockedByBarrier) === (hit < 15), "光线没有遵循15次盾的拦截边界");
    assert(beams.barrier().remainingHits === Math.max(0, 14 - hit), "一次独立光线没有只消耗一次盾");
    beams.sim.teamB!.resolveChargedBeams(beams.sim.teamA!);
    assert(beams.barrier().remainingHits === Math.max(0, 14 - hit), "已结算光线的视觉存续重复消耗了盾次数");
  }
  const snapshot = sim.serializeState();
  assert(snapshot.teams.A.koizumiBarrier!.maxHits === 15 && snapshot.teams.A.koizumiBarrier!.remainingHits === 15,
    "剩余次数没有进入单人、联机、观战共享快照");
}

function koizumiImpactWaveCheck() {
  for (const seat of ["A", "B"] as const) {
    const sim = new ScenarioSimulation({
      mode: "pvp",
      worldSize: 1440,
      teamLoadouts: {
        A: { main: "asakura", sub1: "koizumi", sub2: "yuki" },
        B: { main: "asakura", sub1: "koizumi", sub2: "yuki" },
      },
    });
    const team = sim.teamBySeat(seat);
    const enemy = sim.enemyTeamBySeat(seat);
    for (const fleet of [team, enemy]) {
      fleet!.split(1);
      fleet!.split(2);
    }
    const orb = team!.ships.sub1;
    setScenarioField(orb, 'energy', orb.maxEnergy);
    assert(team!.castSubSkill("sub1"), "古泉撞击波测试未能开启光球");
    const target = enemy.ships.main;
    const near = enemy.ships.sub1;
    const far = enemy.ships.sub2;
    setScenarioField(target, 'x', 400);
    setScenarioField(target, 'y', setScenarioField(near, 'y', setScenarioField(far, 'y', 720)));
    setScenarioField(near, 'x', 700);
    setScenarioField(far, 'x', 1200);
    setScenarioField(orb, 'x', 410);
    setScenarioField(orb, 'y', 720);
    sampleOrbSweep(orb, 350, 720);
    const hpBefore = enemy.getAllShips().map((ship) => ship.hp);
    sim.resolveKoizumiOrbContacts();
    assert((team! as typeof team & { koizumiImpactWaves: { x: number; y: number; speed: number; expiresAt: number }[] }).koizumiImpactWaves.length === 1, "一次光球撞击未生成一圈能量波");
    sim.resolveKoizumiOrbContacts();
    assert((team! as typeof team & { koizumiImpactWaves: { x: number; y: number; speed: number; expiresAt: number }[] }).koizumiImpactWaves.length === 1, "命中保护期重复生成了撞击波");
    const wave = (team! as typeof team & { koizumiImpactWaves: { x: number; y: number; speed: number; expiresAt: number }[] }).koizumiImpactWaves[0];
    assert(wave.x === 400 && wave.y === 720 && wave.speed === 480, "撞击波的原点或传播速度错误");
    updateKoizumiImpactWaves(sim);
    assert(target.effects.stunnedUntil === 1 && !near.isControlLocked(), "撞击波没有从碰撞位置开始传播");
    sampleScenarioTime(sim, { elapsed: 0.5 });
    updateKoizumiImpactWaves(sim);
    assert(near.effects.stunnedUntil === 1.5 && !far.isControlLocked(), "撞击波提前眩晕远处敌舰或漏掉波带内敌舰");
    const stunUntil = near.effects.stunnedUntil;
    sampleScenarioTime(sim, { elapsed: 0.6 });
    updateKoizumiImpactWaves(sim);
    assert(near.effects.stunnedUntil === stunUntil, "同一圈宽波带每帧续期了眩晕");
    assert(!orb.hasEffect("stunnedUntil"), "撞击波误伤了友军");
    assert(!enemy.castSubSkill("sub1"), "眩晕中的敌舰仍可施法");
    assert(!enemy.launchScout(5, { fromShipKey: "sub1" }), "眩晕中的敌舰仍可发射侦察机");
    assert(!near.canControl(), "眩晕中的敌舰仍可控制");
    near.resetAttackCycle(0);
    setScenarioField(near, 'speed', 40);
    const position = { x: near.x, y: near.y };
    near.update(TICK_DT);
    assert(near.speed === 0 && near.x === position.x && near.y === position.y, "眩晕期间敌舰仍可航行");
    sampleVisibility(enemy, [...enemy.visibleEnemyIds, orb.id]);
    near.tryAttack(sim, team!);
    assert(sim.projectiles.length === 0, "眩晕中的敌舰仍可开火");
    const snapshot = JSON.parse(JSON.stringify(sim.serializeState()));
    assert(snapshot.teams[seat].koizumiImpactWaves.length === 1, "撞击波没有进入单人、联机及观战共享快照");
    const enemySeat = seat === "A" ? "B" : "A";
    assert(Math.abs(snapshot.teams[enemySeat].ships.sub1.stunRemaining - 0.9) < 1e-9, "眩晕剩余时间未同步至快照");
    assert(team!.visionWaveSkill.waves.length === 0, "古泉撞击波错误获得了朝仓的视野和涤除效果");
    assert(enemy.getAllShips().every((ship, index) => ship.hp === hpBefore[index]), "古泉撞击波错误造成了伤害");
    sampleScenarioTime(sim, { elapsed: 1.5 });
    assert(near.canControl() && !near.hasEffect("stunnedUntil"), "敌舰没有在1秒眩晕后恢复控制");
    sampleScenarioTime(sim, { elapsed: 1.7 });
    updateKoizumiImpactWaves(sim);
    assert(far.hasEffect("stunnedUntil"), "扩散到远处的撞击波未令敌舰眩晕");
    assert(far.clearNegativeEffects() && !far.isControlLocked(), "朝仓友军净化不能驱散新增的古泉眩晕");
    sampleScenarioTime(sim, { elapsed: wave.expiresAt });
    updateKoizumiImpactWaves(sim);
    assert((team! as typeof team & { koizumiImpactWaves: { x: number; y: number; speed: number; expiresAt: number }[] }).koizumiImpactWaves.length === 0, "过期撞击波未被回收");
  }
}

function koizumiOrbRamCheck() {
  const sim = new ScenarioSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: {
        main: "haruhi",
        sub1: "koizumi",
        sub2: "yuki",
      },
      B: {
        main: "haruhi",
        sub1: "tsuruya",
        sub2: "future1096",
      },
    },
  });
  const teamA = sim.teamA;
  const sub1 = teamA!.ships.sub1;
  const enemyMain = sim.teamB!.ships.main;

  teamA!.split(1);
  setScenarioField(sub1, 'energy', sub1.maxEnergy);
  setScenarioField(sub1, 'x', 720);
  setScenarioField(sub1, 'y', 720);
  setScenarioField(sub1, 'angle', 0);
  sub1.followTarget({ ...sub1.command, x: sub1.x });
  sub1.followTarget({ ...sub1.command, y: sub1.y });
  sub1.clearRoute();
  setScenarioField(enemyMain, 'x', 790);
  setScenarioField(enemyMain, 'y', 730);
  enemyMain.followTarget({ ...enemyMain.command, x: enemyMain.x });
  enemyMain.followTarget({ ...enemyMain.command, y: enemyMain.y });
  enemyMain.clearRoute();

  const meta = CHARACTER_DEFS.koizumi.subSkill;
  assert(meta.cooldown === 15 && meta.duration === 8, "古泉光球技能持续或冷却配置不正确");
  const castOk = teamA!.castSubSkill("sub1");
  assert(castOk, "古泉分舰光球技能释放失败");
  assert(sub1.koizumiOrb?.phase === "active", "古泉释放后未进入高速光球状态");
  assert(Math.abs(teamA!.cooldowns.sub1 - 15) < 1e-6, "古泉光球技能未进入15秒冷却");

  sub1.setBezierRoute(undefined, undefined, 1180, 720, 1.2, false);
  runSteps(sim, 0.12);
  assert(sub1.route, "古泉光球航线在抵达目标前意外消失");
  assert(
    Math.hypot(sub1.route!.p0.x - sub1.x, sub1.route!.p0.y - sub1.y) < 1e-6,
    "古泉光球移动时航线起点没有跟随舰体",
  );
  sub1.clearRoute();

  sampleVisibility(teamA!, [...teamA!.visibleEnemyIds, enemyMain.id]);
  sub1.resetAttackCycle(0);
  discardScenarioProjectiles(sim);
  sub1.tryAttack(sim, sim.teamB!);
  assert(sim.projectiles.length === 0, "古泉处于光球形态时仍能正常射击");

  sampleVisibility(sim.teamB!, [sub1.id]);
  enemyMain.resetAttackCycle(0);
  assert(sim.teamB!.pickTargetFor(enemyMain, teamA!) === sub1, "敌舰索敌没有选中古泉光球");
  enemyMain.tryAttack(sim, teamA!);
  assert(sim.projectiles.length === 1, "敌舰没有把古泉光球作为射击目标");
  const orbHpBeforeHit = sub1.hp;
  sub1.takeDamage(220, enemyMain, sim);
  assert(sub1.hp === orbHpBeforeHit, "古泉光球被攻击后受到了伤害");

  sub1.setBezierRoute(sub1.x, sub1.y + 360, sub1.x, sub1.y + 620, sub1.throttle, false);
  runSteps(sim, 1.2);
  assert(Math.abs(sub1.koizumiOrb!.angularVelocity) > 0.75, "古泉光球转向机动性没有提高50%");
  sub1.clearRoute();
  sampleScenarioTime(sim, { elapsed: sim.elapsed + (1) }); // 等待命中保护自然结束，再验证下一次扫掠。
  setScenarioField(enemyMain, 'x', 790);
  setScenarioField(enemyMain, 'y', 720);
  enemyMain.clearControlEffects();
  setScenarioField(sub1, 'angle', 0);

  const hpBeforeRam = enemyMain.hp;
  sampleOrbSweep(sub1, 720, 720);
  setScenarioField(sub1, 'x', 810);
  setScenarioField(sub1, 'y', 720);
  sim.resolveKoizumiOrbContacts();
  assert(enemyMain.hp === hpBeforeRam, "古泉光球冲撞错误造成了伤害");
  assert(enemyMain.forcedKnockback, "古泉光球冲撞没有触发击飞");
  assert(
    enemyMain.forcedKnockback!.toX - enemyMain.forcedKnockback!.fromX > sub1.effectiveVision() * 0.8,
    "古泉正面撞击没有沿实际碰撞方向向前击飞约一个视野距离",
  );
  assert(
    Math.abs(enemyMain.forcedKnockback!.toY - enemyMain.forcedKnockback!.fromY) < sub1.effectiveVision() * 0.15,
    "古泉正面撞击仍然错误地把目标固定向侧面击飞",
  );
  assert(enemyMain.isSilenced(), "古泉光球冲撞没有令目标沉默");
  assert(!sim.teamB!.castFlagshipSkill(), "被古泉撞击沉默的旗舰仍能释放技能");

  const firstSilenceUntil = enemyMain.effects.silencedUntil;
  sampleScenarioTime(sim, { elapsed: sim.elapsed + (1) });
  sampleOrbSweep(sub1, enemyMain.x - 50, enemyMain.y);
  setScenarioField(sub1, 'x', enemyMain.x + 50);
  setScenarioField(sub1, 'y', enemyMain.y);
  sim.resolveKoizumiOrbContacts();
  assert(enemyMain.effects.silencedUntil > firstSilenceUntil + 0.9, "重复撞击没有刷新5秒沉默时间");
  assert(enemyMain.forcedKnockback!.startedAt === sim.elapsed, "正面追击没有在命中冷却后再次触发击退");

  sampleScenarioTime(sim, { elapsed: sim.elapsed + (1) });
  setScenarioField(enemyMain, 'x', 790);
  setScenarioField(enemyMain, 'y', 738);
  enemyMain.clearControlEffects();
  sampleOrbSweep(sub1, 720, 720);
  setScenarioField(sub1, 'x', 810);
  setScenarioField(sub1, 'y', 720);
  sim.resolveKoizumiOrbContacts();
  const obliqueKnockbackX = enemyMain.forcedKnockback!.toX - enemyMain.forcedKnockback!.fromX;
  const obliqueKnockbackY = enemyMain.forcedKnockback!.toY - enemyMain.forcedKnockback!.fromY;
  assert(
    obliqueKnockbackX > sub1.effectiveVision() * 0.3 && obliqueKnockbackY > sub1.effectiveVision() * 0.3,
    "古泉斜向擦碰没有按实际碰撞角产生斜向击退",
  );

  const returnSim = new ScenarioSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: { main: "haruhi", sub1: "koizumi", sub2: "yuki" },
      B: { main: "kyon", sub1: "tsuruya", sub2: "future1096" },
    },
  });
  returnSim.teamA!.split(1);
  const returning = returnSim.teamA!.ships.sub1;
  setScenarioField(returning, 'x', 180);
  setScenarioField(returning, 'y', 260);
  returning.followTarget({ x: 1200, y: 1180 });
  setScenarioField(returning, 'angle', -0.15);
  setScenarioField(returning, 'energy', returning.maxEnergy);
  assert(returnSim.teamA!.castSubSkill("sub1"), "古泉自动归航测试无法释放技能");
  runSteps(returnSim, 8.1);
  assert(returning.koizumiOrb?.phase === "returning", "8秒结束后古泉未进入光球归航阶段");
  assert(!returning.canControl(), "古泉自动归航期间仍可接受手动航线");
  let returnGuard = 0;
  while (returning.koizumiOrb && returnGuard < 360) {
    returnSim.update(1 / 30);
    returnGuard += 1;
  }
  assert(!returning.koizumiOrb, "古泉光球没有在合理时间内完成强制归航");
  assert(Math.hypot(returning.x - 720, returning.y - 720) < 1e-6, "古泉没有在战场中央恢复正常形态");
  assert(returning.canControl(), "古泉恢复正常形态后没有恢复控制权");
  const hpAfterReturn = returning.hp;
  returning.takeDamage(20, returnSim.teamB!.ships.main, returnSim);
  assert(returning.hp < hpAfterReturn, "古泉结束光球形态后仍然免疫伤害");
}

function koizumiControlImmunityCheck() {
  const setup = (seat: "A" | "B", phase: string, enemyMain = "asakura") => {
    const loadouts = {
      A: { main: "asakura", sub1: "koizumi", sub2: "yuki" },
      B: { main: "asakura", sub1: "koizumi", sub2: "yuki" },
    };
    loadouts[seat === "A" ? "B" : "A"].main = enemyMain;
    const sim = new ScenarioSimulation({ mode: "pvp", teamLoadouts: loadouts });
    const team = sim.teamBySeat(seat);
    const enemy = sim.enemyTeamBySeat(seat);
    team!.configureFormation(2); enemy.configureFormation(2);
    const ship = team!.ships.sub1;
    applyHaruhiHeroPowerShock(ship, 0);
    sampleScenarioTime(sim, { elapsed: 2.1 });
    setScenarioField(ship, 'collisionSlowUntil', 5);
    ship.beginForcedKnockback({ startedAt: 2, endsAt: 3, fromX: 400, fromY: 500, toX: 600, toY: 500 });
    ship.registerClawHit({ sourceSeat: enemy.seat, triggerHits: 4, markDuration: 10 - sim.elapsed }, sim);
    assert(team!.castSubSkill("sub1"), "光球免控测试未能施放技能");
    assert(ship.heroPowerShock.recoveryUntil === 0 && !ship.forcedKnockback && ship.collisionSlowUntil === 0, "进入光球没有清除已有控制");
    assert(ship.clawMarks.stacks === 1, "光球免控错误清除了非控制标记");
    assignScenario(ship, { x: 420, y: 500, angle: 0, command: { x: 1200, y: 500 }, route: null });
    sampleOrbSweep(ship, ship.x, ship.y);
    if (phase === "returning") beginKoizumiOrbReturn(ship);
    return { sim, team, enemy, ship };
  };
  for (const seat of ["A", "B"] as const) for (const phase of ["active", "returning"]) {
    const { sim, team, enemy, ship } = setup(seat, phase);
    const speedBeforeShock = ship.speed;
    assert(!applyHaruhiHeroPowerShock(ship, sim.elapsed), "光球仍被勇者之力控制");
    assert(ship.speed === speedBeforeShock && !ship.isControlLocked(), "勇者之力仍然停止光球");
    assert(ship.canControl() === (phase === "active"), "光球免控错误改变了主动飞行或归航的操作权限");

    const enemyOrb = enemy.ships.sub1;
    assert(enemy.castSubSkill("sub1"), "光球免控测试未能施放敌方光球");
    assignScenario(enemyOrb, { x: ship.x + 10, y: ship.y });
    sampleOrbSweep(enemyOrb, ship.x - 60, ship.y);
    sim.resolveKoizumiOrbContacts();
    assert(!ship.forcedKnockback && !ship.isSilenced() && ship.effects.silencedUntil === 0, "光球仍受到敌方光球击退或沉默");
    updateKoizumiImpactWaves(sim);
    assert(ship.effects.stunnedUntil === 0, "光球仍受到撞击波眩晕");
    assert(!serializeShipStatusEffects(ship).some(({ id }) => ["stun", "silence", "hero_lock", "hero_shock", "knockback", "collision_slow"].includes(id)), "免控光球仍显示无效控制图标");
    const positionBefore = { x: ship.x, y: ship.y };
    ship.update(TICK_DT);
    assert(Math.hypot(ship.x - positionBefore.x, ship.y - positionBefore.y) > 0, "光球受击后没有继续飞行");

    const purger = enemy.ships.main;
    setScenarioField(purger, 'x', ship.x);
    setScenarioField(purger, 'y', ship.y);
    assert(enemy.castFlagshipSkill(), "光球免控测试未能施放净化波");
    // 进入下一逻辑帧后，实际视野波扫到目标应直接解除形态。
    sampleScenarioTime(sim, { tick: sim.tick + (1) });
    sim.resolveVisionWavePurges();
    assert(!ship.koizumiOrb && !ship.isControlImmune() && !ship.isDamageImmune(), "净化没有直接驱散光球形态");
    assert(ship.x !== sim.worldSize / 2 || ship.y !== sim.worldSize / 2, "净化光球错误瞬移到战场中央");
    assert(ship.canControl(), "净化结束后未恢复普通操作权限");
    assert(applyHaruhiHeroPowerShock(ship, sim.elapsed), "净化后光球仍保留控制免疫");
    const afterPurge = { x: ship.x, y: ship.y };
    ship.update(TICK_DT);
    assert(ship.x === afterPurge.x && ship.y === afterPurge.y && !ship.canControl(), "净化后普通舰体没有恢复正常禁控");

    const ram = setup(seat, phase, "haruhi");
    const haruhi = ram.enemy.ships.main;
    assignScenario(haruhi, { x: ram.ship.x - 40, y: ram.ship.y, angle: 0, speed: haruhi.effectiveSpeed() });
    unlockSupport(ram.enemy, ["otherworlder"], 0, () => 0);
    const hpBefore = ram.ship.hp;
    ram.sim.resolveHaruhiOtherworlderContacts();
    assert(!haruhiOtherworlderReady(ram.enemy), "免控测试没有发生真实异世界冲撞");
    assert(!ram.ship.forcedKnockback && ram.ship.hp === hpBefore && ram.ship.koizumiOrb!.phase === phase, "异世界冲撞仍打断或伤害光球");
  }
}

function beamSkillCheck() {
  const sim = new MatchSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: {
        main: "haruhi",
        sub1: "koizumi",
        sub2: "future1096",
      },
      B: {
        main: "kyon",
        sub1: "tsuruya",
        sub2: "yuki",
      },
    },
  });
  const teamA = sim.teamA;
  const teamB = sim.teamB;

  teamA!.split(1);
  teamA!.split(2);
  setScenarioField(teamA!.ships.sub2, 'energy', teamA!.ships.sub2.maxEnergy);

  const sub2 = teamA!.ships.sub2;
  const enemyMain = teamB!.ships.main;
  setScenarioField(sub2, 'x', 680);
  setScenarioField(sub2, 'y', 700);
  setScenarioField(enemyMain, 'x', 840);
  setScenarioField(enemyMain, 'y', 700);

  const before = teamB!.hullRatio();
  const enemyFleetHpBefore = teamB!.getAllShips().reduce((sum, ship) => sum + ship.hp, 0);
  const castOk = teamA!.castSubSkill("sub2", { targetX: enemyMain.x, targetY: enemyMain.y });
  assert(castOk, "1096光线触发失败");
  const chargingBeam = teamA!.beams.find((beam) => beam.phase === "charge");
  assert(chargingBeam, "1096光线未创建蓄力轨迹");
  assert(Math.abs(chargingBeam!.maxLife - 1.05) < 1e-9, "1096光线蓄力时间不是1.05秒");
  const initialBeamVector = {
    x: chargingBeam!.x2 - chargingBeam!.x1,
    y: chargingBeam!.y2 - chargingBeam!.y1,
  };
  setScenarioField(sub2, 'y', sub2.y + (90));
  teamA!.update(TICK_DT);
  const movedBeam = teamA!.beams.find((beam) => beam.phase === "charge");
  assert(movedBeam, "1096光线在移动测试中提前结束蓄力");
  const movedBeamDx = movedBeam!.x2 - movedBeam!.x1;
  const movedBeamDy = movedBeam!.y2 - movedBeam!.y1;
  const directionCross = initialBeamVector.x * movedBeamDy - initialBeamVector.y * movedBeamDx;
  const directionScale = Math.max(1, Math.hypot(initialBeamVector.x, initialBeamVector.y) * Math.hypot(movedBeamDx, movedBeamDy));
  assert(Math.abs(movedBeam!.x1 - sub2.x) < 1e-6 && Math.abs(movedBeam!.y1 - sub2.y) < 1e-6, "1096光线发射点未跟随舰船移动");
  assert(
    Math.abs(directionCross) / directionScale < 1e-9
      && initialBeamVector.x * movedBeamDx + initialBeamVector.y * movedBeamDy > 0,
    "1096光线随舰船移动时没有保持原始发射方向",
  );
  setScenarioField(sub2, 'y', sub2.y - (90));
  teamA!.update(TICK_DT);

  runSteps(sim, 0.35);
  const chargingVisible = teamA!.beams.some((beam) => beam.phase === "charge");
  runSteps(sim, 1.2);
  const after = teamB!.hullRatio();
  const enemyFleetHpAfter = teamB!.getAllShips().reduce((sum, ship) => sum + ship.hp, 0);

  assert(chargingVisible, "1096光线未进入蓄力阶段");
  assert(after < before, "1096光线未造成伤害");
  assert(enemyFleetHpBefore - enemyFleetHpAfter >= enemyMain.maxHp * 0.25, "1096光线未命中点击坐标处的目标或伤害明显偏低");
}

function beamHitCountDamageCheck() {
  const runScenario = (hitCount: number, merged = false) => {
    const sim = new MatchSimulation({
      mode: "pvp",
      worldSize: 1440,
      teamLoadouts: {
        A: { main: "kyon", sub1: "tsuruya", sub2: "future1096" },
        B: { main: "haruhi", sub1: "koizumi", sub2: "future1096" },
      },
    });
    const sourceTeam = sim.teamA;
    const targetTeam = sim.teamB;
    sourceTeam!.split(1);
    sourceTeam!.split(2);
    const source = sourceTeam!.ships.sub2;
    setScenarioField(source, 'x', 300);
    setScenarioField(source, 'y', 700);
    setScenarioField(source, 'angle', 0);

    if (merged) {
      targetTeam!.configureFormation(0);
      assignScenario(targetTeam!.ships.main, { x: 800, y: 700 });
      assignScenario(targetTeam!.ships.sub1, { x: 818, y: 689 });
      assignScenario(targetTeam!.ships.sub2, { x: 818, y: 711 });
    } else {
      targetTeam!.configureFormation(2);
      const positions = [
        { x: 800, y: 700 },
        { x: 950, y: hitCount >= 2 ? 700 : 1040 },
        { x: 1100, y: hitCount >= 3 ? 700 : 360 },
      ];
      targetTeam!.getAllShips().forEach((ship, index) => assignScenario(ship, positions[index]));
    }

    const before = new Map(targetTeam!.getAllShips().map((ship) => [ship.id, ship.hp]));
    assert(sourceTeam!.queueBeamDirection(source, 1, 0), "命中数量测试未能创建1096光线");
    sourceTeam!.advanceBeams(sourceTeam!.beams.at(-1)!.maxLife);
    sourceTeam!.resolveChargedBeams(targetTeam!);
    return {
      targetTeam,
      damageByShip: targetTeam!.getAllShips().map((ship) => before.get(ship.id)! - ship.hp),
    };
  };

  for (const [hitCount, expectedRatio] of [[1, 0.28], [2, 0.21], [3, 0.18]]) {
    const { targetTeam, damageByShip } = runScenario(hitCount);
    targetTeam!.getAllShips().forEach((ship, index) => {
      const expected = index < hitCount ? ship.maxHp * expectedRatio : 0;
      assert(
        Math.abs(damageByShip[index] - expected) < 1e-9,
        `1096光线命中${hitCount}艘时，第${index + 1}艘伤害档位错误`,
      );
    });
  }

  const merged = runScenario(3, true);
  const mergedTotalDamage = merged.damageByShip.reduce((sum, damage) => sum + damage, 0);
  const mergedExpectedDamage = merged.targetTeam!.getAllShips().reduce(
    (sum, ship) => sum + ship.maxHp * 0.18,
    0,
  );
  assert(
    Math.abs(mergedTotalDamage - mergedExpectedDamage) < 1e-9,
    "1096光线正穿合并三舰时没有按每艘18%结算总伤害",
  );
}

function tsuruyaFlagshipActiveCheck() {
  const sim = new MatchSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: {
        main: "tsuruya",
        sub1: "haruhi",
        sub2: "koizumi",
      },
      B: {
        main: "kyon",
        sub1: "yuki",
        sub2: "future1096",
      },
    },
  });
  const teamA = sim.teamA;
  const main = teamA!.ships.main;

  setScenarioField(main, 'hp', main.maxHp * 0.6);
  teamA!.startCooldown("sub1", 10);
  const beforeHp = main.hp;
  const castOk = teamA!.castFlagshipSkill();
  assert(castOk, "鹤屋旗舰技能释放失败");

  runSteps(sim, 1);

  assert(main.hp > beforeHp + main.maxHp * 0.009, "鹤屋旗舰技能未按每秒1%最大生命恢复");
  assert(teamA!.cooldowns.sub1 < 8.1, "鹤屋旗舰技能未使技能冷却流逝速度翻倍");
}

function fireArcDensityCheck() {
  const sim = new MatchSimulation({ mode: "pvp", worldSize: 1440 });
  const ship = sim.teamA!.ships.main;
  const target = sim.teamB!.ships.main;

  setScenarioField(ship, 'x', 720);
  setScenarioField(ship, 'y', 720);
  setScenarioField(ship, 'angle', 0);
  ship.resetAttackCycle(0);
  setScenarioField(target, 'x', 860);
  setScenarioField(target, 'y', 720);
  sim.teamA!.computeVisibility(sim.teamB!);
  ship.tryAttack(sim, sim.teamB!);
  assert(sim.projectiles.length === 1, "前方射界应允许正常开火");
  const frontDamage = sim.projectiles[0].damage;
  const frontCooldown = ship.cooldown;

  discardScenarioProjectiles(sim);
  ship.resetAttackCycle(0);
  setScenarioField(target, 'x', 720);
  setScenarioField(target, 'y', 860);
  sim.teamA!.computeVisibility(sim.teamB!);
  ship.tryAttack(sim, sim.teamB!);
  assert(sim.projectiles.length === 1, "侧舷射界应允许开火");
  const broadsideDamage = sim.projectiles[0].damage;
  const broadsideCooldown = ship.cooldown;

  discardScenarioProjectiles(sim);
  ship.resetAttackCycle(0);
  setScenarioField(target, 'x', 600);
  setScenarioField(target, 'y', 720);
  sim.teamA!.computeVisibility(sim.teamB!);
  ship.tryAttack(sim, sim.teamB!);
  assert(sim.projectiles.length === 0, "舰尾 0 倍射界不应开火");

  assert(Math.abs(frontDamage - broadsideDamage) < 1e-6, "射界不应通过修改单发伤害实现");
  assert(broadsideCooldown < frontCooldown * 0.8, "1.5 倍射界未体现为更高火力密度");
}

function kyonUniformFireRateCheck() {
  const sim = new MatchSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: { main: "kyon", sub1: "haruhi", sub2: "yuki" },
      B: { main: "koizumi", sub1: "tsuruya", sub2: "future1096" },
    },
  });
  const ship = sim.teamA!.ships.main;
  const target = sim.teamB!.ships.main;
  setScenarioField(ship, 'x', 720);
  setScenarioField(ship, 'y', 720);
  setScenarioField(ship, 'angle', 0);

  const directions = [
    { x: 860, y: 720, label: "正前" },
    { x: 720, y: 860, label: "侧舷" },
    { x: 600, y: 720, label: "舰尾" },
  ];
  const expectedCooldown = 1 / (ship.effectiveFireRate() * 1.5);
  for (const direction of directions) {
    setScenarioField(target, 'x', direction.x);
    setScenarioField(target, 'y', direction.y);
    assert(Math.abs(ship.broadsideMultiplier(target) - 1.5) < 1e-6, `阿虚旗舰${direction.label}方向射速不是1.5×`);
    ship.resetAttackCycle(0);
    discardScenarioProjectiles(sim);
    sim.teamA!.computeVisibility(sim.teamB!);
    ship.tryAttack(sim, sim.teamB!);
    assert(sim.projectiles.length === 1, `阿虚旗舰${direction.label}方向未能开火`);
    assert(Math.abs(ship.cooldown - expectedCooldown) < 1e-6, `阿虚旗舰${direction.label}方向实际射速不是1.5×`);
  }
}

function haruhiHeroPowerCheck() {
  const originalRandom = Math.random;
  let randomState = 0x4845524f;
  Math.random = () => {
    randomState = Math.imul(randomState ^ (randomState >>> 15), 1 | randomState);
    randomState ^= randomState + Math.imul(randomState ^ (randomState >>> 7), 61 | randomState);
    return ((randomState ^ (randomState >>> 14)) >>> 0) / 4294967296;
  };
  try {
  const sim = new MatchSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: {
        main: "yuki",
        sub1: "haruhi",
        sub2: "kyon",
      },
      B: {
        main: "yuki",
        sub1: "koizumi",
        sub2: "tsuruya",
      },
    },
  });
  const teamA = sim.teamA;
  const teamB = sim.teamB;
  const haruhi = teamA!.ships.sub1;
  const enemyMain = sim.teamB!.ships.main;
  const enemyNearSub = teamB!.ships.sub1;
  const enemyOutside = teamB!.ships.sub2;
  sim.setCombatEnabled("A", false);
  sim.setCombatEnabled("B", false);
  teamA!.configureFormation(2);
  teamB!.configureFormation(2);

  const park = (ship: import("../../shared/game/model/ship.js").Ship, x: number, y: number) => {
    setScenarioField(ship, 'x', x);
    setScenarioField(ship, 'y', y);
    ship.followTarget({ x, y });
    ship.clearRoute();
    setScenarioField(ship, 'speed', 0);
  };
  park(haruhi, 720, 720);
  park(enemyMain, 850, 720);
  park(enemyNearSub, 920, 720);
  park(enemyOutside, 1080, 720);

  assert(teamA!.launchScout(5), "勇者之力测试未能生成己方长门战斗侦察机");
  teamA!.startCooldown("scout", 0);
  assert(teamA!.launchScout(5), "勇者之力测试未能生成己方远端对照侦察机");
  assert(teamB!.launchScout(5), "勇者之力测试未能生成敌方长门战斗侦察机");
  teamB!.startCooldown("scout", 0);
  assert(teamB!.launchScout(5), "勇者之力测试未能生成敌方远端对照侦察机");
  assert(teamA!.launchWingman(5), "勇者之力测试未能生成己方僚机");
  assert(teamB!.launchWingman(5), "勇者之力测试未能生成敌方僚机");

  const allAircraft = [
    ...teamA!.scouts,
    ...teamA!.wingmen,
    ...teamB!.scouts,
    ...teamB!.wingmen,
  ];
  for (const [index, aircraft] of allAircraft.entries()) {
    const angle = (index / allAircraft.length) * Math.PI * 2;
    setScenarioField(aircraft, 'x', 720 + Math.cos(angle) * 92);
    setScenarioField(aircraft, 'y', 720 + Math.sin(angle) * 92);
    aircraft.guideTo({ x: aircraft.x, y: aircraft.y });
    setScenarioField(aircraft, 'speed', 0);
  }
  const ownOutsideScout = teamA!.scouts.at(-1);
  const enemyOutsideScout = teamB!.scouts.at(-1);
  setScenarioField(ownOutsideScout!, 'x', 1100);
  setScenarioField(ownOutsideScout!, 'y', 1080);
  ownOutsideScout!.guideTo({ x: ownOutsideScout!.x, y: ownOutsideScout!.y });
  setScenarioField(enemyOutsideScout!, 'x', 1160);
  setScenarioField(enemyOutsideScout!, 'y', 1080);
  enemyOutsideScout!.guideTo({ x: enemyOutsideScout!.x, y: enemyOutsideScout!.y });

  const castOk = teamA!.castSubSkill("sub1");
  assert(castOk, "春日‘勇者之力’释放失败");
  assert(teamA!.cooldowns.sub1 === 10, "春日‘勇者之力’冷却不是10秒");
  assert(sim.haruhiHeroPowerEffects.length === 1, "勇者之力没有创建权威蓄力事件");
  assert(sim.haruhiHeroPowerEffects[0].phase === "charge", "勇者之力没有从蓄力阶段开始");
  assert(
    Math.abs(sim.haruhiHeroPowerEffects[0].radius - 240) < 1e-9,
    "勇者之力半径不是半个战区宽度",
  );

  runSteps(sim, 0.7);
  assert(enemyMain.canControl(), "勇者之力在蓄力完成前提前控制敌舰");
  assert(allAircraft.every((aircraft) => aircraft.alive), "勇者之力在蓄力完成前提前击毁侦察机");

  runSteps(sim, 0.15);
  const effect = sim.haruhiHeroPowerEffects[0];
  assert(effect?.phase === "shock", "勇者之力蓄力完成后没有进入冲击阶段");
  assert(enemyMain.speed === 0 && enemyNearSub.speed === 0, "勇者之力没有令范围内敌舰瞬间失速");
  assert(!enemyMain.canControl() && !enemyNearSub.canControl(), "勇者之力命中后2秒内仍可控制敌舰");
  assert(enemyOutside.canControl(), "勇者之力错误控制了范围外敌舰");
  assert(
    !sim.applyActionForSeat("B", { type: "set_throttle", shipKey: "main", throttle: 1.4 }),
    "勇者之力硬控期间仍可接受玩家操舰输入",
  );
  enemyMain.resetAttackCycle(0);
  sampleVisibility(teamB!, [...teamB!.visibleEnemyIds, haruhi.id]);
  discardScenarioProjectiles(sim);
  enemyMain.tryAttack(sim, teamA!);
  assert(sim.projectiles.length === 0, "勇者之力硬控期间敌舰仍可射击");
  assert(
    Math.abs(enemyMain.damageTakenMultiplier() - 1.2) < 1e-9,
    "勇者之力命中后没有立即施加20%易伤",
  );
  const hpBeforeAmplifiedDamage = enemyMain.hp;
  enemyMain.takeDamage(10, haruhi, sim, false);
  assert(
    Math.abs(hpBeforeAmplifiedDamage - enemyMain.hp - 12) < 1e-9,
    "勇者之力的20%易伤没有进入最终承伤结算",
  );

  for (const aircraft of allAircraft) {
    const shouldSurvive = aircraft === ownOutsideScout || aircraft === enemyOutsideScout;
    assert(
      aircraft.alive === shouldSurvive,
      shouldSurvive ? "勇者之力错误击毁了范围外侦察机" : "勇者之力没有击毁范围内的某类侦察机或僚机",
    );
  }
  assert(
    ["A", "B"].every((seat) => ["scout", "wingman"].every((kind) => (
      allAircraft.some((aircraft) => (
        aircraft.team.seat === seat
        && aircraft.kind === kind
        && effect.destroyedAircraftIds.includes(aircraft.id)
      ))
    ))),
    "勇者之力的权威事件没有记录不分敌我的全类型空中单位击毁结果",
  );

  const shockAt = enemyMain.heroPowerShock.hitAt;
  runSteps(sim, Math.max(0, shockAt + 1.95 - sim.elapsed));
  assert(!enemyMain.canControl(), "勇者之力未满2秒便提前恢复控制");
  assert(Math.abs(enemyMain.damageTakenMultiplier() - 1.2) < 1e-9, "勇者之力硬控末段易伤提前消失");
  runSteps(sim, 0.1);
  assert(enemyMain.canControl(), "勇者之力命中2秒后仍未恢复控制");
  const baseSpeed = Math.min(...teamB!.fleetMembersForShip(enemyMain).map((member) => member.baseSpeed()));
  assert(enemyMain.effectiveSpeed() < baseSpeed * 0.05, "勇者之力控制结束时航速没有从接近0开始恢复");
  runSteps(sim, 1.45);
  assert(
    Math.abs(enemyMain.effectiveSpeed() / baseSpeed - 0.5) < 0.03,
    "勇者之力后续3秒的航速恢复不是线性进行",
  );
  assert(Math.abs(enemyMain.damageTakenMultiplier() - 1.2) < 1e-9, "勇者之力减速阶段易伤提前消失");
  runSteps(sim, 1.55);
  assert(Math.abs(enemyMain.effectiveSpeed() / baseSpeed - 1) < 1e-9, "勇者之力3秒减速后航速没有恢复到100%");
  runSteps(sim, 0.1);
  assert(Math.abs(enemyMain.damageTakenMultiplier() - 1) < 1e-9, "勇者之力5秒结束后仍残留易伤");
  const snapshot = sim.serializeState();
  assert(Array.isArray(snapshot.haruhiHeroPowerEffects), "勇者之力事件没有进入共享战斗快照");
  assert(
    Math.abs(snapshot.teams.B.ships.main.heroPowerShock.speedFactor - 1) < 1e-9,
    "勇者之力恢复状态序列化错误",
  );
  } finally {
    Math.random = originalRandom;
  }
}

function haruhiFlagshipReworkCheck() {
  const sim = new ScenarioSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: { main: "haruhi", sub1: "yuki", sub2: "koizumi" },
      B: { main: "kyon", sub1: "tsuruya", sub2: "future1096" },
    },
  });
  sim.setCombatEnabled("A", false);
  sim.setCombatEnabled("B", false);
  const teamA = sim.teamA;
  const teamB = sim.teamB;
  teamA!.configureFormation(2);
  teamB!.configureFormation(2);
  const haruhi = teamA!.ships.main;
  const target = teamB!.ships.main;
  for (const ship of [...teamA!.getAllShips(), ...teamB!.getAllShips()]) {
    setScenarioField(ship, 'throttle', 0);
    setScenarioField(ship, 'speed', 0);
    ship.followTarget({ x: ship.x, y: ship.y });
    ship.clearRoute();
  }

  const baseStats = {
    speed: haruhi.effectiveSpeed(),
    turnRate: haruhi.effectiveTurnRate(),
    accel: haruhi.baseAcceleration(),
    range: haruhi.effectiveRange(),
    vision: haruhi.effectiveVision(),
    damage: haruhi.effectiveDamage(),
    fireRate: haruhi.effectiveFireRate(),
  };
  teamB!.computeVisibility(teamA!);
  assert(!teamB!.visibleEnemyIds.has(haruhi.id), "春日旗舰技能测试前置错误，本舰原本就处于敌方真实视野");
  assert(teamA!.castFlagshipSkill(), "春日旗舰技能首次释放失败");
  teamB!.computeVisibility(teamA!);
  assert(teamB!.visibleEnemyIds.has(haruhi.id), "春日旗舰技能期间没有向敌方显示主舰真实视野");
  assert(
    teamB!.visibleEnemyIds.has(teamA!.ships.sub1.id) && teamB!.visibleEnemyIds.has(teamA!.ships.sub2.id),
    "春日旗舰技能期间没有向敌方显示全部分舰的真实视野",
  );
  assert(Math.abs(teamA!.effects.haruhiBoostUntil - 16) < 1e-9, "春日全队强化没有保留原技能16秒持续时间");
  assert(Math.abs(haruhi.effectiveSpeed() / baseStats.speed - 1.15) < 1e-9, "春日旗舰技能未提升15%航速");
  assert(Math.abs(haruhi.effectiveTurnRate() / baseStats.turnRate - 1.15) < 1e-9, "春日旗舰技能未提升15%机动");
  assert(Math.abs(haruhi.baseAcceleration() / baseStats.accel - 1.15) < 1e-9, "春日旗舰技能未提升15%加速度");
  assert(Math.abs(haruhi.effectiveRange() / baseStats.range - 1.15) < 1e-9, "春日旗舰技能未提升15%射程");
  assert(Math.abs(haruhi.effectiveVision() / baseStats.vision - 1.15) < 1e-9, "春日旗舰技能未提升15%视野");
  assert(Math.abs(haruhi.effectiveDamage() / baseStats.damage - 1.15) < 1e-9, "春日旗舰技能未提升15%伤害");
  assert(Math.abs(haruhi.effectiveFireRate() / baseStats.fireRate - 1.15) < 1e-9, "春日旗舰技能未提升15%射速");

  const hpBeforeReduction = haruhi.hp;
  haruhi.takeDamage(100, null, sim, false);
  assert(Math.abs(hpBeforeReduction - haruhi.hp - 85) < 1e-9, "春日旗舰技能未减免15%伤害");
  assert(
    sim.floatingTexts.some((label) => label.textKey === "我在这里！" && label.emphasis === "announcement"),
    "春日广播没有生成醒目的全局位置文字",
  );

  for (let cast = 1; cast < HARUHI_SUPPORTS.length; cast += 1) {
    teamA!.startCooldown("flagship", 0);
    for (const ship of teamA!.getAllShips()) setScenarioField(ship, 'energy', ship.maxEnergy);
    assert(teamA!.castFlagshipSkill(), `春日旗舰技能第${cast + 1}次释放失败`);
  }
  assert(teamA!.haruhiFlagship.supporters.size === 4, "春日四次使用没有找到四种不重复的常驻支援");
  assert(
    HARUHI_SUPPORTS.every((id) => teamA!.haruhiFlagship.supporters.has(id)),
    "春日常驻支援集合不完整",
  );
  assert(Math.abs(HARUHI_ESPER_ORBIT_SPEED - 1.44) < 1e-9, "超能力者光球公转速度没有提升为原来的两倍");

  runSteps(sim, 6.05);
  assert(teamA!.scouts.length === 1, "宇宙人没有每6秒释放一架战斗僚机");
  assert(teamA!.scouts.every((scout) => scout.combatCapable), "宇宙人释放的僚机没有长门旗舰战斗能力");
  assert(
    teamA!.scouts.every((scout) => scout.damage === 16 && scout.vision === CHARACTER_DEFS.yuki.stats.vision),
    "宇宙人僚机属性未与长门旗舰战斗僚机保持一致",
  );

  runSteps(sim, 4.7);
  assert(teamA!.beams.filter((beam) => beam.phase === "charge").length === 3, "未来人没有以0.3秒间隔错开发射三发1096光线");
  assert(teamA!.beams.every((beam) => Math.abs(beam.maxLife - 1.05) < 1e-9), "未来人光线没有复用1096蓄力规则");

  const orb = (teamA!.serialize().haruhiFlagship as NonNullable<import("../../shared/protocol/battle-state.types.js").BattleTeam["haruhiFlagship"]>).esperOrb;
  assert(orb && Math.abs(Math.hypot(orb.x - haruhi.x, orb.y - haruhi.y) - haruhi.effectiveVision()) < 1e-6, "超能力者光球没有在春日视野半径上公转");
  assert(Math.abs(orb!.absorbRadius - orb!.radius * 3) < 1e-9, "超能力者光球的子弹吸收半径不是自身半径的三倍");

  const radialX = (orb!.x - haruhi.x) / orb!.orbitRadius;
  const radialY = (orb!.y - haruhi.y) / orb!.orbitRadius;
  setScenarioField(target, 'x', orb!.x + radialX * 90);
  setScenarioField(target, 'y', orb!.y + radialY * 90);
  setScenarioField(target, 'angle', Math.atan2(haruhi.y - target.y, haruhi.x - target.x));
  target.resetAttackCycle(0);
  sampleVisibility(teamB!, [haruhi.id]);
  const haruhiHpBeforeOrb = haruhi.hp;
  discardScenarioProjectiles(sim);
  target.tryAttack(sim, teamA!);
  assert(sim.projectiles.length === 1, "超能力者光球测试未生成敌方子弹");
  for (let step = 0; step < 120 && sim.projectiles.length > 0; step += 1) {
    sim.updateProjectiles(TICK_DT);
  }
  assert(sim.projectiles.length === 0 && haruhi.hp === haruhiHpBeforeOrb, "超能力者光球没有吸收附近的敌方子弹");

  setScenarioField(haruhi, 'x', 560);
  setScenarioField(haruhi, 'y', 720);
  setScenarioField(haruhi, 'angle', 0);
  setScenarioField(haruhi, 'speed', haruhi.effectiveSpeed() * throttleForGear(2) + 1);
  setScenarioField(haruhi, 'throttle', throttleForGear(2));
  haruhi.followTarget({ x: 1000, y: haruhi.y });
  setScenarioField(target, 'x', haruhi.x - haruhi.radius - target.radius + 6);
  setScenarioField(target, 'y', haruhi.y);
  target.followTarget({ x: target.x, y: target.y });
  const hpBeforeRearContact = target.hp;
  sim.update(TICK_DT);
  assert(!target.forcedKnockback, "异世界人支援被舰尾碰撞错误触发");
  assert(target.hp === hpBeforeRearContact, "异世界人舰尾碰撞错误造成了伤害");
  assert((teamA!.serialize().haruhiFlagship as NonNullable<import("../../shared/protocol/battle-state.types.js").BattleTeam["haruhiFlagship"]>).otherworlderReady, "异世界人舰尾碰撞错误消耗了8秒冷却");

  setScenarioField(haruhi, 'x', 560);
  setScenarioField(haruhi, 'y', 720);
  setScenarioField(haruhi, 'speed', haruhi.effectiveSpeed() * throttleForGear(2) + 1);
  haruhi.followTarget({ x: 1000, y: haruhi.y });
  setScenarioField(target, 'x', haruhi.x);
  setScenarioField(target, 'y', haruhi.y + haruhi.radius + target.radius - 6);
  target.followTarget({ x: target.x, y: target.y });
  const hpBeforeSideContact = target.hp;
  sim.update(TICK_DT);
  assert(!target.forcedKnockback, "异世界人支援被侧面碰撞错误触发");
  assert(target.hp === hpBeforeSideContact, "异世界人侧面碰撞错误造成了伤害");
  assert((teamA!.serialize().haruhiFlagship as NonNullable<import("../../shared/protocol/battle-state.types.js").BattleTeam["haruhiFlagship"]>).otherworlderReady, "异世界人侧面碰撞错误消耗了8秒冷却");

  setScenarioField(haruhi, 'x', 560);
  setScenarioField(haruhi, 'y', 720);
  setScenarioField(haruhi, 'speed', 0);
  setScenarioField(haruhi, 'throttle', 0);
  haruhi.followTarget({ x: haruhi.x, y: haruhi.y });
  setScenarioField(target, 'x', haruhi.x + haruhi.radius + target.radius - 1);
  setScenarioField(target, 'y', haruhi.y);
  target.followTarget({ x: target.x, y: target.y });
  const hpBeforeStationaryBowContact = target.hp;
  sim.update(TICK_DT);
  assert(!target.forcedKnockback, "异世界人支援被原地调整后的舰首接触错误触发");
  assert(target.hp === hpBeforeStationaryBowContact, "异世界人原地舰首接触错误造成了伤害");
  assert((teamA!.serialize().haruhiFlagship as NonNullable<import("../../shared/protocol/battle-state.types.js").BattleTeam["haruhiFlagship"]>).otherworlderReady, "异世界人原地舰首接触错误消耗了8秒冷却");

  setScenarioField(haruhi, 'x', 560);
  setScenarioField(haruhi, 'y', 720);
  setScenarioField(haruhi, 'speed', haruhi.effectiveSpeed() * throttleForGear(2) - 2);
  haruhi.followTarget({ x: haruhi.x, y: haruhi.y });
  setScenarioField(target, 'x', haruhi.x + haruhi.radius + target.radius - 1);
  setScenarioField(target, 'y', haruhi.y);
  target.followTarget({ x: target.x, y: target.y });
  const hpBeforeSlowBowContact = target.hp;
  sim.update(TICK_DT);
  assert(!target.forcedKnockback, "异世界人支援在未达到二档实际航速时错误触发");
  assert(target.hp === hpBeforeSlowBowContact, "异世界人低速舰首接触错误造成了伤害");
  assert((teamA!.serialize().haruhiFlagship as NonNullable<import("../../shared/protocol/battle-state.types.js").BattleTeam["haruhiFlagship"]>).otherworlderReady, "异世界人低速舰首接触错误消耗了8秒冷却");

  setScenarioField(haruhi, 'x', 560);
  setScenarioField(haruhi, 'y', 720);
  setScenarioField(haruhi, 'speed', haruhi.effectiveSpeed() * throttleForGear(2) + 1);
  setScenarioField(haruhi, 'throttle', throttleForGear(2));
  haruhi.followTarget({ x: 1000, y: haruhi.y });
  setScenarioField(target, 'x', haruhi.x + haruhi.radius * 3.2);
  setScenarioField(target, 'y', haruhi.y + haruhi.radius * 1.05);
  target.followTarget({ x: target.x, y: target.y });
  const hpBeforeImpact = target.hp;
  const impactStartX = target.x;
  const impactStartY = target.y;
  const impactDistance = Math.hypot(target.x - haruhi.x, target.y - haruhi.y);
  assert(
    impactDistance > haruhi.radius + target.radius + 10
      && impactDistance < haruhi.radius * HARUHI_OTHERWORLDER_AURA_FORWARD_RADIUS_MULTIPLIER,
    "异世界人扩大气场测试没有把目标放在舰体碰撞外、气场碰撞内",
  );
  sim.update(TICK_DT);
  assert(target.forcedKnockback, "异世界人扩大后的前方气场没有触发强制击退");
  const knockbackDeltaX = target.forcedKnockback!.toX - target.forcedKnockback!.fromX;
  const knockbackDeltaY = target.forcedKnockback!.toY - target.forcedKnockback!.fromY;
  const knockbackLength = Math.hypot(knockbackDeltaX, knockbackDeltaY);
  const actualContactDistance = Math.hypot(
    target.forcedKnockback!.fromX - haruhi.x,
    target.forcedKnockback!.fromY - haruhi.y,
  );
  const expectedImpactDirection = {
    x: (target.forcedKnockback!.fromX - haruhi.x) / actualContactDistance,
    y: (target.forcedKnockback!.fromY - haruhi.y) / actualContactDistance,
  };
  assert(
    Math.abs(knockbackDeltaX / knockbackLength - expectedImpactDirection.x) < 1e-6
      && Math.abs(knockbackDeltaY / knockbackLength - expectedImpactDirection.y) < 1e-6,
    "异世界人气场没有按实际碰撞角方向击退",
  );
  assert(
    Math.abs(hpBeforeImpact - target.hp - target.maxHp * HARUHI_OTHERWORLDER_DAMAGE_RATIO) < 1e-6,
    "异世界人碰撞伤害不符合15%最大生命口径",
  );
  assert(!(teamA!.serialize().haruhiFlagship as NonNullable<import("../../shared/protocol/battle-state.types.js").BattleTeam["haruhiFlagship"]>).otherworlderReady, "异世界人碰撞后没有进入8秒冷却");
  runSteps(sim, HARUHI_OTHERWORLDER_KNOCKBACK_DURATION * 0.5);
  const projectedKnockback = (target.x - impactStartX) * expectedImpactDirection.x
    + (target.y - impactStartY) * expectedImpactDirection.y;
  assert(projectedKnockback > haruhi.effectiveVision() * 0.45, "异世界人击退距离明显不足一个视野");
  runSteps(sim, HARUHI_OTHERWORLDER_KNOCKBACK_DURATION * 0.6);
  assert(!target.forcedKnockback, "异世界人击退完成后仍在锁定敌方控制");
  assert(target.speed < 2, "异世界人击退完成后敌舰没有从接近零速重新加速");

  sampleScenarioTime(sim, { elapsed: Math.max(sim.elapsed, teamA!.effects.haruhiBoostUntil) });
  for (const ship of teamA!.getAllShips()) {
    setScenarioField(ship, 'x', 120);
    setScenarioField(ship, 'y', 120);
  }
  for (const ship of teamB!.getAllShips()) {
    setScenarioField(ship, 'x', 1240);
    setScenarioField(ship, 'y', 1240);
  }
  teamB!.computeVisibility(teamA!);
  assert(
    teamA!.getAllShips().every((ship) => !teamB!.visibleEnemyIds.has(ship.id)),
    "春日旗舰技能结束后己方舰队仍被敌方全图真实看见",
  );
}

function asakuraFlagshipCheck() {
  const sim = new MatchSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: {
        main: "asakura",
        sub1: "haruhi",
        sub2: "yuki",
      },
      B: {
        main: "tsuruya",
        sub1: "kyon",
        sub2: "koizumi",
      },
    },
  });
  const teamA = sim.teamA;
  const teamB = sim.teamB;
  const ownMain = teamA!.ships.main;
  const enemyMain = teamB!.ships.main;
  const enemySub1 = teamB!.ships.sub1;
  sim.setCombatEnabled("A", false);
  sim.setCombatEnabled("B", false);

  const enemyFlagOk = teamB!.castFlagshipSkill();
  teamB!.split(1);
  const enemySubOk = teamB!.castSubSkill("sub1");
  assert(enemyFlagOk && enemySubOk, "朝仓旗舰测试前置敌方增益释放失败");
  runSteps(sim, TICK_DT);

  for (const ship of [...teamA!.getAllShips(), ...teamB!.getAllShips()]) {
    setScenarioField(ship, 'speed', 0);
    setScenarioField(ship, 'throttle', 0);
    ship.followTarget({ ...ship.command, x: ship.x });
    ship.followTarget({ ...ship.command, y: ship.y });
    ship.clearRoute();
  }
  setScenarioField(enemyMain, 'x', ownMain.x + 500);
  setScenarioField(enemyMain, 'y', ownMain.y);
  enemyMain.followTarget({ x: enemyMain.x, y: enemyMain.y });
  setScenarioField(enemySub1, 'x', ownMain.x + 900);
  setScenarioField(enemySub1, 'y', ownMain.y);
  enemySub1.followTarget({ x: enemySub1.x, y: enemySub1.y });
  sim.teamA!.computeVisibility(sim.teamB!);
  assert(!sim.teamA!.visibleEnemyIds.has(enemyMain.id), "朝仓旗舰测试布置错误，敌方应处于视野外");

  const castOk = teamA!.castFlagshipSkill();
  assert(castOk, "朝仓旗舰技能释放失败");
  sim.teamA!.computeVisibility(sim.teamB!);

  assert(teamB!.effects.sponsorUntil > sim.elapsed, "朝仓旗舰技能仍在施放瞬间净化敌方团队增益");
  assert(enemySub1.hasEffect("reliableUntil"), "朝仓旗舰技能仍在施放瞬间净化敌方舰船增益");
  assert(!sim.teamA!.visibleEnemyIds.has(enemyMain.id), "朝仓旗舰技能仍在施放瞬间全图揭示敌方");

  const firstWave = teamA!.visionWaveSkill.waves[0];
  assert(firstWave, "朝仓旗舰技能未立即发射首个视野波");
  assert(firstWave.speed === 480, "朝仓视野波未使用全场统一的固定传播速度");
  assert(firstWave.width >= 1440 * 0.11, "朝仓视野波宽度未提升到原来的两倍");

  let seenByFirstWave = false;
  for (let step = 0; step < Math.ceil(1.4 / TICK_DT); step += 1) {
    sim.update(TICK_DT);
    if (teamA!.visibleEnemyIds.has(enemyMain.id)) seenByFirstWave = true;
  }
  assert(seenByFirstWave, "朝仓视野波扫过敌舰时未获得真实视野");
  assert(!teamA!.visibleEnemyIds.has(enemyMain.id), "朝仓视野波离开后仍持续保留敌舰视野");
  assert(teamB!.effects.sponsorUntil <= sim.elapsed, "朝仓视野波扫到敌舰后未清除团队主动增益");
  assert(enemySub1.hasEffect("reliableUntil"), "尚未被视野波扫到的敌舰被提前净化");

  runSteps(sim, 0.7);
  assert(!enemySub1.hasEffect("reliableUntil"), "敌舰被视野波扫到后未清除自身主动增益");
  assert(sim.floatingTexts.some((item) => item.textKey === "净化"), "视野波净化生效时未显示反馈");

  runSteps(sim, 4.2);
  assert(teamA!.visionWaveSkill.sequence === 6, "朝仓旗舰技能未在6秒内按每秒一次发射6个视野波");
  assert((teamA!.serialize().visionWaves as readonly unknown[]).length > 0, "朝仓视野波未进入单人/多人共享序列化状态");
  runSteps(sim, 3);
  assert(!teamA!.hasActiveVisionWaveSkill(), "朝仓旗舰技能超过6秒后仍保持激活");
  assert(teamA!.visionWaveSkill.waves.length === 0, "朝仓旗舰技能结束后仍残留过期视野波");
}

function asakuraAllyCleanseCheck() {
  for (const seat of ["A", "B"] as const) {
    const sim = new ScenarioSimulation({
      mode: "pvp",
      teamLoadouts: {
        A: { main: "asakura", sub1: "kyon", sub2: "yuki" },
        B: { main: "asakura", sub1: "kyon", sub2: "yuki" },
      },
    });
    const team = sim.teamBySeat(seat);
    team!.split(1);
    team!.split(2);
    const source = team!.ships.main;
    const ally = team!.ships.sub1;
    const distant = team!.ships.sub2;
    setScenarioField(source, 'x', 400);
    setScenarioField(source, 'y', setScenarioField(ally, 'y', setScenarioField(distant, 'y', 720)));
    setScenarioField(ally, 'x', 700);
    setScenarioField(distant, 'x', 1300);
    for (const ship of [source, ally, distant]) {
      ship.silenceUntil(10);
      applyHaruhiHeroPowerShock(ship, 0);
      setScenarioField(ship, 'collisionSlowUntil', 5);
      for (let hit = 0; hit < 3; hit += 1) {
        ship.registerClawHit({ sourceSeat: seat === "A" ? "B" : "A", triggerHits: 4, markDuration: 8 }, sim);
      }
      ship.activateTimedEffect("reliableUntil", (10) - ship.team.match.elapsed);
    }
    // 沉默期间不能主动施法，此处只激活波纹以验证已经发出的波的驱散行为。
    source.clearTimedEffect("silencedUntil", false);
    resetHaruhiHeroPowerShock(source);
    assert(team!.castFlagshipSkill(), "朝仓友军驱散测试未能发射视野波");
    sampleScenarioTime(sim, { elapsed: 0.5 });
    sim.resolveVisionWavePurges();
    assert(!ally.isSilenced() && ally.heroPowerShock.recoveryUntil === 0, "波带没有驱散友军沉默、震慑、减速与易伤");
    assert(ally.collisionSlowUntil === 0 && ally.clawMarks.stacks === 0, "波带没有驱散碰撞减速与猫爪印记");
    assert(distant.isSilenced() && distant.clawMarks.stacks === 3, "尚未被波带扫到的友军被提前驱散");
    assert(ally.hasEffect("reliableUntil"), "驱散误清除了正面增益");
    assert(sim.floatingTexts.some((item) => item.textKey === "净化"), "友军驱散没有显示反馈");
  }
}

function asakuraSimultaneousSkillPurgeCheck() {
  const bladeSim = new MatchSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: { main: "haruhi", sub1: "asakura", sub2: "yuki" },
      B: { main: "asakura", sub1: "koizumi", sub2: "tsuruya" },
    },
  });
  const bladeTeam = bladeSim.teamA;
  const purgingTeam = bladeSim.teamB;
  const asakuraSub = bladeTeam!.ships.sub1;
  bladeTeam!.split(1);

  assert(
    bladeSim.applyActionForSeat("A", { type: "cast_sub_skill", shipKey: "sub1" }),
    "同tick净化测试前置刀锋女王释放失败",
  );
  assert(
    bladeSim.applyActionForSeat("B", { type: "cast_flagship_skill" } as import("../../shared/protocol/match-actions.js").MatchAction),
    "同tick净化测试前置朝仓旗舰技能释放失败",
  );
  assert(asakuraSub.hasEffect("bladeQueenUntil"), "朝仓旗舰技能仍在施放瞬间清除刀锋女王");
  setScenarioField(asakuraSub, 'x', purgingTeam!.ships.main.x);
  setScenarioField(asakuraSub, 'y', purgingTeam!.ships.main.y);
  asakuraSub.followTarget({ x: asakuraSub.x, y: asakuraSub.y });
  asakuraSub.clearRoute();
  setScenarioField(asakuraSub, 'speed', 0);
  setScenarioField(asakuraSub, 'throttle', 0);
  runSteps(bladeSim, TICK_DT);
  assert(!asakuraSub.hasEffect("bladeQueenUntil"), "朝仓视野波扫到目标后未清除刀锋女王");

  const mirrorSim = new MatchSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: { main: "asakura", sub1: "haruhi", sub2: "yuki" },
      B: { main: "asakura", sub1: "koizumi", sub2: "tsuruya" },
    },
  });
  const mirrorMainA = mirrorSim.teamA!.ships.main;
  const mirrorMainB = mirrorSim.teamB!.ships.main;
  setScenarioField(mirrorMainA, 'x', setScenarioField(mirrorMainB, 'x', 720));
  setScenarioField(mirrorMainA, 'y', setScenarioField(mirrorMainB, 'y', 720));
  for (const ship of [mirrorMainA, mirrorMainB]) {
    ship.followTarget({ x: ship.x, y: ship.y });
    ship.clearRoute();
    setScenarioField(ship, 'speed', 0);
    setScenarioField(ship, 'throttle', 0);
  }
  assert(
    mirrorSim.applyActionForSeat("A", { type: "cast_flagship_skill" } as import("../../shared/protocol/match-actions.js").MatchAction),
    "朝仓镜像测试A方技能释放失败",
  );
  assert(
    mirrorSim.applyActionForSeat("B", { type: "cast_flagship_skill" } as import("../../shared/protocol/match-actions.js").MatchAction),
    "朝仓镜像测试B方技能释放失败",
  );
  assert(
    mirrorSim.teamA!.hasActiveVisionWaveSkill()
      && mirrorSim.teamB!.hasActiveVisionWaveSkill()
      && mirrorSim.teamA!.visionWaveSkill.waves.length === 1
      && mirrorSim.teamB!.visionWaveSkill.waves.length === 1,
    "朝仓镜像同tick释放仍受座位处理顺序影响",
  );
  runSteps(mirrorSim, TICK_DT);
  assert(
    !mirrorSim.teamA!.hasActiveVisionWaveSkill() && !mirrorSim.teamB!.hasActiveVisionWaveSkill(),
    "双方视野波同帧互相扫到时仍受A/B席结算顺序影响",
  );
}

function asakuraBladeQueenCheck() {
  const sim = new ScenarioSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: {
        main: "haruhi",
        sub1: "asakura",
        sub2: "yuki",
      },
      B: {
        main: "kyon",
        sub1: "koizumi",
        sub2: "tsuruya",
      },
    },
  });
  const teamA = sim.teamA;
  const teamB = sim.teamB;
  const sub1 = teamA!.ships.sub1;
  const enemyMain = teamB!.ships.main;
  const baseSpeed = sub1.baseSpeed();

  teamA!.split(1);
  teamB!.split(1);
  teamB!.split(2);
  sim.setCombatEnabled("A", false);
  sim.setCombatEnabled("B", false);
  setScenarioField(sub1, 'energy', sub1.maxEnergy);
  setScenarioField(sub1, 'x', 720);
  setScenarioField(sub1, 'y', 720);
  sub1.followTarget({ ...sub1.command, x: sub1.x });
  sub1.followTarget({ ...sub1.command, y: sub1.y });
  sub1.clearRoute();
  sub1.resetAttackCycle(999);
  const originalEffectRadius = sub1.radius + 4;
  const originalHitRadius = originalEffectRadius + enemyMain.radius;
  const expandedHitRadius = originalEffectRadius * BLADE_QUEEN_RANGE_MULTIPLIER + enemyMain.radius;
  setScenarioField(enemyMain, 'x', sub1.x + (originalHitRadius + expandedHitRadius) / 2);
  setScenarioField(enemyMain, 'y', 720);
  enemyMain.followTarget({ ...enemyMain.command, x: enemyMain.x });
  enemyMain.followTarget({ ...enemyMain.command, y: enemyMain.y });
  enemyMain.clearRoute();
  enemyMain.resetAttackCycle(999);
  for (const enemy of [teamB!.ships.sub1, teamB!.ships.sub2]) {
    setScenarioField(enemy, 'x', 1200);
    setScenarioField(enemy, 'y', enemy.key === "sub1" ? 260 : 1080);
    enemy.followTarget({ x: enemy.x, y: enemy.y });
    enemy.clearRoute();
    enemy.resetAttackCycle(999);
  }

  const castOk = teamA!.castSubSkill("sub1");
  assert(castOk, "朝仓分舰技能释放失败");
  assert(sub1.baseSpeed() > baseSpeed * 1.3, "朝仓分舰技能未显著提升速度");
  assert(BLADE_QUEEN_RANGE_MULTIPLIER === 1.25, "刀锋女王作用范围未扩大25%");

  const fullSpeed = sub1.effectiveSpeed();
  const damageScenarios = [
    { speed: 0, label: "静止" },
    { speed: fullSpeed * throttleForGear(2), label: "二档" },
    { speed: fullSpeed * (throttleForGear(2) + throttleForGear(3)) * 0.5, label: "二至三档中间速度" },
    { speed: fullSpeed * throttleForGear(3), label: "三档" },
    { speed: fullSpeed * (throttleForGear(3) + throttleForGear(4)) * 0.5, label: "三至四档中间速度" },
    { speed: fullSpeed * throttleForGear(4), label: "四档" },
  ];
  for (const [index, scenario] of damageScenarios.entries()) {
    if (index > 0) sampleScenarioTime(sim, { elapsed: sim.elapsed + (0.02) });
    setScenarioField(sub1, 'speed', scenario.speed);
    setScenarioField(enemyMain, 'hp', enemyMain.maxHp);
    sim.resolveBladeQueenContacts();
    assert(
      Math.abs(enemyMain.maxHp - enemyMain.hp - enemyMain.maxHp * 0.15) < 1e-7,
      `刀锋女王${scenario.label}接触伤害不是固定15%`,
    );
    const afterHit = enemyMain.hp;
    sim.resolveBladeQueenContacts();
    assert(enemyMain.hp === afterHit, "刀锋同一秒内重复结算接触伤害");
    sampleScenarioTime(sim, { elapsed: sim.elapsed + (0.99) });
    sim.resolveBladeQueenContacts();
    assert(enemyMain.hp === afterHit, "刀锋不足一秒便重复结算伤害");
  }

  sampleScenarioTime(sim, { elapsed: sim.elapsed + (1.01) });
  setScenarioField(enemyMain, 'x', sub1.x + expandedHitRadius + 0.01);
  const hpBeforeMiss = enemyMain.hp;
  sim.resolveBladeQueenContacts();
  assert(enemyMain.hp === hpBeforeMiss, "刀锋女王在扩大后的作用范围外仍错误命中敌舰");
}

function asakuraBladeQueenFlightCheck() {
  const setup = () => {
    const sim = new ScenarioSimulation({ mode: "pvp", teamLoadouts: {
      A: { main: "future1096", sub1: "asakura", sub2: "yuki" },
      B: { main: "haruhi", sub1: "koizumi", sub2: "kyon" },
    } });
    sim.teamA!.configureFormation(2);
    const ship = sim.teamA!.ships.sub1;
    assignScenario(ship, { x: 720, y: 720, angle: 0, speed: 0, throttle: 0, route: null, command: { x: 720, y: 720 } });
    assert(sim.teamA!.castSubSkill("sub1"), "刀锋飞行测试施放失败");
    return { sim, ship, minimum: CHARACTER_DEFS.asakura.stats.speed * 1.45 * throttleForGear(3) };
  };
  for (const scenario of ["P档到点", "一档", "能量耗尽", "撞击减速", "眩晕", "震慑禁控", "震慑恢复减速", "防御形态减速", "转弯减速", "旧击退"]) {
    const { sim, ship, minimum } = setup();
    assert(ship.speed >= minimum, "开启刀锋未立即达到三档满能量航速");
    setScenarioField(ship, 'speed', 0);
    if (scenario === "一档") setScenarioField(ship, 'throttle', throttleForGear(1));
    if (scenario === "能量耗尽") setScenarioField(ship, 'energy', 0);
    if (scenario === "撞击减速") setScenarioField(ship, 'collisionSlowUntil', 3);
    if (scenario === "眩晕") ship.stunUntil(2);
    if (scenario.startsWith("震慑")) {
      applyHaruhiHeroPowerShock(ship, 0);
      assert(ship.speed >= minimum, "震慑施加瞬间把刀锋航速归零");
      if (scenario === "震慑恢复减速") sampleScenarioTime(sim, { elapsed: 2.1 });
    }
    if (scenario === "防御形态减速") {
      sim.teamA!.switchFuture1096Form();
      sim.teamA!.switchFuture1096Form();
    }
    if (scenario === "转弯减速") ship.setBezierRoute(600, 820, 400, 720, throttleForGear(1), false);
    if (scenario === "旧击退") ship.beginForcedKnockback({ startedAt: 0, endsAt: 0.6, fromX: 720, fromY: 720, toX: 620, toY: 720 });
    if (ship.isControlLocked()) {
      assert(!ship.canControl(), "刀锋错误解除禁控权限");
      for (const action of [
        matchActions.setThrottle({ shipKey: "sub1", throttle: 1.4 }),
        matchActions.setRoute({ shipKey: "sub1", endX: 500, endY: 900 }),
        matchActions.launchScout({ shipKey: "sub1", zoneId: 5 }),
        matchActions.castSubSkill({ shipKey: "sub1" }),
      ]) assert(!applyMatchAction(sim.teamA!, action), "刀锋禁控期间错误放行操作");
      ship.tryAttack(sim, sim.teamB!);
      assert(sim.projectiles.length === 0, "刀锋禁控期间仍能射击");
    }
    for (let tick = 0; tick < 10; tick += 1) {
      const previous = { x: ship.x, y: ship.y, angle: ship.angle };
      ship.update(TICK_DT);
      assert(ship.speed >= minimum - 1e-9, `刀锋${scenario}未保持航速下限`);
      assert(Math.hypot(ship.x - previous.x, ship.y - previous.y) >= minimum * TICK_DT - 1e-9, `刀锋${scenario}没有持续前飞`);
      if (ship.isControlLocked()) assert(ship.angle === previous.angle && ship.x > previous.x, "刀锋受控时改变了朝向或没有前飞");
      sampleScenarioTime(sim, { elapsed: sim.elapsed + (TICK_DT) });
    }
    assert(!ship.forcedKnockback, "刀锋未清除旧击退，存在坐标回跳风险");
  }
  for (const end of ["到期", "涤除"]) {
    const { sim, ship } = setup();
    ship.stunUntil(20);
    if (end === "到期") sampleScenarioTime(sim, { elapsed: 10 });
    else ship.clearActiveSkillBuffs({ preserveCurrentTick: false });
    const previousX = ship.x;
    ship.update(TICK_DT);
    assert(ship.speed === 0 && ship.x === previousX, `刀锋${end}后没有恢复眩晕停船`);
  }
  const { ship, minimum } = setup();
  setScenarioField(ship, 'throttle', throttleForGear(4));
  ship.followTarget({ x: 1200, y: 720 });
  setScenarioField(ship, 'speed', minimum * throttleForGear(4));
  ship.update(TICK_DT);
  assert(ship.speed > minimum, "刀锋航速下限错误变成上限，阻止四档飞行");

  const contact = setup();
  contact.sim.teamB!.configureFormation(2);
  const orb = contact.sim.teamB!.ships.sub1;
  assert(contact.sim.teamB!.castSubSkill("sub1"), "刀锋受击测试未开启古泉光球");
  setScenarioField(orb, 'x', contact.ship.x + 10);
  setScenarioField(orb, 'y', contact.ship.y);
  sampleOrbSweep(orb, contact.ship.x - 60, contact.ship.y);
  contact.sim.resolveKoizumiOrbContacts();
  assert(contact.ship.isSilenced(), "刀锋错误免除了光球沉默");
  assert(!contact.ship.forcedKnockback && contact.ship.speed >= contact.minimum, "光球撞击打断刀锋飞行");
  updateKoizumiImpactWaves(contact.sim);
  assert(contact.ship.isControlLocked() && contact.ship.speed >= contact.minimum, "真实撞击波未保留眩晕与刀锋航速");
  const contactX = contact.ship.x;
  contact.ship.update(TICK_DT);
  assert(contact.ship.x - contactX >= contact.minimum * TICK_DT - 1e-9, "刀锋在真实撞击波眩晕下停止前飞");

  const ram = setup();
  ram.sim.teamB!.configureFormation(2);
  const haruhi = ram.sim.teamB!.ships.main;
  assignScenario(haruhi, { x: ram.ship.x - 40, y: ram.ship.y, angle: 0, speed: haruhi.effectiveSpeed() });
  unlockSupport(ram.sim.teamB!, ["otherworlder"], 0, () => 0);
  const hpBefore = ram.ship.hp;
  ram.sim.resolveHaruhiOtherworlderContacts();
  assert(ram.ship.hp < hpBefore, "刀锋错误免除了异世界冲撞伤害");
  assert(!ram.ship.forcedKnockback && ram.ship.speed >= ram.minimum, "异世界冲撞打断刀锋飞行");
}

function shamisenCatPawCheck() {
  const sim = new ScenarioSimulation({
    mode: "pvp",
    worldSize: 1440,
    teamLoadouts: {
      A: { main: "haruhi", sub1: "shamisen", sub2: "koizumi" },
      B: { main: "kyon", sub1: "tsuruya", sub2: "yuki" },
    },
  });
  const teamA = sim.teamA;
  const teamB = sim.teamB;
  teamA!.split(1);
  teamB!.split(1);
  teamB!.split(2);
  const shamisen = teamA!.ships.sub1;
  const target = teamB!.ships.main;

  setScenarioField(shamisen, 'x', 560);
  setScenarioField(shamisen, 'y', 720);
  setScenarioField(shamisen, 'angle', 0);
  shamisen.followTarget({ x: shamisen.x, y: shamisen.y });
  shamisen.clearRoute();
  setScenarioField(target, 'x', 700);
  setScenarioField(target, 'y', 720);
  setScenarioField(target, 'angle', Math.PI);
  target.followTarget({ x: target.x, y: target.y });
  target.clearRoute();
  for (const ship of [teamB!.ships.sub1, teamB!.ships.sub2]) {
    setScenarioField(ship, 'x', 1200);
    setScenarioField(ship, 'y', ship.key === "sub1" ? 1200 : 1240);
    ship.followTarget({ x: ship.x, y: ship.y });
    ship.clearRoute();
  }
  sampleVisibility(teamA!, [target.id]);

  const baseFireRate = shamisen.effectiveFireRate();
  const cast = teamA!.castSubSkill("sub1");
  assert(cast, "三味线分舰技能释放失败");
  assert(shamisen.hasEffect("catPawUntil"), "三味线分舰技能没有进入猫爪弹状态");
  assert(teamA!.cooldowns.sub1 === CHARACTER_DEFS.shamisen.subSkill.cooldown, "三味线技能冷却未引用角色定义");
  assert(
    Math.abs(shamisen.effectiveFireRate() / baseFireRate - 1.15) < 1e-9,
    "三味线分舰技能未使射速提升15%",
  );

  const hpBefore = target.hp;
  const shotDamage = shamisen.effectiveDamage();
  const triggerHits = CHARACTER_DEFS.shamisen.subSkill.triggerHits;
  assert(triggerHits === 4, "三味线抓痕引爆次数不是4次");
  for (let hit = 1; hit <= triggerHits; hit += 1) {
    shamisen.resetAttackCycle(0);
    discardScenarioProjectiles(sim);
    shamisen.tryAttack(sim, teamB!);
    assert(sim.projectiles.length === 1, `三味线第${hit}发猫爪弹未生成`);
    const projectile = sim.projectiles[0];
    assert(projectile.visualKind === "cat_paw", "技能期间子弹没有切换为猫爪外观");
    setScenarioField(projectile, 'x', target.x);
    setScenarioField(projectile, 'y', target.y);
    projectile.targetX = target.x;
    projectile.targetY = target.y;
    projectile.resolveImpact(sim);
    setScenarioField(projectile, 'alive', false);

    if (hit < triggerHits) {
      assert(target.clawMarks.stacks === hit, `第${hit}次命中后的抓痕层数异常`);
      assert((target.serialize().clawMarks as { stacks: number }).stacks === hit, "抓痕层数未进入权威快照");
    }
  }

  const expectedLoss = shotDamage * triggerHits + CHARACTER_DEFS.shamisen.subSkill.burstDamage;
  assert(Math.abs((hpBefore - target.hp) - expectedLoss) < 1e-7, "三味线四层抓痕没有结算预期爆发伤害");
  assert(target.clawMarks.stacks === 0, "三味线四层爆发后没有清空抓痕计数");

  shamisen.resetAttackCycle(0);
  discardScenarioProjectiles(sim);
  shamisen.tryAttack(sim, teamB!);
  const expiringProjectile = sim.projectiles[0];
  setScenarioField(expiringProjectile, 'x', target.x);
  setScenarioField(expiringProjectile, 'y', target.y);
  expiringProjectile.resolveImpact(sim);
  assert(target.clawMarks.stacks === 1, "三味线爆发后的新抓痕无法重新计数");
  sampleScenarioTime(sim, { elapsed: sim.elapsed + (CHARACTER_DEFS.shamisen.subSkill.markDuration + 0.01) });
  assert(target.activeClawMarks().stacks === 0, "三味线抓痕超过持续时间后没有消退");

  sampleScenarioTime(sim, { tick: sim.tick + (1) });
  teamA!.clearActiveSkillBuffsForShip(shamisen);
  assert(!shamisen.hasEffect("catPawUntil"), "朝仓净化逻辑无法移除三味线猫爪弹增益");
  assert(Math.abs(shamisen.effectiveFireRate() - baseFireRate) < 1e-9, "三味线技能结束后射速增益没有移除");
}

function shamisenFlagshipHuntCheck() {
  const originalRandom = Math.random;
  try {
    Math.random = () => 0.37;
    const sim = new MatchSimulation({
      mode: "pvp",
      worldSize: 1440,
      teamLoadouts: {
        A: { main: "shamisen", sub1: "koizumi", sub2: "yuki" },
        B: { main: "haruhi", sub1: "kyon", sub2: "tsuruya" },
      },
    });
    const teamA = sim.teamA;
    const teamB = sim.teamB;
    teamA!.split(1);
    teamA!.split(2);
    teamB!.split(1);
    teamB!.split(2);

    const hunter = teamA!.ships.main;
    const targetId = teamA!.shamisenHunt.targetId;
    const target = teamB!.getAllShips().find((ship) => ship.id === targetId);
    const decoy = teamB!.getAllShips().find((ship) => ship !== target);
    assert(target?.alive, "三味线旗舰开局没有生成有效猎杀目标");
    assert(CHARACTER_DEFS.shamisen.flagshipSkill.type === "passive", "三味线“猫爪印记”没有配置为被动旗舰技能");

    setScenarioField(hunter, 'x', 500);
    setScenarioField(hunter, 'y', 720);
    setScenarioField(hunter, 'angle', Math.PI / 2);
    hunter.clearRoute();
    setScenarioField(target!, 'x', 820);
    setScenarioField(target!, 'y', 720);
    target!.clearRoute();
    setScenarioField(decoy!, 'x', 650);
    setScenarioField(decoy!, 'y', 720);
    decoy!.clearRoute();

    sampleVisibility(teamA!, []);
    assert(
      teamA!.pickTargetFor(hunter, teamB!) === null,
      "猎杀标记在没有真实视野时错误允许舰队射击",
    );
    assert(!teamA!.visibleEnemyIds.has(target!.id), "猎杀标记错误写入真实视野集合");

    sampleVisibility(teamA!, [...teamA!.visibleEnemyIds, decoy!.id]);
    assert(teamA!.pickTargetFor(hunter, teamB!) === decoy, "不可见猎杀目标错误压过了可见敌舰");
    sampleVisibility(teamA!, [...teamA!.visibleEnemyIds, target!.id]);
    assert(teamA!.pickTargetFor(hunter, teamB!) === target, "猎杀目标进入真实视野后没有获得最高锁定优先级");

    const targetHpBefore = target!.hp;
    target!.takeDamage(25, hunter, sim, { kind: DAMAGE_KIND.PROJECTILE });
    assert(Math.abs(target!.hp - (targetHpBefore - 37.5)) < 1e-9, "猎杀目标没有受到子弹1.5倍伤害");
    const attackEffectHpBefore = target!.hp;
    target!.takeDamage(25, hunter, sim, { kind: DAMAGE_KIND.ATTACK_EFFECT });
    assert(
      Math.abs(target!.hp - (attackEffectHpBefore - 37.5)) < 1e-9,
      "猎杀目标没有受到攻击命中特效的1.5倍伤害",
    );
    for (const [kind, label] of [
      [DAMAGE_KIND.SKILL, "伤害技能"],
      [DAMAGE_KIND.STATUS_EFFECT, "状态效果"],
      [DAMAGE_KIND.COLLISION, "碰撞"],
    ] as const) {
      const hpBefore = target!.hp;
      target!.takeDamage(25, hunter, sim, { kind });
      assert(Math.abs(target!.hp - (hpBefore - 25)) < 1e-9, `猫爪印记错误放大了${label}伤害`);
    }
    const decoyHpBefore = decoy!.hp;
    decoy!.takeDamage(25, hunter, sim, { kind: DAMAGE_KIND.PROJECTILE });
    assert(Math.abs(decoy!.hp - (decoyHpBefore - 25)) < 1e-9, "猫爪印记错误放大了非目标伤害");

    sampleVisibility(teamA!, []);
    setScenarioField(target!, 'hp', 29);
    target!.takeDamage(20, hunter, sim, { kind: DAMAGE_KIND.PROJECTILE });
    assert(!target!.alive, "猎杀目标在致命1.5倍伤害后仍存活");
    assert(sim.shamisenHuntKillEffects.length === 1, "猎杀目标被击毁时没有生成专属击杀特效状态");
    assert(sim.shamisenHuntKillEffects[0].targetId === target!.id, "猎杀击杀特效没有绑定被击毁目标");
    assert(
      teamA!.shamisenHunt.targetId !== target!.id
        && teamB!.getAllShips().some((ship) => ship.alive && ship.id === teamA!.shamisenHunt.targetId),
      "猎杀目标被击毁后没有自动轮换到下一艘存活敌舰",
    );
    const snapshot = sim.serializeState();
    assert(snapshot.teams.A.shamisenHunt.damageMultiplier === 1.5, "猎杀倍率未同步至权威快照");
    assert(snapshot.teams.A.shamisenHunt.targetId === teamA!.shamisenHunt.targetId, "猎杀目标没有进入权威快照");
    assert(snapshot.shamisenHuntKillEffects.length === 1, "猎杀击杀特效没有进入权威快照");
    assert(!snapshot.teams.A.visibleEnemyIds.includes(teamA!.shamisenHunt.targetId!), "新猎杀标记错误授予了真实视野");

    const formationSim = new MatchSimulation({
      mode: "pvp",
      worldSize: 1440,
      teamLoadouts: {
        A: { main: "shamisen", sub1: "koizumi", sub2: "yuki" },
        B: { main: "haruhi", sub1: "kyon", sub2: "tsuruya" },
      },
    });
    const formationTarget = formationSim.teamB!.getAllShips().find(
      (ship) => ship.id === formationSim.teamA!.shamisenHunt.targetId,
    );
    const fleetHpBefore = formationSim.teamB!.getAllShips().reduce((sum, ship) => sum + ship.hp, 0);
    formationTarget!.takeDamage(
      25,
      formationSim.teamA!.ships.main,
      formationSim,
      { kind: DAMAGE_KIND.PROJECTILE },
    );
    const fleetHpAfter = formationSim.teamB!.getAllShips().reduce((sum, ship) => sum + ship.hp, 0);
    assert(Math.abs(fleetHpBefore - fleetHpAfter - 37.5) < 1e-9, "猎杀1.5倍伤害在编队分摊时发生了重复倍率");
  } finally {
    Math.random = originalRandom;
  }
}

export function runRulesSuite() {
  closeRangeCombatCheck();
  speedAndEnergyRuleCheck();
  throttleGearCheck();
  boundaryRouteThrottleCheck();
  removedBrakeCheck();
  autoScoutCheck();
  yukiBurstScoutStabilityCheck();
  yukiFlagshipCombatScoutCheck();
  splitFormationCheck();
  initialSpawnPositionCheck();
  initialFormationStabilityCheck();
  future1096FormSwitchCheck();
  flagshipLossAutoSplitCheck();
  skippedSplitLevelCheck();
  yukiPassiveCheck();
  koizumiFlagshipBarrierCheck();
  koizumiBarrierChargesCheck();
  koizumiOrbRamCheck();
  koizumiControlImmunityCheck();
  koizumiImpactWaveCheck();
  beamSkillCheck();
  beamHitCountDamageCheck();
  tsuruyaFlagshipActiveCheck();
  fireArcDensityCheck();
  kyonUniformFireRateCheck();
  haruhiHeroPowerCheck();
  haruhiFlagshipReworkCheck();
  asakuraFlagshipCheck();
  asakuraAllyCleanseCheck();
  asakuraSimultaneousSkillPurgeCheck();
  asakuraBladeQueenCheck();
  asakuraBladeQueenFlightCheck();
  shamisenFlagshipHuntCheck();
  shamisenCatPawCheck();
}

// 场景先采样运动起点，再放到碰撞终点；不直接伪造组件的历史字段。
function sampleOrbSweep(ship: import("../../shared/game/model/ship.js").Ship, x: number, y: number) {
  const end = { x: ship.x, y: ship.y };
  setScenarioField(ship, 'x', x);
  setScenarioField(ship, 'y', y);
  sampleKoizumiOrbMotion(ship);
  setScenarioField(ship, 'x', end.x);
  setScenarioField(ship, 'y', end.y);
}
