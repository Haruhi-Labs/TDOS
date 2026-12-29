// 外星魔法使·长门无状态纯规则算法；不读写实体、全局时钟或主随机数流。
import { WIZARD_YUKI_CONFIG as C } from "./config.js";
import { clamp, distance, normalizeAngle, stableRadarNoise } from "../../foundation/math.js";
import { freezePlainData } from "../../../data/plain-data.js";

const TAU = Math.PI * 2;
const DIVINATION_EDGE_PADDING = 8;
const PULSE_EPSILON = 1e-9;
const REPLICABLE_SUB_IDS = new Set([
  "haruhi",
  "koizumi",
  "yuki",
  "future1096",
  "kyon",
  "tsuruya",
  "asakura",
  "shamisen",
  "bunny_haruhi",
]);
const SOLO_REQUIRED_SUB_IDS = new Set(C.flagship.soloRequiredSubIds);
const ALLOWED_TARGETS = new Set(["none", "point", "zone"]);
const LASER_PULSE_TIMES = Object.freeze(
  Array.from(
    { length: C.inferno.laser.pulseCount },
    (_, index) => index * C.inferno.laser.pulseIntervalSeconds,
  ),
);

function roundToTenth(value) {
  return Math.round(value * 10) / 10;
}

function assertNonNegativeInteger(value, label) {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${label} 必须为非负整数，收到：${String(value)}`);
  }
}

export function resolveReplicatedFlagshipMeta(sub1CharacterId, subSkillMeta) {
  if (typeof sub1CharacterId !== "string" || !sub1CharacterId) {
    throw new RangeError("复刻副舰角色标识必须为非空字符串");
  }
  if (sub1CharacterId === C.characterId) {
    throw new RangeError("外星魔法使·长门不能复刻自身技能");
  }
  if (!REPLICABLE_SUB_IDS.has(sub1CharacterId)) {
    throw new RangeError(`不支持复刻的角色标识：${sub1CharacterId}`);
  }

  if (sub1CharacterId === "bunny_haruhi") {
    return freezePlainData({
      sourceCharacterId: "bunny_haruhi",
      replicatedId: C.encoreReplicatedSkillId,
      type: "active",
      target: "none",
      cooldown: roundToTenth(
        C.flagship.guitarEncore.baseCooldown * C.flagship.cooldownMultiplier,
      ),
      cost: C.flagship.guitarEncore.cost,
      requiresSoloMain: false,
      mode: "guitar_encore",
    });
  }

  if (!subSkillMeta || typeof subSkillMeta !== "object") {
    throw new TypeError(`缺少角色 ${sub1CharacterId} 的分舰技能元数据`);
  }
  if (typeof subSkillMeta.id !== "string" || !subSkillMeta.id) {
    throw new RangeError(`角色 ${sub1CharacterId} 的分舰技能标识无效`);
  }
  if (!Number.isFinite(subSkillMeta.cooldown) || subSkillMeta.cooldown < 0) {
    throw new RangeError(`角色 ${sub1CharacterId} 的分舰技能冷却时间无效`);
  }
  if (!Number.isFinite(subSkillMeta.cost) || subSkillMeta.cost < 0) {
    throw new RangeError(`角色 ${sub1CharacterId} 的分舰技能能量消耗无效`);
  }
  if (!ALLOWED_TARGETS.has(subSkillMeta.target)) {
    throw new RangeError(`角色 ${sub1CharacterId} 的分舰技能目标模式无效：${String(subSkillMeta.target)}`);
  }

  return freezePlainData({
    sourceCharacterId: sub1CharacterId,
    replicatedId: subSkillMeta.id,
    type: "active",
    target: subSkillMeta.target,
    cooldown: roundToTenth(subSkillMeta.cooldown * C.flagship.cooldownMultiplier),
    cost: Math.round(subSkillMeta.cost * C.flagship.costMultiplier),
    requiresSoloMain: SOLO_REQUIRED_SUB_IDS.has(sub1CharacterId),
    mode: "direct",
  });
}

// 仅消费目标采样帧的公开几何与瞬时速度矢量，绝不读取私有航线字段。
export function computeDivinationContact(context, source, target) {
  const {
    maxRadius,
    identifyRadius,
    contactLifeSeconds,
    predictionHorizonSeconds,
    originNoiseBase,
    originNoiseScale,
    landingNoiseBase,
    landingNoiseScale,
  } = C.flagship.divination;
  const worldSize = Number(context.worldSize);
  const tick = Number(context.tick) || 0;
  const now = Number(context.now) || 0;
  const scanSequence = Number(context.scanSequence) || 0;

  const targetDistance = distance(source.x, source.y, target.x, target.y);
  if (targetDistance > maxRadius) return null;

  const distanceRatio = clamp(targetDistance / maxRadius, 0, 1);
  const idValue = Number(target.id) || 0;
  const seed = idValue * 131 + scanSequence * 977 + tick * 17;

  const originUncertainty = originNoiseBase + originNoiseScale * distanceRatio * distanceRatio;
  const originAngle = stableRadarNoise(seed, 1) * TAU;
  const originOffset = originUncertainty * Math.sqrt(stableRadarNoise(seed, 2));

  const heading = Number(target.angle) || 0;
  const speed = Math.max(0, Number(target.speed) || 0);
  const projectedX = target.x + Math.cos(heading) * speed * predictionHorizonSeconds;
  const projectedY = target.y + Math.sin(heading) * speed * predictionHorizonSeconds;

  const landingUncertainty = landingNoiseBase + landingNoiseScale * distanceRatio * distanceRatio;
  const landingAngle = stableRadarNoise(seed, 3) * TAU;
  const landingOffset = landingUncertainty * Math.sqrt(stableRadarNoise(seed, 4));

  const minBound = Math.min(DIVINATION_EDGE_PADDING, worldSize / 2);
  const maxBound = Math.max(minBound, worldSize - DIVINATION_EDGE_PADDING);
  const afterimage = targetDistance <= identifyRadius;

  return {
    id: target.id,
    targetId: target.id,
    x: clamp(target.x + Math.cos(originAngle) * originOffset, minBound, maxBound),
    y: clamp(target.y + Math.sin(originAngle) * originOffset, minBound, maxBound),
    angle: normalizeAngle(heading),
    predictedX: clamp(projectedX + Math.cos(landingAngle) * landingOffset, minBound, maxBound),
    predictedY: clamp(projectedY + Math.sin(landingAngle) * landingOffset, minBound, maxBound),
    horizonSeconds: predictionHorizonSeconds,
    kind: afterimage ? "afterimage" : "prophecy",
    characterId: afterimage ? target.characterId : null,
    clarity: clamp(1 - distanceRatio * 0.85, 0.15, 1),
    uncertainty: originUncertainty,
    landingUncertainty,
    distanceRatio,
    detectedAt: now,
    expiresAt: now + contactLifeSeconds,
    seed: Math.floor(stableRadarNoise(seed, 5) * 1_000_000),
  };
}

export function planInfernoBeat(castCount) {
  assertNonNegativeInteger(castCount, "节拍计数");
  const nextCount = castCount + 1;
  const every = C.inferno.enhancedEvery;
  const beat = ((nextCount - 1) % every) + 1;
  const mode = nextCount % every === 0 ? "laser" : "lightning";
  return {
    castCount,
    nextCount,
    beat,
    mode,
    enhanced: mode === "laser",
  };
}

export function advanceInfernoBeat(castCount) {
  const planned = planInfernoBeat(castCount);
  return {
    castCount: planned.nextCount,
    beat: planned.beat,
    mode: planned.mode,
    enhanced: planned.enhanced,
  };
}

export function infernoShockState(hitAt, now) {
  if (!Number.isFinite(hitAt) || !Number.isFinite(now)) {
    return {
      active: false,
      locked: false,
      recovering: false,
      stopsFlight: false,
      lockUntil: 0,
      recoverUntil: 0,
      progress: 1,
      speedFactor: 1,
    };
  }
  const { shockLockSeconds, shockRecoverySeconds } = C.inferno.hijack;
  const lockUntil = hitAt + shockLockSeconds;
  const recoverUntil = lockUntil + shockRecoverySeconds;
  if (now < hitAt || now >= recoverUntil) {
    return {
      active: false,
      locked: false,
      recovering: false,
      stopsFlight: false,
      lockUntil,
      recoverUntil,
      progress: 1,
      speedFactor: 1,
    };
  }
  if (now < lockUntil) {
    return {
      active: true,
      locked: true,
      recovering: false,
      stopsFlight: true,
      lockUntil,
      recoverUntil,
      progress: 0,
      speedFactor: 0,
    };
  }
  const progress = clamp((now - lockUntil) / shockRecoverySeconds, 0, 1);
  return {
    active: true,
    locked: false,
    recovering: true,
    stopsFlight: false,
    lockUntil,
    recoverUntil,
    progress,
    speedFactor: progress,
  };
}

export function infernoShockSpeedFactor(shock, now, controlImmune = false) {
  if (controlImmune || !shock || !Number.isFinite(now)) return 1;
  if (Number.isFinite(shock.lockUntil) && Number.isFinite(shock.recoverUntil)) {
    if (now >= shock.recoverUntil) return 1;
    if (now < shock.lockUntil) return 0;
    return clamp((now - shock.lockUntil) / C.inferno.hijack.shockRecoverySeconds, 0, 1);
  }
  if (Number.isFinite(shock.hitAt)) {
    return infernoShockState(shock.hitAt, now).speedFactor;
  }
  return 1;
}

export function infernoPulseDamageRatio(hitShipCount) {
  const count = Math.floor(Number(hitShipCount) || 0);
  if (count <= 0) return 0;
  const ratios = C.inferno.laser.pulseDamageRatios;
  if (count === 1) return ratios.single;
  if (count === 2) return ratios.double;
  return ratios.triple;
}

// 按带浮点容差的左闭右开区间 [previousElapsedInFire, nextElapsedInFire) 触发 6 跳脉冲。
export function dueInfernoPulseIndices(previousElapsedInFire, nextElapsedInFire) {
  const prev = Number(previousElapsedInFire);
  const next = Number(nextElapsedInFire);
  if (!Number.isFinite(prev) || !Number.isFinite(next) || next <= prev) return [];
  const indices = [];
  for (let index = 0; index < LASER_PULSE_TIMES.length; index += 1) {
    const shifted = LASER_PULSE_TIMES[index] + PULSE_EPSILON;
    if (shifted >= prev && shifted < next) {
      indices.push(index);
    }
  }
  return indices;
}
