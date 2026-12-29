// 外星魔法使·长门分舰技 Starring Inferno 权威运行时：闪电、木马劫持共振与超粗激光引导。
import { clamp, distance, zoneContains } from "../../foundation/math.js";
import { DAMAGE_KIND } from "../../rules/damage.js";
import { consumeKoizumiBarrierHit, koizumiBarrierBeamImpact } from "../koizumi/barrier.js";
import { WIZARD_YUKI_CONFIG } from "./config.js";
import { advanceInfernoBeat, dueInfernoPulseIndices, infernoPulseDamageRatio } from "./rules.js";

const INFERNO = WIZARD_YUKI_CONFIG.inferno;
const LIGHTNING = INFERNO.lightning;
const HIJACK = INFERNO.hijack;
const LASER = INFERNO.laser;
const BARRIER_TIE_EPSILON = 1e-9;
const AIM_MIN_LENGTH = 1e-4;
const PHASE_EPSILON = 1e-9;

const infernoCastCounts = new WeakMap();
const infernoShocks = new WeakMap();
const infernoShockImmunityUntil = new WeakMap();
const infernoChannels = new WeakMap();
const hijackedByDrone = new WeakMap();
const hijackedSet = new WeakSet();
const hijackImmuneSet = new WeakSet();
const hijackListByMatch = new WeakMap();
const effectStateByTeam = new WeakMap();

function ensureEffectState(team) {
  let state = effectStateByTeam.get(team);
  if (!state) {
    state = { seq: 0, items: [] };
    effectStateByTeam.set(team, state);
  }
  return state;
}

function pushEffect(team, effect) {
  const state = ensureEffectState(team);
  state.seq += 1;
  state.items.push({ id: state.seq, ...effect });
  return state.seq;
}

function pruneEffects(team, now) {
  const state = effectStateByTeam.get(team);
  if (!state || state.items.length === 0) return;
  const next = state.items.filter((item) => item.expiresAt > now);
  if (next.length !== state.items.length) state.items = next;
}

function matchHijackList(match) {
  let list = hijackListByMatch.get(match);
  if (!list) {
    list = [];
    hijackListByMatch.set(match, list);
  }
  return list;
}

function unitDirection(fromX, fromY, toX, toY) {
  const dx = Number(toX) - fromX;
  const dy = Number(toY) - fromY;
  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || len < AIM_MIN_LENGTH) return null;
  return { x: dx / len, y: dy / len, length: len, angle: Math.atan2(dy, dx) };
}

function segmentProjection(x1, y1, x2, y2, px, py) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq <= 1e-12) {
    return { t: 0, dist: Math.hypot(px - x1, py - y1), projDist: 0 };
  }
  const rawT = ((px - x1) * dx + (py - y1) * dy) / lengthSq;
  const t = clamp(rawT, 0, 1);
  const cx = x1 + dx * t;
  const cy = y1 + dy * t;
  return {
    t: rawT,
    dist: Math.hypot(px - cx, py - cy),
    projDist: t * Math.sqrt(lengthSq),
  };
}

function findNearestBarrierImpact(match, sourceSeat, x1, y1, x2, y2) {
  let best = null;
  for (const defendingTeam of match.enemyTeamsOf(sourceSeat)) {
    const impact = koizumiBarrierBeamImpact({ x1, y1, x2, y2 }, defendingTeam);
    if (!impact) continue;
    if (!best || impact.t < best.impact.t - BARRIER_TIE_EPSILON) {
      best = { defendingTeam, impact };
    }
  }
  return best;
}

function consumeBarrier(match, sourceSeat, hit, kind = "beam") {
  consumeKoizumiBarrierHit(hit.defendingTeam, hit.impact, sourceSeat);
  match.spawnKoizumiBarrierImpact({
    ...hit.impact,
    teamSeat: hit.defendingTeam.seat,
    sourceSeat,
    kind,
  });
}

function zoneAt(match, x, y) {
  for (const zone of match.zones) {
    if (zoneContains(zone, x, y)) return zone;
  }
  return match.zoneById(5);
}

