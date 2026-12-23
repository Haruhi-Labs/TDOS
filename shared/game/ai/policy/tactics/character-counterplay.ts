import type { ShipKey, Point, Ship, Observation, Contact, Estimate } from "../observation.types.js";
type Barrier = Point & { active: boolean; radius: number };
type BarrierTactics = import("../../../../data/plain-data.js").DeepReadonly<ReturnType<typeof buildKoizumiBarrierTactics>>;
type Directive = { target: Point; role: string; throttle: { min: number; max: number } };
type Infiltration = NonNullable<BarrierTactics["infiltration"]>;

// 角色针对性战术：威胁优先级、古泉能量圈的攻防编组与定向技能预判。只消费观测与情报记忆。
import { CHARACTER_DEFS, skillMetaForCharacter } from "../../../characters/catalog.js";
import { clamp, distance } from "../../../foundation/math.js";

export const KOIZUMI_BARRIER_INTEL_MAX_AGE = 8;

const BREAKER_PRIORITY = Object.freeze({
  koizumi_orb: 3,
  blade_queen: 2,
  haruhi_otherworlder: 1,
});

const INFILTRATION_SLOT_ANGLES = Object.freeze({
  main: 0,
  sub1: 0.72,
  sub2: -0.72,
});

export function contactCharacterTactics(contact: Contact, now: number) {
  if (!contact) {
    return {
      breakerKind: null,
      bladeQueenActive: false,
      catPawActive: false,
      koizumiOrbActive: false,
      haruhiImpactReady: false,
    };
  }
  const age = Math.max(0, now - Number(contact.seenAt || now));
  const bladeQueenActive = Number(contact.bladeQueenRemaining || 0) > age;
  const koizumiOrbActive = Number(contact.koizumiOrbRemaining || 0) > age;
  const haruhiImpactReady = Boolean(contact.haruhiImpactReady && age <= 2.5);
  return {
    breakerKind: koizumiOrbActive
      ? "koizumi_orb"
      : bladeQueenActive
        ? "blade_queen"
        : haruhiImpactReady
          ? "haruhi_otherworlder"
          : null,
    bladeQueenActive,
    catPawActive: Number(contact.catPawRemaining || 0) > age,
    koizumiOrbActive,
    haruhiImpactReady,
  };
}

export function characterTargetPriorityBonus(contact: Contact, now: number) {
  if (!contact || contact.kind !== "ship") {
    return 0;
  }
  const tactics = contactCharacterTactics(contact, now);
  let value = tactics.breakerKind ? 1.25 : 0;
  if (tactics.catPawActive) value += 0.28;
  if (contact.slotKey === "main") {
    if (contact.characterId === "yuki") value += 0.32;
    if (contact.characterId === "haruhi") {
      value += 0.3
        + Math.min(0.32, Number(contact.haruhiSupportCount || 0) * 0.08)
        + (contact.haruhiBoostActive ? 0.18 : 0);
    }
    if (contact.characterId === "future1096") {
      value += contact.future1096Form === "A"
        ? 0.48
        : contact.future1096Form === "B"
          ? -0.14
          : 0.18;
    }
    if (contact.characterId === "kyon") value += 0.12;
    if (contact.characterId === "koizumi") value += 0.38;
  }
  return value;
}

export function knownKoizumiBarrier(contact: Contact | null, now: number) {
  if (
    !contact
    || contact.kind !== "ship"
    || contact.slotKey !== "main"
    || contact.characterId !== "koizumi"
  ) {
    return null;
  }
  const age = Math.max(0, now - Number(contact.seenAt || now));
  if (age > KOIZUMI_BARRIER_INTEL_MAX_AGE) {
    return null;
  }
  const observedDisabled = Math.max(
    0,
    Number(contact.koizumiBarrierDisabledRemaining || 0) - age,
  );
  return {
    known: true,
    active: Boolean(contact.koizumiBarrierActive) || observedDisabled <= 0,
    disabledRemaining: observedDisabled,
    radius: Math.max(
      1,
      Number(contact.koizumiBarrierRadius)
        || CHARACTER_DEFS.koizumi.stats.vision,
    ),
    x: contact.x,
    y: contact.y,
    age,
    confidence: clamp(Number(contact.confidence) || 1, 0.2, 1),
  };
}

