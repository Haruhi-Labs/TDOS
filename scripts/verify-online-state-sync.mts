import type { BattleState, BattleShip, BattleTeam, MultiFleetBattleState } from "../shared/protocol/battle-state.types.js";
type Mutable<Data> = { -readonly [Key in keyof Data]: Mutable<Data[Key]> };
type Visual = { id: number; x?: number; y?: number; x1?: number; y1?: number; x2?: number; y2?: number; life: number; maxLife?: number; radius?: number; phase?: string; progress?: number; kind?: string };
type Frame = ReturnType<typeof battleState>;
type Sample = { tick: number; state: Frame | MultiFleetBattleState; serverTimeMs: number; receivedAtMs: number };
type Sync = ReturnType<typeof createOnlineStateSync>;
type SyncProbe = Omit<Sync, "interpolateSnapshotState" | "extrapolateState"> & {
  interpolateSnapshotState(previous: Pick<Sample, "tick" | "state">, current: Pick<Sample, "tick" | "state">, ratio: number): BattleState;
  extrapolateState(state: Sample["state"], delta: number): BattleState;
};
import assert from "node:assert/strict";

const { createOnlineStateSync } = await import("../src/online/state-sync.js");

function ship(id: number, x: number, overrides: Partial<BattleShip> & {targetX?: number; targetY?: number; life?: number; kind?: string} = {}): Mutable<BattleShip> & {targetX?: number; targetY?: number} {
  return {
    id,
    key: overrides.key || "main",
    alive: true,
    canControl: true,
    x,
    y: 20,
    angle: 0,
    speed: 10,
    hp: 100,
    throttle: 1,
    route: null,
    ...overrides,
  } as Mutable<BattleShip>;
}

function team(offset = 0) {
  return {
    energy: 100,
    hullRatio: 1,
    autoScout: { enabled: false, zoneId: 5 },
    cooldowns: { scout: 0, flagship: 0, sub1: 0, sub2: 0 },
    haruhiFlagship: { boostActive: false, supporters: [], otherworlderReady: false, esperOrb: null as (Omit<NonNullable<BattleTeam["haruhiFlagship"]["esperOrb"]>, "orbitRadius"> & {orbitRadius?: number}) | null },
    koizumiBarrier: null as Partial<NonNullable<BattleTeam["koizumiBarrier"]>> | null,
    ships: {
      main: ship(offset + 1, 10, { key: "main" }),
      sub1: ship(offset + 2, 12, { key: "sub1" }),
      sub2: ship(offset + 3, 14, { key: "sub2" }),
    },
    extraShips: [ship(offset + 4, 16, { key: "twin" })],
    scouts: [] as Visual[],
    wingmen: [] as Visual[],
    beams: [] as Visual[],
  } as { energy: number; hullRatio: number; cooldowns: object; autoScout: object; ships: Record<"main" | "sub1" | "sub2", ReturnType<typeof ship>>; extraShips: ReturnType<typeof ship>[]; haruhiFlagship: { boostActive: boolean; supporters: string[]; otherworlderReady: boolean; esperOrb: object | null }; koizumiBarrier: Partial<BattleTeam["koizumiBarrier"]>; scouts: Visual[]; wingmen: Visual[]; beams: Visual[]; visionWaves?: object[]; koizumiImpactWaves?: object[] };
}

function battleState(elapsed = 0) {
  return {
    elapsed,
    phase: "running",
    winnerSeat: null,
    projectiles: [] as Partial<ReturnType<typeof ship>>[],
    bursts: [] as Visual[],
    haruhiHeroPowerEffects: [] as Visual[],
    shamisenHuntKillEffects: [] as Visual[],
    koizumiBarrierImpacts: [] as Visual[],
    floatingTexts: [] as Visual[],
    teams: { A: team(0), B: team(10) },
  };
}

const app = {
  routeOverrides: new Map(),
  clockReady: false,
  clockOffsetMs: 0,
  snapshots: [] as Sample[],
  smoothEntities: new Map(),
  lastRenderMs: 0,
  seat: "A",
  serverTickRate: 30,
  interpDelayMs: 0,
};
let now = 1000;
const sync = createOnlineStateSync({
  timeline: app as typeof app & Parameters<typeof createOnlineStateSync>[0]['timeline'],
  getSeat: () => app.seat,
  getRouteOverride: (key) => app.routeOverrides.get(key),
  nowMs: () => now,
  worldSize: 100,
  maxExtrapolateMs: 180,
}) as Sync & SyncProbe;

