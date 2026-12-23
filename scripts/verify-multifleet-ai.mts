
const { RuleSimulation } = await import("./core-tests/rule-simulation.mjs");
import assert from "node:assert/strict";
const {
  DEFAULT_WORLD_SIZE,
  TICK_DT,
  throttleForGear,
  __resetEntityIds,
} = await import("../shared/game-core.js");
const { createSeededRng } = await import("../shared/game/foundation/rng.js");
const { buildZones, clamp } = await import("../shared/game/foundation/math.js");
const { CHARACTER_ASSEMBLY } = await import("../shared/game/characters/assembly/character-assembly.js");
const { Team } = await import("../shared/game/model/team.js");
const { Scout } = await import("../shared/game/model/scout.js");
const { Projectile } = await import("../shared/game/model/projectile.js");
const { ProjectileSystem } = await import("../shared/game/systems/projectile-system.js");
const {
  normalizeAiSeats,
  isSupportedAiTopology,
  assertSupportedAiSeatsForTopology,
} = await import("../shared/game/model/model-support.js");
const {
  defaultFfaSpawns,
  defaultTeamSpawns,
  normalizeMatchTopology,
} = await import("../shared/game/runtime/match-topology.js");
const {
  createFleetRegistry,
  createSeatAiRngMap,
} = await import("../shared/game/runtime/fleet-registry.js");
const { createHostileView } = await import("../shared/game/adapters/combat-targets.js");
const { BATTLE_MODE_CAPABILITIES, resolveBattleMode } = await import("../shared/game/runtime/battle-mode.js");
import { ROOM_FORMATS } from "../shared/protocol/room-formats.js";
const { isNonContactPrior } = await import("../shared/game/ai/policy/algorithms/evaluation.js");
const { buildShamisenHuntTactics } = await import("../shared/game/ai/policy/tactics/shamisen-hunt.js");
const {
  OBSERVATION_SCHEMA,
  MULTI_FLEET_OBSERVATION_SCHEMA,
  buildObservation,
  buildMultiFleetObservation,
  observeEnemySpawn,
  observeEnemySpawns,
} = await import("../shared/game/ai/bridge/observation.js");
const { createActionPort } = await import("../shared/game/ai/bridge/action-port.js");
const { createAiRunner } = await import("../shared/game/ai/bridge/runner.js");
const { aiActions } = await import("../shared/game/ai/actions.js");
const {
  resolveAiParams,
  validateAiParamsForSeats,
  resolveSeatAiParams,
} = await import("../shared/game/ai/params/index.js");
const { ObservationView } = await import("../shared/game/ai/policy/observation-view.js");
const {
  createPolicyProgram,
  POLICY_PROGRAM_EFFECTS,
} = await import("../shared/game/ai/policy/policy-program.js");
const { updateRadarPassive } = await import("../shared/game/characters/yuki/radar-port.js");
const { ensureShamisenHuntTarget } = await import("../shared/game/characters/shamisen/hunt.js");
const { setScenarioField } = await import("./core-tests/ship-fixture.mjs");

function makeFleetConfig(seat: string, sideId: string, loadout: Record<"main" | "sub1" | "sub2", string>, spawn: { x: number; y: number; facing: number }) {
  return {
    seat,
    sideId,
    name: `舰队_${seat}`,
    loadout,
    spawn,
  };
}

// 递归检查观测 DTO：只允许纯数据、严禁实体实例、函数、动作端口或随机源泄漏，且全部冻结。
function assertPureFrozenDto(value: unknown, path = "root", seen = new Set()) {
  if (value === null || value === undefined) return;
  const kind = typeof value;
  assert.notEqual(kind, "function", `${path} 不得包含函数或实体方法`);
  assert.notEqual(kind, "symbol", `${path} 不得包含 symbol`);
  if (kind !== "object") return;
  assert.equal(seen.has(value), false, `${path} 不得包含循环引用`);
  seen.add(value);
  assert.equal(Object.isFrozen(value), true, `${path} 必须冻结不可写`);
  const proto = Object.getPrototypeOf(value);
  assert.ok(
    Array.isArray(value) || proto === Object.prototype || proto === null,
    `${path} 必须是普通对象或数组，不得包含实体类实例`,
  );
  if (!Array.isArray(value)) {
    for (const forbidden of ["submit", "fork", "takeDamage", "setBezierRoute", "match", "team", "rng", "port"]) {
      assert.equal(Object.hasOwn(value, forbidden), false, `${path} 不得泄露内部能力或引用字段 ${forbidden}`);
    }
  }
  for (const [key, child] of Object.entries(value)) {
    assertPureFrozenDto(child, `${path}.${key}`, seen);
  }
  seen.delete(value);
}

// 多舰队 AI 边界测试宿主：复用真实 Team/Ship/Scout/Projectile 与舰队注册表，不绕过生产开局校验。
type BattleRuntime = import("../shared/game/runtime/battle-runtime.js").BattleRuntime;
type FleetHost = { -readonly [Key in keyof BattleRuntime]: BattleRuntime[Key] } & {
  topology: ReturnType<typeof normalizeMatchTopology>;
  serializeTeams(): Record<string, import("../shared/protocol/battle-state.types.js").BattleTeam>;
  hostileView(seat: string): ReturnType<typeof createHostileView>;
  refreshVisibility(): void;
  recordedActions: {seat: string; action: unknown}[];
  recordedAttacks: {seat: string; kind: string; hitCount: number}[];
  recordedDamage: {sourceSeat: string | null; targetSeat: string | null; targetId?: number | null; amount: number; kind: string}[];
  recordedShipLosses: string[];
  spawnedProjectiles: import("../shared/game/model/projectile.js").Projectile[];
};
function createMultiFleetAiHost(topology: ReturnType<typeof normalizeMatchTopology>, { seed = 601, publicEnemySpawns = false } = {}) {
  const worldSize = DEFAULT_WORLD_SIZE;
  const zones = buildZones(worldSize);
  const rng = createSeededRng(seed);
  const projectiles = new ProjectileSystem((profile) => new Projectile(profile as ConstructorParameters<typeof Projectile>[0]));
  const recordedActions: {seat: string; action: unknown}[] = [];
  const recordedAttacks: { seat: string; kind: string; hitCount: number }[] = [];
  const recordedDamage: { sourceSeat: string | null; targetSeat: string | null; targetId?: number | null; amount: number; kind: string }[] = [];
  const recordedShipLosses: string[] = [];

  const hostData = {
    worldSize,
    mapPadding: 34,
    elapsed: 0,
    tick: 0,
    zones,
    rng,
    aiRng: createSeatAiRngMap(rng, topology.seatOrder),
    entityIds: { value: 1 },
    rules: CHARACTER_ASSEMBLY.rules,
    shipEffects: CHARACTER_ASSEMBLY.shipEffects,
    projectShip: CHARACTER_ASSEMBLY.projectShip,
    publicEnemySpawns,
    bunnyHaruhiActive: false,
    recordedActions,
    recordedAttacks,
    recordedDamage,
    recordedShipLosses,
    get projectiles() {
      return projectiles.items;
    },
    clampX(x: number, padding = 0) { return clamp(x, padding, worldSize - padding); },
    clampY(y: number, padding = 0) { return clamp(y, padding, worldSize - padding); },
    zoneById(zoneId: number) {
      const safeId = clamp(Number(zoneId) || 5, 1, 9);
      return zones.find((zone) => zone.id === safeId) || zones[4];
    },
    recordAction(seat: string, action: unknown) { recordedActions.push({ seat, action }); },
    recordAttack(seat: string, kind: string, hitCount = 0) { recordedAttacks.push({ seat, kind, hitCount }); },
    recordDamage(source: {team?: { seat: string }}, target: {team?: {seat: string}; id: number}, amount: number, kind: string) {
      recordedDamage.push({
        sourceSeat: source?.team?.seat || null,
        targetSeat: target?.team?.seat || null,
        amount,
        kind,
      });
    },
    recordShipLoss(seat: string) { recordedShipLosses.push(seat); },
    spawnFloatingText() {},
    spawnFloatingTextKey() {},
    spawnAnnouncementKey() {},
    spawnBurst() {},
    spawnProjectile(profile: ConstructorParameters<typeof import("../shared/game/model/projectile.js").Projectile>[0]) { return projectiles.spawn(profile); },
    discardProjectilesFrom(sourceId: number) { projectiles.discardFrom(sourceId); },
  };
  const host = hostData as typeof hostData & FleetHost;

  const teams = topology.fleets.map((fleet) => new Team(
    host,
    fleet.seat,
    fleet.name,
    fleet.spawn.x,
    fleet.spawn.y,
    fleet.spawn.facing,
    {
      loadout: fleet.loadout,
      sideId: fleet.sideId,
      presentation: fleet.presentation,
    },
  ));
  const registry = createFleetRegistry(topology, teams);
  const hostileViews = new Map(
    topology.seatOrder.map((seat: string) => [seat, createHostileView(registry, seat)]),
  );

  host.topology = topology;
  host.seatOrder = registry.seatOrder;
  host.relations = registry.relations;
  host.allTeams = () => registry.allTeams();
  host.teamBySeat = (seat: string) => registry.teamBySeat(seat);
  host.alliedTeamsOf = (seat: string) => registry.alliedTeamsOf(seat);
  host.enemyTeamsOf = (seat: string) => registry.enemyTeamsOf(seat);
  host.hostilePairs = () => registry.hostilePairs();
  host.hostileUnorderedPairs = () => registry.hostileUnorderedPairs();
  host.enemyTeamBySeat = (seat: string) => registry.enemyTeamBySeat(seat);
  host.hostileView = (seat: string) => hostileViews.get(seat)!;
  host.refreshVisibility = () => {
    for (const team of host.allTeams()) {
      team.computeVisibility(host.hostileView(team.seat));
    }
  };

  return host;
}

function placeFleet(team: import("../shared/game/model/team.js").Team, x: number, y: number) {
  for (const [offsetIndex, key] of ["main", "sub1", "sub2"].entries()) {
    const ship = team.ships[key as import("../shared/protocol/match-actions.js").ShipKey];
    setScenarioField(ship, "x", x + offsetIndex * 18);
    setScenarioField(ship, "y", y + offsetIndex * 12);
    ship.followTarget({ x: ship.x, y: ship.y });
    ship.clearRoute();
  }
}

