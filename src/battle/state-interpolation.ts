import { clamp, lerp, shortestAngleDelta } from "../../shared/game/foundation/math.js";
import { resolveStateSeatOrder, teamBySeatStrict } from "./battle-view.js";
import { interpolateStatusEffects } from "./status-effect-timing.js";

import type {
  BattleOutcome, BattleShip, BattleState, BattleTeam, LegacySeat,
} from "../../shared/protocol/battle-state.types.js";

type Seconds = number;
type Ratio = number;
type Route = BattleShip["route"];
type Point = NonNullable<Route>["p0"];
type Projectile = BattleState["projectiles"][number];
type Aircraft = BattleTeam["scouts"][number] & { readonly hp?: number };
type Beam = BattleTeam["beams"][number];
type HeroPower = BattleState["haruhiHeroPowerEffects"][number];
type Wave = BattleTeam["visionWaves"][number] | BattleTeam["koizumiImpactWaves"][number];
type Visual = Readonly<{
  id: number;
  life: Seconds;
  maxLife?: Seconds;
  progress?: Ratio;
  kind?: string;
  phase?: string;
  radius?: number;
}>;
type Team = BattleTeam & { readonly sideId?: string };
type Snapshot = BattleState & { readonly winnerSeat?: LegacySeat | null; readonly outcome?: BattleOutcome | null };
type Timing = { readonly spanSeconds?: Seconds };

function clonePoint(point: Point | null | undefined) {
  if (!point) {
    return { x: 0, y: 0 };
  }
  return { x: point.x, y: point.y };
}

export function cloneRoute(route: Route | undefined) {
  if (!route) {
    return null;
  }
  return {
    anchorToMain: route.anchorToMain !== false,
    p0: clonePoint(route.p0),
    p1: clonePoint(route.p1),
    p2: clonePoint(route.p2),
    t: Number(route.t) || 0,
  };
}

function interpolateRoute(previous: Route, current: Route, ratio: Ratio): Route {
  if (!previous && !current) {
    return null;
  }
  if (!previous || !current) {
    return cloneRoute(current);
  }

  const sameEndpoint = Math.hypot(
    previous.p2.x - current.p2.x,
    previous.p2.y - current.p2.y,
  ) <= 0.5;
  const sameAnchorMode = (previous.anchorToMain !== false) === (current.anchorToMain !== false);
  const progressDidNotReset = (Number(current.t) || 0) + 1e-4 >= (Number(previous.t) || 0);
  if (!sameEndpoint || !sameAnchorMode || !progressDidNotReset) {
    // 新建、清除或改道是一次输入状态切换，不是物体运动；若在两条航线之间插值，
    // 右键下达命令后会短暂画出一条从未存在过的中间航线。
    return cloneRoute(current);
  }
  return {
    anchorToMain: current.anchorToMain !== false,
    p0: {
      x: lerp(previous.p0.x, current.p0.x, ratio),
      y: lerp(previous.p0.y, current.p0.y, ratio),
    },
    p1: {
      x: lerp(previous.p1.x, current.p1.x, ratio),
      y: lerp(previous.p1.y, current.p1.y, ratio),
    },
    p2: {
      x: lerp(previous.p2.x, current.p2.x, ratio),
      y: lerp(previous.p2.y, current.p2.y, ratio),
    },
    t: lerp(Number(previous.t) || 0, Number(current.t) || 0, ratio),
  };
}

