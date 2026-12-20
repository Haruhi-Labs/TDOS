import assert from "node:assert/strict";
import { MatchSimulation } from "../shared/game-core.js";
import { applyStatePatch, createStatePatch, quantizeNetworkState } from "../shared/network-patch.js";
import { Scout } from "../shared/game/model/scout.js";
import { castStarringInferno, isHijackedDrone } from "../shared/game/characters/wizard-yuki/inferno-runtime.js";
import { DEFAULT_WORLD_SIZE, TICK_DT } from "../shared/game/foundation/constants.js";
import { defaultFfaSpawns, defaultTeamSpawns } from "../shared/game/runtime/match-topology.js";
import { setScenarioField } from "./core-tests/ship-fixture.mjs";

function makeFfaFleets(loadouts) {
  const spawns = defaultFfaSpawns(loadouts.length, DEFAULT_WORLD_SIZE);
  return loadouts.map((loadout, idx) => ({
    seat: `F${idx + 1}`,
    sideId: `solo_${idx + 1}`,
    name: `混战_F${idx + 1}`,
    loadout,
    spawn: { ...spawns[idx] },
  }));
}

function make2v2Fleets(loadouts) {
  const spawns = defaultTeamSpawns("2v2", DEFAULT_WORLD_SIZE);
  return [
    { seat: "A1", sideId: "side1", name: "蓝方_A1", loadout: loadouts[0], spawn: { ...spawns.side1[0] } },
    { seat: "A2", sideId: "side1", name: "蓝方_A2", loadout: loadouts[1], spawn: { ...spawns.side1[1] } },
    { seat: "B1", sideId: "side2", name: "红方_B1", loadout: loadouts[2], spawn: { ...spawns.side2[0] } },
    { seat: "B2", sideId: "side2", name: "红方_B2", loadout: loadouts[3], spawn: { ...spawns.side2[1] } },
  ];
}

function verifyLastUnitGuardInFfa() {
  const match = new MatchSimulation({
    battleMode: "ffa_elimination",
    formatId: "ffa",
    seed: 910,
    fleets: makeFfaFleets([
      { main: "haruhi", sub1: "wizard_yuki", sub2: "kyon" },
      { main: "haruhi", sub1: "kyon", sub2: "shamisen" },
      { main: "haruhi", sub1: "yuki", sub2: "koizumi" },
      { main: "haruhi", sub1: "asakura", sub2: "tsuruya" },
    ]),
  });
  for (const seat of match.seatOrder) {
    match.setCombatEnabled(seat, false);
    match.setAiEnabled(seat, false);
  }
  const team1 = match.teamBySeat("F1");
  const team2 = match.teamBySeat("F2");
  team1.split(1);
  team1.split(2);
  const yuki = team1.ships.sub1;
  setScenarioField(yuki, "x", 720);
  setScenarioField(yuki, "y", 720);

  // F2 仅剩场上最后 1 架侦察机。
  for (const ship of team2.getAllShips()) {
    if (ship.alive) ship.takeDamage(ship.maxHp * 10, yuki, match);
  }
  const lastScout = new Scout(team2, 760, 720, { pattern: "zone", zone: match.zoneById(5), speed: 62, life: 28 });
  team2.addScout(lastScout);
  assert.equal(lastScout.alive, true);

  assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
  assert.equal(lastScout.alive, false, "敌席最后唯一存活无人机应被直接过载击毁而非临时劫持");
  assert.equal(isHijackedDrone(lastScout), false);
}