// 1. 观测白名单与防泄漏：队友、可见敌、不可见敌共存，隐藏敌真实坐标/角色/实体方法不泄露。
function testObservationIsolationAndWhitelist() {
  const topology = normalizeMatchTopology({
    fleets: [
      makeFleetConfig("P1", "side1", { main: "haruhi", sub1: "koizumi", sub2: "asakura" }, { x: 260, y: 260, facing: 0 }),
      makeFleetConfig("P2", "side1", { main: "yuki", sub1: "kyon", sub2: "tsuruya" }, { x: 340, y: 310, facing: 0 }),
      makeFleetConfig("P3", "side2", { main: "tsuruya", sub1: "future1096", sub2: "koizumi" }, { x: 310, y: 260, facing: Math.PI }),
      makeFleetConfig("P4", "side3", { main: "tsuruya", sub1: "kyon", sub2: "shamisen" }, { x: 1187.41293, y: 1123.87654, facing: Math.PI }),
    ],
  });
  const host = createMultiFleetAiHost(topology, { seed: 611, publicEnemySpawns: false });
  const p1 = host.teamBySeat("P1");
  const p2 = host.teamBySeat("P2");
  const p3 = host.teamBySeat("P3");
  const p4 = host.teamBySeat("P4");

  // P3 在 P1 视野内，P4 远离所有 P1 视野源且拥有精确可识别的小数坐标。
  placeFleet(p1!, 260, 260);
  placeFleet(p2!, 300, 310);
  placeFleet(p3!, 330, 260);
  placeFleet(p4!, 1187.41293, 1123.87654);

  // 通过合法旗舰技能激活编队增益，验证看不见 P4 时其增益不会进入观测。
  setScenarioField(p3!.ships.main, "energy", p3!.ships.main.maxEnergy);
  setScenarioField(p4!.ships.main, "energy", p4!.ships.main.maxEnergy);
  assert.equal(p3!.castFlagshipSkill(), true);
  assert.equal(p4!.castFlagshipSkill(), true);
  host.refreshVisibility();

  const port = createActionPort(host, "P1");
  const obs = port.observe();
  assertPureFrozenDto(obs, "multiFleetObs");
  assert.equal(obs.schema, MULTI_FLEET_OBSERVATION_SCHEMA, "多席观测必须带显式 schema 标识");
  assert.equal(obs.selfSeat, "P1");
  assert.equal(obs.selfSideId, "side1");
  assert.equal(obs.privileged, null, "多席观测不得把旧 1v1 跨迷雾特权扩大到全部敌队");
  assert.equal(obs.publicEnemySpawns, null, "出生点不公开的新玩法不得泄露敌方出生坐标");
  assert.equal(port.enemySpawns(), null);
  assert.throws(() => observeEnemySpawn(host, "P1"), Error, "多席拓扑不得误用单敌方出生点接口");

  // 校验队友摘要：仅含许可摘要，不泄露能量/冷却/航线/雷达/视野，也不混入敌对列表。
  assert.equal(obs.allies.length, 1);
  assert.equal(obs.allies[0].seat, "P2");
  assert.equal(obs.allies[0].sideId, "side1");
  assert.deepEqual(Object.keys(obs.allies[0]).sort(), ["alive", "aliveShipCount", "hullRatio", "seat", "sideId"]);

  // 可见敌只包含 P3，不含队友 P2，也不含隐藏敌 P4。
  const visibleSeats = new Set(obs.visibleHostiles.map((entry) => entry.sourceSeat));
  assert.deepEqual([...visibleSeats], ["P3"], "可见敌列表只应包含视野内的 P3");
  assert.ok(obs.visibleHostiles.every((entry) => entry.sourceType === "vision"));
  assert.equal(obs.visibleHostiles.some((entry) => entry.sourceSeat === "P2"), false, "队友不得出现在可见敌列表中");
  assert.equal(obs.visibleHostiles.some((entry) => entry.sourceSeat === "P4"), false, "不可见敌不得出现在可见敌列表中");

  // 序列化全文检索：不可见敌 P4 的坐标、角色以及任何 P4 席位信息均不得泄漏。
  const serialized = JSON.stringify(obs);
  const externalViewText = JSON.stringify({
    allies: obs.allies,
    visibleHostiles: obs.visibleHostiles,
    hostileEffects: obs.hostileEffects,
    publicEnemySpawns: obs.publicEnemySpawns,
    privileged: obs.privileged,
  });
  assert.equal(serialized.includes("1187.41293"), false, "不得泄漏隐藏敌舰 X 坐标");
  assert.equal(serialized.includes("1123.87654"), false, "不得泄漏隐藏敌舰 Y 坐标");
  assert.equal(serialized.includes("P4"), false, "无任何合法感知来源时不得泄漏隐藏敌方席位");
  assert.equal(externalViewText.includes("shamisen"), false, "外部观测不得泄漏隐藏敌舰角色 shamisen");
  assert.equal(externalViewText.includes("kyon"), false, "外部观测不得泄漏隐藏敌舰角色 kyon");
  assert.equal(obs.hostileEffects.visibleTeamBuffs.map((entry) => entry.sourceSeat).join(","), "P3");

  // 若模式显式允许公开出生点，只返回冻结开局出生坐标，而非实时移动后的隐藏坐标。
  const publicHost = createMultiFleetAiHost(topology, { seed: 612, publicEnemySpawns: true });
  placeFleet(publicHost.teamBySeat("P4")!, 999.12345, 888.54321);
  const spawns = observeEnemySpawns(publicHost, "P1");
  assert.ok(Array.isArray(spawns) && spawns.length === 2, "公开出生模式下应返回全部敌对舰队的开局出生集合");
  assert.deepEqual(spawns.map((entry) => entry.seat), ["P3", "P4"]);
  const p4Spawn = spawns.find((entry) => entry.seat === "P4");
  assert.equal(p4Spawn.x, 1187.41293, "公开出生事实只能来自开局冻结坐标，不得泄漏移动后的实时坐标");
  assert.equal(p4Spawn.y, 1123.87654);
  assert.equal(p4Spawn.sourceType, "public_spawn");
}

// 2. 多敌方猎杀、波纹、雷达、弹体来源归属：标记与雷达不提升普通视野，队友不进敌方威胁列表。
function testMultiSourceHostileEffectsAndAttribution() {
  const topology = normalizeMatchTopology({
    fleets: [
      makeFleetConfig("P1", "side1", { main: "yuki", sub1: "koizumi", sub2: "haruhi" }, { x: 240, y: 240, facing: 0 }),
      makeFleetConfig("P2", "side1", { main: "shamisen", sub1: "tsuruya", sub2: "kyon" }, { x: 260, y: 310, facing: 0 }),
      makeFleetConfig("P3", "side1", { main: "asakura", sub1: "tsuruya", sub2: "kyon" }, { x: 280, y: 360, facing: 0 }),
      makeFleetConfig("P4", "side2", { main: "shamisen", sub1: "koizumi", sub2: "kyon" }, { x: 1120, y: 240, facing: Math.PI }),
      makeFleetConfig("P5", "side3", { main: "shamisen", sub1: "koizumi", sub2: "tsuruya" }, { x: 1160, y: 1160, facing: Math.PI }),
      makeFleetConfig("P6", "side2", { main: "asakura", sub1: "koizumi", sub2: "kyon" }, { x: 1080, y: 320, facing: Math.PI }),
      makeFleetConfig("P7", "side3", { main: "asakura", sub1: "koizumi", sub2: "tsuruya" }, { x: 1080, y: 1080, facing: Math.PI }),
    ],
  });
  const host = createMultiFleetAiHost(topology, { seed: 621 });
  const p1 = host.teamBySeat("P1");
  const p2 = host.teamBySeat("P2");
  const p3 = host.teamBySeat("P3");
  const p4 = host.teamBySeat("P4");
  const p5 = host.teamBySeat("P5");
  const p6 = host.teamBySeat("P6");
  const p7 = host.teamBySeat("P7");

  placeFleet(p1!, 240, 240);
  placeFleet(p2!, 260, 310);
  placeFleet(p3!, 280, 360);
  placeFleet(p4!, 1120, 240);
  placeFleet(p5!, 1160, 1160);
  placeFleet(p6!, 1080, 320);
  placeFleet(p7!, 1080, 1080);

  // 触发三味线猎杀，并按确定随机值让多敌方分别锁定 P1 的不同舰船、队友 P2 锁定敌方 P4。
  const p4Candidates = host.hostileView("P4").getVictoryShips();
  const p5Candidates = host.hostileView("P5").getVictoryShips();
  const p2Candidates = host.hostileView("P2").getVictoryShips();
  const indexOfShip = (candidates: readonly {id:number}[], ship: import("../shared/game/model/ship.js").Ship) => {
    const index = candidates.findIndex((item) => item.id === ship.id);
    assert.ok(index >= 0, "预期目标必须在敌对候选集中");
    return (index + 0.5) / candidates.length;
  };
  ensureShamisenHuntTarget(p4!, host.hostileView("P4"), () => indexOfShip(p4Candidates, p1!.ships.main));
  ensureShamisenHuntTarget(p5!, host.hostileView("P5"), () => indexOfShip(p5Candidates, p1!.ships.sub1));
  ensureShamisenHuntTarget(p2!, host.hostileView("P2"), () => indexOfShip(p2Candidates, p4!.ships.main));
  assert.equal(p4!.shamisenHunt.targetId, p1!.ships.main.id);
  assert.equal(p5!.shamisenHunt.targetId, p1!.ships.sub1.id);
  assert.equal(p2!.shamisenHunt.targetId, p4!.ships.main.id);

  // 通过合法旗舰技能让队友 P3 以及敌方 P6、P7 的朝仓各自发射公开视野波。
  for (const team of [p3, p6, p7]) {
    setScenarioField(team!.ships.main, "energy", team!.ships.main.maxEnergy);
    assert.equal(team!.castFlagshipSkill(), true);
  }

  // 推进长门 P1 的私有雷达，覆盖多敌方目标但不开启普通视野。
  for (let tick = 0; tick < 360; tick += 1) {
    host.elapsed += TICK_DT;
    host.tick += 1;
    updateRadarPassive(p1!, host.hostileView("P1"), TICK_DT);
  }

  // 在 P1 视野内放置 1 颗队友 P2 弹体与 1 颗敌方 P4 弹体，以及 1 颗视野外敌方 P5 弹体。
  host.spawnProjectile({
    // @ts-expect-error 旧弹体场景仍接受已不在正式创建参数中的字段。
    team: p2!, sourceId: p2!.ships.main.id, x: 250, y: 250, vx: 10, vy: 0, targetX: 500, targetY: 250, damage: 10, color: p2!.projectileColor,
  });
  host.spawnProjectile({
    // @ts-expect-error 旧弹体场景仍接受已不在正式创建参数中的字段。
    team: p4!, sourceId: p4!.ships.main.id, x: 255, y: 245, vx: -10, vy: 0, targetX: 240, targetY: 240, damage: 10, color: p4!.projectileColor,
  });
  host.spawnProjectile({
    // @ts-expect-error 旧弹体场景仍接受已不在正式创建参数中的字段。
    team: p5!, sourceId: p5!.ships.main.id, x: 1150, y: 1150, vx: -10, vy: 0, targetX: 240, targetY: 240, damage: 10, color: p5!.projectileColor,
  });

  host.refreshVisibility();
  const obsP1 = buildMultiFleetObservation(host, "P1");
  assertPureFrozenDto(obsP1, "obsP1");

  // 视野外的敌方虽然被雷达扫到并有猎杀/视野波，但绝不能升级为 visibleHostiles。
  assert.equal(obsP1.visibleHostiles.length, 0, "雷达与猎杀标记不得将不可见敌提升为普通视野");

  // 多敌方猎杀来源准确归属，且不包含队友 P2。
  assert.deepEqual(
    obsP1.hostileEffects.huntedBy.map((entry) => ({ sourceSeat: entry.sourceSeat, shipId: entry.shipId, shipKey: entry.shipKey, sourceType: entry.sourceType })),
    [
      { sourceSeat: "P4", shipId: p1!.ships.main.id, shipKey: "main", sourceType: "hunt_mark" },
      { sourceSeat: "P5", shipId: p1!.ships.sub1.id, shipKey: "sub1", sourceType: "hunt_mark" },
    ],
  );
  assert.equal(obsP1.hostileEffects.huntedBy.some((entry) => entry.sourceSeat === "P2"), false, "队友不得进入敌方猎杀威胁列表");

  // 多敌方视野波准确归属，且不包含队友 P3。
  assert.deepEqual(
    obsP1.hostileEffects.visionWaves.map((entry) => entry.sourceSeat),
    ["P6", "P7"],
    "敌方视野波必须按 seatOrder 归属到对应敌方来源，且排除队友",
  );
  assert.ok(obsP1.hostileEffects.visionWaves.every((entry) => entry.sourceType === "public_wave" && entry.waves.length >= 1));

  // 长门私有雷达包含带误差接触且标注 sourceType: "radar"，不泄露真实坐标。
  assert.ok(obsP1.hostileEffects.radarContacts.length > 0, "长门旗舰应保留敌方雷达接触");
  assert.ok(obsP1.hostileEffects.radarContacts.every((contact) => contact.sourceType === "radar"));
  const rawRadar = p1!.serializeRadarPassive();
  for (const contact of obsP1.hostileEffects.radarContacts) {
    const raw = rawRadar!.contacts.find((item) => item.targetId === contact.targetId);
    assert.ok(raw, "雷达接触必须来自己方私有雷达");
    assert.equal(contact.x, raw.x, "雷达接触必须保留带误差坐标");
    assert.equal(contact.y, raw.y);
  }

  // 视野内弹体只收录敌方 P4，排除队友 P2 与视野外敌方 P5。
  assert.equal(obsP1.hostileEffects.projectiles.length, 1);
  assert.equal(obsP1.hostileEffects.projectiles[0].sourceSeat, "P4");
  assert.equal(obsP1.hostileEffects.projectiles[0].sourceType, "vision");

  // 验证猎杀方 P2 的 huntMarks：跨敌对舰队定位 P4 目标，不暴露角色/席位/血量，也不升级为普通视野。
  const obsP2 = buildMultiFleetObservation(host, "P2");
  assert.equal(obsP2.visibleHostiles.length, 0, "猫爪猎杀标记不得转化为普通视野");
  assert.equal(obsP2.hostileEffects.huntMarks.length, 1);
  assert.deepEqual(Object.keys(obsP2.hostileEffects.huntMarks[0]).sort(), ["sourceType", "targetId", "visible", "x", "y"]);
  assert.equal(obsP2.hostileEffects.huntMarks[0].targetId, p4!.ships.main.id);
  assert.equal((obsP2.hostileEffects.huntMarks[0] as { sourceType?: string }).sourceType, "hunt_mark");
  assert.equal(obsP2.hostileEffects.huntMarks[0].visible, false);
}