function interpolateShip<Key extends string>(previous: BattleShip<Key>, current: BattleShip<Key>, ratio: Ratio): BattleShip<Key> {
  if (!previous || !current) {
    return current || previous || null;
  }
  if (previous.id !== undefined && current.id !== undefined && previous.id !== current.id) {
    return current;
  }

  if (!previous.alive || !current.alive) {
    if (current.bunnyHaruhi || current.bunnyCompanion || current.bunnyStageExposure || current.bunnyReliable
      || previous.bunnyReliable) return current;
    return ratio < 0.5 ? previous : current;
  }

  return {
    ...current,
    ...(current.bunnyHaruhi ? { bunnyHaruhi: {
      ...current.bunnyHaruhi,
      esperOrb: previous.bunnyHaruhi?.esperOrb && current.bunnyHaruhi.esperOrb ? {
        ...current.bunnyHaruhi.esperOrb,
        x: lerp(previous.bunnyHaruhi.esperOrb.x, current.bunnyHaruhi.esperOrb.x, ratio),
        y: lerp(previous.bunnyHaruhi.esperOrb.y, current.bunnyHaruhi.esperOrb.y, ratio),
        angle: previous.bunnyHaruhi.esperOrb.angle + shortestAngleDelta(previous.bunnyHaruhi.esperOrb.angle, current.bunnyHaruhi.esperOrb.angle) * ratio,
      } : current.bunnyHaruhi.esperOrb,
    } } : {}),
    x: lerp(previous.x, current.x, ratio),
    y: lerp(previous.y, current.y, ratio),
    angle: previous.angle + shortestAngleDelta(previous.angle, current.angle) * ratio,
    speed: lerp(previous.speed, current.speed, ratio),
    hp: lerp(previous.hp, current.hp, ratio),
    throttle: current.bunnyHaruhi ? current.throttle : lerp(previous.throttle, current.throttle, ratio),
    statusEffects: interpolateStatusEffects(previous.statusEffects, current.statusEffects, ratio),
    route: interpolateRoute(previous.route, current.route, ratio),
  };
}

function interpolateShipList(
  previousList: readonly BattleShip[], currentList: readonly BattleShip[], ratio: Ratio,
): BattleShip[] {
  const previousItems: readonly BattleShip[] = Array.isArray(previousList) ? previousList : [];
  const currentItems: readonly BattleShip[] = Array.isArray(currentList) ? currentList : [];
  const previousById = new Map(previousItems.map((ship) => [ship.id, ship]));
  return currentItems.map((ship) => {
    const previous = previousById.get(ship.id);
    return previous ? interpolateShip(previous, ship, ratio) : ship;
  });
}

function interpolateUnitList<Unit extends Aircraft>(
  previousList: readonly Unit[], currentList: readonly Unit[], ratio: Ratio,
): Unit[] {
  const previousItems: readonly Unit[] = Array.isArray(previousList) ? previousList : [];
  const currentItems: readonly Unit[] = Array.isArray(currentList) ? currentList : [];
  const previousById = new Map(previousItems.map((item) => [item.id, item]));

  return currentItems.map((current) => {
    const previous = previousById.get(current.id);
    if (!previous || !previous.alive || !current.alive) {
      return current;
    }
    const previousAngle = Number.isFinite(previous.angle) ? previous.angle : 0;
    const currentAngle = Number.isFinite(current.angle) ? current.angle : previousAngle;
    return {
      ...current,
      x: lerp(previous.x, current.x, ratio),
      y: lerp(previous.y, current.y, ratio),
      angle: previousAngle + shortestAngleDelta(previousAngle, currentAngle) * ratio,
      hp: Number.isFinite(previous.hp) && Number.isFinite(current.hp)
        ? lerp(previous.hp!, current.hp!, ratio)
        : current.hp,
      life: Number.isFinite(previous.life) && Number.isFinite(current.life)
        ? lerp(previous.life, current.life, ratio)
        : current.life,
    };
  });
}

// 视觉对象按显示时钟自然结束，不能因为后一快照已删除就提前消失。
// 这里只生成显示副本；消失的弹体不保留，避免命中后出现幽灵弹。
export function advanceVisualEffect<Effect extends Visual>(effect: Effect, deltaSeconds: Seconds): Effect {
  const life = Math.max(0, (Number(effect.life) || 0) - deltaSeconds);
  return {
    ...effect,
    life,
    ...(Number.isFinite(effect.progress) ? {
      progress: clamp(effect.progress! + deltaSeconds / Math.max(0.001, Number(effect.maxLife) || 1), 0, 1),
    } : {}),
    ...(effect.kind === "burst" ? { radius: effect.radius! + 60 * deltaSeconds } : {}),
  };
}

function retainFadingVisuals<Effect extends Visual>(
  previousItems: readonly Effect[], currentItems: readonly Effect[], elapsedSeconds: Seconds,
): Effect[] {
  const currentIds = new Set(currentItems.map((item) => item.id));
  // 被删除的蓄力可能已取消或进入释放阶段，不能补成仍在施法。
  const fading = previousItems.filter((item) => item.phase !== "charge" && !currentIds.has(item.id))
    .map((item) => advanceVisualEffect(item, elapsedSeconds))
    .filter((item) => item.life > 0);
  return [...currentItems, ...fading];
}

