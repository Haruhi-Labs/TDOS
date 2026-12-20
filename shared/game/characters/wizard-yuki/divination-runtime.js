// 外星魔法使·长门占卜水晶球纯运行时：仅消费值样本，不持有实体或端口引用。
import { counterClockwiseSweepDistance, distance, normalizeAngle } from "../../foundation/math.js";
import { WIZARD_YUKI_CONFIG } from "./config.js";
import { computeDivinationContact } from "./rules.js";

const TAU = Math.PI * 2;
const DIVINATION = WIZARD_YUKI_CONFIG.flagship.divination;
const ANGULAR_SPEED = TAU / DIVINATION.rotationSeconds;

export class DivinationRuntime {
  #epochAngle;
  #angle;
  #scanSequence = 0;
  #contacts = new Map();

  constructor(facing) {
    this.#epochAngle = normalizeAngle(facing);
    this.#angle = this.#epochAngle;
  }

  advance({ source, targets, now, tick, worldSize }, dt) {
    const revealedIds = [];
    if (!source) {
      this.#contacts.clear();
      return revealedIds;
    }

    const targetById = new Map(targets.map((target) => [target.id, target]));
    for (const [targetId, contact] of this.#contacts) {
      const target = targetById.get(targetId);
      if (
        !target?.alive
        || contact.expiresAt <= now
        || target.visible
        || distance(source.x, source.y, target.x, target.y) > DIVINATION.maxRadius
      ) {
        this.#contacts.delete(targetId);
      }
    }

    // 扫描角度仅由对局绝对时间决定，主舰移动只改变占卜圆心。
    const safeDt = Math.max(0, Number(dt) || 0);
    const previousTime = Math.max(0, now - safeDt);
    const previousAngle = normalizeAngle(this.#epochAngle - ANGULAR_SPEED * previousTime);
    this.#angle = normalizeAngle(this.#epochAngle - ANGULAR_SPEED * now);
    const sweepDistance = Math.min(TAU, ANGULAR_SPEED * (now - previousTime));

    for (const target of targets) {
      if (!target.alive) continue;
      const targetDistance = distance(source.x, source.y, target.x, target.y);
      if (targetDistance > DIVINATION.maxRadius) continue;
      const bearing = normalizeAngle(Math.atan2(target.y - source.y, target.x - source.x));
      if (counterClockwiseSweepDistance(previousAngle, bearing) > sweepDistance + 1e-9) continue;
      if (target.visible) {
        this.#contacts.delete(target.id);
        if (targetDistance <= DIVINATION.identifyRadius) {
          revealedIds.push(target.id);
        }
        continue;
      }
      this.#scanSequence += 1;
      const contact = computeDivinationContact(
        { worldSize, tick, now, scanSequence: this.#scanSequence },
        source,
        target,
      );
      if (contact) {
        this.#contacts.set(target.id, contact);
        // 半战区内（afterimage）同样揭示名称。
        if (contact.kind === "afterimage") {
          revealedIds.push(target.id);
        }
      }
    }

    return revealedIds;
  }

  // 公开扫线不含私有回波；读取不推进扫描，也不清理状态。
  sweep(sourceShipId, now) {
    if (sourceShipId === null) return null;
    return {
      mode: "divination",
      active: true,
      maxRadius: DIVINATION.maxRadius,
      sourceShipId,
      angle: this.#angle,
      angularVelocity: -ANGULAR_SPEED,
      rotationSeconds: DIVINATION.rotationSeconds,
      sampledAt: now,
    };
  }

  snapshot(sourceShipId, now) {
    const sweep = this.sweep(sourceShipId, now);
    if (!sweep) return null;
    return {
      ...sweep,
      identifyRadius: DIVINATION.identifyRadius,
      contacts: [...this.#contacts.values()].map((contact) => ({ ...contact })),
    };
  }
}