const route = {
  anchorToMain: true,
  p0: { x: 1, y: 2 },
  p1: { x: 3, y: 4 },
  p2: { x: 5, y: 6 },
  t: 0.25,
};
const cloned = sync.cloneRoute(route);
assert.deepEqual(cloned, route, "航线克隆结果发生漂移");
assert.notEqual(cloned.p1, route.p1, "航线克隆仍共享控制点引用");

const routeTeam = team(0) as ReturnType<typeof team> & BattleTeam;
routeTeam.ships.sub1.route = route;
app.routeOverrides.set("sub1", {
  route: { ...route, p2: { x: 70, y: 80 } },
});
const displayRoute = sync.getDisplayRouteForShip(routeTeam, routeTeam.ships.sub1);
assert.deepEqual(displayRoute!.p0, { x: 10, y: 20 }, "编队航线未锚定主舰当前位置");
assert.deepEqual(displayRoute!.p2, { x: 70, y: 80 }, "本地航线覆盖未优先显示");

const previousState = battleState(0);
const nextState = battleState(1);
nextState.teams.A.ships.main.x = 30;
nextState.teams.A.extraShips[0].x = 36;
previousState.teams.A.haruhiFlagship.esperOrb = { x: 30, y: 40, angle: 6.1, radius: 10, absorbRadius: 20 };
nextState.teams.A.haruhiFlagship.esperOrb = { x: 50, y: 60, angle: 0.1, radius: 10, absorbRadius: 20 };
previousState.teams.A.koizumiBarrier = {
  remainingHits: 0,
  maxHits: 15,
  x: 10,
  y: 20,
  radius: 150,
  active: false,
  disabledRemaining: 5,
  recoveryProgress: 0,
  recoveryAge: 0,
};
nextState.teams.A.koizumiBarrier = {
  remainingHits: 15,
  maxHits: 15,
  x: 30,
  y: 20,
  radius: 170,
  active: true,
  disabledRemaining: 0,
  recoveryProgress: 1,
  recoveryAge: 0.4,
};
previousState.projectiles = [ship(100, 20, { targetX: 80, targetY: 20 })];
nextState.projectiles = [ship(100, 40, { targetX: 80, targetY: 20 })];
previousState.koizumiBarrierImpacts = [{ id: 200, x: 20, y: 30, radius: 150, life: 0.8 }];
nextState.koizumiBarrierImpacts = [{ id: 200, x: 20, y: 30, radius: 150, life: 0.4 }];
previousState.shamisenHuntKillEffects = [{ id: 201, x: 40, y: 50, radius: 16, life: 1.4, maxLife: 1.65 }];
nextState.shamisenHuntKillEffects = [{ id: 201, x: 40, y: 50, radius: 16, life: 1, maxLife: 1.65 }];
previousState.haruhiHeroPowerEffects = [{
  id: 202, phase: "charge", x: 20, y: 40, radius: 16, progress: 0.2, life: 0.64, maxLife: 0.8,
}];
nextState.haruhiHeroPowerEffects = [{
  id: 202, phase: "charge", x: 40, y: 60, radius: 16, progress: 0.6, life: 0.32, maxLife: 0.8,
}];
const interpolated = sync.interpolateSnapshotState(
  { tick: 0, state: previousState },
  { tick: 30, state: nextState },
  0.5,
);
assert.equal(interpolated.elapsed, 0.5, "对局时间插值异常");
assert.equal(interpolated.teams.A.ships.main.x, 20, "主舰位置插值异常");
assert.equal(interpolated.teams.A.extraShips[0].x, 26, "额外舰船插值异常");
assert.equal(interpolated.projectiles[0].x, 30, "弹体位置插值异常");
assert.equal(interpolated.teams.A.haruhiFlagship.esperOrb!.x, 40, "春日超能力者光球横坐标未平滑插值");
assert.equal(interpolated.teams.A.haruhiFlagship.esperOrb!.y, 50, "春日超能力者光球纵坐标未平滑插值");
assert.equal(interpolated.teams.A.koizumiBarrier!.radius, 160, "古泉能量圈半径未平滑插值");
assert.equal(interpolated.teams.A.koizumiBarrier!.active, true, "古泉能量圈生效状态没有采用最新权威帧");
assert.equal(interpolated.teams.A.koizumiBarrier!.remainingHits, 15, "次数盾剩余次数应直接采用最新权威帧，不能插值为小数");
assert(
  Math.abs(interpolated.koizumiBarrierImpacts[0].life - 0.6) < 1e-9,
  "古泉能量圈受击动画寿命未平滑插值",
);
assert(
  Math.abs(interpolated.shamisenHuntKillEffects[0].life - 1.2) < 1e-9,
  "三味线猎杀击杀特效寿命未平滑插值",
);
assert.equal(interpolated.haruhiHeroPowerEffects[0].x, 30, "勇者之力蓄力中心未平滑跟随施法舰");
assert(
  Math.abs(interpolated.haruhiHeroPowerEffects[0].progress - 0.4) < 1e-9,
  "勇者之力同阶段动画进度未平滑插值",
);
assert(
  interpolated.teams.A.haruhiFlagship.esperOrb!.angle > 6.1,
  "春日超能力者光球跨零点公转角度走了错误的长路径",
);