// 3. 动作防越权：带他人 shipKey、他人 seat/sideId、他人 scoutId 或原型键时不能越权控制队友或敌人。
function testActionAuthorizationIsolation() {
  const topology = normalizeMatchTopology({
    fleets: [
      makeFleetConfig("P1", "side1", { main: "haruhi", sub1: "koizumi", sub2: "asakura" }, { x: 240, y: 240, facing: 0 }),
      makeFleetConfig("P2", "side1", { main: "yuki", sub1: "kyon", sub2: "tsuruya" }, { x: 240, y: 540, facing: 0 }),
      makeFleetConfig("P3", "side2", { main: "koizumi", sub1: "future1096", sub2: "tsuruya" }, { x: 1180, y: 240, facing: Math.PI }),
      makeFleetConfig("P4", "side2", { main: "kyon", sub1: "asakura", sub2: "shamisen" }, { x: 1180, y: 540, facing: Math.PI }),
    ],
  });
  const host = createMultiFleetAiHost(topology, { seed: 631 });
  const p1 = host.teamBySeat("P1");
  const p2 = host.teamBySeat("P2");
  const p3 = host.teamBySeat("P3");
  const p4 = host.teamBySeat("P4");

  const allyScout = new Scout(p2!, 300, 540, { zone: host.zoneById(1) });
  p2!.addScout(allyScout);
  const enemyScout = new Scout(p3!, 1100, 240, { zone: host.zoneById(3) });
  p3!.addScout(enemyScout);

  const snapshotFleet = (team: import("../shared/game/model/team.js").Team) => JSON.stringify({
    splitLevel: team.splitLevel,
    ships: ["main", "sub1", "sub2"].map((k) => ({
      k,
      throttle: team.ships[k as import("../shared/protocol/match-actions.js").ShipKey].throttle,
      route: team.ships[k as import("../shared/protocol/match-actions.js").ShipKey].route ? { p2: team.ships[k as import("../shared/protocol/match-actions.js").ShipKey].route!.p2 } : null,
      energy: team.ships[k as import("../shared/protocol/match-actions.js").ShipKey].energy,
    })),
    scouts: team.scouts.map((s) => ({ id: s.id, zoneId: s.zone?.id ?? null })),
  });

  const beforeP2 = snapshotFleet(p2!);
  const beforeP3 = snapshotFleet(p3!);
  const beforeP4 = snapshotFleet(p4!);
  const portP1 = createActionPort(host, "P1");

  // 尝试用各种越权载体控制 P2/P3/P4。
  // @ts-expect-error 拒绝伪造的跨席舰位。
  assert.equal(portP1.submit({ type: "set_throttle", shipKey: "P2.main", throttle: throttleForGear(1) }), false);
  // @ts-expect-error 拒绝伪造的跨席舰位。
  assert.equal(portP1.submit({ type: "set_throttle", shipKey: "P3:main", throttle: throttleForGear(1) }), false);
  // @ts-expect-error 伪造非本席命令或非法模式应被拒绝。
  assert.equal(portP1.submit({ type: "set_throttle", shipKey: "toString", throttle: throttleForGear(1) }), false);
  assert.equal(portP1.submit({ type: "set_throttle", shipKey: "main", throttle: throttleForGear(1), seat: "P2" }), false);
  assert.equal(portP1.submit({ type: "set_throttle", shipKey: "main", throttle: throttleForGear(1), sideId: "side2" }), false);
  // @ts-expect-error 拒绝伪造的跨席舰位。
  assert.equal(portP1.submit({ type: "set_route", shipKey: "P2.main", endX: 900, endY: 900, throttle: 1, sideId: "side1" }), false);
  assert.equal(portP1.submit({ type: "cast_sub_skill", shipKey: "sub1", sideId: "side1" }), false);
  assert.equal(portP1.submit(aiActions.retaskScout({ scoutId: allyScout.id, zoneId: 9 })), false);
  assert.equal(portP1.submit(aiActions.retaskScout({ scoutId: enemyScout.id, zoneId: 9 })), false);

  // 同阵营 sideId 附加在合法本席动作上不具跨队授权效力，最多只能作用本席合法槽位。
  assert.equal(portP1.submit({ type: "set_throttle", shipKey: "main", throttle: throttleForGear(1), sideId: "side1" }), true);
  assert.equal(p1!.ships.main.throttle, throttleForGear(1), "本席合法槽位应被更新");
  assert.equal(snapshotFleet(p2!), beforeP2, "同阵营队友状态不得被修改");
  assert.equal(snapshotFleet(p3!), beforeP3, "敌方 P3 状态不得被修改");
  assert.equal(snapshotFleet(p4!), beforeP4, "敌方 P4 状态不得被修改");
}