function verifyHolderEliminationReturnsHijackedDrone() {
  const match = new MatchSimulation({
    battleMode: "team_elimination",
    formatId: "2v2",
    seed: 911,
    fleets: make2v2Fleets([
      { main: "haruhi", sub1: "wizard_yuki", sub2: "kyon" },
      { main: "haruhi", sub1: "yuki", sub2: "koizumi" },
      { main: "haruhi", sub1: "kyon", sub2: "shamisen" },
      { main: "haruhi", sub1: "asakura", sub2: "tsuruya" },
    ]),
  });
  for (const seat of match.seatOrder) {
    match.setCombatEnabled(seat, false);
    match.setAiEnabled(seat, false);
  }
  const teamA1 = match.teamBySeat("A1");
  const teamB1 = match.teamBySeat("B1");
  teamA1.split(1);
  teamA1.split(2);
  const yuki = teamA1.ships.sub1;
  setScenarioField(yuki, "x", 720);
  setScenarioField(yuki, "y", 720);
  const bScout = new Scout(teamB1, 760, 720, { pattern: "zone", zone: match.zoneById(5), speed: 62, life: 28 });
  teamB1.addScout(bScout);

  assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
  assert.equal(bScout.team, teamA1);

  // 击沉 A1 全部舰船后走完整 match.update(TICK_DT)，验证同帧先归还木马机再完成淘汰判定。
  for (const ship of teamA1.getAllShips()) {
    if (ship.alive) ship.takeDamage(ship.maxHp * 10, teamB1.ships.main, match);
  }
  match.update(TICK_DT);
  assert.equal(bScout.team, teamB1, "持有者阵亡后同帧应先归还原席位木马机");
  assert.equal(teamA1.getAllShips().some((s) => s.alive), false, "持有者 A1 应无存活舰船");
  assert.equal(teamA1.scouts.some((s) => s.alive), false, "归还后持有者 A1 不得残留木马机");
  assert.equal(match.outcome, null, "友军 A2 仍存活时蓝方整体尚未判负");

  // 继续击沉 A2 后，走完整 match.update(TICK_DT) 验证红方胜出。
  const teamA2 = match.teamBySeat("A2");
  for (const ship of teamA2.getAllShips()) {
    if (ship.alive) ship.takeDamage(ship.maxHp * 10, teamB1.ships.main, match);
  }
  match.update(TICK_DT);
  assert.equal(match.outcome?.winnerSideId, "side2", "蓝方最后一席淘汰后应判定红方获胜");
}