function retainExpiringWaves<Front extends Wave>(previousList: readonly Front[], currentList: readonly Front[], elapsed: Seconds): Front[] {
  const current = currentList || [];
  const ids = new Set(current.map((wave) => wave.id));
  return [...current, ...(previousList || []).filter((wave) => !ids.has(wave.id) && wave.expiresAt > elapsed)];
}

function interpolateBeamList(
  previousList: readonly Beam[], currentList: readonly Beam[], ratio: Ratio, spanSeconds: Seconds,
): Beam[] {
  const previousItems: readonly Beam[] = Array.isArray(previousList) ? previousList : [];
  const currentItems: readonly Beam[] = Array.isArray(currentList) ? currentList : [];
  const previousById = new Map(previousItems.map((item) => [item.id, item]));

  const items = currentItems.map((current) => {
    const previous = previousById.get(current.id);
    if (!previous || previous.phase !== current.phase) {
      return current;
    }
    return {
      ...current,
      x1: lerp(previous.x1, current.x1, ratio),
      y1: lerp(previous.y1, current.y1, ratio),
      x2: lerp(previous.x2, current.x2, ratio),
      y2: lerp(previous.y2, current.y2, ratio),
      progress: Number.isFinite(previous.progress) && Number.isFinite(current.progress)
        ? lerp(previous.progress, current.progress, ratio)
        : current.progress,
      life: Number.isFinite(previous.life) && Number.isFinite(current.life)
        ? lerp(previous.life, current.life, ratio)
        : current.life,
      maxLife: Number.isFinite(previous.maxLife) && Number.isFinite(current.maxLife)
        ? lerp(previous.maxLife, current.maxLife, ratio)
        : current.maxLife,
    };
  });
  return retainFadingVisuals(previousItems, items, spanSeconds * ratio);
}

// 子弹是恒速直线弹道；新生子弹要从当前快照位置沿弹道回退，
// 避免在前后状态只有一端存在时冻结一整个插值区间。
export function advanceProjectile(projectile: Projectile, deltaSeconds: Seconds): Projectile {
  const speed = Number(projectile.speed) || 0;
  const dx = projectile.targetX - projectile.x;
  const dy = projectile.targetY - projectile.y;
  const remaining = Math.hypot(dx, dy);
  if (speed <= 0 || remaining < 1e-3) {
    return projectile;
  }
  const step = clamp(speed * deltaSeconds, -remaining * 4, remaining);
  return {
    ...projectile,
    x: projectile.x + (dx / remaining) * step,
    y: projectile.y + (dy / remaining) * step,
  };
}

function interpolateProjectileList(
  previousList: readonly Projectile[], currentList: readonly Projectile[], ratio: Ratio, spanSeconds: Seconds,
): Projectile[] {
  const previousItems: readonly Projectile[] = Array.isArray(previousList) ? previousList : [];
  const currentItems: readonly Projectile[] = Array.isArray(currentList) ? currentList : [];
  const previousById = new Map(previousItems.map((item) => [item.id, item]));

  return currentItems.map((current) => {
    const previous = previousById.get(current.id);
    if (previous && previous.alive && current.alive) {
      return {
        ...current,
        x: lerp(previous.x, current.x, ratio),
        y: lerp(previous.y, current.y, ratio),
      };
    }
    return advanceProjectile(current, -(1 - ratio) * spanSeconds);
  });
}

function interpolateVisualList<Effect extends Visual & Point>(
  previousList: readonly Effect[], currentList: readonly Effect[], ratio: Ratio, spanSeconds: Seconds,
): Effect[] {
  const previousItems: readonly Effect[] = Array.isArray(previousList) ? previousList : [];
  const currentItems: readonly Effect[] = Array.isArray(currentList) ? currentList : [];
  const previousById = new Map(previousItems.map((item) => [item.id, item]));

  const items = currentItems.map((current) => {
    const previous = previousById.get(current.id);
    if (!previous) {
      return current;
    }
    return {
      ...current,
      x: lerp(previous.x, current.x, ratio),
      y: lerp(previous.y, current.y, ratio),
      radius: Number.isFinite(previous.radius) && Number.isFinite(current.radius)
        ? lerp(previous.radius!, current.radius!, ratio)
        : current.radius,
      life: Number.isFinite(previous.life) && Number.isFinite(current.life)
        ? lerp(previous.life, current.life, ratio)
        : current.life,
    };
  });
  return retainFadingVisuals(previousItems, items, spanSeconds * ratio);
}