function findShipById(match, shipId) {
  for (const team of match.allTeams()) {
    for (const ship of team.getAllShips()) {
      if (ship.id === shipId) return ship;
    }
  }
  return null;
}

function teamHasOtherLivingUnits(team, excludedDrone) {
  for (const ship of team.getAllShips()) {
    if (ship.alive) return true;
  }
  for (const scout of team.scouts) {
    if (scout.alive && scout !== excludedDrone) return true;
  }
  for (const wingman of team.wingmen) {
    if (wingman.alive && wingman !== excludedDrone) return true;
  }
  return false;
}

function removeHijackRecord(match, record) {
  hijackedSet.delete(record.drone);
  hijackedByDrone.delete(record.drone);
  const list = hijackListByMatch.get(match);
  if (!list) return;
  const index = list.indexOf(record);
  if (index >= 0) list.splice(index, 1);
}

function returnHijackedDrone(match, record) {
  const { drone, originSeat } = record;
  removeHijackRecord(match, record);
  hijackImmuneSet.add(drone);
  if (!drone.alive) return false;
  const originTeam = match.teamBySeat(originSeat);
  if (!originTeam || !teamHasOtherLivingUnits(originTeam, drone)) {
    drone.takeDamage(Infinity, null, null);
    return true;
  }
  const zone = zoneAt(match, drone.x, drone.y);
  if (drone.team !== originTeam && !drone.transferToTeam(originTeam, zone)) return false;
  if (drone.alive) record.restoreMission();
  return true;
}

function refreshAllVisibility(match) {
  for (const team of match.allTeams()) {
    team.computeVisibility(match.hostileView(team.seat));
  }
}

export function initializeWizardYukiBattle(match) {
  const active = match.allTeams().some((team) => {
    const loadout = team.loadout;
    return loadout?.main === WIZARD_YUKI_CONFIG.characterId
      || loadout?.sub1 === WIZARD_YUKI_CONFIG.characterId
      || loadout?.sub2 === WIZARD_YUKI_CONFIG.characterId;
  });
  if (active && !Object.hasOwn(match, "wizardYukiActive")) {
    Object.defineProperty(match, "wizardYukiActive", { enumerable: true, value: true });
  }
  return active;
}

export function isWizardYukiActive(match) {
  return Boolean(match?.wizardYukiActive);
}

export function getInfernoCastCount(ship) {
  return infernoCastCounts.get(ship) || 0;
}

export function getInfernoShock(ship) {
  return infernoShocks.get(ship) || null;
}

export function hasInfernoShock(ship, now = ship?.team?.match?.elapsed) {
  const shock = infernoShocks.get(ship);
  return Boolean(shock && Number.isFinite(now) && shock.recoverUntil > now);
}

export function clearInfernoShock(ship) {
  if (!infernoShocks.has(ship)) return false;
  const active = hasInfernoShock(ship);
  infernoShocks.delete(ship);
  return active;
}

export function getInfernoChannel(ship) {
  return infernoChannels.get(ship) || null;
}

export function isInfernoChanneling(ship) {
  return infernoChannels.has(ship);
}

export function isHijackedDrone(entity) {
  return Boolean(entity && hijackedSet.has(entity));
}

export function isHijackImmune(entity) {
  return Boolean(entity && hijackImmuneSet.has(entity));
}

export function releaseHijackedDroneBeforeConversion(drone) {
  const record = hijackedByDrone.get(drone);
  if (!record) return false;
  record.restoreMission();
  removeHijackRecord(drone.team.match, record);
  hijackImmuneSet.add(drone);
  return true;
}

export function dispelHijackedDronesInVisionWaves(match, visionWavesCoverEntity) {
  const list = hijackListByMatch.get(match);
  if (!list || list.length === 0) return false;
  const toReturn = [];
  for (const record of list) {
    if (!record.drone.alive) {
      toReturn.push(record);
      continue;
    }
    const holderTeam = record.drone.team;
    const enemies = match.enemyTeamsOf(holderTeam.seat);
    if (enemies.some((enemy) => visionWavesCoverEntity(enemy, record.drone))) {
      toReturn.push(record);
    }
  }
  if (toReturn.length === 0) return false;
  for (const record of toReturn) {
    returnHijackedDrone(match, record);
  }
  refreshAllVisibility(match);
  return true;
}

