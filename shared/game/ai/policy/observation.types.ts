import type { DeepReadonly } from "../../../data/plain-data.js";
import type { ShipKey } from "../../../protocol/match-actions.js";
import type { AiParams, AiParamSpec } from "../params/index.js";
import type { AiAction, ScoutOrders, SkillTarget } from "../actions.js";
import type { Point, Zone, Range, Estimate, Tactics, Ship as Vessel, Context as Situation } from "./algorithms/facts.types.js";

export type { ShipKey, AiParams, AiParamSpec, AiAction, ScoutOrders, SkillTarget, Point, Zone, Range, Estimate };
export type { Contact } from "./algorithms/facts.types.js";
export type SubKey = Exclude<ShipKey, "main">;
export type Vision = Point & { range: number };
export type Spawn = Point & { id: number; key: string; slotKey: string | null; angle: number };
export type Ship = DeepReadonly<Vessel & {
  key: ShipKey; slotKey: string | null; characterId: string; isAuxiliary: boolean;
  canControl: boolean; silenced: boolean; koizumiOrbActive: boolean; teamSkillsDisabled: boolean;
  throttle: number; route: { p2: Point; t: number } | null;
  fleet: { memberIds: number[]; energy: number; maxEnergy: number };
  effects: Record<string, number | boolean | string> & { bladeQueenUntil: number };
  koizumiOrb: { phase: string | null; cruiseSpeed: number | null; activeUntil: number | null } | null;
  bunny: { form: string | null; nextForm: string; companionSpawned: boolean; companionAlive: boolean; positiveSuppressed: boolean; transformBlocked: boolean; } | null;
  stageExposure: { inside: boolean; phase: string | null; enteredAt: number | null } | null;
}>;
type Source = { sourceSeat?: string; sourceSideId?: string; sourceType?: string };
export type Hostile = Point & Source & {
  id: number; kind: string | null; key: string | null; slotKey: string | null;
  characterId: string | null; angle: number | null; speed: number | null; hp: number | null;
  maxHp: number | null; radius: number | null; combatCapable: boolean; pattern: string | null;
  effects: { reliableUntil: number | null; bladeQueenUntil: number | null; nextShotDamageMultiplier: number | null };
  tactics: Tactics;
};
export type Scout = Pick<Point, "x" | "y"> & {
  id: number; alive: boolean; combatCapable: boolean; zoneId: number | null;
  life: number; mode: string | null; mission: string | null; radius: number; zone?: Zone;
};
export type Wingman = Point & { id: number; alive: boolean; hp: number; maxHp: number; radius: number };
export type Radar = Point & { id: number; targetId?: number; detectedAt: number; expiresAt: number;
  clarity: number; characterId?: string | null; angle?: number; sourceType?: string };
type Mark = Point & { targetId: number; visible: boolean };
type Hunted = Source & { shipId: number; shipKey: string };
type Buffs = Source & { sponsorUntil: number; haruhiBoostUntil: number; visionWaveActiveUntil: number };
export type Wave = Source & { activeUntil: number; nextPulseAt: number; pulsesRemaining: number;
  waves: (Point & { speed: number; width: number; emittedAt: number; expiresAt: number; })[] };
type Projectile = Point & Source & { targetX: number; targetY: number };
type Self = {
  seat: string; loadout: Record<ShipKey, string>;
  flags: { yukiFlagship: boolean; kyonFlagship: boolean; shamisenFlagship: boolean; };
  splitLevel: number; hullRatio: number; cooldowns: Record<"scout" | "flagship" | SubKey, number>;
  scoutsDisabled: boolean; skillsDisabled: boolean; haruhiOtherworlderReady: boolean;
  future1096Form: string | null; ships: Record<ShipKey, Ship>; extraShips: Ship[];
  scouts: Scout[]; wingmen: Wingman[]; visionSources: Vision[]; radar: { contacts: Radar[] } | null;
  hunt: Mark | null; koizumiBarrier: (Point & { active: boolean; radius: number; disabledRemaining: number }) | null;
};
type Base = { tick: number; time: number; world: { size: number; mapPadding: number; zones: Zone[] }; rules: { bunnyStage: boolean } };
export type FleetObservation = DeepReadonly<Base & {
  schema: "multi-fleet-ai-v1"; privileged: null; selfSeat: string; selfSideId: string;
  self: Self & { sideId: string; huntedBy: Hunted[]; hunted?: never };
  rules: { publicEnemySpawns: boolean }; publicEnemySpawns: (Spawn & { seat: string; sideId: string; sourceType: string })[] | null;
  allies: { seat: string; sideId: string; alive: boolean; aliveShipCount: number; hullRatio: number }[];
  enemy?: never; visibleHostiles: Hostile[];
  hostileEffects: { visibleTeamBuffs: Buffs[]; visionWaves: Wave[]; huntedBy: Hunted[];
    huntMarks: Mark[]; radarContacts: Radar[]; projectiles: Projectile[] };
}>;
export type LegacyObservation = DeepReadonly<Base & {
  schema: 1; privileged: { enemyHullRatio: number; enemyAliveCount: number;
    enemyHasKyonFlagship: boolean; hasHiddenEnemyShip: boolean };
  self: Self & { hunted: Hunted | null; huntedBy?: never };
  visibleHostiles?: never; selfSeat?: never; selfSideId?: never; hostileEffects?: never; publicEnemySpawns?: never;
  enemy: { visible: Hostile[]; visibleTeamBuffs: Buffs | null; visionWave: Wave | null; projectiles: Projectile[] };
}>;
export type Observation = FleetObservation | LegacyObservation;
export type Port = {
  seat: string; strict: boolean; observe(): Observation; invalidate(): void;
  submit(action: AiAction): boolean; enemySpawn(): Spawn; enemySpawns?(): readonly Spawn[] | null;
};
export type PolicyOptions = { rng: { range: Range }; params?: AiParamSpec };
export type Context = DeepReadonly<Omit<Situation, "barrierTactics" | "shamisenHunt"> & {
  mainEnergyRatio: number; fleetHull: number; friendlyLocal: number; enemyLocal: number; detachedSpread: number; flankSign: number; ownArcDensity: number;
  focusFreshness: number; intelUrgency: number; combatUrgency: number; mobilityBias: number; skillAggression: number; scoutPriority: number;
  conserveEnergy: boolean; overwhelmedShipKey: ShipKey | null;
  fleetEnergy: { current: number; max: number; ratio: number; regen: number; moveLoad: number; sustainCruise: number; sustainRecover: number; high: boolean; low: boolean; critical: boolean; };
  shipThreats: Record<string, ReturnType<typeof import("./algorithms/evaluation.js").shipThreatSnapshot>>;
  shamisenHunt: ReturnType<typeof import("./tactics/shamisen-hunt.js").buildShamisenHuntTactics>;
  barrierTactics: ReturnType<typeof import("./tactics/character-counterplay.js").buildKoizumiBarrierTactics>;
}>;
