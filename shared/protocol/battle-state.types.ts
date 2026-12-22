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
type EsperOrb = Point & Readonly<{ angle: number; orbitRadius: number; radius: number; absorbRadius: number }>;
type Support = Readonly<{ supporters: readonly string[]; otherworlderReady: boolean; esperOrb: EsperOrb | null }>;
type Wave = Point & Readonly<{ id: number; emittedAt: number; expiresAt: number; speed: number; width: number }>;
type TimedEffect = Point & Readonly<{ id: number; radius: number; life: number; maxLife: number }>;
type BunnyForm = "neutral" | "bless" | "knows" | "encore";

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
  heroPowerShock: Readonly<{
    active: boolean; controlLocked: boolean; lockRemaining: number; recoveryRemaining: number;
    speedFactor: number; damageTakenMultiplier: number;
  }>;
  koizumiOrb: Readonly<{
    active: true; phase: "active" | "returning"; activeRemaining: number; angularVelocity: number; cruiseSpeed: number;
  }> | null;
  knockedBack: boolean;
  haruhiImpactReady: boolean;
  clawMarks: Readonly<{
    sourceSeat: string | null; stacks: number; required: number; expiresIn: number; color: string;
  }>;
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
  bunnyHaruhi?: Support & Readonly<{
    form: BunnyForm;
    nextForm: BunnyForm;
    successfulCasts: number;
    scoutsDisabled: boolean;
    positiveSuppressed: boolean;
    immunityRemaining: number;
    drainRemaining: number;
    broadcastRemaining: number;
    blockReason: string | null;
    canTransform: boolean;
    enabled: boolean;
    lockedGear: number | null;
    broadcasting: boolean;
    companionId: number | null;
    companionSpawned: boolean;
    companion: Readonly<{ alive: boolean; teamSeat: string; convertedRemaining: number }> | null;
  }>;
  bunnyStageExposure?: Readonly<{
    sourceShipId: number | null; phase: string; inside: boolean; controlLocked: boolean;
    lockRemaining: number; recoveryRemaining: number; entranceRemaining: number;
  }>;
  entityRole?: string;
  bunnyCompanion?: Readonly<{
    ownerShipId: number; ownerSeat: string; convertedRemaining: number;
    reliableRemaining: number; nextReliableRemaining: number | null;
  }>;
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
  bunnyStage?: (Point & Readonly<{ sourceShipId: number; seat: Seat; radius: number }>) | null;
  energy: number;
  maxEnergy: number;
  hullRatio: number;
  future1096Form: "A" | "B" | null;
  haruhiFlagship: Support & Readonly<{ boostActive: boolean }>;
  koizumiBarrier: (Point & Readonly<{
    radius: number; active: boolean; remainingHits: number; maxHits: number;
    disabledRemaining: number; recoveryProgress: number; recoveryAge: number;
  }>) | null;
  shamisenHunt: Readonly<{ targetId: number | null; sequence: number; damageMultiplier: number }>;
  skillsDisabled: boolean;
  autoScout: Readonly<{ enabled: boolean; zoneId: number }>;
  cooldowns: Readonly<Record<"scout" | "flagship" | "sub1" | "sub2", number>>;
  visibleEnemyIds: readonly number[];
  radarSweep: RadarSweep | null;
  visionWaves: readonly Wave[];
  koizumiImpactWaves: readonly (Wave & { readonly kind: "koizumi" })[];
  ships: { readonly [Key in ShipKey]: BattleShip<Key> };
  extraShips: readonly BattleShip[];
  scouts: readonly Aircraft[];
  wingmen: readonly (Aircraft & Readonly<{ hp: number; maxHp: number }>)[];
  beams: readonly Readonly<{
    id: number; shipKey: ShipKey; phase: "charge" | "fire" | "cancel";
    x1: number; y1: number; x2: number; y2: number;
    progress: number; color: string; life: number; maxLife: number;
    blockedByBarrier: boolean; barrierTeamSeat: string | null;
  }>[];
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
  haruhiHeroPowerEffects: readonly (TimedEffect & Readonly<{
    teamSeat: Seat; casterShipId: number; phase: "charge" | "shock"; progress: number;
    hitShipIds: readonly number[]; destroyedAircraftIds: readonly number[];
  }>)[];
  shamisenHuntKillEffects: readonly (TimedEffect & Readonly<{
    hunterSeat: Seat; targetId: number; seed: number;
  }>)[];
  koizumiBarrierImpacts: readonly (TimedEffect & Readonly<{
    kind: string; ramKind: string | null; teamSeat: Seat | null; sourceSeat: Seat | null;
    centerX: number; centerY: number; angle: number; normalX: number; normalY: number;
  }>)[];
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