function castLightningAndHijack(ship, dir, meta) {
  const team = ship.team;
  const match = team.match;
  const now = match.elapsed;
  const maxEndX = ship.x + dir.x * LIGHTNING.range;
  const maxEndY = ship.y + dir.y * LIGHTNING.range;
  const barrierHit = findNearestBarrierImpact(match, team.seat, ship.x, ship.y, maxEndX, maxEndY);
  const endX = barrierHit ? barrierHit.impact.x : maxEndX;
  const endY = barrierHit ? barrierHit.impact.y : maxEndY;
  if (barrierHit) {
    consumeBarrier(match, team.seat, barrierHit, "beam");
  }

  let bestTarget = null;
  let bestProj = Infinity;
  for (const enemyTeam of match.enemyTeamsOf(team.seat)) {
    for (const target of enemyTeam.getAllShips()) {
      if (!target.alive || !match.rules.canDamage(ship, target)) continue;
      if (typeof target.isTargetableByFire === "function" && !target.isTargetableByFire()) continue;
      const proj = segmentProjection(ship.x, ship.y, endX, endY, target.x, target.y);
      if (proj.t < 0 || proj.t > 1 || proj.dist > target.radius + LIGHTNING.hitRadius) continue;
      if (
        proj.projDist < bestProj - BARRIER_TIE_EPSILON
        || (Math.abs(proj.projDist - bestProj) <= BARRIER_TIE_EPSILON && bestTarget && target.id < bestTarget.id)
      ) {
        bestProj = proj.projDist;
        bestTarget = target;
      }
    }
  }

  if (bestTarget) {
    const damage = bestTarget.maxHp * LIGHTNING.maxHpDamageRatio;
    const immune = bestTarget.isDamageImmune();
    bestTarget.takeDamage(damage, ship, match, { kind: DAMAGE_KIND.SKILL });
    if (immune) {
      match.spawnFloatingTextKey(bestTarget.x + 8, bestTarget.y - 10, "免疫", {}, "#ffc5cf");
    } else {
      match.spawnFloatingText(bestTarget.x + 8, bestTarget.y - 10, `-${Math.round(damage)}`, "#b89bff");
    }
    match.spawnBurst(bestTarget.x, bestTarget.y, "#c98cff", 9);
  } else if (!barrierHit) {
    match.spawnBurst(endX, endY, "#a58bff", 7);
  }

  pushEffect(team, {
    kind: "lightning",
    sourceShipId: ship.id,
    x1: ship.x,
    y1: ship.y,
    x2: endX,
    y2: endY,
    blocked: Boolean(barrierHit),
    startedAt: now,
    expiresAt: now + LIGHTNING.visualSeconds,
  });

  // 劫持脉冲：先按稳定顺序收集快照，避免在遍历原数组期间转移实体。
  const candidates = [];
  for (const enemyTeam of match.enemyTeamsOf(team.seat)) {
    for (const scout of enemyTeam.scouts) {
      if (!scout.alive || hijackedSet.has(scout) || hijackImmuneSet.has(scout)) continue;
      if (distance(ship.x, ship.y, scout.x, scout.y) <= HIJACK.pulseRadius) {
        candidates.push({ drone: scout, originTeam: enemyTeam });
      }
    }
    for (const wingman of enemyTeam.wingmen) {
      if (!wingman.alive || hijackedSet.has(wingman) || hijackImmuneSet.has(wingman)) continue;
      if (distance(ship.x, ship.y, wingman.x, wingman.y) <= HIJACK.pulseRadius) {
        candidates.push({ drone: wingman, originTeam: enemyTeam });
      }
    }
  }

  const projectionDist = Math.min(dir.length, HIJACK.maxProjectionDistance);
  const aimPoint = {
    x: match.clampX(ship.x + dir.x * projectionDist, 8),
    y: match.clampY(ship.y + dir.y * projectionDist, 8),
  };
  const aimZone = zoneAt(match, aimPoint.x, aimPoint.y);
  let visibilityDirty = false;
  const list = matchHijackList(match);

  for (const { drone, originTeam } of candidates) {
    if (!drone.alive) continue;
    // 多席终局守卫：若该机为原席位最后唯一存活单位，直接过载击毁而非借走。
    if (!teamHasOtherLivingUnits(originTeam, drone)) {
      drone.takeDamage(Infinity, ship, match);
      match.spawnBurst(drone.x, drone.y, "#c98cff", 6);
      visibilityDirty = true;
      continue;
    }
    const restoreMission = drone.captureMissionRestorer();
    if (!drone.transferToTeam(team, aimZone)) continue;
    visibilityDirty = true;
    // 转队结算同队上限时，最早创建的纳米机可能就是刚转入的这一架。
    if (!drone.alive) continue;
    // 劫持 Scout 时重置任务态，使其脱离 burst/orbit 或原战区 patrol，保持向投影点突进。
    if (typeof drone.assignMission === "function") {
      drone.assignMission(aimZone, { seekPoint: aimPoint, patrolCenter: aimPoint });
    }
    const record = {
      drone,
      originSeat: originTeam.seat,
      sourceShipId: ship.id,
      sourceTeam: team,
      restoreMission,
      expiresAt: now + HIJACK.durationSeconds,
      aimPoint,
    };
    hijackedSet.add(drone);
    hijackedByDrone.set(drone, record);
    list.push(record);
    drone.setFlightSpeed(HIJACK.flightSpeed);
    drone.guideTo(aimPoint);
  }

  pushEffect(team, {
    kind: "hijack_pulse",
    sourceShipId: ship.id,
    x: ship.x,
    y: ship.y,
    radius: HIJACK.pulseRadius,
    startedAt: now,
    expiresAt: now + 0.45,
  });

  if (visibilityDirty) refreshAllVisibility(match);
  match.recordAttack(team.seat, "starring_inferno_lightning");
  return true;
}

