import type { HullPort } from "../systems/collision-system.js";
import type { Ship } from "../model/ship.js";

interface CollisionRules {
  participatesInHullCollision(ship: Ship): boolean;
  collidesWithAttachedAllies(ship: Ship): boolean;
}

const hullPorts = new WeakMap<Ship, { rules: CollisionRules; port: HullPort }>();

// 船体句柄不暴露实体、舰队或对局。几何保持实时读取，连续接触消费已提交位移。
export function createHullCollisionPort(ship: Ship, rules: CollisionRules): HullPort {
  const cached = hullPorts.get(ship);
  if (cached?.rules === rules) return cached.port;
  const port = Object.freeze<HullPort>({
    id: ship.id,
    get seat() { return ship.team.seat; },
    radius: ship.radius,
    get x() { return ship.x; },
    get y() { return ship.y; },
    get participates() { return rules.participatesInHullCollision(ship); },
    get attached() { return ship.isAttached(); },
    get collidesWithAttachedAllies() { return rules.collidesWithAttachedAllies(ship); },
    displaceTo: (x, y, padding) => ship.displaceTo(x, y, padding),
    applyCollisionSlow: (until, floor) => ship.applyCollisionSlow(until, floor),
  });
  hullPorts.set(ship, { rules, port });
  return port;
}
