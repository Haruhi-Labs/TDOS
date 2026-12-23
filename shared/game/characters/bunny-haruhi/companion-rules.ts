import type { Ship } from "../../model/ship.js";
import type { CombatUnit } from "../../model/team.js";
export type Companion = Readonly<{
  ownerShipId: number; ownerSeat: string; convertedUntil: number;
  nextReliableAt: number | null; reliableUntil: number; reliableStartedTick: number;
  followOffset: Readonly<{forward: number; lateral: number}>;
}>;
export type Reliable = Readonly<ReturnType<typeof createBunnyReliableState>>;
import { BUNNY_HARUHI_CONFIG as C } from "./config.js";

export function isBunnyCompanion(ship: object & {entityRole?: string} | null) {
  return ship?.entityRole === C.companionRole;
}

/** 旧额外舰船仍保留原资格，只排除专属伴随舰。 */
export function countsForVictory(ship: {entityRole?: string} | null) {
  return !isBunnyCompanion(ship);
}

export function isFleetParticipant(ship: {entityRole?: string} | null) {
  return !isBunnyCompanion(ship);
}

/** 永久母舰不能伤害自己的伴随舰，实时阵营变化不得绕过此保护。 */
export function bunnyOwnerDamageBlocked(source: CombatUnit | null, target: CombatUnit) {
  return Boolean(isBunnyCompanion(target) && source?.id === (target as Ship).bunnyCompanion?.ownerShipId);
}

/** 只从未加成基础值派生，不继承已算过的形态、难度或单飞加成。 */
export function deriveBunnyCompanionBase(baseStats: Record<string, number> = C.baseStats) {
  const base = {} as Record<string, number>;
  for (const [key, ratio] of Object.entries(C.companion.baseRatios)) {
    if (!Number.isFinite(baseStats[key]) || baseStats[key] <= 0) {
      throw new RangeError(`伴随舰基础属性无效：${key}`);
    }
    base[key] = baseStats[key] * ratio;
  }
  return Object.freeze(base as typeof C.baseStats);
}

function assertTime(now: number) {
  if (!Number.isFinite(now) || now < 0) throw new RangeError("伴随舰模拟时间必须为非负有限秒数");
}

const LEGACY_OWNER_SEATS = Object.freeze(["A", "B"]);

function normalizeRegisteredSeats(registeredSeats: Iterable<string>) {
  if (!registeredSeats || typeof registeredSeats === "string"
    || typeof registeredSeats[Symbol.iterator] !== "function") {
    throw new RangeError("伴随舰已注册席位集合无效");
  }
  const seats = new Set<string>();
  for (const seat of registeredSeats) {
    if (typeof seat !== "string" || seat.length === 0) {
      throw new RangeError("伴随舰已注册席位必须为非空字符串");
    }
    seats.add(seat);
  }
  if (seats.size === 0) {
    throw new RangeError("伴随舰已注册席位集合不能为空");
  }
  return seats;
}

/**
 * @typedef {Object} BunnyCompanionState
 * @property {number} ownerShipId 永久母舰ID。
 * @property {string} ownerSeat 永久母舰席位，不是实时阵营或 sideId。
 * @property {number} convertedUntil 策反截止秒数，0为未策反。
 * @property {number|null} nextReliableAt 下次触发秒数；策反和退场时为null。
 * @property {number} reliableUntil 本次来源效果截止秒数，不替代接收者资格。
 * @property {number} reliableStartedTick
 * @property {{forward:number,lateral:number}} followOffset 母舰朝向坐标系中的世界距离。
 */