function startInfernoLaser(ship, dir) {
  const team = ship.team;
  const match = team.match;
  const now = match.elapsed;
  ship.setFlightSpeed(0);
  ship.setFlightHeading(dir.angle);
  ship.clearRoute();
  const state = ensureEffectState(team);
  state.seq += 1;
  infernoChannels.set(ship, {
    id: state.seq,
    phase: "charge",
    startedAt: now,
    fireAt: now + LASER.chargeSeconds,
    endsAt: now + LASER.chargeSeconds + LASER.fireSeconds,
    dirX: dir.x,
    dirY: dir.y,
    angle: dir.angle,
    pulsesResolved: 0,
    lastElapsedInFire: 0,
    beamEndX: ship.x + dir.x * LASER.range,
    beamEndY: ship.y + dir.y * LASER.range,
    blocked: false,
  });
  return true;
}

export function castStarringInferno(ship, options = {}, meta = {}, refundEnergy = null) {
  if (!ship || !ship.alive) return false;
  const dir = unitDirection(ship.x, ship.y, options.targetX, options.targetY);
  if (!dir) {
    if (typeof refundEnergy === "function") refundEnergy(meta.cost || 0);
    else ship.restoreEnergy(meta.cost || 0);
    return false;
  }
  const beat = advanceInfernoBeat(getInfernoCastCount(ship));
  infernoCastCounts.set(ship, beat.castCount);
  if (beat.enhanced) {
    return startInfernoLaser(ship, dir);
  }
  return castLightningAndHijack(ship, dir, meta);
}