export function ownKoizumiBarrier(obs: Observation) {
  const barrier = obs.self.koizumiBarrier;
  if (!barrier) {
    return null;
  }
  return {
    ...barrier,
    known: true,
  };
}

export function barrierBreakerForShip(obs: Observation, ship: Ship, { allowReady = true } = {}) {
  if (!obs || !ship?.alive || ship.attached) {
    return null;
  }
  if (
    ship.key === "main"
    && ship.characterId === "haruhi"
    && obs.self.haruhiOtherworlderReady
  ) {
    return {
      ship,
      kind: "haruhi_otherworlder",
      active: true,
      ready: true,
      priority: BREAKER_PRIORITY.haruhi_otherworlder,
    };
  }
  if (ship.characterId !== "koizumi" && ship.characterId !== "asakura") {
    return null;
  }

  const kind = ship.characterId === "koizumi" ? "koizumi_orb" : "blade_queen";
  const active = ship.characterId === "koizumi"
    ? ship.koizumiOrb?.phase === "active"
    : Number(ship.effects?.bladeQueenUntil || 0) > obs.time;
  const meta: { type: string; cost?: number; duration?: number } | null = skillMetaForCharacter(ship.characterId, "sub");
  const ready = active || Boolean(
    allowReady
    && ship.canControl
    && !ship.silenced
    && Number(obs.self.cooldowns?.[ship.key as "sub1" | "sub2"] || 0) <= 0
    && Number(ship.energy || 0) >= Number(meta?.cost || 0),
  );
  if (!ready) {
    return null;
  }
  return {
    ship,
    kind,
    active,
    ready,
    priority: BREAKER_PRIORITY[kind],
  };
}

export function chooseKoizumiBarrierBreaker(obs: Observation, ships: readonly Ship[], { activeOnly = false } = {}) {
  const candidates = ships
    .map((ship) => barrierBreakerForShip(obs, ship, { allowReady: !activeOnly }))
    .filter((item) => item && (!activeOnly || item.active)) as NonNullable<ReturnType<typeof barrierBreakerForShip>>[];
  candidates.sort((left, right) => (
    Number(right.active) - Number(left.active)
    || right.priority - left.priority
    || Number(right.ship.energy || 0) - Number(left.ship.energy || 0)
  ));
  return candidates[0] || null;
}

export function incomingKoizumiBarrierBreaker(contacts: readonly Estimate[], main: Ship, barrier: Barrier | null | undefined, now: number) {
  if (!main || !barrier?.active) {
    return null;
  }
  let best = null;
  let bestScore = -Infinity;
  for (const contact of contacts || []) {
    const tactics = contactCharacterTactics(contact, now);
    if (!tactics.breakerKind) {
      continue;
    }
    const dist = distance(main.x, main.y, contact.x, contact.y);
    if (dist > barrier.radius + 260) {
      continue;
    }
    const closingSpeed = Math.max(0, Number(contact.speed) || 0);
    const score = (barrier.radius + 260 - dist) / 180
      + closingSpeed / 120
      + BREAKER_PRIORITY[tactics.breakerKind as keyof typeof BREAKER_PRIORITY] * 0.18;
    if (score > bestScore) {
      bestScore = score;
      best = {
        contact,
        kind: tactics.breakerKind,
        distance: dist,
        score,
      };
    }
  }
  return best;
}

export function barrierBlocksRangedAttack(barrier: Barrier | null | undefined, ship: Ship, margin = 0) {
  return Boolean(
    barrier?.active
    && ship?.alive
    && distance(ship.x, ship.y, barrier.x, barrier.y)
      > barrier.radius + Math.max(0, Number(ship.radius) || 0) + margin,
  );
}