// 4. 动作前后观测及时失效（含成功、拒绝和扣费退款失败），历史观测不可变且无执行能力。
function testObservationInvalidationAndImmutability() {
  const topology = normalizeMatchTopology({
    fleets: [
      makeFleetConfig("P1", "side1", { main: "haruhi", sub1: "future1096", sub2: "koizumi" }, { x: 240, y: 240, facing: 0 }),
      makeFleetConfig("P2", "side2", { main: "kyon", sub1: "tsuruya", sub2: "asakura" }, { x: 1180, y: 240, facing: Math.PI }),
      makeFleetConfig("P3", "side3", { main: "yuki", sub1: "shamisen", sub2: "kyon" }, { x: 720, y: 1180, facing: -Math.PI / 2 }),
    ],
  });
  const host = createMultiFleetAiHost(topology, { seed: 641 });
  const p1 = host.teamBySeat("P1");
  const port = createActionPort(host, "P1");

  const first = port.observe();
  assert.equal(port.observe(), first, "未提交动作时应复用当前冻结观测");
  // @ts-expect-error 冻结视图在运行时也必须拒绝写入。
  assert.throws(() => { first.self.splitLevel = 2; }, TypeError);
  // @ts-expect-error 只读集合不能通过变更方法绕过保护。
  assert.throws(() => { first.visibleHostiles!.push({}); }, TypeError);

  // 成功动作：分离 1 级，观测立即更新，历史对象保持旧值。
  assert.equal(port.submit(aiActions.split(1)), true);
  const afterSplit = port.observe();
  assert.notEqual(afterSplit, first);
  assert.equal(first.self.splitLevel, 0, "历史观测必须不可变");
  assert.equal(afterSplit.self.splitLevel, 1, "动作后应立即读取最新状态");
  assert.equal(afterSplit.self.ships.sub1.attached, false);

  // 失败但触发状态变化（眩晕控制锁定 + 外部能量变动 + 未来1096 瞄准失败扣费/退款路径）：必须立即失效观测。
  p1!.ships.sub1.stunUntil(host.elapsed + 5);
  setScenarioField(p1!.ships.sub1, "energy", 40);
  assert.equal(port.submit(aiActions.setThrottle({ shipKey: "sub1", throttle: throttleForGear(4) })), false);
  const afterLocked = port.observe();
  assert.notEqual(afterLocked, afterSplit, "被拒绝的动作也必须失效观测缓存");
  assert.equal(afterLocked.self.ships.sub1.canControl, false);
  assert.equal(afterLocked.self.ships.sub1.energy, 40);
  assert.equal(afterSplit.self.ships.sub1.canControl, true, "历史观测控制状态保持不变");

  // 未来 1096 副舰施放无效目标（NaN）经历标准执行路径失败退款后，观测同样立即刷新。
  p1!.ships.sub1.stunUntil(0);
  setScenarioField(p1!.ships.sub1, "energy", p1!.ships.sub1.maxEnergy);
  const beforeCast = port.observe();
  setScenarioField(p1!.ships.sub1, "hp", p1!.ships.sub1.hp - 15);
  assert.equal(port.submit(aiActions.castSubSkill({ shipKey: "sub1", targetX: Number.NaN, targetY: Number.NaN })), false);
  const afterFailedCast = port.observe();
  assert.notEqual(afterFailedCast, beforeCast, "技能施放失败退款路径必须刷新观测");
  assert.equal(afterFailedCast.self.ships.sub1.hp, p1!.ships.sub1.hp);
  assert.equal(afterFailedCast.self.ships.sub1.energy, p1!.ships.sub1.maxEnergy, "失败退款后应读取到最新能量");
}

// 5. 多来源 ObservationView 与策略程序纯查询边界 + 旧 A/B 同种子重放与兼容投影一致性。
function testObservationViewAndLegacyReplayParity() {
  const topology = normalizeMatchTopology({
    fleets: [
      makeFleetConfig("P1", "side1", { main: "haruhi", sub1: "koizumi", sub2: "asakura" }, { x: 240, y: 240, facing: 0 }),
      makeFleetConfig("P2", "side2", { main: "kyon", sub1: "tsuruya", sub2: "yuki" }, { x: 290, y: 240, facing: Math.PI }),
      makeFleetConfig("P3", "side3", { main: "shamisen", sub1: "asakura", sub2: "koizumi" }, { x: 240, y: 290, facing: -Math.PI / 2 }),
    ],
  });
  const host = createMultiFleetAiHost(topology, { seed: 651 });
  placeFleet(host.teamBySeat("P1")!, 240, 240);
  placeFleet(host.teamBySeat("P2")!, 290, 240);
  placeFleet(host.teamBySeat("P3")!, 240, 290);
  host.refreshVisibility();

  const obs = createActionPort(host, "P1").observe();
  const view = new ObservationView();
  assert.ok(view.visibleHostiles(obs).length >= 2);
  assert.ok(view.visibleHostilesBySeat(obs, "P2")!.length > 0);
  assert.ok(view.visibleHostilesBySeat(obs, "P3")!.length > 0);
  assert.deepEqual(view.visibleHostilesBySeat(obs, "P1"), []);
  assert.deepEqual(view.visibleHostilesBySeat(obs, "toString"), []);
  assert.deepEqual(view.hostileSourceSeats(obs), ["P2", "P3"]);
  // @ts-expect-error 只读集合不能通过变更方法绕过保护。
  assert.throws(() => view.visibleHostiles(obs).push({}), TypeError);
  // @ts-expect-error 只读集合不能通过变更方法绕过保护。
  assert.throws(() => view.hostileSourceSeats(obs).push("P9"), TypeError);

  // 策略程序的多来源只读查询不拥有动作端口、随机流或调度写权。
  const program = createPolicyProgram(
    // @ts-expect-error 能力探针只提供本场景允许读取的键，越界访问直接抛错。
    (key) => {
      if (key === "obs") return obs;
      throw new Error(`纯查询不应读取能力 ${key}`);
    },
    (key) => {
      throw new Error(`纯查询不应调用操作 ${key}`);
    },
  );
  assert.equal(POLICY_PROGRAM_EFFECTS.visibleHostiles, undefined);
  assert.equal(POLICY_PROGRAM_EFFECTS.visibleHostilesBySeat, undefined);
  assert.equal(POLICY_PROGRAM_EFFECTS.hostileEffects, undefined);
  assert.equal(program.run("visibleHostiles").length, obs.visibleHostiles!.length);
  assert.equal(program.run("visibleHostilesBySeat", "P2").length, view.visibleHostilesBySeat(obs, "P2")!.length);
  assert.deepEqual(program.run("visibleHostilesBySeat", "constructor"), []);
  assert.equal(program.run("hostileEffects"), obs.hostileEffects);

  // 旧 A/B 同种子重放与兼容投影逐字节一致。
  const runLegacyTrace = () => {
    __resetEntityIds(1);
    const sim = new RuleSimulation({
      mode: "pvp" as const,
      seed: 20261127,
      aiSeats: ["A", "B"],
      teamLoadouts: {
        A: { main: "yuki", sub1: "koizumi", sub2: "asakura" },
        B: { main: "shamisen", sub1: "haruhi", sub2: "future1096" },
      },
    });
    const obsA0 = buildObservation(sim, "A");
    const obsB0 = buildObservation(sim, "B");
    assert.equal(obsA0.schema, OBSERVATION_SCHEMA, "旧 A/B 必须保持原观测 schema");
    assert.equal(obsB0.schema, OBSERVATION_SCHEMA);
    for (let tick = 0; tick < 180; tick += 1) {
      sim.update(TICK_DT);
    }
    return {
      state: JSON.stringify(sim.serializeState()),
      debugA: JSON.stringify(sim.botBySeat("A")!.serializeDebugState()),
      debugB: JSON.stringify(sim.botBySeat("B")!.serializeDebugState()),
      obsA: JSON.stringify(buildObservation(sim, "A")),
      obsB: JSON.stringify(buildObservation(sim, "B")),
      rngA: sim.aiRng.A.next(),
      rngB: sim.aiRng.B.next(),
    };
  };
  const firstRun = runLegacyTrace();
  const secondRun = runLegacyTrace();
  assert.deepEqual(secondRun, firstRun, "相同种子与旧 A/B 席位重放必须产出完全一致的状态、观测、调试摘要与子流");
}

