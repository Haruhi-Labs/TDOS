import { clamp, distance, lerp, shortestAngleDelta } from "../../shared/game/foundation/math.js";
import { resolveStateSeatOrder, teamBySeatStrict } from "../battle/battle-view.js";
import { advanceStatusEffects } from "../battle/status-effect-timing.js";
import {
  advanceProjectile,
  advanceVisualEffect,
  cloneRoute,
  interpolateBattleState,
} from "../battle/state-interpolation.js";
import type { BattleShip, BattleState, BattleTeam } from "../../shared/protocol/battle-state.types.js";
import type { OnlineSnapshot, Timeline } from "./snapshot-transport.js";

type StateSyncOptions = {
  timeline: Pick<Timeline, "snapshots" | "serverTickRate" | "clockReady" | "clockOffsetMs" | "interpDelayMs">;
  pruneBefore?: (tick: number) => void;
  getSeat?: () => string | null;
  getRouteOverride?: (key: string) => { readonly route: BattleShip["route"] } | null | undefined;
  nowMs: () => number;
  worldSize: number;
  maxExtrapolateMs: number;
};
type SmoothPosition = { x: number; y: number; angle: number; seenAt: number; teamSeat?: string };
type MovingEntity = Pick<BattleShip, "x" | "y" | "angle" | "id" | "alive">;