export function clampPointToAnchorRadius(point: Point, anchor: Point, maximumRadius: number) {
  if (!point || !anchor || !Number.isFinite(maximumRadius) || maximumRadius <= 0) {
    return point;
  }
  const dx = point.x - anchor.x;
  const dy = point.y - anchor.y;
  const length = Math.hypot(dx, dy);
  if (length <= maximumRadius || length < 1e-6) {
    return point;
  }
  const scale = maximumRadius / length;
  return {
    ...point,
    x: anchor.x + dx * scale,
    y: anchor.y + dy * scale,
  };
}

export function predictCharacterSkillAim(contact: Contact, seconds: number, worldSize: number, padding = 0) {
  if (!contact) {
    return null;
  }
  const lead = clamp(Number(seconds) || 0, 0, 1.8)
    * clamp(Number(contact.confidence) || 1, 0.25, 1);
  const speed = Math.max(0, Number(contact.speed) || 0);
  return {
    x: clamp(contact.x + Math.cos(Number(contact.angle) || 0) * speed * lead, padding, worldSize - padding),
    y: clamp(contact.y + Math.sin(Number(contact.angle) || 0) * speed * lead, padding, worldSize - padding),
  };
}

function infiltrationScore(ship: Ship) {
  const hpRatio = clamp(Number(ship.hp || 0) / Math.max(1, Number(ship.maxHp || 1)), 0, 1);
  const energyRatio = clamp(Number(ship.energy || 0) / Math.max(1, Number(ship.maxEnergy || 1)), 0, 1);
  return hpRatio * 0.7 + energyRatio * 0.3 + Number(ship.stats?.baseSpeed || 0) / 80;
}

function infiltrationPoint(infiltration: Infiltration, shipKey: ShipKey, phase = infiltration?.phase) {
  if (!infiltration) {
    return null;
  }
  const angle = infiltration.approachAngle + (INFILTRATION_SLOT_ANGLES[shipKey] || 0);
  const radius = phase === "commit"
    ? infiltration.commitRadius
    : infiltration.stageRadius;
  return {
    x: infiltration.centerX + Math.cos(angle) * radius,
    y: infiltration.centerY + Math.sin(angle) * radius,
    angle,
    radius,
  };
}

function buildBarrierInfiltration(obs: Observation, enemy: Barrier, { coordinated = false } = {}) {
  const fleet = obs.self.ships;
  const playerShips = [fleet.main, fleet.sub1, fleet.sub2].filter((ship) => ship?.alive);
  const livingShips = playerShips
    .filter((ship) => ship.canControl)
    .sort((left, right) => infiltrationScore(right) - infiltrationScore(left));
  if (!enemy?.active || livingShips.length === 0) {
    return null;
  }

  // 无破盾能力时不等待系统“补发”克制角色，而是从现有阵容里组织常规突入。
  // 优先保全濒死舰，但至少保留一支能真正进入圈内作战的力量，避免永久在盾外空射。
  const healthyShips = livingShips.filter((ship) => (
    Number(ship.hp || 0) / Math.max(1, Number(ship.maxHp || 1)) >= 0.42
  ));
  const minimumForce = Math.min(2, livingShips.length);
  const assaultShips = [...healthyShips];
  for (const ship of livingShips) {
    if (assaultShips.length >= minimumForce) break;
    if (!assaultShips.includes(ship)) assaultShips.push(ship);
  }
  if (assaultShips.length === 0) assaultShips.push(livingShips[0]);

  const centerX = enemy.x;
  const centerY = enemy.y;
  const formationX = assaultShips.reduce((sum, ship) => sum + ship.x, 0) / assaultShips.length;
  const formationY = assaultShips.reduce((sum, ship) => sum + ship.y, 0) / assaultShips.length;
  const approachAngle = Math.atan2(formationY - centerY, formationX - centerX);
  const plan = {
    phase: "stage",
    shipKeys: assaultShips.map((ship) => ship.key),
    splitShipKeys: coordinated && Number(obs.self.hullRatio || 0) >= 0.56
      ? playerShips
          .filter((ship) => ship.key !== "main" && ship.attached)
          .filter((ship) => Number(ship.hp || 0) / Math.max(1, Number(ship.maxHp || 1)) >= 0.38)
          .map((ship) => ship.key)
      : [],
    stagedShipKeys: [] as ShipKey[],
    insideShipKeys: [] as ShipKey[],
    centerX,
    centerY,
    approachAngle,
    stageRadius: enemy.radius + 82,
    commitRadius: Math.max(42, enemy.radius * 0.4),
  };

  for (const ship of assaultShips) {
    const radialDistance = distance(ship.x, ship.y, centerX, centerY);
    if (radialDistance <= enemy.radius - Math.max(8, Number(ship.radius || 0))) {
      plan.insideShipKeys.push(ship.key);
      plan.stagedShipKeys.push(ship.key);
      continue;
    }
    const stagePoint = infiltrationPoint(plan, ship.key, "stage");
    if (distance(ship.x, ship.y, stagePoint!.x, stagePoint!.y) <= 72) {
      plan.stagedShipKeys.push(ship.key);
    }
  }

  // 任一舰已经入圈后必须继续跟进，不能让先头舰孤军作战；尚未突入时则等各路舰船
  // 到达各自的外圈切入点，再同步越过能量圈边界。
  if (
    plan.insideShipKeys.length > 0
    || (
      plan.splitShipKeys.length === 0
      && plan.stagedShipKeys.length === plan.shipKeys.length
    )
  ) {
    plan.phase = "commit";
  }
  return plan;
}

