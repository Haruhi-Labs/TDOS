// 外星魔法使·长门纳米机器僚机运行时：登记、上限裁剪、扑击追踪与触碰注射结算。
import { distance } from "../../foundation/math.js";
import { DAMAGE_KIND } from "../../rules/damage.js";
import { WIZARD_YUKI_CONFIG } from "./config.js";

const NANO = WIZARD_YUKI_CONFIG.flagship.nano;
const nanoScouts = new WeakSet();
const nanoOrderByMatch = new WeakMap();
const nanoImmunityUntil = new WeakMap();

function isNanoEligibleTeam(team) {
  return team.mainCharacterId() === WIZARD_YUKI_CONFIG.characterId
    && team.ships.main?.alive === true
    && !team.areSkillsDisabled();
}

function isNanoScoutOptions(team, options, pattern) {
  if (!isNanoEligibleTeam(team)) return false;
  if ((pattern || options?.pattern) !== "zone") return false;
  if (options?.combatCapable !== undefined) return false;
  return true;
}

function matchNanoOrder(match) {
  let list = nanoOrderByMatch.get(match);
  if (!list) {
    list = [];
    nanoOrderByMatch.set(match, list);
  }
  return list;
}

function pruneNanoOrder(match) {
  const list = nanoOrderByMatch.get(match);
  if (!list || list.length === 0) return;
  const alive = list.filter((scout) => scout.alive);
  if (alive.length !== list.length) {
    nanoOrderByMatch.set(match, alive);
  }
}

function enforceTeamNanoCap(team) {
  const list = matchNanoOrder(team.match);
  const teamAlive = list.filter((scout) => scout.alive && scout.team === team);
  const overflow = teamAlive.length - NANO.maxActivePerTeam;
  for (let index = 0; index < overflow; index += 1) {
    // 超出单队上限时按创建先后安静退役最早的纳米僚机。
    teamAlive[index].takeDamage(Infinity, null, null);
  }
  if (overflow > 0) pruneNanoOrder(team.match);
}

function pickNearest(scout, candidates) {
  let best = null;
  let bestDistance = Infinity;
  for (const target of candidates) {
    const d = distance(scout.x, scout.y, target.x, target.y);
    if (d < bestDistance || (d === bestDistance && best && target.id < best.id)) {
      best = target;
      bestDistance = d;
    }
  }
  return best ? { target: best, distance: bestDistance } : null;
}

export function nanoScoutLaunchCount(team, sourceKey) {
  if (!isNanoEligibleTeam(team)) return null;
  return sourceKey === "main" ? NANO.mainLaunchCount : NANO.subLaunchCount;
}

export function nanoScoutProfile(team, config, pattern) {
  if (!isNanoScoutOptions(team, config, pattern)) return null;
  return {
    combatCapable: false,
    vision: NANO.vision,
    attackRange: 0,
    damage: 0,
    fireRate: 0,
  };
}

export function prepareNanoScoutOptions(options, team) {
  if (!isNanoScoutOptions(team, options, options?.pattern)) return options;
  return {
    ...options,
    speed: NANO.cruiseSpeed,
    radius: NANO.radius,
    life: NANO.lifeSeconds,
  };
}

export function registerNanoScout(team, scout, options) {
  if (!isNanoScoutOptions(team, options, scout.pattern)) return;
  nanoScouts.add(scout);
  matchNanoOrder(team.match).push(scout);
  enforceTeamNanoCap(team);
}

// 转队沿用出生时的机型与创建顺序，策反方不必拥有外星长门旗舰。
export function enforceTransferredNanoCap(team, scout) {
  if (nanoScouts.has(scout)) enforceTeamNanoCap(team);
}

export function isNanoScout(scout) {
  return nanoScouts.has(scout);
}

export function hasAliveNanoScouts(team) {
  return team.scouts.some((scout) => scout.alive && nanoScouts.has(scout));
}

export function serializeNanoScoutIds(team) {
  return team.scouts
    .filter((scout) => scout.alive && nanoScouts.has(scout))
    .map((scout) => scout.id);
}

export function advanceNanoWingmen(match, isExempt = null) {
  const now = match.elapsed;
  for (const team of match.allTeams()) {
    const enemyShips = match.hostileView(team.seat).getAllShips().filter((ship) => ship.alive);
    const sourceMain = team.ships.main?.alive ? team.ships.main : null;
    for (const scout of team.scouts) {
      if (!scout.alive || !nanoScouts.has(scout)) continue;
      if (typeof isExempt === "function" && isExempt(scout)) continue;

      const hitCandidates = enemyShips.filter(
        (ship) => ship.alive && distance(scout.x, scout.y, ship.x, ship.y) <= scout.radius + ship.radius,
      );
      const hit = pickNearest(scout, hitCandidates);
      if (hit) {
        const target = hit.target;
        scout.takeDamage(Infinity, sourceMain, null);
        match.spawnBurst(scout.x, scout.y, "#c98cff", 8);
        target.takeDamage(NANO.contactDamage, sourceMain, match, { kind: DAMAGE_KIND.SKILL });
        if (target.alive && !target.isControlImmune() && (nanoImmunityUntil.get(target) || 0) <= now) {
          target.silenceUntil(now + NANO.silenceSeconds, NANO.silenceSeconds);
          nanoImmunityUntil.set(target, now + NANO.silenceImmunitySeconds);
          match.spawnFloatingTextKey(target.x + 12, target.y - 18, "沉默", {}, "#c98cff");
        }
        continue;
      }

      const pounceCandidates = enemyShips.filter((ship) => {
        if (!ship.alive) return false;
        // 156 即纳米机自身视野与扑击半径，进入该范围即触发加速扑击。
        return distance(scout.x, scout.y, ship.x, ship.y) <= NANO.pounceRange;
      });
      const pounce = pickNearest(scout, pounceCandidates);
      if (pounce) {
        scout.setFlightSpeed(NANO.pounceSpeed);
        scout.guideTo({ x: pounce.target.x, y: pounce.target.y });
      } else {
        scout.setFlightSpeed(NANO.cruiseSpeed);
      }
    }
  }
  pruneNanoOrder(match);
}