export function createOnlineStateSync({ timeline, pruneBefore = () => {}, getSeat = () => null, getRouteOverride = () => null, nowMs, worldSize, maxExtrapolateMs }: StateSyncOptions) {
  const smoothEntities = new Map<number, SmoothPosition>();
  let lastRenderMs = 0;
  let lastSmoothSweepMs = 0;
  let renderTick: number | null = null;
  let lastClockMs = 0;
  function reset() {
    smoothEntities.clear();
    lastRenderMs = 0;
    lastSmoothSweepMs = 0;
    renderTick = null;
    lastClockMs = 0;
  }

  const LOGICAL = worldSize;
  const MAX_EXTRAPOLATE_MS = maxExtrapolateMs;

  function clampToMapX(x: number, padding = 0) {
    return clamp(x, padding, LOGICAL - padding);
  }

  function clampToMapY(y: number, padding = 0) {
    return clamp(y, padding, LOGICAL - padding);
  }

  function getRouteForShip(team: BattleTeam | null, ship: BattleShip) {
    if (!ship) {
      return null;
    }
    const controlledSeat = getSeat() || null;
    const allowOverride = !team?.seat || (controlledSeat !== null && team.seat === controlledSeat);
    if (allowOverride) {
      const override = getRouteOverride(ship.key);
      if (override && override.route) {
        return override.route;
      }
    }
    return ship.route || null;
  }
  
  function getDisplayRouteForShip(team: BattleTeam | null, ship: BattleShip) {
    const route = getRouteForShip(team, ship);
    if (!route) {
      return null;
    }
    const output = cloneRoute(route)!;
    let anchor = ship;
    if (route.anchorToMain && team && team.ships && team.ships.main && team.ships.main.alive) {
      anchor = team.ships.main;
    }
    output.p0 = {
      x: anchor.x,
      y: anchor.y,
    };
    return output;
  }
  
  function extrapolateShip<Ship extends BattleShip>(ship: Ship, dt: number): Ship {
    if (!ship || !ship.alive) {
      return ship;
    }
    return {
      ...ship,
      statusEffects: advanceStatusEffects(ship.statusEffects, dt),
      x: clampToMapX(ship.x + Math.cos(ship.angle) * ship.speed * dt, 2),
      y: clampToMapY(ship.y + Math.sin(ship.angle) * ship.speed * dt, 2),
    };
  }
  
  function extrapolateTeam(team: BattleTeam | null, safeDt: number) {
    if (!team) {
      return team;
    }
    return {
      ...team,
      beams: (team.beams || []).map((beam) => advanceVisualEffect(beam, safeDt)),
      ships: {
        main: extrapolateShip(team.ships?.main, safeDt),
        sub1: extrapolateShip(team.ships?.sub1, safeDt),
        sub2: extrapolateShip(team.ships?.sub2, safeDt),
      },
      extraShips: Array.isArray(team.extraShips)
        ? team.extraShips.map((ship) => extrapolateShip(ship, safeDt))
        : [],
    };
  }

  function extrapolateState(state: BattleState, dt: number): BattleState {
    if (!state || !state.teams) {
      return state;
    }
  
    const safeDt = clamp(dt, 0, MAX_EXTRAPOLATE_MS / 1000);
    const seatOrder = resolveStateSeatOrder(state);
    const teams: Record<string, BattleTeam | null> = {};
    for (const seat of seatOrder) {
      teams[seat] = extrapolateTeam(teamBySeatStrict(state, seat), safeDt);
    }
    return {
      ...state,
      elapsed: state.elapsed + safeDt,
      // 子弹弹道确定,外推期间继续飞;爆发/浮字寿命本地衰减,避免冻结后跳变
      projectiles: Array.isArray(state.projectiles) ? state.projectiles.map((p) => advanceProjectile(p, safeDt)) : state.projectiles,
      bursts: Array.isArray(state.bursts)
        ? state.bursts.map((b) => advanceVisualEffect(b, safeDt))
        : state.bursts,
      haruhiHeroPowerEffects: Array.isArray(state.haruhiHeroPowerEffects)
        ? state.haruhiHeroPowerEffects.map((effect) => ({
            ...effect,
            progress: clamp(
              (Number(effect.progress) || 0) + safeDt / Math.max(0.001, Number(effect.maxLife) || 0.8),
              0,
              1,
            ),
            life: Math.max(0, (Number(effect.life) || 0) - safeDt),
          }))
        : state.haruhiHeroPowerEffects,
      shamisenHuntKillEffects: Array.isArray(state.shamisenHuntKillEffects)
        ? state.shamisenHuntKillEffects.map((effect) => ({
            ...effect,
            life: Math.max(0, (Number(effect.life) || 0) - safeDt),
          }))
        : state.shamisenHuntKillEffects,
      koizumiBarrierImpacts: Array.isArray(state.koizumiBarrierImpacts)
        ? state.koizumiBarrierImpacts.map((effect) => advanceVisualEffect(effect, safeDt))
        : state.koizumiBarrierImpacts,
      floatingTexts: Array.isArray(state.floatingTexts)
        ? state.floatingTexts.map((f) => ({ ...f, life: Math.max(0, (Number(f.life) || 0) - safeDt) }))
        : state.floatingTexts,
      teams,
    } as BattleState;
  }
  
  function estimateServerNowMs() {
    if (!timeline.clockReady) {
      return nowMs();
    }
    return nowMs() + timeline.clockOffsetMs;
  }
  
  function smoothEntity<Entity extends MovingEntity>(
    entity: Entity, dt: number, followRate: number, teleportDistance: number, teamSeat: string | undefined, seenAt: number,
  ): Entity {
    if (!entity || !Number.isFinite(entity.id)) {
      return entity;
    }
    if (!entity.alive) {
      smoothEntities.delete(entity.id);
      return entity;
    }
  
    const cache = smoothEntities.get(entity.id);
    // 跨舰队转移（如伴随舰策反与归还）时重置平滑缓存，避免残留旧队位置或跨越拖尾。
    const teamChanged = Boolean(cache && teamSeat !== undefined && cache.teamSeat !== undefined && cache.teamSeat !== teamSeat);
    if (!cache || teamChanged) {
      smoothEntities.set(entity.id, {
        x: entity.x,
        y: entity.y,
        angle: entity.angle || 0,
        seenAt,
        ...(teamSeat !== undefined ? { teamSeat } : {}),
      });
      return entity;
    }
  
    const d = distance(cache.x, cache.y, entity.x, entity.y);
    if (d > teleportDistance) {
      cache.x = entity.x;
      cache.y = entity.y;
      cache.angle = entity.angle || 0;
      cache.seenAt = seenAt;
      if (teamSeat !== undefined) cache.teamSeat = teamSeat;
      return entity;
    }
  
    const alpha = clamp(1 - Math.exp(-dt * followRate), 0.14, 1);
    const x = lerp(cache.x, entity.x, alpha);
    const y = lerp(cache.y, entity.y, alpha);
    const baseAngle = Number.isFinite(cache.angle) ? cache.angle : entity.angle || 0;
    const targetAngle = Number.isFinite(entity.angle) ? entity.angle : baseAngle;
    const angle = baseAngle + shortestAngleDelta(baseAngle, targetAngle) * alpha;
  
    cache.x = x;
    cache.y = y;
    cache.angle = angle;
    cache.seenAt = seenAt;
    if (teamSeat !== undefined) cache.teamSeat = teamSeat;
    return {
      ...entity,
      x,
      y,
      angle,
    };
  }
  
  function smoothTeamState(team: BattleTeam | null, isOwnTeam: boolean, dt: number, seenAt: number) {
    if (!team) {
      return team;
    }
    // 单调渲染时钟已吸收大部分到达抖动，提高跟随速率以降低二次滤波带来的操作滞后。
    const followRate = isOwnTeam ? 36 : 28;
    const teleportDistance = isOwnTeam ? 160 : 230;
    const seat = team.seat;
    return {
      ...team,
      ships: {
        main: smoothEntity(team.ships?.main, dt, followRate, teleportDistance, seat, seenAt),
        sub1: smoothEntity(team.ships?.sub1, dt, followRate, teleportDistance, seat, seenAt),
        sub2: smoothEntity(team.ships?.sub2, dt, followRate, teleportDistance, seat, seenAt),
      },
      extraShips: Array.isArray(team.extraShips) && team.extraShips.length > 0
        ? team.extraShips.map((ship) => smoothEntity(ship, dt, followRate, teleportDistance, seat, seenAt))
        : (Array.isArray(team.extraShips) ? team.extraShips : []),
      scouts: Array.isArray(team.scouts) && team.scouts.length > 0
        ? team.scouts.map((item) => smoothEntity(item, dt, followRate - 4, teleportDistance * 0.9, seat, seenAt))
        : (Array.isArray(team.scouts) ? team.scouts : []),
      wingmen: Array.isArray(team.wingmen) && team.wingmen.length > 0
        ? team.wingmen.map((item) => smoothEntity(item, dt, followRate - 4, teleportDistance * 0.9, seat, seenAt))
        : (Array.isArray(team.wingmen) ? team.wingmen : []),
    };
  }
  
  function stabilizeRenderState(state: BattleState, renderNowMs = nowMs()): BattleState {
    if (!state || !state.teams) {
      return state;
    }
    const dt = lastRenderMs > 0 ? clamp((renderNowMs - lastRenderMs) / 1000, 1 / 144, 0.05) : 1 / 60;
    lastRenderMs = renderNowMs;
  
    if (renderNowMs - lastSmoothSweepMs >= 500) {
      lastSmoothSweepMs = renderNowMs;
      for (const [entityId, cache] of smoothEntities) {
        if (renderNowMs - cache.seenAt > 1400) {
          smoothEntities.delete(entityId);
        }
      }
    }
  
    const controlledSeat = getSeat() || null;
    const seatOrder = resolveStateSeatOrder(state);
    const teams: Record<string, BattleTeam | null> = {};
    for (const seat of seatOrder) {
      teams[seat] = smoothTeamState(
        teamBySeatStrict(state, seat),
        controlledSeat !== null && seat === controlledSeat,
        dt,
        renderNowMs,
      );
    }
    return {
      ...state,
      teams,
    } as BattleState;
  }
  
  function interpolateSnapshotState(previousSnapshot: OnlineSnapshot, nextSnapshot: OnlineSnapshot, t: number) {
    return interpolateBattleState(previousSnapshot.state, nextSnapshot.state, t, {
      spanSeconds: Math.max(1, nextSnapshot.tick - previousSnapshot.tick) / timeline.serverTickRate,
    });
  }
  
  function getRenderState() {
    let snapshots = timeline.snapshots;
    if (snapshots.length === 0) {
      return null;
    }
  
    const currentMs = nowMs();
    const latest = snapshots[snapshots.length - 1];
    const tickRate = Math.max(1, Number(timeline.serverTickRate) || 30);
    const serverNowMs = timeline.clockReady ? currentMs + timeline.clockOffsetMs : currentMs;
    const latestServerTime = Number(latest.serverTimeMs) || 0;
    const advanceMs = latestServerTime > 0
      ? clamp(serverNowMs - latestServerTime, -120, MAX_EXTRAPOLATE_MS)
      : clamp(currentMs - latest.receivedAtMs, 0, MAX_EXTRAPOLATE_MS);
    const advancedTick = latest.tick + (advanceMs / 1000) * tickRate;
    const desiredTick = advancedTick - (timeline.interpDelayMs / 1000) * tickRate;
    const maxTick = latest.tick + (MAX_EXTRAPOLATE_MS / 1000) * tickRate;
    const snapForwardThreshold = Math.max(12, tickRate * 0.6);
    const rawFrameDt = lastClockMs > 0 ? (currentMs - lastClockMs) / 1000 : 0;

    // 单调连续渲染时钟：
    // 1. 仅在初始化、后台长暂停恢复（>500ms）或严重落后时向前硬追帧；
    // 2. 快照中断或目标缓冲滞后时减速/暂停等待，绝不把显示时间拨回过去；
    // 3. 低帧率（如 5–10 FPS）保留真实帧间隔（<=500ms），避免截断成 100ms 导致周期性慢放+跳帧。
    if (
      renderTick === null
      || lastClockMs <= 0
      || currentMs < lastClockMs
      || rawFrameDt > 0.5
      || desiredTick - renderTick > snapForwardThreshold
      || latest.tick < renderTick - snapForwardThreshold
    ) {
      renderTick = desiredTick;
    } else {
      const drift = desiredTick - renderTick;
      if (drift <= -0.5) {
        // 目标水位明显落后于当前显示位置（例如停止收包或插值延迟大幅上调），原地停步等待而非倒退。
      } else {
        const playbackRate = clamp(1 + drift * 0.18, 0.25, 1.15);
        const nextTick = renderTick + rawFrameDt * tickRate * playbackRate;
        renderTick = Math.min(maxTick, drift < 0 ? Math.min(nextTick, renderTick + Math.max(0, rawFrameDt * tickRate * 0.5)) : nextTick);
      }
    }
    lastClockMs = currentMs;

    const firstBeforePrune = snapshots[0];
    if (renderTick < firstBeforePrune.tick) {
      renderTick = firstBeforePrune.tick;
    }
    const targetTick = renderTick;
  
    pruneBefore(targetTick);
    snapshots = timeline.snapshots;
  
    const first = snapshots[0];
    if (targetTick <= first.tick) {
      renderTick = first.tick;
      return stabilizeRenderState(first.state, currentMs);
    }
  
    for (let i = 1; i < snapshots.length; i += 1) {
      const previous = snapshots[i - 1];
      const next = snapshots[i];
      if (targetTick <= next.tick) {
        const span = Math.max(1, next.tick - previous.tick);
        const t = clamp((targetTick - previous.tick) / span, 0, 1);
        return stabilizeRenderState(interpolateSnapshotState(previous, next, t), currentMs);
      }
    }
  
    const extraTicks = Math.max(0, targetTick - latest.tick);
    const extraSeconds = clamp(extraTicks / tickRate, 0, MAX_EXTRAPOLATE_MS / 1000);
    return stabilizeRenderState(extrapolateState(latest.state, extraSeconds), currentMs);
  }
  

  return {
    reset,
    cloneRoute,
    estimateServerNowMs,
    getDisplayRouteForShip,
    getRenderState,
    interpolateSnapshotState,
    extrapolateState,
  };
}