function resolveLaserPulse(match, caster, channel) {
  const team = caster.team;
  const maxEndX = caster.x + channel.dirX * LASER.range;
  const maxEndY = caster.y + channel.dirY * LASER.range;
  const barrierHit = findNearestBarrierImpact(match, team.seat, caster.x, caster.y, maxEndX, maxEndY);
  const endX = barrierHit ? barrierHit.impact.x : maxEndX;
  const endY = barrierHit ? barrierHit.impact.y : maxEndY;
  channel.beamEndX = endX;
  channel.beamEndY = endY;
  channel.blocked = Boolean(barrierHit);
  if (barrierHit) {
    consumeBarrier(match, team.seat, barrierHit, "beam");
  }

  // 先锁定本跳完整命中集合并确定统一衰减比例，再按稳定顺序投递伤害。
  const hitShips = [];
  for (const enemyTeam of match.enemyTeamsOf(team.seat)) {
    const ordered = [...enemyTeam.getAllShips()].sort((a, b) => a.id - b.id);
    for (const target of ordered) {
      if (!target.alive || !match.rules.canDamage(caster, target)) continue;
      if (typeof target.isTargetableByFire === "function" && !target.isTargetableByFire()) continue;
      const proj = segmentProjection(caster.x, caster.y, endX, endY, target.x, target.y);
      if (proj.t < 0 || proj.t > 1 || proj.dist > target.radius + LASER.hitRadius) continue;
      hitShips.push(target);
    }
  }
  if (hitShips.length === 0) return;

  const ratio = infernoPulseDamageRatio(hitShips.length);
  for (const target of hitShips) {
    if (!target.alive) continue;
    const damage = target.maxHp * ratio;
    const immune = target.isDamageImmune();
    target.takeDamage(damage, caster, match, { kind: DAMAGE_KIND.SKILL });
    if (immune) {
      match.spawnFloatingTextKey(target.x + 8, target.y - 10, "免疫", {}, "#ffc5cf");
    } else {
      match.spawnFloatingText(target.x + 8, target.y - 10, `-${Math.round(damage)}`, "#ff8ad8");
    }
    match.spawnBurst(target.x, target.y, "#ff7ce0", 6);
  }
  match.recordAttack(team.seat, "starring_inferno_laser");
}

function clearAircraftAlongLaser(match, caster, endX, endY) {
  const toDestroy = [];
  for (const team of match.allTeams()) {
    for (const scout of team.scouts) {
      if (!scout.alive) continue;
      const proj = segmentProjection(caster.x, caster.y, endX, endY, scout.x, scout.y);
      if (proj.t >= 0 && proj.t <= 1 && proj.dist <= scout.radius + LASER.hitRadius) {
        toDestroy.push(scout);
      }
    }
    for (const wingman of team.wingmen) {
      if (!wingman.alive) continue;
      const proj = segmentProjection(caster.x, caster.y, endX, endY, wingman.x, wingman.y);
      if (proj.t >= 0 && proj.t <= 1 && proj.dist <= wingman.radius + LASER.hitRadius) {
        toDestroy.push(wingman);
      }
    }
  }
  for (const aircraft of toDestroy) {
    const record = hijackedByDrone.get(aircraft);
    if (record) {
      removeHijackRecord(match, record);
      hijackImmuneSet.add(aircraft);
    }
    aircraft.takeDamage(Infinity, caster, match);
  }
}

export function advanceInfernoChannelMovement(ship) {
  const channel = infernoChannels.get(ship);
  if (!channel) return false;
  ship.setFlightSpeed(0);
  ship.setFlightHeading(channel.angle);
  return true;
}