function interpolateHaruhiHeroPowerList(
  previousList: readonly HeroPower[], currentList: readonly HeroPower[], ratio: Ratio, spanSeconds: Seconds,
): HeroPower[] {
  const previousItems: readonly HeroPower[] = Array.isArray(previousList) ? previousList : [];
  const currentItems: readonly HeroPower[] = Array.isArray(currentList) ? currentList : [];
  const previousById = new Map(previousItems.map((item) => [item.id, item]));
  const items = currentItems.map((current) => {
    const previous = previousById.get(current.id);
    if (!previous || previous.phase !== current.phase) {
      // 蓄力→释放是一次离散事件；跨阶段插值会把进度从接近1拉回中间值，表现为冲击波倒退。
      return current;
    }
    return {
      ...current,
      x: lerp(previous.x, current.x, ratio),
      y: lerp(previous.y, current.y, ratio),
      progress: lerp(Number(previous.progress) || 0, Number(current.progress) || 0, ratio),
      life: lerp(Number(previous.life) || 0, Number(current.life) || 0, ratio),
    };
  });
  return retainFadingVisuals(previousItems, items, spanSeconds * ratio);
}

function interpolateTeam(
  previous: Team | null, current: Team | null, ratio: Ratio, spanSeconds: Seconds, elapsed: Seconds,
): Team | null {
  if (!current) {
    return null;
  }
  if (
    !previous
    || (previous.seat && current.seat && previous.seat !== current.seat)
    || (previous.sideId && current.sideId && previous.sideId !== current.sideId)
  ) {
    return { ...current };
  }

  return {
    ...current,
    ...(current.bunnyStage ? { bunnyStage: previous.bunnyStage?.sourceShipId === current.bunnyStage.sourceShipId ? {
      ...current.bunnyStage,
      x: lerp(previous.bunnyStage.x, current.bunnyStage.x, ratio),
      y: lerp(previous.bunnyStage.y, current.bunnyStage.y, ratio),
      radius: lerp(previous.bunnyStage.radius, current.bunnyStage.radius, ratio),
    } : current.bunnyStage } : {}),
    energy: lerp(previous.energy, current.energy, ratio),
    hullRatio: lerp(previous.hullRatio, current.hullRatio, ratio),
    autoScout: {
      enabled: Boolean(current.autoScout?.enabled),
      zoneId: Number(current.autoScout?.zoneId) || 5,
    },
    cooldowns: {
      scout: lerp(previous.cooldowns?.scout || 0, current.cooldowns?.scout || 0, ratio),
      flagship: lerp(previous.cooldowns?.flagship || 0, current.cooldowns?.flagship || 0, ratio),
      sub1: lerp(previous.cooldowns?.sub1 || 0, current.cooldowns?.sub1 || 0, ratio),
      sub2: lerp(previous.cooldowns?.sub2 || 0, current.cooldowns?.sub2 || 0, ratio),
    },
    haruhiFlagship: {
      ...(current.haruhiFlagship || {}),
      esperOrb: previous.haruhiFlagship?.esperOrb && current.haruhiFlagship?.esperOrb
        ? {
            ...current.haruhiFlagship.esperOrb,
            x: lerp(previous.haruhiFlagship.esperOrb.x, current.haruhiFlagship.esperOrb.x, ratio),
            y: lerp(previous.haruhiFlagship.esperOrb.y, current.haruhiFlagship.esperOrb.y, ratio),
            angle: previous.haruhiFlagship.esperOrb.angle + shortestAngleDelta(
              previous.haruhiFlagship.esperOrb.angle,
              current.haruhiFlagship.esperOrb.angle,
            ) * ratio,
          }
        : current.haruhiFlagship?.esperOrb || null,
    },
    koizumiBarrier: previous.koizumiBarrier && current.koizumiBarrier
      ? {
          ...current.koizumiBarrier,
          x: lerp(previous.koizumiBarrier.x, current.koizumiBarrier.x, ratio),
          y: lerp(previous.koizumiBarrier.y, current.koizumiBarrier.y, ratio),
          radius: lerp(previous.koizumiBarrier.radius, current.koizumiBarrier.radius, ratio),
          disabledRemaining: lerp(
            previous.koizumiBarrier.disabledRemaining,
            current.koizumiBarrier.disabledRemaining,
            ratio,
          ),
          recoveryProgress: lerp(
            previous.koizumiBarrier.recoveryProgress,
            current.koizumiBarrier.recoveryProgress,
            ratio,
          ),
          recoveryAge: lerp(
            previous.koizumiBarrier.recoveryAge,
            current.koizumiBarrier.recoveryAge,
            ratio,
          ),
        }
      : current.koizumiBarrier || null,
    ships: {
      main: interpolateShip(previous.ships.main, current.ships.main, ratio),
      sub1: interpolateShip(previous.ships.sub1, current.ships.sub1, ratio),
      sub2: interpolateShip(previous.ships.sub2, current.ships.sub2, ratio),
    },
    extraShips: interpolateShipList(previous.extraShips, current.extraShips, ratio),
    scouts: interpolateUnitList(previous.scouts, current.scouts, ratio),
    wingmen: interpolateUnitList(previous.wingmen, current.wingmen, ratio),
    beams: interpolateBeamList(previous.beams, current.beams, ratio, spanSeconds),
    visionWaves: retainExpiringWaves(previous.visionWaves, current.visionWaves, elapsed),
    koizumiImpactWaves: retainExpiringWaves(previous.koizumiImpactWaves, current.koizumiImpactWaves, elapsed),
  };
}

