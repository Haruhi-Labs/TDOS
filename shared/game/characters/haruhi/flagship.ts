import type { Team } from "../../model/team.js";
import type { Projectile } from "../../model/projectile.js";
import type { Point } from "../../foundation/math.js";
import type { SupportHooks } from "./support.js";
import { linePointDistance } from "../../foundation/math.js";
import { projectileStepEnd } from "../../rules/contact-geometry.js";
import {
  HARUHI_SUPPORTS, createSupportState, tickSupportSource,
  supportOrbGeometry, supportOtherworlderReady, triggerSupportOtherworlder,
} from "./support.js";

// 保留旧导入路径和导出集合，调用方无需随内部抽取改动。
export {
  HARUHI_SUPPORTS, HARUHI_SUPPORT_LABELS, HARUHI_ALIEN_INTERVAL,
  HARUHI_TIME_TRAVELER_INTERVAL, HARUHI_TIME_TRAVELER_BEAM_GAP,
  HARUHI_OTHERWORLDER_COOLDOWN, HARUHI_OTHERWORLDER_DAMAGE_RATIO,
  HARUHI_OTHERWORLDER_KNOCKBACK_DURATION, HARUHI_ESPER_ORBIT_SPEED,
  HARUHI_ESPER_ABSORB_RADIUS_MULTIPLIER,
} from "./support.js";

export const HARUHI_BOOST_MULTIPLIER = 1.15;
export const HARUHI_DAMAGE_TAKEN_MULTIPLIER = 0.85;

export function createHaruhiFlagshipState(initialAngle = 0) {
  return createSupportState(initialAngle);
}

function flagshipSupportSource(team: Team) {
  if (!team || team.mainCharacterId() !== "haruhi") return null;
  // 普通春日沿用原存活判断；不附加新角色的封印/恢复语义。
  return { sourceShip: team.ships.main, owner: team, get state() { return team.haruhiFlagship; }, enabled: true };
}

export function hasHaruhiSupport(team: Team, supportId: string) {
  return Boolean(
    team?.mainCharacterId?.() === "haruhi"
      && team.haruhiFlagship?.supporters?.has(supportId),
  );
}

export function activateHaruhiFlagship(team: Team, duration: number, random = Math.random) {
  if (!team || team.mainCharacterId() !== "haruhi") {
    return null;
  }
  return team.activateHaruhiSupport(duration, random);
}

export function haruhiBoostActive(team: Team) {
  return Boolean(
    team?.mainCharacterId?.() === "haruhi"
      && Number(team.effects?.haruhiBoostUntil || 0) > team.match.elapsed,
  );
}

export function haruhiStatMultiplier(team: Team, statKey: string) {
  if (!haruhiBoostActive(team)) {
    return 1;
  }
  return ["speed", "turnRate", "accel", "range", "vision", "damage", "fireRate"].includes(statKey)
    ? HARUHI_BOOST_MULTIPLIER
    : 1;
}

export function haruhiDamageTakenMultiplier(team: Team) {
  return haruhiBoostActive(team) ? HARUHI_DAMAGE_TAKEN_MULTIPLIER : 1;
}

export function updateHaruhiFlagship(team: Team, hooks: SupportHooks = {}) {
  const source = flagshipSupportSource(team);
  if (source) tickSupportSource(source, team.match.elapsed, hooks.dt, hooks);
}

export function haruhiEsperOrb(team: Team) {
  if (!hasHaruhiSupport(team, "esper")) return null;
  return supportOrbGeometry(flagshipSupportSource(team));
}

export function haruhiOtherworlderReady(team: Team) {
  if (!hasHaruhiSupport(team, "otherworlder")) return false;
  return supportOtherworlderReady(flagshipSupportSource(team), team.match.elapsed);
}

export function triggerHaruhiOtherworlder(team: Team) {
  if (!haruhiOtherworlderReady(team)) {
    return false;
  }
  return triggerSupportOtherworlder(flagshipSupportSource(team), team.match.elapsed);
}

export function projectileAbsorptionPoint(projectile: Projectile, dt: number, orb: ReturnType<typeof supportOrbGeometry>, stepEnd: Point | null = null) {
  if (!projectile?.alive || !orb) {
    return null;
  }
  const end = stepEnd ?? projectileStepEnd(projectile, dt);
  const probe = linePointDistance(projectile.x, projectile.y, end.x, end.y, orb.x, orb.y);
  if (probe.dist > orb.absorbRadius) {
    return null;
  }
  return {
    x: projectile.x + (end.x - projectile.x) * probe.t,
    y: projectile.y + (end.y - projectile.y) * probe.t,
  };
}

export function serializeHaruhiFlagship(team: Team) {
  const orb = haruhiEsperOrb(team);
  return {
    boostActive: haruhiBoostActive(team),
    supporters: HARUHI_SUPPORTS.filter((id) => team.haruhiFlagship.supporters.has(id)),
    otherworlderReady: haruhiOtherworlderReady(team),
    esperOrb: orb ? { ...orb } : null,
  };
}