// 6. 合法多席（2v2、3v3、3～6 席混战）启用 AI 支持，非法拓扑/未注册席位/缺失随机流明确拒绝，房间旧快捷标记保持独立。
function testSupportedAndInvalidAiConfigurations() {
  const spawns2v2 = defaultTeamSpawns("2v2", DEFAULT_WORLD_SIZE);
  const fourSeatTopology = normalizeMatchTopology({
    fleets: [
      makeFleetConfig("P1", "side1", { main: "haruhi", sub1: "koizumi", sub2: "asakura" }, spawns2v2.side1[0]),
      makeFleetConfig("P2", "side1", { main: "yuki", sub1: "kyon", sub2: "tsuruya" }, spawns2v2.side1[1]),
      makeFleetConfig("P3", "side2", { main: "koizumi", sub1: "future1096", sub2: "tsuruya" }, spawns2v2.side2[0]),
      makeFleetConfig("P4", "side2", { main: "kyon", sub1: "asakura", sub2: "shamisen" }, spawns2v2.side2[1]),
    ],
  });
  const spawns3v3 = defaultTeamSpawns("3v3", DEFAULT_WORLD_SIZE);
  const sixSeatTeamTopology = normalizeMatchTopology({
    fleets: [
      makeFleetConfig("P1", "side1", { main: "haruhi", sub1: "koizumi", sub2: "asakura" }, spawns3v3.side1[0]),
      makeFleetConfig("P2", "side1", { main: "yuki", sub1: "kyon", sub2: "tsuruya" }, spawns3v3.side1[1]),
      makeFleetConfig("P3", "side1", { main: "shamisen", sub1: "future1096", sub2: "kyon" }, spawns3v3.side1[2]),
      makeFleetConfig("P4", "side2", { main: "koizumi", sub1: "future1096", sub2: "tsuruya" }, spawns3v3.side2[0]),
      makeFleetConfig("P5", "side2", { main: "kyon", sub1: "asakura", sub2: "shamisen" }, spawns3v3.side2[1]),
      makeFleetConfig("P6", "side2", { main: "asakura", sub1: "yuki", sub2: "haruhi" }, spawns3v3.side2[2]),
    ],
  });
  const legacyAbTopology = normalizeMatchTopology({});
  const nonAbTwoFleetTopology = normalizeMatchTopology({
    fleets: [
      makeFleetConfig("P1", "side1", { main: "haruhi", sub1: "koizumi", sub2: "asakura" }, { x: 200, y: 200, facing: 0 }),
      makeFleetConfig("P2", "side2", { main: "kyon", sub1: "tsuruya", sub2: "yuki" }, { x: 1200, y: 200, facing: Math.PI }),
    ],
  });
  const asymmetricThreeSeatTopology = normalizeMatchTopology({
    fleets: [
      makeFleetConfig("P1", "side1", { main: "haruhi", sub1: "koizumi", sub2: "asakura" }, { x: 200, y: 200, facing: 0 }),
      makeFleetConfig("P2", "side1", { main: "yuki", sub1: "kyon", sub2: "tsuruya" }, { x: 200, y: 600, facing: 0 }),
      makeFleetConfig("P3", "side2", { main: "koizumi", sub1: "future1096", sub2: "tsuruya" }, { x: 1200, y: 400, facing: Math.PI }),
    ],
  });
  const singleSideTopology = normalizeMatchTopology({
    fleets: [
      makeFleetConfig("P1", "side1", { main: "haruhi", sub1: "koizumi", sub2: "asakura" }, { x: 200, y: 200, facing: 0 }),
      makeFleetConfig("P2", "side1", { main: "yuki", sub1: "kyon", sub2: "tsuruya" }, { x: 200, y: 600, facing: 0 }),
      makeFleetConfig("P3", "side1", { main: "koizumi", sub1: "future1096", sub2: "tsuruya" }, { x: 1200, y: 200, facing: Math.PI }),
      makeFleetConfig("P4", "side1", { main: "kyon", sub1: "asakura", sub2: "shamisen" }, { x: 1200, y: 600, facing: Math.PI }),
    ],
  });
  const sevenSeatTopology = normalizeMatchTopology({
    fleets: Array.from({ length: 7 }, (_, index) => (
      makeFleetConfig(`P${index + 1}`, `side${index + 1}`, { main: "haruhi", sub1: "koizumi", sub2: "asakura" }, { x: 120 + index * 180, y: 360, facing: 0 })
    )),
  });

  // 拓扑支持范围判断与守卫：合法 1v1 / 2v2 / 3v3 / 3~6 FFA 均支持，非法拓扑继续拒绝。
  assert.equal(isSupportedAiTopology(legacyAbTopology), true);
  assert.equal(isSupportedAiTopology(fourSeatTopology), true);
  assert.equal(isSupportedAiTopology(sixSeatTeamTopology), true);
  for (const ffaCount of [3, 4, 5, 6]) {
    const ffaSpawns = defaultFfaSpawns(ffaCount, DEFAULT_WORLD_SIZE);
    const ffaTopo = normalizeMatchTopology({
      fleets: Array.from({ length: ffaCount }, (_, index) => (
        makeFleetConfig(`P${index + 1}`, `side${index + 1}`, { main: "yuki", sub1: "koizumi", sub2: "asakura" }, ffaSpawns[index])
      )),
    });
    assert.equal(isSupportedAiTopology(ffaTopo), true, `${ffaCount} 席混战拓扑应支持 AI`);
    assert.doesNotThrow(() => assertSupportedAiSeatsForTopology(ffaTopo, ffaTopo.seatOrder));
  }
  assert.equal(isSupportedAiTopology(nonAbTwoFleetTopology), false);
  assert.equal(isSupportedAiTopology(asymmetricThreeSeatTopology), false);
  assert.equal(isSupportedAiTopology(singleSideTopology), false);
  assert.equal(isSupportedAiTopology(sevenSeatTopology), false);

  assert.doesNotThrow(() => assertSupportedAiSeatsForTopology(fourSeatTopology, []));
  assert.doesNotThrow(() => assertSupportedAiSeatsForTopology(fourSeatTopology, ["P1", "P3"]));
  assert.doesNotThrow(() => assertSupportedAiSeatsForTopology(sixSeatTeamTopology, sixSeatTeamTopology.seatOrder));
  assert.throws(() => assertSupportedAiSeatsForTopology(nonAbTwoFleetTopology, ["P2"]), /不支持.*AI/, "非 A/B 两席拓扑启用 AI 必须明确拒绝");
  assert.throws(() => assertSupportedAiSeatsForTopology(asymmetricThreeSeatTopology, ["P1"]), /不支持.*AI/, "非对称 2v1 拓扑启用 AI 必须明确拒绝");
  assert.throws(() => assertSupportedAiSeatsForTopology(singleSideTopology, ["P1"]), /不支持.*AI/, "无敌对阵营拓扑启用 AI 必须明确拒绝");
  assert.throws(() => assertSupportedAiSeatsForTopology(sevenSeatTopology, ["P1"]), /不支持.*AI/, "超上限 7 席拓扑启用 AI 必须明确拒绝");
  assert.throws(() => assertSupportedAiSeatsForTopology(legacyAbTopology, ["C"]), /未注册|非法/, "非法席位必须明确拒绝");

  // 战斗模式公开与内部能力已开启，但房间快捷 AI 标记仍保持独立关闭。
  assert.equal(BATTLE_MODE_CAPABILITIES.team_elimination.supportsAi, true);
  assert.equal(BATTLE_MODE_CAPABILITIES.ffa_elimination.supportsAi, true);
  assert.equal(ROOM_FORMATS["2v2"].supportsAi, false, "房间层旧快捷 AI 开关不得随战斗能力一并打开");
  assert.equal(ROOM_FORMATS["3v3"].supportsAi, false);
  assert.equal(ROOM_FORMATS.ffa.supportsAi, false);

  // 多席宿主合法席位可正常启动 createAiRunner，非法拓扑与未知席位继续拒绝。
  const multiHost = createMultiFleetAiHost(fourSeatTopology, { seed: 661 });
  multiHost.refreshVisibility();
  const runnerP1 = createAiRunner(multiHost, "P1");
  assert.equal(runnerP1.seat, "P1");
  runnerP1.update(TICK_DT, multiHost.elapsed);
  assert.equal(runnerP1.policy.serializeDebugState().seat, "P1");
  assert.throws(() => createAiRunner(createMultiFleetAiHost(nonAbTwoFleetTopology, { seed: 661 }), "P1"), /不支持.*AI/);
  assert.throws(() => createAiRunner(createMultiFleetAiHost(sevenSeatTopology, { seed: 661 }), "P1"), /不支持.*AI/);
  assert.throws(() => createAiRunner(multiHost, "A"), /未知席位|未注册/);
  assert.throws(() => createActionPort(multiHost, "P9"), /未知席位/);
  assert.throws(() => createActionPort(multiHost, "toString"), /未知席位/);
  assert.throws(() => buildObservation(multiHost, "P9"), /未知席位/);
  assert.throws(() => buildMultiFleetObservation(multiHost, "constructor"), /未知席位/);

  // 缺失独立随机流时拒绝启动 runner。
  const legacySim = new RuleSimulation({ mode: "pvp" as const, seed: 662, aiSeats: [] });
  const brokenMatch = {
    allTeams: () => legacySim.allTeams(),
    teamBySeat: (seat: string) => legacySim.teamBySeat(seat),
    enemyTeamsOf: (seat: string) => legacySim.enemyTeamsOf(seat),
    alliedTeamsOf: (seat: string) => legacySim.alliedTeamsOf(seat),
    enemyTeamBySeat: (seat: string) => legacySim.enemyTeamBySeat(seat),
    seatOrder: legacySim.seatOrder,
    relations: legacySim.relations,
    aiRng: {},
  };
  // @ts-expect-error 用不符合静态契约的输入验证运行时拒绝行为。
  assert.throws(() => createAiRunner(brokenMatch, "B"), /随机流/);

  // AI 参数按注册席位校验：拒绝未注册席位键、非法字段与缺失必选本席参数。
  assert.throws(
    () => validateAiParamsForSeats({ C: { overrides: { profile: { stuckTrigger: 1 } } } }, ["A", "B"]),
    /未注册|非法/,
  );
  assert.throws(
    () => validateAiParamsForSeats({ A: { unknownKey: 1 } }, ["A", "B"]),
    /未知/,
  );
  assert.throws(
    () => validateAiParamsForSeats({ A: {} }, ["A", "B"], { requiredSeats: ["A", "B"] }),
    /缺少.*B/,
  );
  assert.throws(
    () => resolveSeatAiParams("B", { registeredSeats: ["A", "B"], aiParams: { A: {} }, requireSeatEntry: true }),
    /缺少.*B/,
  );
  const resolved = resolveSeatAiParams("B", {
    registeredSeats: ["A", "B"],
    difficulty: "hard",
    aiParams: { B: { overrides: { profile: { stuckTrigger: 1.8 } } } },
    requireSeatEntry: true,
  });
  assert.equal(resolved.profile.stuckTrigger, 1.8);
  assert.equal(resolved.difficulty.reactionMult, resolveAiParams({ difficulty: "hard" }).difficulty.reactionMult);

  // MatchSimulation 构造时若 aiParams 包含未注册席位也应明确拒绝。
  assert.throws(
    () => new RuleSimulation({ mode: "ai" as const, seed: 663, aiParams: { P9: {} } }),
    /未注册|非法/,
  );
  assert.throws(
    // @ts-expect-error 拒绝协议外的模式。
    () => resolveBattleMode({ mode: "invalid_mode" }),
    /未知对局控制模式/,
  );

  // 未显式传入 fleets（默认 A/B 拓扑）时，保留旧 A/B 大小写与空白归一化语义，同时拒绝归一化后仍未注册的席位。
  for (const legacyValidAiSeats of [["b"], " b ", { b: true }, { " a ": false, " b ": true }]) {
    const resolvedMode = resolveBattleMode({ mode: "pvp" as const, aiSeats: legacyValidAiSeats });
    assert.deepEqual(resolvedMode.aiSeats, ["B"], `默认拓扑应兼容旧写法并归一化为 ["B"]：${JSON.stringify(legacyValidAiSeats)}`);
    assert.equal(resolvedMode.teamNames.B, "统合思念体AI舰队");
    const legacySimFromValid = new RuleSimulation({ mode: "pvp" as const, seed: 667, aiSeats: legacyValidAiSeats });
    assert.deepEqual(legacySimFromValid.aiSeats, ["B"]);
  }
  const legacySeatSim = new RuleSimulation({ mode: "pvp" as const, seed: 668, aiSeats: " b ", legacyAiSeats: ["b"] });
  assert.deepEqual(legacySeatSim.aiSeats, ["B"]);
  assert.equal((legacySeatSim.botBySeat("B") as import("../shared/game/ai/bot-controller.js").BotController).legacy, true);

  for (const invalidAiSeats of [["P9"], { P9: true }, { P9: false }, "P9", ["A", "P9"], ["b", "P9"], ["   "]]) {
    assert.throws(
      () => resolveBattleMode({ mode: "pvp" as const, aiSeats: invalidAiSeats }),
      /非法 AI 席位/,
      `resolveBattleMode 必须拒绝默认拓扑下的无效 aiSeats：${JSON.stringify(invalidAiSeats)}`,
    );
    assert.throws(
      () => new RuleSimulation({ mode: "pvp" as const, seed: 665, aiSeats: invalidAiSeats }),
      /非法 AI 席位/,
      `MatchSimulation 必须拒绝默认拓扑下的无效 aiSeats：${JSON.stringify(invalidAiSeats)}`,
    );
  }
  assert.throws(
    () => new RuleSimulation({ mode: "ai" as const, seed: 666, legacyAiSeats: ["P9"] }),
    /非法 AI 席位/,
    "MatchSimulation 必须拒绝默认拓扑下的无效 legacyAiSeats",
  );

  // 显式 fleets 拓扑仍保持大小写敏感，不自动大写；合法 2v2 可在 MatchSimulation 启动多席 AI。
  const explicitAbFleets = legacyAbTopology.fleets.map(({ seat, sideId, name, loadout, spawn }) => ({
    seat, sideId, name, loadout, spawn,
  }));
  const explicitFourSeatFleets = fourSeatTopology.fleets.map(({ seat, sideId, name, loadout, spawn }) => ({
    seat, sideId, name, loadout, spawn,
  }));
  assert.throws(
    () => resolveBattleMode({ mode: "pvp" as const, fleets: explicitAbFleets, aiSeats: ["b"] }),
    /非法 AI 席位/,
    "显式 fleets 拓扑下 AI 席位必须保持大小写敏感",
  );
  assert.throws(
    () => resolveBattleMode({ fleets: explicitFourSeatFleets, aiSeats: ["P1"] }),
    /仅支持 A\/B/,
    "未指定多舰队 battleMode 时默认 standard 仍拒绝四席拓扑",
  );
  const resolved2v2Ai = resolveBattleMode({
    battleMode: "team_elimination",
    fleets: explicitFourSeatFleets,
    aiSeats: ["P1", "P3", "P4"],
  });
  assert.deepEqual(resolved2v2Ai.aiSeats, ["P1", "P3", "P4"]);
  const sim2v2 = new RuleSimulation({
    battleMode: "team_elimination",
    seed: 669,
    aiDifficulty: "master",
    fleets: explicitFourSeatFleets,
    aiSeats: ["P1", "P3", "P4"],
  });
  for (let tick = 0; tick < 45; tick += 1) sim2v2.update(TICK_DT);
  assert.equal(sim2v2.botBySeat("P1")!.serializeDebugState().seat, "P1");
  assert.equal(sim2v2.botBySeat("P2"), null);
  assert.equal(sim2v2.botBySeat("P3")!.serializeDebugState().seat, "P3");
  assert.deepEqual(normalizeAiSeats("ai"), ["B"], "旧无注册集合调用仍保持默认 B");

  // 旧单人 AI 必须保持可玩。
  const solo = new RuleSimulation({ mode: "ai" as const, seed: 664 });
  assert.deepEqual(solo.aiSeats, ["B"]);
  for (let tick = 0; tick < 60; tick += 1) solo.update(TICK_DT);
  assert.ok(solo.botBySeat("B")!.serializeDebugState().seat === "B");
}