export function buildKoizumiBarrierTactics({
  obs,
  ships,
  enemyMainContact,
  main,
  enemyContacts,
  now,
  legacy = false,
  advanced = false,
}: { obs: Observation; ships: readonly Ship[]; enemyMainContact: Estimate | null; main: Ship; enemyContacts: Estimate[]; now: number; legacy?: boolean; advanced?: boolean }) {
  const own = legacy ? null : ownKoizumiBarrier(obs);
  const enemy = legacy ? null : knownKoizumiBarrier(enemyMainContact, now);
  const breaker = advanced && enemy?.active
    ? chooseKoizumiBarrierBreaker(obs, ships)
    : null;
  const infiltration = !legacy && enemy?.active && !breaker
    ? buildBarrierInfiltration(obs, enemy, { coordinated: advanced })
    : null;
  const incoming = advanced && own?.active
    ? incomingKoizumiBarrierBreaker(enemyContacts, main, own, now)
    : null;
  return {
    own,
    enemy,
    breachShipKey: breaker?.ship?.key || null,
    breachKind: breaker?.kind || null,
    breachActive: Boolean(breaker?.active),
    infiltration,
    incoming,
  };
}

export function koizumiBarrierRoleDirective(ship: Ship, role: string, enemyEstimate: Estimate, tactics: BarrierTactics, laneSign = 1) {
  if (!ship || !enemyEstimate || !["breach", "infiltrate"].includes(role)) {
    return null;
  }
  const barrier = tactics?.enemy;
  const centerX = barrier?.x ?? enemyEstimate.x;
  const centerY = barrier?.y ?? enemyEstimate.y;
  if (role === "breach") {
    return {
      target: {
        x: centerX,
        y: centerY,
        intentAngle: Math.atan2(centerY - ship.y, centerX - ship.x),
        preferredRange: 0,
      },
      throttle: { min: 1.12, max: 1.2 },
      role,
    };
  }

  const infiltration = tactics?.infiltration;
  const point = infiltrationPoint(infiltration!, ship.key);
  if (!point) return null;
  const committing = infiltration!.phase === "commit";
  return {
    target: {
      x: point!.x,
      y: point!.y,
      intentAngle: Math.atan2(centerY - point.y, centerX - point.x) - laneSign * Math.PI * 0.5,
      preferredRange: point!.radius,
    },
    throttle: committing
      ? { min: 1.12, max: 1.2 }
      : { min: 0.94, max: 1.04 },
    role,
    phase: infiltration!.phase,
  };
}