// 仅生成显示状态。离散规则字段始终采用当前权威帧，位置、角度、生命和视觉寿命
// 才在前后帧之间过渡，调用方不得把返回值写回仿真。
export function interpolateBattleState(
  previousState: Snapshot | null | undefined, currentState: Snapshot, ratio: Ratio, timing?: Timing,
): BattleState;
export function interpolateBattleState(
  previousState: Snapshot | null | undefined, currentState: Snapshot | null | undefined, ratio: Ratio, timing?: Timing,
): BattleState | null;
export function interpolateBattleState(
  previousState: Snapshot | null | undefined, currentState: Snapshot | null | undefined,
  ratio: Ratio, { spanSeconds = 0 }: Timing = {},
): (Omit<Snapshot, "teams"> & { readonly teams: Readonly<Record<string, Team>> }) | null {
  if (!previousState || !currentState) {
    return currentState || previousState || null;
  }
  const safeRatio = clamp(Number(ratio) || 0, 0, 1);
  const safeSpanSeconds = Math.max(0, Number(spanSeconds) || 0);
  const elapsed = lerp(previousState.elapsed, currentState.elapsed, safeRatio);
  const seatOrder = resolveStateSeatOrder(currentState);
  const teams: Record<string, Team> = {};
  for (const seat of seatOrder) {
    teams[seat] = interpolateTeam(
      teamBySeatStrict(previousState, seat),
      teamBySeatStrict(currentState, seat),
      safeRatio,
      safeSpanSeconds,
      elapsed,
    )!;
  }
  return {
    ...currentState,
    elapsed,
    phase: currentState.phase,
    ...(Object.hasOwn(currentState, "winnerSeat") ? { winnerSeat: currentState.winnerSeat } : {}),
    ...(Object.hasOwn(currentState, "outcome") ? { outcome: currentState.outcome } : {}),
    projectiles: interpolateProjectileList(
      previousState.projectiles,
      currentState.projectiles,
      safeRatio,
      safeSpanSeconds,
    ),
    bursts: interpolateVisualList(previousState.bursts, currentState.bursts, safeRatio, safeSpanSeconds),
    haruhiHeroPowerEffects: interpolateHaruhiHeroPowerList(
      previousState.haruhiHeroPowerEffects,
      currentState.haruhiHeroPowerEffects,
      safeRatio,
      safeSpanSeconds,
    ),
    shamisenHuntKillEffects: interpolateVisualList(
      previousState.shamisenHuntKillEffects,
      currentState.shamisenHuntKillEffects,
      safeRatio,
      safeSpanSeconds,
    ),
    koizumiBarrierImpacts: interpolateVisualList(
      previousState.koizumiBarrierImpacts,
      currentState.koizumiBarrierImpacts,
      safeRatio,
      safeSpanSeconds,
    ),
    floatingTexts: interpolateVisualList(previousState.floatingTexts, currentState.floatingTexts, safeRatio, safeSpanSeconds),
    teams,
  };
}
