import type { BunnyHaruhiState, BunnyStageExposure, Stage } from "../bunny-haruhi/rules.js";
import type { Companion, Reliable } from "../bunny-haruhi/companion-rules.js";
import type { Support } from "../haruhi/support.js";
import type { Orb } from "../koizumi/orb.js";
import type { Ship } from "../../model/ship.js";
import type { Team, CombatUnit } from "../../model/team.js";
import type { Projectile } from "../../model/projectile.js";
import type { ModelWorld } from "../../model/model-support.js";
import type { SkillMeta } from "../../systems/skill-cycle.js";
import type { EffectKey } from "../../systems/ship-status.js";
import type { createHeroPowerRuntime } from "../haruhi/hero-power-runtime.js";
import type { serializeRadarPassive } from "../yuki/radar-port.js";
import type { futureFormDefinition } from "../future1096/flagship-form.js";
import type { BATTLE_PHASES } from "./extension-contract.js";

export type CreateShip = (...args: ConstructorParameters<typeof Ship>) => Ship;
export type RamProfile = { ramKind: string; extraRadius: number; bow?: boolean; bowOffset?: number };
export type Meta = Partial<SkillMeta> & { duration?: number; pulseInterval?: number; chargeDuration?: number; radiusZoneRatio?: number; lockDuration?: number; recoveryDuration?: number };
export interface FlagshipPort {
  spendEnergy(cost: number): boolean;
  switchForm(): boolean;
  activateVisionWave(options: {duration: number; interval: number}): void;
  activateSupport(duration: number): boolean;
  activateSponsor(duration: number): void;
}
export interface SubPort {
  emitHeroPower(meta: Meta): void;
  activateOrb(duration: number): boolean;
  launchBurstScouts(): void;
  castBeam(): boolean;
  refundEnergy(amount: number): void;
  activateEffect(key: EffectKey, duration: number): void;
  restoreHullFraction(fraction: number): void;
  bribeZone(): boolean;
  ensureMinimumSpeed(): void;
}
export type ActiveSkills = {
  flagship?(port: FlagshipPort, meta: Meta): boolean;
  sub?(port: SubPort, meta: Meta): boolean;
};
export interface StatusPort {
  timed(key: string, until: number, duration: number): void;
  add(key: string, until?: number | null, duration?: number | null, data?: Record<string, number | string>): void;
}
export interface TeamCapabilities {
  readonly form: "A" | "B" | null;
  formDefinition: typeof futureFormDefinition;
  statMultiplier(key: string): number;
  damageMultiplier(): number;
  switchForm(): boolean;
  sponsorActive(): boolean;
  activateSponsor(duration: number): void;
  cooldownStep(dt: number): number;
  regenerate(dt: number): void;
  activateSupport(duration: number, random: () => number): string | null;
  castSupport(duration: number): boolean;
  serializeRadarPassive(): ReturnType<typeof serializeRadarPassive>;
}
export type Effects = { haruhiBoostUntil: number; sponsorUntil: number };
type Ordered<Fn> = [number, Fn][];
type Hooks<Methods> = { [Key in keyof Methods]?: Ordered<Methods[Key]> };
export type TeamPart = {
  capabilities?: Partial<TeamCapabilities>;
  effects?(): Partial<Effects>;
  hooks?: Hooks<{
    initializeMembers(): void;
    clearPositive(preserve: boolean): boolean;
    afterMovement(dt: number): void;
  }>;
};
type Hero = ReturnType<typeof createHeroPowerRuntime>;
export type BattleCapabilities = { enqueueHeroPower: Hero["enqueue"]; inspectHeroPowers: Hero["inspect"]; projectHeroPowers: Hero["serialize"] };
export type Phase = typeof BATTLE_PHASES[number];
export type BattlePart = {
  capabilities?: Partial<BattleCapabilities>;
  initialize?: Ordered<() => void>;
  operations?: Record<string, { phases: Partial<Record<Phase, number>>; run(dt: number): void }>;
};
export type ExclusiveResult = false | { cooldown: number; refreshVisibility: boolean } | null;
export interface ShipHooks {
  initialize(ship: Ship, capabilities: { createShip: CreateShip }): void;
  clearControl(ship: Ship): void;
  clearPositive(ship: Ship, preserve: boolean): boolean;
  clearNegative(ship: Ship): void;
  hasNegative(ship: Ship): boolean;
  expireMarks(ship: Ship): void;
  registerClawHit: typeof import("../shamisen/claw.js").registerClawHit;
  onProjectileHit(projectile: Projectile, target: CombatUnit, match: ModelWorld): void;
  advanceMovement(ship: Ship, dt: number): boolean;
  castExclusiveSubSkill(ship: Ship): ExclusiveResult;
  consumeBarrierRam(ship: Ship, team: Team, kind: string): boolean;
  prepareShotDamage(ship: Ship, damage: number, match: ModelWorld): number;
}
export type ShipPart = { hooks?: Hooks<Omit<ShipHooks, "prepareShotDamage"> & { prepareShotDamage(damage: number, ship: Ship, match: ModelWorld): number }> };
export interface Rules {
  navigationAvailable(ship: Ship): boolean;
  weaponAvailable(ship: Ship): boolean;
  orbActive(ship: Ship): boolean;
  activeClawMarks: typeof import("../shamisen/claw.js").activeClawMarks;
  projectileProfile(ship: Ship): Pick<Projectile, "color" | "visualKind" | "claw">;
  preferredTargetId(team: Team): number | null;
  attackDamageMultiplier(source: CombatUnit | null, target: CombatUnit, kind?: string | null): number;
  scoutProfile(team: Team, config: {combatCapable?: boolean; vision?: number}, pattern: string): {combatCapable: boolean; vision: number; attackRange: number; damage: number; fireRate: number};
  scoutLaunchCount(team: Team): number;
  effectiveVision(ship: Ship): number;
  turnRateMultiplier(team: Team, formation?: boolean): number;
  accelerationMultiplier(team: Team): number;
  routeTurnRadiusMultiplier(team: Team): number;
  routeDeviationMultiplier(team: Team): number;
  improvedFireArcs(team: Team): boolean;
  scoutOrderAvailable(ship: Ship | null): boolean;
  scoutLaunchAvailable(ship: Ship): boolean;
  flagshipSkillAvailable(team: Team): boolean;
  countsForVictory(ship: Ship): boolean;
  isFleetParticipant(ship: Ship): boolean;
  depletedEnergySpeedFactor(ship: Ship): number;
  energyRate(ship: Ship, throttle: number): number;
  collidesWithAttachedAllies(ship: Ship): boolean;
  canDamage(source: CombatUnit | null, target: CombatUnit): boolean;
}
export type TimedAttribute = { until: EffectKey; multipliers: Record<string, number> };
export interface CharacterExtension {
  id: keyof typeof import("../catalog.js").CHARACTER_DEFS | "common";
  statusEffects?: Ordered<(ship: Ship, port: StatusPort) => void>;
  activeSkills?: ActiveSkills;
  positiveTimedEffects?: EffectKey[];
  timedAttributes?: Ordered<TimedAttribute>;
  rules?: Partial<Rules>;
  queries?: Hooks<{
    fireRate(value: number, ship: Ship): number;
    barrierRamProfile(source: Ship, team: Team, defendingMain: Ship): RamProfile | null;
    broadcast(team: Team): Ship[];
    hullCollision(ship: Ship): boolean;
  }>;
  ship?: ShipPart;
  createTeam?(team: Team, facing: number): TeamPart;
  createBattle?(match: ModelWorld): BattlePart;
  projectTeam?(team: Team): object;
  projectShip?(ship: Ship): object;
}

declare module "../../model/ship.js" {
  interface Ship {
    readonly bunnyHaruhi?: BunnyHaruhiState;
    readonly bunnyReliable?: Reliable;
    readonly bunnyCompanion?: Companion;
    readonly bunnyStageExposure?: BunnyStageExposure;
    readonly clawMarks: Readonly<{ sourceSeat: string | null; color: string; stacks: number; required: number; expiresAt: number }>;
    readonly koizumiOrb: Readonly<Orb> | null;
    readonly heroPowerShock: Readonly<ReturnType<typeof import("../haruhi/hero-power.js").createHaruhiHeroPowerShockState>>;
  }
}
declare module "../../model/team.js" {
  interface Team {
    readonly haruhiFlagship: Support;
    readonly bunnyStage?: Stage | null;
    readonly shamisenHunt: Readonly<ReturnType<typeof import("../shamisen/hunt.js").createShamisenHuntState>>;
    readonly koizumiBarrier: Readonly<ReturnType<typeof import("../koizumi/barrier.js").createKoizumiBarrierState>>;
    readonly visionWaveSkill: import("../../../data/plain-data.js").DeepReadonly<ReturnType<typeof import("../asakura/vision-wave.js").createVisionWaveSkillState>>;
  }
}