/** @returns {BunnyCompanionState} */
export function createBunnyCompanionState(ownerShipId: number, ownerSeat: string, now: number, registeredSeats: Iterable<string> = LEGACY_OWNER_SEATS): Companion {
  assertTime(now);
  const validSeats = normalizeRegisteredSeats(registeredSeats);
  if (!Number.isSafeInteger(ownerShipId) || ownerShipId < 0
    || typeof ownerSeat !== "string" || !validSeats.has(ownerSeat)) {
    throw new RangeError("伴随舰母舰ID或出生席位无效");
  }
  return {
    ownerShipId, ownerSeat, convertedUntil: 0,
    nextReliableAt: now + C.companion.intervalSeconds,
    reliableUntil: 0, reliableStartedTick: -1,
    followOffset: { ...C.companion.followOffset },
  };
}

/** 清理接收者和炮弹是运行时适配器的职责，此处只返回事务意图。 */
export function planBunnyCompanionConversion(state: Companion, now: number) {
  assertTime(now);
  return {
    state: {
      ...state, convertedUntil: now + C.companion.bribeSeconds,
      nextReliableAt: null, reliableUntil: 0, reliableStartedTick: -1,
    },
    clearReliable: true, clearProjectiles: true,
  };
}

/**
 * 死亡优先于归还；迟到的更新只触发一次，不补发积压周期。
 * sameOwnerTeam和canAct由适配器提供；canAct包含沉默/失控，enabled表示全局技能开关。
 */
export function advanceBunnyCompanion(state: Companion, {
  now, tick, alive, ownerAlive, sameOwnerTeam, canAct, enabled = true,
}: { now: number; tick: number; alive: boolean; ownerAlive?: boolean; sameOwnerTeam: boolean; canAct: boolean; enabled?: boolean }) {
  assertTime(now);
  if (!Number.isSafeInteger(tick) || tick < 0) throw new RangeError("伴随舰逻辑帧无效");
  const result = {
    state: { ...state }, triggerReliable: false, returnToOwner: false,
    retire: false, clearReliable: false, clearProjectiles: false,
  };
  const next = result.state;
  if (!alive || !ownerAlive) {
    next.convertedUntil = 0;
    next.nextReliableAt = null;
    next.reliableUntil = 0;
    next.reliableStartedTick = -1;
    result.retire = alive && !ownerAlive;
    result.clearReliable = true;
    result.clearProjectiles = true;
    return result;
  }
  if (next.convertedUntil > 0) {
    if (now >= next.convertedUntil) {
      next.convertedUntil = 0;
      next.nextReliableAt = now + C.companion.intervalSeconds;
      result.returnToOwner = true;
      result.clearReliable = true;
      result.clearProjectiles = true;
    }
    return result;
  }
  if (now >= next.reliableUntil) {
    next.reliableUntil = 0;
    next.reliableStartedTick = -1;
  }
  if (next.nextReliableAt !== null && now >= next.nextReliableAt) {
    next.nextReliableAt = now + C.companion.intervalSeconds;
    if (sameOwnerTeam && canAct && enabled) {
      next.reliableUntil = now + C.companion.durationSeconds;
      next.reliableStartedTick = tick;
      result.triggerReliable = true;
    }
  }
  return result;
}

/** 每名接收者单独创建，不能共用一个可变对象。 */
export function createBunnyReliableState(sourceCompanionId: number, now: number, tick: number) {
  assertTime(now);
  if (!Number.isSafeInteger(sourceCompanionId) || sourceCompanionId < 0
    || !Number.isSafeInteger(tick) || tick < 0) throw new RangeError("可靠技能来源或逻辑帧无效");
  return { sourceCompanionId, until: now + C.companion.durationSeconds, startedTick: tick, suppressed: false };
}

export function purgeBunnyReliable(state: Reliable | undefined, tick: number) {
  return !state || state.startedTick === tick ? state : { ...state, suppressed: true };
}

/** 来源死亡、策反或不再同阵营时sourceValid=false；返回null时由适配器清除接收者效果。 */
export function expireBunnyReliable(state: Reliable | undefined, now: number, sourceValid = true) {
  return state && sourceValid && now < state.until ? state : null;
}

export function bunnyReliableRecovery() {
  return Object.freeze({ hullRestoreRatio: C.companion.healRatio, energyRestoreRatio: C.companion.energyRatio });
}
