import type { Zone, Ship } from "./facts.types.js";
// 几何计算只消费显式地图数据，不读取策略或观测上下文。
import { fireArcDensityMultiplier } from "../../../rules/combat-rules.js";
import { clamp, shortestAngleDelta, zoneContains } from "../../../foundation/math.js";
export function zoneById(zones: readonly Zone[], zoneId: number) {
const safeId = clamp(Number(zoneId) || 5, 1, 9);
return zones.find((zone) => zone.id === safeId) || zones[4];
}
export function clampPosition(size: number, value: number, padding = 0) { return clamp(value, padding, size - padding); }

export function zoneForPoint(zones: readonly Zone[], x: number, y: number) {
  return zones.find((zone) => zoneContains(zone, x, y)) || zones[4];
}

export function zoneCenter(zones: readonly Zone[], zoneId: number) {
  const zone = zoneById(zones, zoneId);
  return {
    zoneId: zone.id,
    x: zone.x + zone.width * 0.5,
    y: zone.y + zone.height * 0.5,
  };
}

export function safeRoutePadding(worldSize: number, extra = 0) {
  return clamp(worldSize * 0.08, 90, 145) + extra;
}

export function edgePressure(worldSize: number, ship: Ship) {
  if (!ship) {
    return 0;
  }
  const margin = clamp(worldSize * 0.12, 120, 190);
  const edgeDistance = Math.min(ship.x, ship.y, worldSize - ship.x, worldSize - ship.y);
  if (edgeDistance >= margin) {
    return 0;
  }
  return clamp(1 - edgeDistance / margin, 0, 1);
}

export function stableNoise(seed: number, salt = 0) {
  const value = Math.sin(seed * 12.9898 + salt * 78.233 + 0.9157) * 43758.5453;
  return value - Math.floor(value);
}

export function pointEdgeClearance(worldSize: number, x: number, y: number) {
  const size = worldSize;
  return Math.min(x, y, size - x, size - y);
}

export function arcDensityFromState(facingAngle: number, fromX: number, fromY: number, toX: number, toY: number, uniformOutput = false) {
  const bearing = Math.atan2(toY - fromY, toX - fromX);
  return fireArcDensityMultiplier(Math.abs(shortestAngleDelta(facingAngle, bearing)), uniformOutput);
}

export function broadsideIntentAngle(fromX: number, fromY: number, targetX: number, targetY: number, sign = 1) {
  const bearing = Math.atan2(targetY - fromY, targetX - fromX);
  return bearing - sign * Math.PI * 0.5;
}