export function advanceInfernoChannels(match, dt) {
  const now = match.elapsed;
  for (const team of match.allTeams()) {
    pruneEffects(team, now);
    for (const ship of team.getAllShips()) {
      const channel = infernoChannels.get(ship);
      if (!channel) continue;
      // 仅外部硬控/击退/封印/死亡打断；友方净化不触发。
      if (
        !ship.alive
        || ship.isAttached()
        || ship.team.areSkillsDisabled()
        || ship.isControlLocked()
        || Boolean(ship.forcedKnockback)
      ) {
        infernoChannels.delete(ship);
        continue;
      }

      ship.setFlightSpeed(0);
      if (channel.phase === "charge") {
        // 蓄力期随船体当前坐标刷新终点，避免碰撞微推后蓄力线偏移。
        channel.beamEndX = ship.x + channel.dirX * LASER.range;
        channel.beamEndY = ship.y + channel.dirY * LASER.range;
        if (now + PHASE_EPSILON >= channel.fireAt) {
          channel.phase = "fire";
          channel.lastElapsedInFire = 0;
        }
      }
      if (channel.phase === "fire") {
        const maxEndX = ship.x + channel.dirX * LASER.range;
        const maxEndY = ship.y + channel.dirY * LASER.range;
        const visualBarrier = findNearestBarrierImpact(match, team.seat, ship.x, ship.y, maxEndX, maxEndY);
        channel.beamEndX = visualBarrier ? visualBarrier.impact.x : maxEndX;
        channel.beamEndY = visualBarrier ? visualBarrier.impact.y : maxEndY;
        channel.blocked = Boolean(visualBarrier);

        const prevElapsed = channel.lastElapsedInFire;
        const nextElapsed = Math.max(prevElapsed, now - channel.fireAt + Math.max(0, dt) * 1e-6);
        const duePulses = dueInfernoPulseIndices(prevElapsed, nextElapsed);
        for (const pulseIndex of duePulses) {
          if (pulseIndex < channel.pulsesResolved) continue;
          resolveLaserPulse(match, ship, channel);
          channel.pulsesResolved = pulseIndex + 1;
        }
        channel.lastElapsedInFire = nextElapsed;

        // 激光束每帧无差别净空全场侦察机与僚机。
        clearAircraftAlongLaser(match, ship, channel.beamEndX, channel.beamEndY);

        if (now + PHASE_EPSILON >= channel.endsAt) {
          infernoChannels.delete(ship);
        }
      }
    }
  }
}

