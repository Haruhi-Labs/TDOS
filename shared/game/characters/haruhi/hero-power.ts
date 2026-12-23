import type { Ship } from "../../model/ship.js";
import type { ModelWorld } from "../../model/model-support.js";
import type { Meta } from "../assembly/types.js";
const shocks = new WeakMap<Ship, ReturnType<typeof createHaruhiHeroPowerShockState>>();

import { clamp, distance } from "../../foundation/math.js";

export const HARUHI_HERO_POWER_CHARGE_SECONDS = 0.8;
export const HARUHI_HERO_POWER_LOCK_SECONDS = 2;
export const HARUHI_HERO_POWER_RECOVERY_SECONDS = 3;
export const HARUHI_HERO_POWER_DAMAGE_TAKEN_MULTIPLIER = 1.2;
export const HARUHI_HERO_POWER_VISUAL_SECONDS = 1.15;
export const HARUHI_HERO_POWER_ZONE_RADIUS_RATIO = 0.5;

export function createHaruhiHeroPowerShockState() {
  return {
    hitAt: 0,
    lockUntil: 0,
    recoveryUntil: 0,
  };
}

export function resetHaruhiHeroPowerShock(ship: Ship) {
  if (!shocks.has(ship)) Object.defineProperty(ship, "heroPowerShock", {
    enumerable: true, get: () => shocks.get(ship),
  });
  shocks.set(ship, Object.freeze(createHaruhiHeroPowerShockState()));
}

export function isHaruhiHeroPowerControlLocked(ship: Ship, now = ship?.team?.match?.elapsed || 0) {
  if (ship?.isControlImmune?.()) return false;
  return Boolean(ship?.heroPowerShock && Number(ship.heroPowerShock.lockUntil) > now);
}

export function haruhiHeroPowerSpeedFactor(ship: Ship, now = ship?.team?.match?.elapsed || 0) {
  if (ship?.isControlImmune?.()) return 1;
  const shock = ship?.heroPowerShock;
  if (!shock || Number(shock.recoveryUntil) <= now) {
    return 1;
  }
  if (Number(shock.lockUntil) > now) {
    return 0;
  }
  const recoveryDuration = Math.max(0.001, shock.recoveryUntil - shock.lockUntil);
  return clamp((now - shock.lockUntil) / recoveryDuration, 0, 1);
}

export function haruhiHeroPowerDamageTakenMultiplier(
  ship: Ship,
  now = ship?.team?.match?.elapsed || 0,
) {
  return Number(ship?.heroPowerShock?.recoveryUntil) > now
    ? HARUHI_HERO_POWER_DAMAGE_TAKEN_MULTIPLIER
    : 1;
}

export function applyHaruhiHeroPowerShock(ship: Ship, now: number, options: Meta = {}) {
  if (!ship?.alive || ship.isControlImmune()) {
    return false;
  }
  const lockDuration = Math.max(0, Number(options.lockDuration) || HARUHI_HERO_POWER_LOCK_SECONDS);
  const recoveryDuration = Math.max(0, Number(options.recoveryDuration) || HARUHI_HERO_POWER_RECOVERY_SECONDS);
  shocks.set(ship, Object.freeze({
    hitAt: now,
    lockUntil: now + lockDuration,
    recoveryUntil: now + lockDuration + recoveryDuration,
  }));
  ship.applyControlSpeedLimit();
  return true;
}

export function serializeHaruhiHeroPowerShock(ship: Ship) {
  const now = ship?.team?.match?.elapsed || 0;
  const shock = ship?.heroPowerShock;
  const active = Boolean(shock && Number(shock.recoveryUntil) > now);
  return {
    active,
    controlLocked: active && Number(shock.lockUntil) > now,
    lockRemaining: active ? Math.max(0, shock.lockUntil - now) : 0,
    recoveryRemaining: active ? Math.max(0, shock.recoveryUntil - now) : 0,
    speedFactor: active ? haruhiHeroPowerSpeedFactor(ship, now) : 1,
    damageTakenMultiplier: active ? HARUHI_HERO_POWER_DAMAGE_TAKEN_MULTIPLIER : 1,
  };
}

export function createHaruhiHeroPowerEvent({ id, ship, now, worldSize, meta = {} }: {id: number; ship: Ship; now: number; worldSize: number; meta?: Meta}) {
  const zoneWidth = Math.max(1, Number(worldSize) || 1440) / 3;
  const chargeDuration = Math.max(
    0.1,
    Number(meta.chargeDuration) || HARUHI_HERO_POWER_CHARGE_SECONDS,
  );
  return {
    id,
    teamSeat: ship.team.seat,
    casterShipId: ship.id,
    shipKey: ship.key,
    phase: "charge" as "charge" | "shock",
    x: ship.x,
    y: ship.y,
    radius: zoneWidth * (Number(meta.radiusZoneRatio) || HARUHI_HERO_POWER_ZONE_RADIUS_RATIO),
    startedAt: now,
    releaseAt: now + chargeDuration,
    chargeDuration,
    lockDuration: Math.max(0, Number(meta.lockDuration) || HARUHI_HERO_POWER_LOCK_SECONDS),
    recoveryDuration: Math.max(0, Number(meta.recoveryDuration) || HARUHI_HERO_POWER_RECOVERY_SECONDS),
    progress: 0,
    life: chargeDuration,
    maxLife: chargeDuration,
    hitShipIds: [] as number[],
    destroyedAircraftIds: [] as number[],
  };
}

