import type { Ship } from "../../model/ship.js";
import type { Team } from "../../model/team.js";
import type { ModelWorld } from "../../model/model-support.js";
import type { Point } from "../../foundation/math.js";
import type { CreateShip } from "../assembly/types.js";
import type { Companion, Reliable } from "./companion-rules.js";
import {
  isBunnyCompanion, deriveBunnyCompanionBase, createBunnyCompanionState,
  advanceBunnyCompanion, createBunnyReliableState, expireBunnyReliable, bunnyReliableRecovery,
  planBunnyCompanionConversion, purgeBunnyReliable,
} from "./companion-rules.js";
import { BUNNY_HARUHI_CONFIG as C } from "./config.js";

// 伴随舰和接收者效果由该运行时独占写入，实体只提供冻结读视图。
const companions = new WeakMap<Ship, Companion>();
const reliableEffects = new WeakMap<Ship, Reliable>();
const owners = new WeakMap<Ship, Ship>();
const reliableSources = new WeakMap<Ship, Ship>();

export function initializeBunnyReliableReceiver(ship: Ship) {
  Object.defineProperty(ship, "bunnyReliable", { enumerable: true, get: () => reliableEffects.get(ship) });
}

function commitCompanionState(ship: Ship, state: Companion) {
  const followOffset = Object.isFrozen(state.followOffset) ? state.followOffset : Object.freeze({ ...state.followOffset });
  companions.set(ship, Object.freeze({ ...state, followOffset }));
}

function commitReliableEffect(ship: Ship, state: Reliable) {
  reliableEffects.set(ship, Object.freeze(state));
}

export function purgeBunnyReliableEffect(ship: Ship, preservedTick: number) {
  if (!ship.bunnyReliable) return false;
  const old = ship.bunnyReliable;
  const next = purgeBunnyReliable(old, preservedTick)!;
  commitReliableEffect(ship, next);
  return next.suppressed !== old.suppressed;
}

export function bunnyCompanionOwner(ship: Ship) {
  return owners.get(ship) || null;
}

export function bunnyCompanionForm(ship: Ship) {
  const owner = bunnyCompanionOwner(ship);
  return ship?.alive && owner?.alive && owner.team === ship.team && !ship.bunnyCompanion!.convertedUntil
    ? owner.bunnyHaruhi : undefined;
}

function followPoint(owner: Ship, offset: Companion["followOffset"]) {
  const { match } = owner.team;
  const cos = Math.cos(owner.angle);
  const sin = Math.sin(owner.angle);
  return {
    x: match.clampX(owner.x + cos * offset.forward - sin * offset.lateral, 10),
    y: match.clampY(owner.y + sin * offset.forward + cos * offset.lateral, 10),
  };
}

/** Ship 工厂由实体装配时注入，角色规则不反向导入实体实现。 */
export function createBunnyCompanion(owner: Ship, createShip: CreateShip) {
  const { team } = owner;
  const point = followPoint(owner, C.companion.followOffset);
  const key = `bunny_kyon_${owner.id}`;
  const ship = createShip(team, key, point.x, point.y, owner.angle, {
    characterId: "kyon", slotKey: key, isAuxiliary: true, attachToMain: false,
    entityRole: C.companionRole, baseStats: deriveBunnyCompanionBase(owner.base), roleLabel: "伴随舰",
  });
  Object.defineProperty(ship, "bunnyCompanion", { enumerable: true, get: () => companions.get(ship) });
  owners.set(ship, owner);
  commitCompanionState(ship, createBunnyCompanionState(owner.id, team.seat, team.match.elapsed, team.match.seatOrder));
  ship.resetHullCapacity(Math.max(1, Math.round(ship.base.hp * (team.statMult || 1))));
  ship.setThrottle(owner.throttle);
  return ship;
}

export function bunnyCompanions(match: ModelWorld) {
  const result = [];
  for (const team of match.allTeams()) {
    for (const ship of team.extraShips) {
      if (isBunnyCompanion(ship)) result.push(ship);
    }
  }
  return result.sort((a, b) => a.id - b.id);
}

/** 接收者单独持有资格；来源死亡或换阵营后属性查询立即失效。 */
export function bunnyReliableState(ship: Ship) {
  if (!ship?.alive || !ship.bunnyReliable) return null;
  const source = reliableSources.get(ship);
  const owner = source && bunnyCompanionOwner(source);
  const valid = source?.alive && source.team.extraShips.includes(source) && owner?.alive && source.team === owner.team && source.team === ship.team
    && !source.bunnyCompanion!.convertedUntil && (ship === source || ship === owner);
  return expireBunnyReliable(ship.bunnyReliable, ship.team.match.elapsed, valid);
}

function clearCompanionReliable(ship: Ship) {
  for (const team of ship.team.match.allTeams()) {
    for (const receiver of team.getAllShips()) {
      if (receiver.bunnyReliable?.sourceCompanionId === ship.id) reliableEffects.delete(receiver);
    }
  }
  commitCompanionState(ship, { ...ship.bunnyCompanion!, reliableUntil: 0, reliableStartedTick: -1 });
}

function clearCompanionProjectiles(ship: Ship) {
  ship.team.match.discardProjectilesFrom(ship.id);
}

function isValidZoneBounds(zone: Point & {width: number; height: number}) {
  return Boolean(
    zone
    && Number.isFinite(zone.x) && Number.isFinite(zone.y)
    && Number.isFinite(zone.width) && Number.isFinite(zone.height),
  );
}

