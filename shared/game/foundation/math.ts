export type Point = Readonly<{ x: number; y: number }>;
export type Zone = ReturnType<typeof buildZones>[number];

import { DEFAULT_WORLD_SIZE } from "./constants.js";

const TAU = Math.PI * 2;

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

export function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

export function distance(ax: number, ay: number, bx: number, by: number) {
  return Math.hypot(bx - ax, by - ay);
}

export function distanceSq(ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

export function dot(ax: number, ay: number, bx: number, by: number) {
  return ax * bx + ay * by;
}

export function shortestAngleDelta(from: number, to: number) {
  let delta = (to - from + Math.PI) % TAU;
  if (delta < 0) {
    delta += TAU;
  }
  return delta - Math.PI;
}

export function normalizeAngle(angle: number) {
  let normalized = Number(angle) % TAU;
  if (normalized < 0) {
    normalized += TAU;
  }
  return normalized;
}

// 画布坐标系中 y 轴向下，因此视觉上的逆时针旋转对应角度递减。
export function counterClockwiseSweepDistance(fromAngle: number, targetAngle: number) {
  return normalizeAngle(fromAngle - targetAngle);
}

export function stableRadarNoise(seed: number, salt = 0) {
  const value = Math.sin((Number(seed) || 0) * 12.9898 + salt * 78.233 + 19.731) * 43758.5453;
  return value - Math.floor(value);
}

export function rotateOffset(x: number, y: number, angle: number) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: x * c - y * s,
    y: x * s + y * c,
  };
}

export function linePointDistance(x1: number, y1: number, x2: number, y2: number, px: number, py: number) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const wx = px - x1;
  const wy = py - y1;
  const c1 = vx * wx + vy * wy;
  const c2 = vx * vx + vy * vy;
  const t = c2 <= 0 ? 0 : clamp(c1 / c2, 0, 1);
  const projX = x1 + vx * t;
  const projY = y1 + vy * t;
  return {
    dist: distance(px, py, projX, projY),
    t,
  };
}

export function quadraticPoint(p0: Point, p1: Point, p2: Point, t: number) {
  const inv = 1 - t;
  return {
    x: inv * inv * p0.x + 2 * inv * t * p1.x + t * t * p2.x,
    y: inv * inv * p0.y + 2 * inv * t * p1.y + t * t * p2.y,
  };
}

export function quadraticLengthApprox(p0: Point, p1: Point, p2: Point, steps = 22) {
  let total = 0;
  let prev = { x: p0.x, y: p0.y };
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const curr = quadraticPoint(p0, p1, p2, t);
    total += distance(prev.x, prev.y, curr.x, curr.y);
    prev = curr;
  }
  return Math.max(1, total);
}

export function quadraticStartCurvature(p0: Point, p1: Point, p2: Point) {
  const vx = p1.x - p0.x;
  const vy = p1.y - p0.y;
  const speed = Math.hypot(vx, vy);
  if (speed < 1e-4) {
    return Infinity;
  }
  const ax = p2.x - 2 * p1.x + p0.x;
  const ay = p2.y - 2 * p1.y + p0.y;
  const cross = Math.abs(vx * ay - vy * ax);
  return cross / (2 * speed * speed * speed);
}

// 仅为兼容保留：对局内的随机取值统一使用 rng.js 提供的对局随机源。
export function randomInRange(min: number, max: number) {
  return Math.random() * (max - min) + min;
}

export function zoneContains(zone: (Point & { width: number; height: number }) | null | undefined, x: number, y: number) {
  return Boolean(zone && x >= zone.x && x <= zone.x + zone.width && y >= zone.y && y <= zone.y + zone.height);
}

export function buildZones(worldSize: number = DEFAULT_WORLD_SIZE) {
  const zones = [];
  const zoneSize = worldSize / 3;
  let id = 1;
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      zones.push({
        id,
        row,
        col,
        x: col * zoneSize,
        y: row * zoneSize,
        width: zoneSize,
        height: zoneSize,
      });
      id += 1;
    }
  }
  return zones;
}