function destroyAircraftWithin(match: ModelWorld, event: ReturnType<typeof createHaruhiHeroPowerEvent> & { releasedAt?: number; expiresAt?: number }, caster: Ship) {
  const destroyedIds = [];
  const seenIds = new Set<number>();
  for (const team of match.allTeams()) {
    for (const aircraft of [...team.scouts, ...team.wingmen]) {
      if (!aircraft.alive || seenIds.has(aircraft.id)) continue;
      seenIds.add(aircraft.id);
      if (distance(event.x, event.y, aircraft.x, aircraft.y) > event.radius + (aircraft.radius || 0)) {
        continue;
      }
      aircraft.takeDamage(Infinity, caster, match);
      if (!aircraft.alive) {
        destroyedIds.push(aircraft.id);
      }
    }
  }
  return destroyedIds;
}

function releaseHaruhiHeroPower(match: ModelWorld, event: ReturnType<typeof createHaruhiHeroPowerEvent> & { releasedAt?: number; expiresAt?: number }, caster: Ship) {
  const now = match.elapsed;
  const seenShipIds = new Set<number>();
  const hostileShips = [];
  for (const ship of match.hostileView(event.teamSeat).getAllShips()) {
    if (seenShipIds.has(ship.id)) continue;
    seenShipIds.add(ship.id);
    hostileShips.push(ship);
  }
  event.phase = "shock";
  event.x = caster.x;
  event.y = caster.y;
  event.releasedAt = now;
  event.expiresAt = now + HARUHI_HERO_POWER_VISUAL_SECONDS;
  event.life = HARUHI_HERO_POWER_VISUAL_SECONDS;
  event.maxLife = HARUHI_HERO_POWER_VISUAL_SECONDS;
  event.progress = 0;
  const hitShips = hostileShips
    .filter((ship) => (
      ship.alive
      && distance(event.x, event.y, ship.x, ship.y) <= event.radius + ship.radius
    ))
    .filter((ship) => applyHaruhiHeroPowerShock(ship, now, {
      lockDuration: event.lockDuration,
      recoveryDuration: event.recoveryDuration,
    }));
  event.hitShipIds = hitShips.map((ship) => ship.id);
  event.destroyedAircraftIds = destroyAircraftWithin(match, event, caster);

  match.spawnBurst(event.x, event.y, "#fff0b5", 14);
  for (const ship of hitShips) {
    match.spawnFloatingTextKey(ship.x + 10, ship.y - 14, "震慑", {}, "#ffe29a");
  }
}

export function updateHaruhiHeroPowerEvent(match: ModelWorld, event: ReturnType<typeof createHaruhiHeroPowerEvent> & { releasedAt?: number; expiresAt?: number }) {
  const casterTeam = match.teamBySeat(event.teamSeat);
  const caster = casterTeam?.getAllShips().find((ship) => ship.id === event.casterShipId);
  if (event.phase === "charge") {
    if (!caster?.alive || caster.isAttached()) {
      return false;
    }
    event.x = caster.x;
    event.y = caster.y;
    event.life = Math.max(0, event.releaseAt - match.elapsed);
    event.progress = clamp(
      (match.elapsed - event.startedAt) / Math.max(0.001, event.chargeDuration),
      0,
      1,
    );
    if (match.elapsed + 1e-9 >= event.releaseAt) {
      releaseHaruhiHeroPower(match, event, caster);
    }
    return true;
  }

  event.life = Math.max(0, event.expiresAt! - match.elapsed);
  event.progress = clamp(
    (match.elapsed - event.releasedAt!) / HARUHI_HERO_POWER_VISUAL_SECONDS,
    0,
    1,
  );
  return event.life > 0;
}

export function serializeHaruhiHeroPowerEvent(event: ReturnType<typeof createHaruhiHeroPowerEvent> & { releasedAt?: number; expiresAt?: number }) {
  return {
    id: event.id,
    teamSeat: event.teamSeat,
    casterShipId: event.casterShipId,
    phase: event.phase,
    x: event.x,
    y: event.y,
    radius: event.radius,
    progress: event.progress,
    life: event.life,
    maxLife: event.maxLife,
    hitShipIds: [...event.hitShipIds],
    destroyedAircraftIds: [...event.destroyedAircraftIds],
  };
}