export function maintainHijackedDrones(match) {
  const list = hijackListByMatch.get(match);
  if (!list || list.length === 0) return;
  const now = match.elapsed;
  let visibilityDirty = false;

  // 第一阶段：清理死亡记录与失效归还条件。
  const expiredOrInvalid = [];
  for (const record of list) {
    const { drone, sourceTeam, sourceShipId, expiresAt } = record;
    if (!drone.alive) {
      expiredOrInvalid.push(record);
      continue;
    }
    const caster = findShipById(match, sourceShipId);
    if (
      !caster
      || !caster.alive
      || caster.team !== sourceTeam
      || sourceTeam.areSkillsDisabled()
      || now >= expiresAt
      || distance(caster.x, caster.y, drone.x, drone.y) > caster.effectiveRange()
    ) {
      expiredOrInvalid.push(record);
    }
  }
  for (const record of expiredOrInvalid) {
    if (returnHijackedDrone(match, record)) visibilityDirty = true;
  }

  // 第二阶段：存活木马机保持劫持航速并执行非特权可见索敌转向。
  for (const record of list) {
    const { drone, sourceTeam, aimPoint } = record;
    if (!drone.alive) continue;
    drone.setFlightSpeed(HIJACK.flightSpeed);
    let bestEnemy = null;
    let bestDist = Infinity;
    for (const enemyTeam of match.enemyTeamsOf(sourceTeam.seat)) {
      for (const target of enemyTeam.getAllShips()) {
        if (!target.alive || !sourceTeam.visibleEnemyIds.has(target.id)) continue;
        const d = distance(drone.x, drone.y, target.x, target.y);
        if (d <= HIJACK.visibleSeekRange && d < bestDist) {
          bestDist = d;
          bestEnemy = target;
        }
      }
    }
    if (bestEnemy) {
      drone.guideTo({ x: bestEnemy.x, y: bestEnemy.y });
    } else if (aimPoint && distance(drone.x, drone.y, aimPoint.x, aimPoint.y) > 16) {
      // 未进入可见索敌前维持向投影点突进，防止巡逻计时器将航向拉回旧战区。
      drone.guideTo(aimPoint);
    }
  }

  // 第三阶段：按战区检查木马共振过载冲击。
  const resonanceToReturn = new Set();
  for (const zone of match.zones) {
    let totalZoneDrones = 0;
    for (const team of match.allTeams()) {
      for (const scout of team.scouts) {
        if (scout.alive && zoneContains(zone, scout.x, scout.y)) totalZoneDrones += 1;
      }
      for (const wingman of team.wingmen) {
        if (wingman.alive && zoneContains(zone, wingman.x, wingman.y)) totalZoneDrones += 1;
      }
    }
    if (totalZoneDrones < HIJACK.resonanceMinDrones) continue;

    // 按来源舰船分组。
    const bySource = new Map();
    for (const record of list) {
      if (resonanceToReturn.has(record) || !record.drone.alive) continue;
      if (!zoneContains(zone, record.drone.x, record.drone.y)) continue;
      let group = bySource.get(record.sourceShipId);
      if (!group) {
        group = [];
        bySource.set(record.sourceShipId, group);
      }
      group.push(record);
    }

    for (const group of bySource.values()) {
      const sourceTeam = group[0].sourceTeam;
      const impactedTargets = [];
      for (const enemyTeam of match.enemyTeamsOf(sourceTeam.seat)) {
        for (const target of enemyTeam.getAllShips()) {
          if (!target.alive || !zoneContains(zone, target.x, target.y)) continue;
          const inRange = group.some(
            (record) => distance(record.drone.x, record.drone.y, target.x, target.y) <= HIJACK.resonanceImpactRadius,
          );
          if (inRange) impactedTargets.push(target);
        }
      }
      if (impactedTargets.length === 0) continue;

      for (const target of impactedTargets) {
        if (!target.alive || target.isControlImmune()) continue;
        if ((infernoShockImmunityUntil.get(target) || 0) > now) continue;
        infernoShocks.set(target, {
          hitAt: now,
          lockUntil: now + HIJACK.shockLockSeconds,
          recoverUntil: now + HIJACK.shockLockSeconds + HIJACK.shockRecoverySeconds,
        });
        infernoShockImmunityUntil.set(target, now + HIJACK.shockImmunitySeconds);
        target.applyControlSpeedLimit();
        match.spawnFloatingTextKey(target.x + 10, target.y - 14, "过载失速", {}, "#c98cff");
      }

      pushEffect(sourceTeam, {
        kind: "resonance_shock",
        sourceShipId: group[0].sourceShipId,
        x: group[0].drone.x,
        y: group[0].drone.y,
        radius: HIJACK.resonanceImpactRadius,
        startedAt: now,
        expiresAt: now + 0.55,
      });

      for (const record of group) {
        resonanceToReturn.add(record);
      }
    }
  }

  for (const record of resonanceToReturn) {
    if (returnHijackedDrone(match, record)) visibilityDirty = true;
  }

  if (visibilityDirty) refreshAllVisibility(match);
}

export function serializeHijackedDroneIds(team) {
  const list = hijackListByMatch.get(team.match);
  if (!list || list.length === 0) return [];
  return list
    .filter((record) => record.drone.alive && record.drone.team === team)
    .map((record) => record.drone.id);
}

export function serializeInfernoEffects(team) {
  const now = team.match.elapsed;
  const effects = [];
  const state = effectStateByTeam.get(team);
  if (state) {
    for (const item of state.items) {
      // 投影保持只读纯度：仅过滤未过期项，不修改内部集合。
      if (item.expiresAt > now) {
        effects.push({ ...item });
      }
    }
  }
  for (const ship of team.getAllShips()) {
    const channel = infernoChannels.get(ship);
    if (!channel || !ship.alive) continue;
    effects.push({
      id: channel.id,
      kind: channel.phase === "charge" ? "laser_charge" : "laser_beam",
      sourceShipId: ship.id,
      x1: ship.x,
      y1: ship.y,
      x2: channel.beamEndX,
      y2: channel.beamEndY,
      angle: channel.angle,
      radius: LASER.hitRadius,
      blocked: channel.blocked,
      remaining: Math.max(0, (channel.phase === "charge" ? channel.fireAt : channel.endsAt) - now),
    });
  }
  return effects;
}