export function applyKoizumiBarrierMainStrategy({
  main,
  enemyEstimate,
  target,
  tactics,
  worldSize,
  padding,
  flankSign = 1,
}: { main: Ship; enemyEstimate: Estimate; target: Point; tactics: BarrierTactics; worldSize: number; padding: number; flankSign?: number }) {
  if (!main || !enemyEstimate || !target || !tactics || !Number.isFinite(worldSize)) {
    return target;
  }
  const match = {
    clampX: (value: number, margin = 0) => clamp(value, margin, worldSize - margin),
    clampY: (value: number, margin = 0) => clamp(value, margin, worldSize - margin),
  };
  const own = tactics.own;
  const enemy = tactics.enemy;
  const incoming = tactics.incoming;

  if (incoming?.contact && own?.active) {
    const threat = incoming.contact;
    const awayX = main.x - threat.x;
    const awayY = main.y - threat.y;
    const awayLength = Math.max(1, Math.hypot(awayX, awayY));
    const normalX = awayX / awayLength;
    const normalY = awayY / awayLength;
    return {
      ...target,
      x: match.clampX(main.x + normalX * 150 - normalY * flankSign * 145, padding),
      y: match.clampY(main.y + normalY * 150 + normalX * flankSign * 145, padding),
      intentAngle: Math.atan2(enemyEstimate.y - main.y, enemyEstimate.x - main.x),
      preferredRange: own.radius + 80,
    };
  }

  if (own && !own.active) {
    const awayX = main.x - enemyEstimate.x;
    const awayY = main.y - enemyEstimate.y;
    const awayLength = Math.max(1, Math.hypot(awayX, awayY));
    return {
      ...target,
      x: match.clampX(main.x + (awayX / awayLength) * 230, padding),
      y: match.clampY(main.y + (awayY / awayLength) * 230, padding),
      preferredRange: Math.max(main.stats.range * 0.72, own.radius + 110),
    };
  }

  const leadKey = main.key || "main";
  if (enemy?.active && tactics.breachShipKey === leadKey) {
    return {
      ...target,
      x: match.clampX(enemy.x, padding),
      y: match.clampY(enemy.y, padding),
      intentAngle: Math.atan2(enemy.y - main.y, enemy.x - main.x),
      preferredRange: 0,
    };
  }

  if (enemy?.active && tactics.infiltration?.shipKeys?.includes(leadKey)) {
    const point = infiltrationPoint(tactics.infiltration, leadKey);
    return {
      ...target,
      x: match.clampX(point!.x, padding),
      y: match.clampY(point!.y, padding),
      intentAngle: Math.atan2(enemy.y - main.y, enemy.x - main.x) - flankSign * Math.PI * 0.5,
      preferredRange: point!.radius,
    };
  }

  if (!own?.active) {
    return target;
  }
  const dx = target.x - enemyEstimate.x;
  const dy = target.y - enemyEstimate.y;
  const currentRange = Math.hypot(dx, dy);
  const minimumRange = Math.max(own.radius + 38, main.radius + 90);
  const maximumRange = Math.max(minimumRange, main.stats.range * 0.86);
  const desiredRange = clamp(currentRange, minimumRange, maximumRange);
  const fallbackX = main.x - enemyEstimate.x;
  const fallbackY = main.y - enemyEstimate.y;
  const fallbackLength = Math.max(1, Math.hypot(fallbackX, fallbackY));
  const normalX = currentRange > 1 ? dx / currentRange : fallbackX / fallbackLength;
  const normalY = currentRange > 1 ? dy / currentRange : fallbackY / fallbackLength;
  return {
    ...target,
    x: match.clampX(enemyEstimate.x + normalX * desiredRange, padding),
    y: match.clampY(enemyEstimate.y + normalY * desiredRange, padding),
    preferredRange: desiredRange,
  };
}

export function keepDirectiveInsideKoizumiBarrier(directive: Directive, ship: Ship, mainTarget: Point, tactics: BarrierTactics, role: string) {
  const barrier = tactics?.own;
  if (
    !directive?.target
    || !barrier
    || ["breach", "infiltrate", "escape"].includes(role)
  ) {
    return directive;
  }
  const interiorRadius = barrier.active
    ? Math.max(42, barrier.radius - Math.max(18, ship.radius + 12))
    : Math.min(96, barrier.radius * 0.58);
  return {
    ...directive,
    target: clampPointToAnchorRadius(directive.target, mainTarget, interiorRadius),
  };
}
