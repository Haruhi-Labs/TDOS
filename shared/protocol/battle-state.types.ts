import type { ShipKey } from "./match-actions.js";
import type { LEGACY_STATE_SCHEMA, MULTI_FLEET_STATE_SCHEMA, RoomFormat, RoomFormatId, RoomSeat } from "./room-formats.js";

export type LegacySeat = RoomSeat<"duel">;
type MultiFormatId = Exclude<RoomFormatId, "duel">;
type MultiFormat = {
  [Id in MultiFormatId]: Pick<RoomFormat<Id>, "formatId" | "battleMode">;
}[MultiFormatId];

type Point = Readonly<{ x: number; y: number }>;
type ProjectedFields = Readonly<Record<string, unknown>>;
type Zone = Point & Readonly<{ id: number; row: number; col: number; width: number; height: number }>;
type PositionedEntity = Point & Readonly<{ id: number; kind: string }>;
type Aircraft = PositionedEntity & Readonly<{
  angle: number;
  alive: boolean;
  radius: number;
  vision: number;
  life: number;
}>;

export type BattleShip<Key extends string = string> = Point & Readonly<{
  id: number;
  key: Key;
  slotKey: string;
  characterId: string;
  characterName: string;
  name: string;
  angle: number;
  speed: number;
  cooldown: number;
  hp: number;
  maxHp: number;
  energy: number;
  maxEnergy: number;
  fleetEnergy: number;
  fleetMaxEnergy: number;
  alive: boolean;
  radius: number;
  throttle: number;
  vision: number;
  range: number;
  attached: boolean;
  canControl: boolean;
  bladeQueen: boolean;
  catPawVolley: boolean;
  silenced: boolean;
  stunRemaining: number;
  silenceRemaining: number;
  heroPowerShock: ProjectedFields;
  koizumiOrb: ProjectedFields | null;
  knockedBack: boolean;
  haruhiImpactReady: boolean;
  clawMarks: ProjectedFields;
  nameRevealed: boolean;
  buffs: readonly string[];
  statusEffects: readonly Readonly<{
    id: string;
    expiresAt: number | null;
    duration: number | null;
    remaining: number | null;
    multiplier?: number;
    stacks?: number;
    required?: number;
  }>[];
  bunnyHaruhi?: ProjectedFields;
  bunnyStageExposure?: ProjectedFields;
  entityRole?: string;
  bunnyCompanion?: ProjectedFields;
  bunnyReliable?: ProjectedFields;
  route: Readonly<{ anchorToMain: boolean; p0: Point; p1: Point; p2: Point; t: number }> | null;
}>;

export type RadarSweep = Readonly<{
  active: true;
  sourceShipId: number;
  angle: number;
  angularVelocity: number;
  rotationSeconds: number;
  sampledAt: number;
}>;

export type BattleTeam<Seat extends string = string> = Readonly<{
  seat: Seat;
  name: string;
  color: string;
  splitLevel: number;
  loadout: Readonly<Record<ShipKey, string>>;
  bunnyStage?: ProjectedFields | null;
  energy: number;
  maxEnergy: number;
  hullRatio: number;
  future1096Form: "A" | "B" | null;
  haruhiFlagship: ProjectedFields;
  koizumiBarrier: ProjectedFields | null;
  shamisenHunt: ProjectedFields;
  skillsDisabled: boolean;
  autoScout: Readonly<{ enabled: boolean; zoneId: number }>;
  cooldowns: Readonly<Record<"scout" | "flagship" | "sub1" | "sub2", number>>;
  visibleEnemyIds: readonly number[];
  radarSweep: RadarSweep | null;
  visionWaves: readonly ProjectedFields[];
  koizumiImpactWaves: readonly ProjectedFields[];
  ships: { readonly [Key in ShipKey]: BattleShip<Key> };
  extraShips: readonly BattleShip[];
  scouts: readonly Aircraft[];
  wingmen: readonly (Aircraft & Readonly<{ hp: number; maxHp: number }>)[];
  beams: readonly ProjectedFields[];
}>;

type BattleProjection<Seat extends string> = Readonly<{
  world: Readonly<{ size: number }>;
  mode: "ai" | "pvp";
  aiSeats: readonly Seat[];
  zones: readonly Zone[];
  elapsed: number;
  endReason?: string;
  projectiles: readonly (PositionedEntity & Readonly<{
    teamSeat: Seat;
    sourceId: number | null;
    targetX: number;
    targetY: number;
    speed: number;
    alive: boolean;
    radius: number;
    color: string;
    visualKind: string;
  }>)[];
  bursts: readonly (PositionedEntity & Readonly<{ color: string; radius: number; life: number }>)[];
  haruhiHeroPowerEffects: readonly ProjectedFields[];
  shamisenHuntKillEffects: readonly ProjectedFields[];
  koizumiBarrierImpacts: readonly ProjectedFields[];
  floatingTexts: readonly (PositionedEntity & Readonly<{
    text: string;
    textKey: string | null;
    textArgs: ProjectedFields | null;
    color: string;
    life: number;
    maxLife: number;
    emphasis: string;
  }>)[];
  bots?: Readonly<Record<Seat, ProjectedFields | null>>;
}>;

export type LegacyBattleState = BattleProjection<LegacySeat> & Readonly<{
  schema?: typeof LEGACY_STATE_SCHEMA | null | "";
  teams: { readonly [Seat in LegacySeat]: BattleTeam<Seat> };
}> & (
  | Readonly<{ phase: "running"; winnerSeat: null }>
  | Readonly<{ phase: "finished"; winnerSeat: LegacySeat | null }>
);

export type BattleOutcome =
  | Readonly<{ type: "win"; winnerSideId: string; winnerSeats: readonly [string, ...string[]]; reason?: string }>
  | Readonly<{ type: "draw"; winnerSideId: null; winnerSeats: readonly []; reason?: string }>;

export type MultiFleetBattleState = BattleProjection<string> & MultiFormat & Readonly<{
  schema: typeof MULTI_FLEET_STATE_SCHEMA;
  seatOrder: readonly string[];
  teams: Readonly<Record<string, BattleTeam & { readonly sideId: string }>>;
}> & (
  | Readonly<{ phase: "running"; outcome: null }>
  | Readonly<{ phase: "finished"; outcome: BattleOutcome }>
);

export type BattleState = LegacyBattleState | MultiFleetBattleState;
