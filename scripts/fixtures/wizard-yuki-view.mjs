import assert from "node:assert/strict";
import { ScenarioSimulation, sampleScenarioTime } from "../core-tests/scenario-simulation.mjs";
import { WIZARD_YUKI_CONFIG } from "../../shared/game/characters/wizard-yuki/config.js";

// 只供本地验收使用；通过真实战斗世界与场景时间样本构造外星魔法使·长门生命周期快照。
export function createWizardYukiViewFixture() {
  const sim = new ScenarioSimulation({
    mode: "pvp",
    aiSeats: [],
    teamLoadouts: {
      A: { main: "wizard_yuki", sub1: "future1096", sub2: "koizumi" },
      B: { main: "haruhi", sub1: "wizard_yuki", sub2: "yuki" },
    },
  });

  sim.setCombatEnabled("A", false);
  sim.setCombatEnabled("B", false);

  sim.teamA.ships.main.displaceTo(360, 720);
  sim.teamA.ships.main.followTarget({ x: 360, y: 720 }, 0);
  sim.teamB.ships.main.displaceTo(620, 720);
  sim.teamB.ships.main.followTarget({ x: 620, y: 720 }, Math.PI);

  // 启动一次主舰侦察以产出纳米僚机
  assert.equal(sim.teamA.launchScout(5, { sourceShipKey: "main" }), true);
  // 推进占卜水晶球，生成私有预测回波
  const divinationElapsed = 0.5;
  sampleScenarioTime(sim, { elapsed: divinationElapsed, tick: 15 });
  const radarA = sim.teamA.serializeRadarPassive();
  const baseMainState = sim.serializeState();

  // 分离 B 队并连续施放 1/3 -> 2/3 -> 3/3 节拍
  sim.teamB.configureFormation(2);
  const wizardSub = sim.teamB.ships.sub1;
  wizardSub.displaceTo(920, 680);
  wizardSub.followTarget({ x: 920, y: 680 }, Math.PI);
  sim.teamA.ships.main.displaceTo(520, 680);
  sim.teamA.ships.main.followTarget({ x: 520, y: 680 }, 0);
  const beforeBeat1 = sim.serializeState();

  // 给 A 队补一架侦察机靠近 B 队副舰供木马劫持
  sim.teamA.energy = sim.teamA.maxEnergy;
  sim.teamA.startCooldown("scout", 0);
  sim.teamA.launchScout(5, { sourceShipKey: "main" });
  const enemyScout = sim.teamA.scouts[sim.teamA.scouts.length - 1];
  if (enemyScout) {
    enemyScout.displaceTo(860, 680);
  }

  sim.teamB.energy = sim.teamB.maxEnergy;
  sim.teamB.startCooldown("sub1", 0);
  assert.equal(sim.teamB.castSubSkill("sub1", { targetX: 520, targetY: 680 }), true);
  const afterBeat1 = sim.serializeState();

  sim.teamB.energy = sim.teamB.maxEnergy;
  sim.teamB.startCooldown("sub1", 0);
  assert.equal(sim.teamB.castSubSkill("sub1", { targetX: 520, targetY: 680 }), true);
  const afterBeat2 = sim.serializeState();

  sim.teamB.energy = sim.teamB.maxEnergy;
  sim.teamB.startCooldown("sub1", 0);
  assert.equal(sim.teamB.castSubSkill("sub1", { targetX: 520, targetY: 680 }), true);
  const laserCharge = sim.serializeState();

  // 推进超过 1.09s 蓄力进入照射阶段
  const fireElapsed = sim.elapsed + WIZARD_YUKI_CONFIG.inferno.laser.chargeSeconds + 0.1;
  sampleScenarioTime(sim, { elapsed: fireElapsed, tick: sim.tick + 36 });
  sim.update(1 / 30);
  const laserFire = sim.serializeState();

  // 构造古泉主舰复刻单飞门禁夹具
  const koizumiSim = new ScenarioSimulation({
    mode: "pvp",
    aiSeats: [],
    teamLoadouts: {
      A: { main: "wizard_yuki", sub1: "koizumi", sub2: "kyon" },
      B: { main: "haruhi", sub1: "yuki", sub2: "tsuruya" },
    },
  });
  koizumiSim.setCombatEnabled("A", false);
  koizumiSim.setCombatEnabled("B", false);
  const koizumiAttached = koizumiSim.serializeState();
  koizumiSim.teamA.configureFormation(2);
  const koizumiSolo = koizumiSim.serializeState();

  // 构造一个包含占卜阵、纳米僚机、木马电弧、闪电链与超粗激光的综合渲染夹具帧
  const renderScene = structuredClone(laserFire);
  renderScene.teams.A.radarSweep = renderScene.teams.A.radarSweep || {
    mode: "divination",
    active: true,
    maxRadius: WIZARD_YUKI_CONFIG.flagship.divination.maxRadius,
    sourceShipId: renderScene.teams.A.ships.main.id,
    angle: 0.4,
    angularVelocity: -(Math.PI * 2) / WIZARD_YUKI_CONFIG.flagship.divination.rotationSeconds,
    rotationSeconds: WIZARD_YUKI_CONFIG.flagship.divination.rotationSeconds,
    sampledAt: renderScene.elapsed,
  };
  const sampleContact = {
    id: renderScene.teams.B.ships.main.id,
    targetId: renderScene.teams.B.ships.main.id,
    x: 680,
    y: 720,
    angle: Math.PI,
    predictedX: 590,
    predictedY: 700,
    horizonSeconds: WIZARD_YUKI_CONFIG.flagship.divination.predictionHorizonSeconds,
    kind: "afterimage",
    characterId: renderScene.teams.B.ships.main.characterId,
    clarity: 0.85,
    uncertainty: 18,
    landingUncertainty: 28,
    distanceRatio: 0.45,
    detectedAt: renderScene.elapsed - 0.1,
    expiresAt: renderScene.elapsed + 2.3,
    seed: 12345,
  };
  const sceneRadar = {
    ...renderScene.teams.A.radarSweep,
    identifyRadius: WIZARD_YUKI_CONFIG.flagship.divination.identifyRadius,
    contacts: [sampleContact],
  };
  if (!Array.isArray(renderScene.teams.B.wizardInfernoEffects)) {
    renderScene.teams.B.wizardInfernoEffects = [];
  }
  renderScene.teams.B.wizardInfernoEffects.push(
    {
      id: 9001,
      kind: "lightning",
      sourceShipId: renderScene.teams.B.ships.sub1.id,
      x1: 920,
      y1: 680,
      x2: 520,
      y2: 680,
      blocked: false,
      startedAt: renderScene.elapsed - 0.05,
      expiresAt: renderScene.elapsed + 0.17,
    },
    {
      id: 9002,
      kind: "hijack_pulse",
      sourceShipId: renderScene.teams.B.ships.sub1.id,
      x: 920,
      y: 680,
      radius: 260,
      startedAt: renderScene.elapsed - 0.1,
      expiresAt: renderScene.elapsed + 0.35,
    },
  );
  // 让渲染测试帧中 B 队对 A 可见，以完整检验所有图元绘制
  renderScene.teams.A.visibleEnemyIds = [
    renderScene.teams.B.ships.main.id,
    renderScene.teams.B.ships.sub1.id,
    renderScene.teams.B.ships.sub2.id,
    ...(renderScene.teams.B.scouts || []).map((s) => s.id),
  ];

  return {
    sim,
    states: {
      baseMainState,
      beforeBeat1,
      afterBeat1,
      afterBeat2,
      laserCharge,
      laserFire,
      koizumiAttached,
      koizumiSolo,
      renderScene,
    },
    radarA: radarA || sceneRadar,
    sceneRadar,
  };
}