previousState.teams.A.ships.main.route = {
  anchorToMain: true,
  p0: { x: 10, y: 20 },
  p1: { x: 30, y: 20 },
  p2: { x: 50, y: 20 },
  t: 0.6,
};
nextState.teams.A.ships.main.route = {
  anchorToMain: true,
  p0: { x: 30, y: 20 },
  p1: { x: 60, y: 30 },
  p2: { x: 90, y: 40 },
  t: 0,
};
const rerouted = sync.interpolateSnapshotState(
  { tick: 30, state: previousState },
  { tick: 31, state: nextState },
  0.2,
);
assert.deepEqual(
  rerouted.teams.A.ships.main.route!.p2,
  { x: 90, y: 40 },
  "新航线被错误插值为不存在的中间态",
);

previousState.teams.A.ships.main.route = {
  anchorToMain: true,
  p0: { x: 10, y: 20 },
  p1: { x: 30, y: 20 },
  p2: { x: 90, y: 40 },
  t: 0.2,
};
nextState.teams.A.ships.main.route = {
  anchorToMain: true,
  p0: { x: 20, y: 20 },
  p1: { x: 40, y: 24 },
  p2: { x: 90, y: 40 },
  t: 0.4,
};
const progressingRoute = sync.interpolateSnapshotState(
  { tick: 31, state: previousState },
  { tick: 32, state: nextState },
  0.5,
);
assert.deepEqual(
  progressingRoute.teams.A.ships.main.route!.p0,
  { x: 15, y: 20 },
  "同一航线的自然推进没有保持平滑插值",
);

const extrapolationSource = battleState(2);
extrapolationSource.teams.A.ships.main.x = 95;
extrapolationSource.teams.A.ships.main.speed = 100;
extrapolationSource.shamisenHuntKillEffects = [{ id: 202, x: 50, y: 50, radius: 16, life: 1, maxLife: 1.65 }];
extrapolationSource.haruhiHeroPowerEffects = [{
  id: 203, phase: "shock", x: 50, y: 50, radius: 24, progress: 0.2, life: 0.92, maxLife: 1.15,
}];
const extrapolated = sync.extrapolateState(extrapolationSource, 1);
assert.equal(extrapolated.elapsed, 2.18, "外推时长未按上限截断");
assert.equal(extrapolated.teams.A.ships.main.x, 98, "舰船外推未遵守地图边界");
assert(Math.abs(extrapolated.shamisenHuntKillEffects[0].life - 0.82) < 1e-9, "猎杀击杀特效外推期间发生冻结");
assert(Math.abs(extrapolated.haruhiHeroPowerEffects[0].life - 0.74) < 1e-9, "勇者之力冲击波外推期间发生冻结");
assert(extrapolated.haruhiHeroPowerEffects[0].progress > 0.35, "勇者之力冲击波外推期间进度没有继续推进");

app.snapshots = [{ tick: 0, state: battleState(0), serverTimeMs: 1000, receivedAtMs: 1000 }];
now = 1000;
assert(sync.getRenderState()?.teams?.A?.ships?.main, "单快照无法生成显示状态");