// 7. 隐藏状态扰动测试 + 雷达 / 公开视野波 / 猫爪猎杀三类合法跨迷雾信息例外。
function testHiddenStatePerturbationAndFogExceptions() {
  // 7a. 本席可感知输入、已知历史与随机流相同时，改变视野外敌舰的隐藏坐标/生命/能量/阵容/增益/存活数，观测与 AI 决策完全不变。
  const buildHiddenPerturbationCase = (perturb: boolean) => {
    const topology = normalizeMatchTopology({
      fleets: [
        makeFleetConfig("P1", "side1", { main: "asakura", sub1: "future1096", sub2: "koizumi" }, { x: 240, y: 260, facing: 0 }),
        makeFleetConfig("P2", "side1", { main: "kyon", sub1: "tsuruya", sub2: "haruhi" }, { x: 240, y: 680, facing: 0 }),
        makeFleetConfig("P3", "side2", { main: "tsuruya", sub1: "koizumi", sub2: "yuki" }, { x: 340, y: 260, facing: Math.PI }),
        makeFleetConfig(
          "P4",
          "side2",
          perturb ? { main: "kyon", sub1: "koizumi", sub2: "future1096" } : { main: "tsuruya", sub1: "yuki", sub2: "koizumi" },
          { x: 1180, y: 1160, facing: Math.PI },
        ),
      ],
    });
    const host = createMultiFleetAiHost(topology, { seed: 701, publicEnemySpawns: false });
    placeFleet(host.teamBySeat("P1")!, 240, 260);
    placeFleet(host.teamBySeat("P2")!, 240, 680);
    placeFleet(host.teamBySeat("P3")!, 340, 260);
    placeFleet(host.teamBySeat("P4")!, perturb ? 980 : 1210, perturb ? 1050 : 1190);
    const p4 = host.teamBySeat("P4");
    if (perturb) {
      p4!.split(1);
      setScenarioField(p4!.ships.sub1, "energy", p4!.ships.sub1.maxEnergy);
      assert.equal(p4!.castSubSkill("sub1"), true);
      setScenarioField(p4!.ships.main, "hp", 35);
      setScenarioField(p4!.ships.main, "energy", 12);
      setScenarioField(p4!.ships.main, "angle", 0.73);
      setScenarioField(p4!.ships.sub2, "hp", 0);
      setScenarioField(p4!.ships.sub2, "alive", false);
    }
    host.refreshVisibility();
    const runner = createAiRunner(host, "P1", { params: { difficulty: "master" } });
    const snapshots = [];
    for (let step = 0; step < 90; step += 1) {
      host.elapsed = (step + 1) * TICK_DT;
      host.tick = step + 1;
      runner.port.invalidate();
      const obs = JSON.stringify(runner.port.observe());
      runner.update(TICK_DT, host.elapsed);
      snapshots.push({
        obs,
        debug: JSON.stringify(runner.policy.serializeDebugState()),
        ownFleet: JSON.stringify({
          splitLevel: host.teamBySeat("P1")!.splitLevel,
          cooldowns: host.teamBySeat("P1")!.cooldowns,
          ships: ["main", "sub1", "sub2"].map((k) => ({
            throttle: host.teamBySeat("P1")!.ships[k as import("../shared/protocol/match-actions.js").ShipKey].throttle,
            route: host.teamBySeat("P1")!.ships[k as import("../shared/protocol/match-actions.js").ShipKey].route,
          })),
        }),
      });
    }
    return {
      snapshots,
      actions: JSON.stringify(host.recordedActions.filter((entry) => entry.seat === "P1")),
      rngNext: host.aiRng.P1.next(),
    };
  };

  const baseCase = buildHiddenPerturbationCase(false);
  const perturbedCase = buildHiddenPerturbationCase(true);
  assert.deepEqual(perturbedCase.snapshots, baseCase.snapshots, "不可见敌舰的隐藏状态变化不得影响本席观测或 AI 决策状态");
  assert.equal(perturbedCase.actions, baseCase.actions, "不可见敌舰的隐藏状态变化不得改变本席提交的动作序列");
  assert.equal(perturbedCase.rngNext, baseCase.rngNext, "不可见敌舰的隐藏状态变化不得改变本席 AI 随机流消费");

  // 7b. 合法例外 1：长门私有雷达带误差接触影响搜索信念，但不升级为普通视野，且同一雷达回波下隐藏血量/角色变化不泄漏。
  const buildRadarPerturbationCase = (hiddenHp: number) => {
    const topology = normalizeMatchTopology({
      fleets: [
        makeFleetConfig("P1", "side1", { main: "yuki", sub1: "koizumi", sub2: "asakura" }, { x: 240, y: 240, facing: 0 }),
        makeFleetConfig("P2", "side2", { main: "kyon", sub1: "tsuruya", sub2: "haruhi" }, { x: 1120, y: 260, facing: Math.PI }),
        makeFleetConfig("P3", "side3", { main: "tsuruya", sub1: "koizumi", sub2: "kyon" }, { x: 1120, y: 1120, facing: Math.PI }),
      ],
    });
    const host = createMultiFleetAiHost(topology, { seed: 711 });
    const p1 = host.teamBySeat("P1");
    const p2 = host.teamBySeat("P2");
    placeFleet(p1!, 240, 240);
    placeFleet(p2!, 1120, 260);
    placeFleet(host.teamBySeat("P3")!, 1120, 1120);
    setScenarioField(p2!.ships.main, "hp", hiddenHp);
    const runner = createAiRunner(host, "P1", { params: { difficulty: "master" } });
    for (let tick = 0; tick < 210; tick += 1) {
      host.elapsed += TICK_DT;
      host.tick += 1;
      updateRadarPassive(p1!, host.hostileView("P1"), TICK_DT);
      host.refreshVisibility();
      runner.port.invalidate();
      runner.update(TICK_DT, host.elapsed);
    }
    const obs = runner.port.observe();
    assert.equal(obs.visibleHostiles!.length, 0, "雷达接触不得将迷雾敌舰升级为普通视野");
    assert.ok(obs.hostileEffects!.radarContacts.length > 0, "长门雷达应产生敌方回波");
    assert.ok(runner.policy.rememberedContacts.some((c) => c.source === "radar" && c.hp === null && !("sourceSeat" in c)));
    return {
      obs: JSON.stringify(obs),
      debug: JSON.stringify(runner.policy.serializeDebugState()),
      actions: JSON.stringify(host.recordedActions),
    };
  };
  assert.deepEqual(
    buildRadarPerturbationCase(25),
    buildRadarPerturbationCase(380),
    "同一雷达接触下目标隐藏生命变化不得泄露到观测或决策",
  );

  // 7c. 合法例外 2：多来源公开视野波参与净化避让；发射后隐藏朝仓移位不影响本席波纹观测与避让判断。
  const buildWavePerturbationCase = (hiddenAsakuraX: number) => {
    const topology = normalizeMatchTopology({
      fleets: [
        makeFleetConfig("P1", "side1", { main: "tsuruya", sub1: "kyon", sub2: "koizumi" }, { x: 420, y: 420, facing: 0 }),
        makeFleetConfig("P2", "side2", { main: "tsuruya", sub1: "future1096", sub2: "yuki" }, { x: 500, y: 420, facing: Math.PI }),
        makeFleetConfig("P3", "side3", { main: "asakura", sub1: "kyon", sub2: "yuki" }, { x: 760, y: 420, facing: Math.PI }),
      ],
    });
    const host = createMultiFleetAiHost(topology, { seed: 721 });
    const p1 = host.teamBySeat("P1");
    const p2 = host.teamBySeat("P2");
    const p3 = host.teamBySeat("P3");
    placeFleet(p1!, 420, 420);
    placeFleet(p2!, 500, 420);
    placeFleet(p3!, 760, 420);
    setScenarioField(p1!.ships.main, "energy", p1!.ships.main.maxEnergy);
    setScenarioField(p3!.ships.main, "energy", p3!.ships.main.maxEnergy);
    assert.equal(p3!.castFlagshipSkill(), true, "敌方 P3 朝仓在迷雾中发射公开视野波");
    // 发射后将不可见的朝仓舰队移到不同隐藏位置，验证本席只消费已发射波纹而不偷看朝仓实时坐标。
    placeFleet(p3!, hiddenAsakuraX, 1180);
    host.refreshVisibility();
    const runner = createAiRunner(host, "P1", { params: { difficulty: "master" } });
    runner.policy.scheduleSkillDecision("flagship", 0);
    runner.port.invalidate();
    runner.update(TICK_DT, host.elapsed);
    assert.ok(runner.policy.decisionMetrics.visionWaveBuffDeferrals >= 1, "多席敌方公开视野波必须触发净化增益延迟");
    return {
      obs: JSON.stringify(runner.port.observe()),
      debug: JSON.stringify(runner.policy.serializeDebugState()),
      actions: JSON.stringify(host.recordedActions),
    };
  };
  assert.deepEqual(
    buildWavePerturbationCase(980),
    buildWavePerturbationCase(1240),
    "公开视野波发射后隐藏朝仓实时坐标变化不得泄露给本席",
  );

  // 7d. 合法例外 3：猫爪猎杀进攻方只获知精确坐标（不泄露隐藏角色/血量/朝向），多来源被猎杀防守方按风险与稳定同分顺序选舰。
  const buildHuntAttackPerturbationCase = (hiddenHp: number, hiddenAngle: number) => {
    const topology = normalizeMatchTopology({
      fleets: [
        makeFleetConfig("P1", "side1", { main: "shamisen", sub1: "koizumi", sub2: "kyon" }, { x: 240, y: 240, facing: 0 }),
        makeFleetConfig("P2", "side2", { main: "tsuruya", sub1: "yuki", sub2: "haruhi" }, { x: 1120, y: 920, facing: Math.PI }),
        makeFleetConfig("P3", "side3", { main: "kyon", sub1: "asakura", sub2: "koizumi" }, { x: 1180, y: 260, facing: Math.PI }),
      ],
    });
    const host = createMultiFleetAiHost(topology, { seed: 731 });
    const p1 = host.teamBySeat("P1");
    const p2 = host.teamBySeat("P2");
    placeFleet(p1!, 240, 240);
    placeFleet(p2!, 1120, 920);
    placeFleet(host.teamBySeat("P3")!, 1180, 260);
    const candidates = host.hostileView("P1").getVictoryShips();
    const targetIdx = candidates.findIndex((ship: import("../shared/game/model/ship.js").Ship) => ship.id === p2!.ships.main.id);
    ensureShamisenHuntTarget(p1!, host.hostileView("P1"), () => (targetIdx + 0.5) / candidates.length);
    setScenarioField(p2!.ships.main, "hp", hiddenHp);
    setScenarioField(p2!.ships.main, "angle", hiddenAngle);
    host.refreshVisibility();
    const runner = createAiRunner(host, "P1", { params: { difficulty: "master" } });
    for (let step = 0; step < 30; step += 1) {
      host.elapsed += TICK_DT;
      host.tick += 1;
      runner.port.invalidate();
      runner.update(TICK_DT, host.elapsed);
    }
    const obs = runner.port.observe();
    assert.equal(obs.visibleHostiles!.length, 0, "猎杀标记不得升级为普通视野");
    assert.equal(obs.hostileEffects!.huntMarks.length, 1);
    assert.equal(runner.policy.currentContext?.shamisenHunt?.attack?.targetId, p2!.ships.main.id);
    return {
      obs: JSON.stringify(obs),
      debug: JSON.stringify(runner.policy.serializeDebugState()),
      actions: JSON.stringify(host.recordedActions),
    };
  };
  assert.deepEqual(
    buildHuntAttackPerturbationCase(40, 0.2),
    buildHuntAttackPerturbationCase(390, 2.7),
    "猫爪印记只暴露目标编号与坐标，目标隐藏生命与朝向变化不得影响决策",
  );

  // 多敌方 huntedBy 防御目标风险评分与稳定同分顺序校验。
  const ownShipsEqualSubRisk = [
    { id: 11, key: "main", alive: true, isAuxiliary: false, hp: 400, maxHp: 400, x: 300, y: 300 },
    { id: 12, key: "sub1", alive: true, isAuxiliary: false, hp: 200, maxHp: 400, x: 320, y: 300 },
    { id: 13, key: "sub2", alive: true, isAuxiliary: false, hp: 200, maxHp: 400, x: 300, y: 320 },
  ];
  // sub1 与 sub2 同为 50% 血量（同分），无论 huntedBy 输入顺序如何，均稳定优先选 sub1。
  // @ts-expect-error 阵型单测只提供被猎杀方与接触事实，不提供完整观测。
  const defenseForwardOrder = buildShamisenHuntTactics({
    obs: {
      self: { hunt: null },
      hostileEffects: {
        visibleTeamBuffs: [],
        visionWaves: [],
        huntMarks: [],
        radarContacts: [],
        projectiles: [],
        huntedBy: [
          { sourceSeat: "P4", shipId: 13, shipKey: "sub2" },
          { sourceSeat: "P3", shipId: 12, shipKey: "sub1" },
        ],
      },
    },
    ships: ownShipsEqualSubRisk,
    main: ownShipsEqualSubRisk[0],
    focus: { id: 99, x: 800, y: 800 },
  } as Parameters<typeof buildShamisenHuntTactics>[0]);
  // @ts-expect-error 阵型单测只提供被猎杀方与接触事实，不提供完整观测。
  const defenseReverseOrder = buildShamisenHuntTactics({
    obs: {
      self: { hunt: null },
      hostileEffects: {
        visibleTeamBuffs: [],
        visionWaves: [],
        huntMarks: [],
        radarContacts: [],
        projectiles: [],
        huntedBy: [
          { sourceSeat: "P3", shipId: 12, shipKey: "sub1" },
          { sourceSeat: "P4", shipId: 13, shipKey: "sub2" },
        ],
      },
    },
    ships: ownShipsEqualSubRisk,
    main: ownShipsEqualSubRisk[0],
    focus: { id: 99, x: 800, y: 800 },
  } as Parameters<typeof buildShamisenHuntTactics>[0]);
  assert.equal(defenseForwardOrder.defense?.huntedShipKey, "sub1", "多猎杀来源同分时应按稳定槽位顺序选择 sub1");
  assert.equal(defenseReverseOrder.defense?.huntedShipKey, "sub1", "多猎杀来源同分选择不得受输入顺序抖动影响");

  // 当 sub2 被两名三味线同时锁定（双重猎杀风险更高）时，优先保护 sub2。
  // @ts-expect-error 阵型单测只提供被猎杀方与接触事实，不提供完整观测。
  const doubleHuntedSub2 = buildShamisenHuntTactics({
    obs: {
      self: { hunt: null },
      hostileEffects: {
        visibleTeamBuffs: [],
        visionWaves: [],
        huntMarks: [],
        radarContacts: [],
        projectiles: [],
        huntedBy: [
          { sourceSeat: "P3", shipId: 12, shipKey: "sub1" },
          { sourceSeat: "P4", shipId: 13, shipKey: "sub2" },
          { sourceSeat: "P5", shipId: 13, shipKey: "sub2" },
        ],
      },
    },
    ships: ownShipsEqualSubRisk,
    main: ownShipsEqualSubRisk[0],
    focus: { id: 99, x: 800, y: 800 },
  } as Parameters<typeof buildShamisenHuntTactics>[0]);
  assert.equal(doubleHuntedSub2.defense?.huntedShipKey, "sub2", "被多敌方三味线同时锁定的舰船风险更高，应优先纳入护卫");
}