function transferCompanion(ship: Ship, destination: Team, nextState: Companion) {
  if (!ship?.isAuxiliary || !ship.team?.extraShips?.includes(ship) || ship.team === destination
    || !destination || ship.team.match !== destination.match
    || destination.match.teamBySeat(destination.seat) !== destination
    || !destination.canAcceptAuxiliaryShip(ship)) return false;
  const oldSpeed = ship.effectiveSpeed();
  const oldRate = ship.effectiveFireRate();
  clearCompanionReliable(ship);
  clearCompanionProjectiles(ship);
  ship.transferToTeam(destination);
  commitCompanionState(ship, nextState);
  // 位置与生命不因换阵营重算；伤害等查询读取当前阵营，禁止重复难度缩放。
  ship.clearRoute();
  ship.rescaleCombatTiming(oldSpeed, oldRate);
  return true;
}

function returnCompanion(ship: Ship, now: number) {
  const owner = bunnyCompanionOwner(ship);
  if (!owner?.alive) return false;
  if (!transferCompanion(ship, owner.team, {
    ...ship.bunnyCompanion!, convertedUntil: 0, nextReliableAt: now + C.companion.intervalSeconds,
    reliableUntil: 0, reliableStartedTick: -1,
  })) return false;
  ship.followTarget(followPoint(owner!, ship.bunnyCompanion!.followOffset), owner!.throttle);
  return true;
}

/** 战区资格由鹤屋入口校验；转移仅发生在队伍更新前的动作/生命周期阶段。 */
export function convertBunnyCompanion(ship: Ship, destination: Team, zone: Point & {width: number; height: number}) {
  const owner = bunnyCompanionOwner(ship);
  if (!isBunnyCompanion(ship) || !ship.alive || !owner?.alive
    || !destination || ship.team === destination || ship.team.match !== destination.match
    || destination.match.teamBySeat(destination.seat) !== destination
    || !destination.match.relations.areEnemies(ship.team.seat, destination.seat)) return false;
  const now = destination.match.elapsed;
  if (destination === owner.team && destination.seat === ship.bunnyCompanion!.ownerSeat) {
    // 只有精确原母舰舰队反策反才视为提前归还；同阵营盟友按普通临时策反处理，不伪造母舰身份。
    return returnCompanion(ship, now);
  }
  if (!isValidZoneBounds(zone)) return false;
  if (!transferCompanion(ship, destination, planBunnyCompanionConversion(ship.bunnyCompanion!, now).state)) return false;
  ship.followTarget({ x: zone.x + zone.width * 0.5, y: zone.y + zone.height * 0.5 });
  return true;
}

/** 退场不走伤害/舰损回调，不产生第二次击杀；死亡实体保留稳定ID摘要。 */
export function cleanupBunnyCompanions(match: ModelWorld) {
  for (const ship of bunnyCompanions(match)) {
    const owner = bunnyCompanionOwner(ship);
    if (ship.alive && owner?.alive) continue;
    ship.retireWithoutLoss();
    commitCompanionState(ship, { ...ship.bunnyCompanion!, nextReliableAt: null, convertedUntil: 0 });
    clearCompanionReliable(ship);
    clearCompanionProjectiles(ship);
  }
  for (const team of match.allTeams()) {
    for (const receiver of team.getAllShips()) {
      if (receiver.bunnyReliable && !bunnyReliableState(receiver)) reliableEffects.delete(receiver);
    }
  }
}

/** 每帧队伍更新前准备普通导航，不使用编队的位置插值或额外追赶倍率。 */
export function prepareBunnyCompanions(match: ModelWorld) {
  cleanupBunnyCompanions(match);
  for (const ship of bunnyCompanions(match)) {
    if (!ship.alive) continue;
    const owner = bunnyCompanionOwner(ship);
    const result = advanceBunnyCompanion(ship.bunnyCompanion!, {
      now: match.elapsed, tick: match.tick, alive: ship.alive, ownerAlive: owner?.alive,
      sameOwnerTeam: ship.team === owner?.team,
      canAct: !ship.isSilenced() && !ship.isControlLocked()
        && (!ship.forcedKnockback || ship.forcedKnockback.endsAt <= match.elapsed),
      enabled: !ship.team.areSkillsDisabled(),
    });
    if (result.returnToOwner) {
      if (!returnCompanion(ship, match.elapsed)) continue;
    }
    else commitCompanionState(ship, result.state);
    if (result.triggerReliable) {
      for (const receiver of [owner!, ship]) {
        receiver.grantResources(bunnyReliableRecovery());
        reliableSources.set(receiver, ship);
        commitReliableEffect(receiver, createBunnyReliableState(ship.id, match.elapsed, match.tick));
      }
    }
    if (ship.bunnyCompanion!.convertedUntil) continue;
    ship.followTarget(followPoint(owner!, ship.bunnyCompanion!.followOffset), owner!.throttle);
  }
}

export function serializeBunnyCompanion(ship: Ship) {
  if (!ship.bunnyCompanion) return {};
  const state = ship.bunnyCompanion;
  return {
    entityRole: C.companionRole,
    bunnyCompanion: {
      ownerShipId: state.ownerShipId, ownerSeat: state.ownerSeat,
      convertedRemaining: Math.max(0, state.convertedUntil - ship.team.match.elapsed),
      reliableRemaining: Math.max(0, state.reliableUntil - ship.team.match.elapsed),
      nextReliableRemaining: state.nextReliableAt === null ? null : Math.max(0, state.nextReliableAt - ship.team.match.elapsed),
    },
  };
}