// 复现观战7.5Hz下，后一快照清理短特效导致整段插值提前丢失的缺陷。
const beforeRemoval = battleState(10);
const afterRemoval = battleState(10 + 4 / 30);
const shortVisual = { id: 400, x: 40, y: 40, radius: 10, life: 0.09, maxLife: 0.35 };
for (const field of ["bursts", "floatingTexts", "koizumiBarrierImpacts", "shamisenHuntKillEffects", "haruhiHeroPowerEffects"] as const) {
  beforeRemoval[field] = [{ ...shortVisual, phase: "shock", progress: 0.7, kind: field === "bursts" ? "burst" : field }];
}
for (const seat of ["A", "B"] as const) {
  beforeRemoval.teams[seat].beams = [{ ...shortVisual, phase: "fire", x1: 10, y1: 10, x2: 90, y2: 90 }];
  beforeRemoval.teams[seat].visionWaves = [{ id: 401, emittedAt: 9, expiresAt: 10.09, speed: 200 }];
  beforeRemoval.teams[seat].koizumiImpactWaves = [{ id: 402, emittedAt: 9, expiresAt: 10.09, speed: 200 }];
}
beforeRemoval.projectiles = [{ id: 403, alive: true, x: 40, y: 40, targetX: 90, targetY: 40, speed: 200 }];
const sourceCopy = structuredClone(beforeRemoval);
function removalFrame(ratio: number) {
  return sync.interpolateSnapshotState({ tick: 300, state: beforeRemoval }, { tick: 304, state: afterRemoval }, ratio);
}
const fadingFrame = removalFrame(0.25);
const expiredFrame = removalFrame(0.8);
for (const field of ["bursts", "floatingTexts", "koizumiBarrierImpacts", "shamisenHuntKillEffects", "haruhiHeroPowerEffects"] as const) {
  assert.equal(fadingFrame[field].length, 1, `${field}在显示寿命结束前丢失`);
  assert(Math.abs(fadingFrame[field][0].life - (0.09 - 1 / 30)) < 1e-9, `${field}残余动画没有按时间淡出`);
  assert.equal(expiredFrame[field].length, 0, `${field}到期后仍在显示`);
}
assert.equal(fadingFrame.bursts[0].radius, 12, "消退中的命中爆发没有继续扩散");
assert.equal(fadingFrame.projectiles.length, 0, "命中后的弹体被错误保留为幽灵弹");
for (const seat of ["A", "B"] as const) {
  assert.equal(fadingFrame.teams[seat].beams.length, 1, `${seat}方激光被提前清除`);
  assert.equal(expiredFrame.teams[seat].beams.length, 0, `${seat}方激光到期后残留`);
  assert.equal(fadingFrame.teams[seat].visionWaves.length, 1, `${seat}方视野波被提前清除`);
  assert.equal(fadingFrame.teams[seat].koizumiImpactWaves.length, 1, `${seat}方撞击波被提前清除`);
  assert.equal(expiredFrame.teams[seat].visionWaves.length, 0, `${seat}方视野波到期后残留`);
  assert.equal(expiredFrame.teams[seat].koizumiImpactWaves.length, 0, `${seat}方撞击波到期后残留`);
}
const agingFrame = sync.extrapolateState(beforeRemoval, 0.05);
assert(Math.abs(agingFrame.koizumiBarrierImpacts[0].life - 0.04) < 1e-9, "护盾受击在外推期间冻结");
for (const seat of ["A", "B"] as const) {
  assert(Math.abs(agingFrame.teams[seat].beams[0].life - 0.04) < 1e-9, `${seat}方激光在外推期间冻结`);
}
assert.deepEqual(beforeRemoval, sourceCopy, "特效补帧写回了权威状态");
const beamCharge = battleState(20);
const beamFire = battleState(20 + 4 / 30);
beamCharge.teams.A.beams = [{ ...shortVisual, phase: "charge", progress: 0.99, maxLife: 1.05 }];
beamFire.teams.A.beams = [{ ...shortVisual, phase: "fire", progress: 1, life: 0.2, maxLife: 0.26 }];
const releasedBeam = sync.interpolateSnapshotState({ tick: 600, state: beamCharge }, { tick: 604, state: beamFire }, 0.5).teams.A.beams[0];
assert.equal(releasedBeam.maxLife, 0.26, "激光释放阶段混入了蓄力寿命，导致射线亮度变弱");
assert.equal(releasedBeam.life, 0.2, "激光跨阶段寿命被错误插值");
beamFire.teams.A.beams = [];
beamFire.teams.A.ships.main.alive = false;
const cancelledBeam = sync.interpolateSnapshotState({ tick: 600, state: beamCharge }, { tick: 604, state: beamFire }, 0.25);
assert.equal(cancelledBeam.teams.A.beams.length, 0, "已取消的蓄力被错误补成仍在施法");