// 8. 多主舰记忆隔离、目标所属舰队全向火力推断、id:null 无接触先验、视野内击沉消隐、无接触朝仓主动搜索与稳定朝向。
function testMultiMainMemoryFireArcsAndLifecycle() {
  const topology = normalizeMatchTopology({
    fleets: [
      makeFleetConfig("P1", "side1", { main: "asakura", sub1: "koizumi", sub2: "haruhi" }, { x: 260, y: 360, facing: 0 }),
      makeFleetConfig("P2", "side2", { main: "kyon", sub1: "tsuruya", sub2: "yuki" }, { x: 1120, y: 360, facing: Math.PI }),
      makeFleetConfig("P3", "side3", { main: "koizumi", sub1: "future1096", sub2: "shamisen" }, { x: 1120, y: 1080, facing: Math.PI }),
    ],
  });
  const host = createMultiFleetAiHost(topology, { seed: 741, publicEnemySpawns: false });
  const p1 = host.teamBySeat("P1");
  const p2 = host.teamBySeat("P2");
  const p3 = host.teamBySeat("P3");
  placeFleet(p1!, 260, 360);
  placeFleet(p2!, 1120, 360);
  placeFleet(p3!, 1120, 1080);
  host.refreshVisibility();

  const runnerP1 = createAiRunner(host, "P1", { params: { difficulty: "master" } });
  const runnerP2 = createAiRunner(host, "P2", { params: { difficulty: "master" } });
  const botP1 = runnerP1.policy as import("../shared/game/ai/bot-controller.js").BotController;
  const botP2 = runnerP2.policy;

  // 稳定朝向：开局左半场面向右为 +1，右半场面向左为 -1，局内旗舰掉头不翻转搜索正负方向。
  assert.equal(botP1.forwardSign, 1);
  assert.equal(botP2.forwardSign, -1);
  setScenarioField(p1!.ships.main, "angle", Math.PI);
  setScenarioField(p2!.ships.main, "angle", 0);
  runnerP1.port.invalidate();
  runnerP1.update(TICK_DT, host.elapsed);
  assert.equal(botP1.forwardSign, 1, "瞬时转向不得翻转多席局内搜索正负方向");
  assert.equal(botP2.forwardSign, -1);

  // 无接触开局：rememberedMain 为 null，primaryEnemyEstimate 为 id:null 的无接触先验，且朝仓无首次接触也能主动发波搜索。
  assert.equal(botP1.rememberedMain, null, "无接触时多席 rememberedMain 必须为未知（null）");
  const initialEstimate = botP1.primaryEnemyEstimate();
  assert.equal(initialEstimate.id, null, "无接触搜索先验不得伪造敌舰实体 ID");
  assert.equal(initialEstimate.source, "prior");
  assert.equal(isNonContactPrior(initialEstimate), true);
  assert.deepEqual(botP1.knownEnemyContacts(), []);

  setScenarioField(p1!.ships.main, "energy", p1!.ships.main.maxEnergy);
  botP1.scheduleSkillDecision("flagship", 0);
  host.elapsed += TICK_DT;
  host.tick += 1;
  runnerP1.port.invalidate();
  runnerP1.update(TICK_DT, host.elapsed);
  assert.equal(botP1.lastFlagshipDecision.cast, true, "无首次接触的朝仓 AI 必须能主动施放视野波搜索");

  // 多主舰与所属舰队火力隔离：先看见 P2（阿虚主舰 + 副舰）与 P3 的副舰（P3 主舰未见）。
  setScenarioField(p2!.ships.main, "x", 320);
  setScenarioField(p2!.ships.main, "y", 360);
  setScenarioField(p2!.ships.sub1, "x", 336);
  setScenarioField(p2!.ships.sub1, "y", 372);
  setScenarioField(p3!.ships.sub1, "x", 330);
  setScenarioField(p3!.ships.sub1, "y", 340);
  host.refreshVisibility();

  // 推进足够帧数以完成感知反应延迟入库。
  for (let step = 0; step < 30; step += 1) {
    host.elapsed += TICK_DT;
    host.tick += 1;
    host.refreshVisibility();
    runnerP1.port.invalidate();
    runnerP1.update(TICK_DT, host.elapsed);
  }
  const contactsAfterP2Main = botP1.rememberedContacts;
  const contactP2Main = contactsAfterP2Main.find((c) => c.id === p2!.ships.main.id);
  const contactP2Sub1 = contactsAfterP2Main.find((c) => c.id === p2!.ships.sub1.id);
  const contactP3Sub1 = contactsAfterP2Main.find((c) => c.id === p3!.ships.sub1.id);
  assert.ok(contactP2Main && contactP2Sub1 && contactP3Sub1, "可见的 P2 主副舰与 P3 副舰均应带来源信息进入记忆");
  assert.equal(contactP2Main.sourceSeat, "P2");
  assert.equal(contactP3Sub1.sourceSeat, "P3");

  // 聚焦 P2 副舰时：已知所属主舰为 P2 阿虚，全向火力为 true；聚焦 P3 副舰时：P3 主舰未知，不得串用 P2 主舰！
  assert.equal(botP1.rememberedMainFor(contactP2Sub1)?.id, p2!.ships.main.id);
  assert.equal(botP1.enemyHasUniformFireArcs(contactP2Main), true);
  assert.equal(botP1.enemyHasUniformFireArcs(contactP2Sub1), true, "同一敌方舰队已确认阿虚主舰后，其副舰应继承一致的全向火力事实");
  assert.equal(botP1.rememberedMainFor(contactP3Sub1), null, "P3 主舰尚未观测到时，不得默认取最后一次看见的 P2 主舰");
  assert.equal(botP1.enemyHasUniformFireArcs(contactP3Sub1), false, "目标所属主舰未知时必须使用保守普通火力假设");

  // 再让 P3 古泉主舰进入视野：多敌方主舰各自独立保留，不相互覆盖。
  setScenarioField(p3!.ships.main, "x", 315);
  setScenarioField(p3!.ships.main, "y", 335);
  host.refreshVisibility();
  for (let step = 0; step < 30; step += 1) {
    host.elapsed += TICK_DT;
    host.tick += 1;
    host.refreshVisibility();
    runnerP1.port.invalidate();
    runnerP1.update(TICK_DT, host.elapsed);
  }
  assert.equal(botP1.rememberedMainFor(contactP2Sub1)?.id, p2!.ships.main.id, "观测到 P3 主舰后不得覆盖 P2 主舰记忆");
  assert.equal(botP1.rememberedMainFor(contactP3Sub1)?.id, p3!.ships.main.id, "观测到 P3 主舰后应正确关联到 P3");
  assert.equal(botP1.enemyHasUniformFireArcs(contactP3Sub1), false, "P3 主舰为古泉而非阿虚，不应有全向火力");

  // 目标在己方视野内被击沉：下一帧刷新即清退视野内已阵亡的 4 艘舰船，仅保留此前被视野波扫过但仍在迷雾外的远方接触；
  // 随后推进超过 18 秒情报有效期，验证迷雾旧接触自然过期后无缝回到 id:null 无接触搜索先验，并能在再次接敌后恢复追踪。
  for (const ship of [p2!.ships.main, p2!.ships.sub1, p3!.ships.main, p3!.ships.sub1]) {
    setScenarioField(ship, "hp", 0);
    setScenarioField(ship, "alive", false);
  }
  host.elapsed += TICK_DT;
  host.tick += 1;
  host.refreshVisibility();
  runnerP1.port.invalidate();
  runnerP1.update(TICK_DT, host.elapsed);
  assert.deepEqual(
    botP1.rememberedContacts.map((c) => c.id),
    [p2!.ships.sub2.id],
    "己方视野范围内已阵亡的 4 艘目标应立即清退，远方迷雾外被视野波扫过的目标保留为记忆",
  );

  host.elapsed += 19;
  host.tick += 570;
  host.refreshVisibility();
  runnerP1.port.invalidate();
  runnerP1.update(TICK_DT, host.elapsed);
  assert.equal(botP1.knownContactCount, 0, "超过有效期后旧迷雾接触应自然淘汰");
  const fallbackAfterExpiry = botP1.primaryEnemyEstimate();
  assert.equal(fallbackAfterExpiry.id, null);
  assert.equal(isNonContactPrior(fallbackAfterExpiry), true, "目标全部清退与过期后应无缝回退到无接触搜索先验");
  assert.ok(p1!.ships.main.route, "回到无接触先验后 AI 仍持续规划搜索航线");

  // 失联后与远方存活的 P3 sub2 重新接敌。
  setScenarioField(p3!.ships.sub2, "x", 318);
  setScenarioField(p3!.ships.sub2, "y", 358);
  for (let step = 0; step < 25; step += 1) {
    host.elapsed += TICK_DT;
    host.tick += 1;
    host.refreshVisibility();
    runnerP1.port.invalidate();
    runnerP1.update(TICK_DT, host.elapsed);
  }
  const reengaged = botP1.currentContext?.focus;
  assert.equal(reengaged?.id, p3!.ships.sub2.id, "失联搜索后再次发现近处敌舰应正常重新接敌聚焦");
  assert.equal(runnerP1.port.observe().visibleHostiles!.some((e) => e.id === p3!.ships.sub2.id), true);
  assert.equal(botP1.currentContext?.intelSolid, true);
  assert.ok(reengaged!.age < 0.6);
}