function verifyMultiWizardMutualExclusionAndCrossSideLaserClear() {
  const match = new MatchSimulation({
    battleMode: "ffa_elimination",
    formatId: "ffa",
    seed: 913,
    fleets: makeFfaFleets([
      { main: "haruhi", sub1: "wizard_yuki", sub2: "kyon" },
      { main: "haruhi", sub1: "wizard_yuki", sub2: "shamisen" },
      { main: "haruhi", sub1: "yuki", sub2: "koizumi" },
      { main: "haruhi", sub1: "asakura", sub2: "tsuruya" },
    ]),
  });
  for (const seat of match.seatOrder) {
    match.setCombatEnabled(seat, false);
    match.setAiEnabled(seat, false);
  }
  const f1 = match.teamBySeat("F1");
  const f2 = match.teamBySeat("F2");
  const f3 = match.teamBySeat("F3");
  f1.split(1);
  f1.split(2);
  f2.split(1);
  f2.split(2);
  const yuki1 = f1.ships.sub1;
  const yuki2 = f2.ships.sub1;
  setScenarioField(yuki1, "x", 600);
  setScenarioField(yuki1, "y", 720);
  setScenarioField(yuki2, "x", 640);
  setScenarioField(yuki2, "y", 720);

  const zone5 = match.zoneById(5);
  const f3Scout = new Scout(f3, 620, 720, { pattern: "zone", zone: zone5, speed: 62, life: 28 });
  f3.addScout(f3Scout);

  // F1 劫持 F3 的侦察机后，F2 外星长门不能重复劫持同一架飞机。
  assert.equal(castStarringInferno(yuki1, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
  assert.equal(f3Scout.team, f1);
  assert.equal(isHijackedDrone(f3Scout), true);
  assert.equal(castStarringInferno(yuki2, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
  assert.equal(f3Scout.team, f1, "已被 F1 劫持的木马机不得被 F2 重复劫持");

  // 2v2 跨阵营超粗激光无差别航空净空且不误伤友军舰船。
  const teamMatch = new MatchSimulation({
    battleMode: "team_elimination",
    formatId: "2v2",
    seed: 914,
    fleets: make2v2Fleets([
      { main: "haruhi", sub1: "wizard_yuki", sub2: "kyon" },
      { main: "haruhi", sub1: "yuki", sub2: "koizumi" },
      { main: "haruhi", sub1: "kyon", sub2: "shamisen" },
      { main: "haruhi", sub1: "asakura", sub2: "tsuruya" },
    ]),
  });
  for (const seat of teamMatch.seatOrder) {
    teamMatch.setCombatEnabled(seat, false);
    teamMatch.setAiEnabled(seat, false);
  }
  const a1 = teamMatch.teamBySeat("A1");
  const a2 = teamMatch.teamBySeat("A2");
  const b1 = teamMatch.teamBySeat("B1");
  a1.split(1);
  a1.split(2);
  const yuki = a1.ships.sub1;
  const allyShip = a2.ships.main;
  setScenarioField(yuki, "x", 300);
  setScenarioField(yuki, "y", 720);
  setScenarioField(allyShip, "x", 500);
  setScenarioField(allyShip, "y", 720);
  allyShip.setThrottle(0);
  allyShip.setFlightSpeed(0);
  allyShip.clearRoute();
  const allyHp = allyShip.hp;

  const sA1 = new Scout(a1, 420, 720, { pattern: "zone", zone: teamMatch.zoneById(5), speed: 62, life: 28 });
  const sA2 = new Scout(a2, 460, 720, { pattern: "zone", zone: teamMatch.zoneById(5), speed: 62, life: 28 });
  const sB1 = new Scout(b1, 560, 720, { pattern: "zone", zone: teamMatch.zoneById(5), speed: 62, life: 28 });
  a1.addScout(sA1);
  a2.addScout(sA2);
  b1.addScout(sB1);

  assert.equal(castStarringInferno(yuki, { targetX: 100, targetY: 720 }, { cost: 56 }), true);
  assert.equal(castStarringInferno(yuki, { targetX: 100, targetY: 720 }, { cost: 56 }), true);
  assert.equal(castStarringInferno(yuki, { targetX: 900, targetY: 720 }, { cost: 56 }), true);
  for (let tick = 0; tick < 40; tick += 1) teamMatch.update(TICK_DT);
  assert.equal(sA1.alive, false, "超粗激光应摧毁己方无人机");
  assert.equal(sA2.alive, false, "超粗激光应摧毁友军无人机");
  assert.equal(sB1.alive, false, "超粗激光应摧毁敌军无人机");
  assert.equal(allyShip.hp, allyHp, "超粗激光不得误伤友军舰船");
}

function verifyMultiFleetPatchRoundTrip() {
  const match = new MatchSimulation({
    battleMode: "ffa_elimination",
    formatId: "ffa",
    seed: 912,
    fleets: makeFfaFleets([
      { main: "wizard_yuki", sub1: "haruhi", sub2: "kyon" },
      { main: "haruhi", sub1: "wizard_yuki", sub2: "shamisen" },
      { main: "haruhi", sub1: "yuki", sub2: "koizumi" },
      { main: "haruhi", sub1: "asakura", sub2: "tsuruya" },
    ]),
  });
  for (const seat of match.seatOrder) {
    match.setCombatEnabled(seat, false);
    match.setAiEnabled(seat, false);
  }
  const f2 = match.teamBySeat("F2");
  f2.split(1);
  f2.split(2);
  const yuki = f2.ships.sub1;
  setScenarioField(yuki, "x", 500);
  setScenarioField(yuki, "y", 720);

  let previous = quantizeNetworkState(match.serializeState());
  for (let tick = 0; tick < 360; tick += 1) {
    if (tick === 20 || tick === 40 || tick === 60) {
      f2.startCooldown("sub1", 0);
      setScenarioField(yuki, "energy", 170);
      assert.equal(f2.castSubSkill("sub1", { targetX: 900, targetY: 720 }), true);
    }
    match.update(TICK_DT);
    const current = quantizeNetworkState(match.serializeState());
    const patch = createStatePatch(previous, current);
    const restored = applyStatePatch(previous, patch);
    assert.deepEqual(restored, current, `四席 tick=${tick} 差量往返必须一致`);
    previous = current;
  }
}

verifyLastUnitGuardInFfa();
verifyHolderEliminationReturnsHijackedDrone();
verifyMultiWizardMutualExclusionAndCrossSideLaserClear();
verifyMultiFleetPatchRoundTrip();
console.log("多舰队外星魔法使·长门专项验证通过");