console.log("在线显示状态校验通过：航线覆盖、舰船/光球/能量圈/猎杀与勇者之力特效插值、额外舰船、弹体与边界外推、双方短特效自然淡出均保持一致。");

// 多舰队（四席与六席）连续插值、外推、平滑、伴随舰跨队转移与路由覆盖隔离校验。
{
  const seatDefs: [string, string, number][] = [
    ["P1", "side1", 100],
    ["P2", "side1", 200],
    ["P3", "side1", 300],
    ["P4", "side2", 400],
    ["P5", "side2", 500],
    ["P6", "side2", 600],
  ];
  const makeMultiTeam = (seat: string, sideId: string, baseId: number, shiftX = 0, extras: ReturnType<typeof ship>[] = []) => ({
    ...team(baseId),
    seat,
    sideId,
    name: `舰队-${seat}`,
    ships: {
      main: ship(baseId + 1, 10 + shiftX, { key: "main", y: 20 + baseId * 0.05 }),
      sub1: ship(baseId + 2, 12 + shiftX, { key: "sub1", y: 24 + baseId * 0.05 }),
      sub2: ship(baseId + 3, 14 + shiftX, { key: "sub2", y: 28 + baseId * 0.05 }),
    },
    extraShips: extras,
  });
  const makeMultiState = (elapsed: number, shiftX: number, extrasBySeat: Record<string, ReturnType<typeof ship>[]> = {}, overrides = {}) => ({
    schema: "multi-fleet-v1",
    battleMode: "team_elimination",
    formatId: "3v3",
    seatOrder: seatDefs.map(([seat]) => seat),
    elapsed,
    phase: "running",
    outcome: null,
    projectiles: [] as Partial<ReturnType<typeof ship>>[],
    bursts: [] as Visual[],
    haruhiHeroPowerEffects: [] as Visual[],
    shamisenHuntKillEffects: [] as Visual[],
    koizumiBarrierImpacts: [] as Visual[],
    floatingTexts: [] as Visual[],
    teams: Object.fromEntries(
      seatDefs.map(([seat, sideId, baseId]) => [
        seat,
        makeMultiTeam(seat, sideId, baseId, shiftX, extrasBySeat[seat] || []),
      ]),
    ),
    ...overrides,
  } as Mutable<MultiFleetBattleState> & { teams: Record<string, ReturnType<typeof makeMultiTeam>> });

  const multiApp = {
    routeOverrides: new Map(),
    clockReady: false,
    clockOffsetMs: 0,
    snapshots: [] as Sample[],
    seat: "P2",
    serverTickRate: 30,
    interpDelayMs: 0,
  };
  let multiNow = 20_000;
  const multiSync = createOnlineStateSync({
    timeline: multiApp as typeof multiApp & Parameters<typeof createOnlineStateSync>[0]['timeline'],
    getSeat: () => multiApp.seat,
    getRouteOverride: (key) => multiApp.routeOverrides.get(key),
    nowMs: () => multiNow,
    worldSize: 1440,
    maxExtrapolateMs: 180,
  }) as Sync & SyncProbe;

  const prev6 = makeMultiState(10, 0, {
    P1: [ship(9001, 120, { key: "bunny_kyon", entityRole: "bunny_kyon" })],
  });
  (prev6.teams.P5 as ReturnType<typeof team>).beams = [{ id: 8801, phase: "fire", x1: 10, y1: 10, x2: 80, y2: 80, life: 0.09, maxLife: 0.26 }];
  (prev6.teams.P6 as ReturnType<typeof team>).visionWaves = [{ id: 8802, emittedAt: 9, expiresAt: 10.09, speed: 200 }];

  const next6 = makeMultiState(10 + 4 / 30, 20, {
    // 伴随舰 9001 从 P1 临时策反转移至 P4。
    P4: [ship(9001, 460, { key: "bunny_kyon", entityRole: "bunny_kyon" })],
  }, {
    phase: "finished",
    outcome: { type: "win", winnerSideId: "side1", winnerSeats: ["P1", "P2", "P3"] },
  });

  const prevFrozenCopy = structuredClone(prev6);
  const interp6 = multiSync.interpolateSnapshotState(
    { tick: 300, state: prev6 },
    { tick: 304, state: next6 },
    0.25,
  ) as MultiFleetBattleState;
  assert.deepEqual(Object.keys(interp6.teams), ["P1", "P2", "P3", "P4", "P5", "P6"], "六席插值必须保留全部席位与顺序");
  for (const [seat, sideId, baseId] of seatDefs) {
    assert.equal(interp6.teams[seat].sideId, sideId, `${seat} 阵营标识不得错配`);
    assert.equal(interp6.teams[seat].ships.main.id, baseId + 1, `${seat} 主舰实体 ID 不得错配`);
    assert.equal(interp6.teams[seat].ships.main.x, 15, `${seat} 主舰插值坐标异常`);
  }
  assert.equal(interp6.teams.P1.extraShips.length, 0, "策反离开的伴随舰不得在旧舰队残留");
  assert.equal(interp6.teams.P4.extraShips.length, 1, "策反进入的新舰队应保留伴随舰");
  assert.equal(interp6.teams.P4.extraShips[0].x, 460, "跨队转移实体不得与旧队位置混合插值");
  assert.equal(interp6.teams.P5.beams.length, 1, "第 5 席短寿命激光在淡出期内不应提前消失");
  assert.equal(interp6.teams.P6.visionWaves.length, 1, "第 6 席视野波在到期前不应提前消失");
  assert.equal(interp6.phase, "finished", "阶段必须读取最新权威帧");
  assert.deepEqual(interp6.outcome, next6.outcome, "终局结果必须读取最新权威帧且不插值");
  assert.deepEqual(prev6, prevFrozenCopy, "六席插值不得回写源状态");

  const extrap6 = multiSync.extrapolateState(prev6, 0.1) as MultiFleetBattleState;
  assert.deepEqual(Object.keys(extrap6.teams), ["P1", "P2", "P3", "P4", "P5", "P6"], "六席外推必须保留全部席位");
  assert.equal(extrap6.teams.P6.ships.main.x, 11, "第 6 席主舰外推位置异常");

  // 本地预测航线只作用于自己受控席位 P2，不污染队友 P1 或敌方 P4。
  multiApp.routeOverrides.set("main", {
    route: { anchorToMain: true, p0: { x: 0, y: 0 }, p1: { x: 50, y: 50 }, p2: { x: 99, y: 99 }, t: 0 },
  });
  const ownOverride = multiSync.getDisplayRouteForShip(prev6.teams.P2, prev6.teams.P2.ships.main);
  const allyNoOverride = multiSync.getDisplayRouteForShip(prev6.teams.P1, prev6.teams.P1.ships.main);
  assert.deepEqual(ownOverride?.p2, { x: 99, y: 99 }, "自身受控席位应使用本地预测航线");
  assert.equal(allyNoOverride, null, "本地预测航线绝不能泄漏到队友舰船");

  // 连续渲染平滑：伴随舰从 P1 换队到 P4 后应立即重置平滑坐标，不跨图拖尾。
  multiApp.snapshots = [{ tick: 300, state: prev6, serverTimeMs: 20_000, receivedAtMs: 20_000 }];
  multiNow = 20_000;
  const firstRender = multiSync.getRenderState() as MultiFleetBattleState | null;
  assert.equal(firstRender!.teams.P1.extraShips[0].x, 120);
  multiApp.snapshots = [{ tick: 304, state: next6, serverTimeMs: 20_100, receivedAtMs: 20_100 }];
  multiNow = 20_100;
  const transferRender = multiSync.getRenderState() as MultiFleetBattleState | null;
  assert.equal(transferRender!.teams.P1.extraShips.length, 0);
  assert.equal(transferRender!.teams.P4.extraShips[0].x, 460, "伴随舰转移至新舰队后平滑缓存必须重置");

  // 单调渲染时钟：服务端挂钟抖动与 interpDelay 波动期间，显示时间必须严格单调推进且无大幅跳帧。
  multiSync.reset();
  multiApp.clockReady = true;
  multiApp.clockOffsetMs = 0;
  multiApp.interpDelayMs = 120;
  multiApp.snapshots = [
    { tick: 100, state: makeMultiState(100 / 30, 0), serverTimeMs: 30_000, receivedAtMs: 30_000 },
    { tick: 102, state: makeMultiState(102 / 30, 10), serverTimeMs: 30_067, receivedAtMs: 30_067 },
    { tick: 104, state: makeMultiState(104 / 30, 20), serverTimeMs: 30_133, receivedAtMs: 30_133 },
    { tick: 106, state: makeMultiState(106 / 30, 30), serverTimeMs: 30_225, receivedAtMs: 30_225 }, // 模拟 25ms 挂钟抖动
  ];
  let prevElapsed = -Infinity;
  for (let step = 0; step < 12; step += 1) {
    multiNow = 30_200 + step * 16;
    // 模拟 15Hz 下 interpDelay 剧烈上下抖动 ±30ms
    multiApp.interpDelayMs = step % 2 === 0 ? 150 : 105;
    const frameState = multiSync.getRenderState() as MultiFleetBattleState | null;
    assert.ok(frameState!.elapsed >= prevElapsed - 1e-6, `渲染时间不得因抖动倒退：${prevElapsed} -> ${frameState!.elapsed}`);
    if (prevElapsed > 0) {
      assert.ok(frameState!.elapsed - prevElapsed < 0.04, `单帧推进不得发生大幅跳变：${frameState!.elapsed - prevElapsed}`);
    }
    prevElapsed = frameState!.elapsed;
  }

  // 回归 1：降频观战（500ms 插值延迟）且停止收包时，显示时间不得倒退回播。
  multiSync.reset();
  multiApp.clockReady = true;
  multiApp.clockOffsetMs = 0;
  multiApp.interpDelayMs = 500;
  multiApp.snapshots = [
    { tick: 90, state: makeMultiState(3.0, 0), serverTimeMs: 40_000, receivedAtMs: 40_000 },
    { tick: 105, state: makeMultiState(3.5, 50), serverTimeMs: 40_500, receivedAtMs: 40_500 },
  ];
  let stallPrev = -Infinity;
  for (let step = 0; step < 45; step += 1) {
    multiNow = 40_500 + step * 33;
    const st = multiSync.getRenderState() as MultiFleetBattleState | null;
    assert.ok(st!.elapsed >= stallPrev - 1e-6, `停止收包时显示时钟不得回退：${stallPrev} -> ${st!.elapsed}`);
    stallPrev = st!.elapsed;
  }

  // 回归 2：低帧率渲染（5 FPS，每帧 200ms）下必须按真实间隔平稳推进，不出现 112/112/464ms 锯齿跳帧。
  multiSync.reset();
  multiApp.clockReady = true;
  multiApp.clockOffsetMs = 0;
  multiApp.interpDelayMs = 120;
  const allLowFpsSnaps = [];
  for (let k = 0; k <= 30; k += 1) {
    const tk = 100 + k * 2;
    const ms = 50_000 + Math.round((k * 2000) / 30);
    allLowFpsSnaps.push({ tick: tk, state: makeMultiState(tk / 30, k * 4), serverTimeMs: ms, receivedAtMs: ms });
  }
  let lowFpsPrev = null;
  for (let frameIdx = 0; frameIdx < 8; frameIdx += 1) {
    multiNow = 50_200 + frameIdx * 200;
    multiApp.snapshots = allLowFpsSnaps.filter((item) => item.serverTimeMs <= multiNow);
    const st = multiSync.getRenderState() as MultiFleetBattleState | null;
    if (lowFpsPrev !== null) {
      const stepSec = st!.elapsed - lowFpsPrev;
      assert.ok(stepSec >= 0.16 && stepSec <= 0.24, `5 FPS 低帧率推进应接近真实 0.2s，实际为 ${stepSec}`);
    }
    lowFpsPrev = st!.elapsed;
  }
}
console.log("多舰队显示状态同步校验通过：六席插值/外推/平滑、跨队转移隔离与本席航线覆盖隔离一致。");