// 9. 多舰队主舰阵亡后，存活副舰必须接任代理指挥锚点并继续生成上下文与航线，不得原地停摆。
function testSurvivingSubShipsContinueAfterFlagshipLoss() {
  __resetEntityIds(1);
  const spawns = defaultFfaSpawns(3, DEFAULT_WORLD_SIZE);
  const fleets = [
    makeFleetConfig("P1", "side1", { main: "yuki", sub1: "kyon", sub2: "future1096" }, spawns[0]),
    makeFleetConfig("P2", "side2", { main: "haruhi", sub1: "asakura", sub2: "tsuruya" }, spawns[1]),
    makeFleetConfig("P3", "side3", { main: "koizumi", sub1: "shamisen", sub2: "haruhi" }, spawns[2]),
  ];
  const sim = new RuleSimulation({
    mode: "pvp" as const,
    battleMode: "ffa_elimination",
    formatId: "ffa",
    worldSize: DEFAULT_WORLD_SIZE,
    seed: 20261209,
    fleets,
    aiSeats: ["P1", "P2", "P3"],
  });
  const p1 = sim.teamBySeat("P1");
  const botP1 = sim.botBySeat("P1") as import("../shared/game/ai/bot-controller.js").BotController;

  // 推进 1 秒后击沉 P1 主舰，保留 sub1/sub2 存活并触发伤亡编队收尾。
  for (let i = 0; i < 30; i += 1) sim.update(TICK_DT);
  setScenarioField(p1!.ships.main, "hp", 0);
  setScenarioField(p1!.ships.main, "alive", false);
  p1!.resolvePostCasualtyState();
  p1!.ships.sub1.clearRoute();
  p1!.ships.sub2.clearRoute();
  const sub1Start = { x: p1!.ships.sub1.x, y: p1!.ships.sub1.y };
  const sub2Start = { x: p1!.ships.sub2.x, y: p1!.ships.sub2.y };

  for (let i = 0; i < 90 && sim.phase === "running"; i += 1) sim.update(TICK_DT);
  assert.ok(botP1!.currentContext, "主舰阵亡但副舰存活时，多舰队 AI 仍必须持续产出战术上下文");
  assert.ok(p1!.ships.sub1.alive && p1!.ships.sub1.route, "主舰阵亡后存活 sub1 必须获得代理指挥航线");
  assert.ok(
    Math.hypot(p1!.ships.sub1.x - sub1Start.x, p1!.ships.sub1.y - sub1Start.y) > 8,
    "主舰阵亡后存活 sub1 必须持续机动，不得原地停摆",
  );
  if (p1!.ships.sub2.alive) {
    assert.ok(p1!.ships.sub2.route, "主舰阵亡后其余存活副舰 sub2 也必须继续受控");
    assert.ok(
      Math.hypot(p1!.ships.sub2.x - sub2Start.x, p1!.ships.sub2.y - sub2Start.y) > 8,
      "主舰阵亡后存活 sub2 必须持续机动",
    );
  }

  // 再击沉 sub1，仅剩 sub2 存活时应由 sub2 接任代理指挥继续行动。
  setScenarioField(p1!.ships.sub1, "hp", 0);
  setScenarioField(p1!.ships.sub1, "alive", false);
  p1!.resolvePostCasualtyState();
  p1!.ships.sub2.clearRoute();
  const sub2SoloStart = { x: p1!.ships.sub2.x, y: p1!.ships.sub2.y };
  for (let i = 0; i < 90 && sim.phase === "running"; i += 1) sim.update(TICK_DT);
  assert.ok(botP1!.currentContext, "仅剩 sub2 存活时仍必须维持战术上下文");
  if (p1!.ships.sub2.alive) {
    assert.ok(p1!.ships.sub2.route, "仅剩 sub2 存活时必须继续获得有效航线");
    assert.ok(
      Math.hypot(p1!.ships.sub2.x - sub2SoloStart.x, p1!.ships.sub2.y - sub2SoloStart.y) > 8,
      "仅剩 sub2 存活时必须继续机动搜敌",
    );
  }
}

testObservationIsolationAndWhitelist();
testMultiSourceHostileEffectsAndAttribution();
testActionAuthorizationIsolation();
testObservationInvalidationAndImmutability();
testObservationViewAndLegacyReplayParity();
testSupportedAndInvalidAiConfigurations();
testHiddenStatePerturbationAndFogExceptions();
testMultiMainMemoryFireArcsAndLifecycle();
testSurvivingSubShipsContinueAfterFlagshipLoss();

console.log("多舰队 AI 观测、策略与边界校验通过：权限隔离、隐藏状态扰动不变性、多来源归属、多主舰记忆、防越权动作与拓扑守卫均符合契约。");
