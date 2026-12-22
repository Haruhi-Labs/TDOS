// 共享战场显示上下文与状态协议校验：
// 单人、联机与观战在页面装配边界构造同一套 BattleView，渲染层不再各自解析双席逻辑。
import {
  createTeamRelations,
  isValidTopologyId,
} from "../../shared/game/rules/team-relations.js";
import { SIDE_OUTCOME_TYPES } from "../../shared/game/rules/side-outcome.js";
import {
  LEGACY_STATE_SCHEMA,
  MULTI_FLEET_STATE_SCHEMA,
  SUPPORTED_STATE_SCHEMAS,
} from "../../shared/protocol/room-formats.js";
import type { StateSchema } from "../../shared/protocol/room-formats.js";
import type { ShipKey } from "../../shared/protocol/match-actions.js";
import type { BattleShip, BattleState, BattleTeam, RadarSweep } from "../../shared/protocol/battle-state.types.js";

export {
  LEGACY_STATE_SCHEMA,
  MULTI_FLEET_STATE_SCHEMA,
  SUPPORTED_STATE_SCHEMAS,
};

type UncheckedState = { readonly teams?: unknown; readonly seatOrder?: unknown } | null | undefined;
type Lookup = Readonly<Partial<Record<string, string>>>;
type ValidationOptions = { readonly allowedSchemas?: readonly string[] | ReadonlySet<string> };

export type BattleStateValidation =
  | { ok: false; code: "invalid_battle_state"; schema: StateSchema | null; message: string }
  | { ok: false; code: "unsupported_state_schema"; schema: string; message: string }
  | { ok: true; code: "ok"; schema: typeof LEGACY_STATE_SCHEMA; seatOrder: readonly ["A", "B"]; message: "" }
  | { ok: true; code: "ok"; schema: typeof MULTI_FLEET_STATE_SCHEMA; seatOrder: readonly string[]; message: "" };

type OutcomeValidation = { ok: true } | { ok: false; message: string };
type Relation = "self" | "ally" | "enemy" | "spectator" | "neutral";
type ViewTeam = BattleTeam & { readonly sideId?: string; readonly projectileColor?: string };
type Palette = { readonly [Field in keyof typeof SELF_PALETTE]: string };

interface TeamRelations {
  readonly seatOrder: readonly string[];
  hasSeat(seat: string): boolean;
  sideOfSeat(seat: string): string | null;
  areAllies(left: string, right: string): boolean;
  areEnemies(left: string, right: string): boolean;
  alliedSeatsOf(seat: string): readonly string[];
  enemySeatsOf(seat: string): readonly string[];
}

export type BattleViewEntry = Palette & Readonly<{
  seat: string;
  sideId: string | null;
  team: ViewTeam;
  relation: Relation;
  isControlled: boolean;
  isAlly: boolean;
  isEnemy: boolean;
  isFriendly: boolean;
  labelTag: string;
}>;

export type BattleRadar = RadarSweep & {
  readonly contacts: readonly Readonly<{
    id: number;
    targetId: number;
    x: number;
    y: number;
    angle: number;
    kind: "afterimage" | "disturbance";
    characterId: string | null;
    clarity: number;
    uncertainty: number;
    distanceRatio: number;
    detectedAt: number;
    expiresAt: number;
    seed: number;
  }>[];
};

export interface BattleViewOptions {
  readonly state?: BattleState | null;
  readonly controlledSeat?: string | null;
  readonly inspectedSeat?: string | null;
  readonly spectating?: boolean;
  readonly radar?: BattleRadar | null;
  readonly visibleEnemyIds?: ReadonlySet<number> | readonly number[] | null;
}

export type BattleView = ReturnType<typeof createBattleView>;

type RenderFrame = BattleViewOptions & {
  readonly isBattleView?: false;
  readonly battleView?: BattleView | null;
  readonly ownTeam?: Pick<BattleTeam, "seat"> | null;
};

const LEGACY_SEAT_ORDER = Object.freeze(["A", "B"] as const);
const LEGACY_SIDE_MAP: Lookup = Object.freeze({ A: "side1", B: "side2" });
const LEGACY_VISION_COLORS: Lookup = Object.freeze({ A: "#79dcff26", B: "#ff95a026" });
const LEGACY_MINIMAP_COLORS: Lookup = Object.freeze({ A: "#79dcff", B: "#ff95a0" });
const LEGACY_STAGE_COLORS: Lookup = Object.freeze({ A: "#b6edff", B: "#ffc2ba" });
const LEGACY_WAVE_COLORS: Lookup = Object.freeze({ A: "#5ec8ff", B: "#ff6f9f" });

// 多舰队显示配色板：仅用于显示边界按“自己/盟友/敌方”或阵营重映射，不回写权威快照。
const SELF_PALETTE = Object.freeze({
  color: "#65d9ff",
  projectileColor: "#9be8ff",
  minimapColor: "#79dcff",
  stageColor: "#b6edff",
  waveColor: "#5ec8ff",
  visionCircleColor: "#79dcff26",
  portraitColor: "blue",
});

const ALLY_PALETTES = Object.freeze([
  Object.freeze({
    color: "#5ce1d6",
    projectileColor: "#9ef0e8",
    minimapColor: "#6beee3",
    stageColor: "#a8f7ef",
    waveColor: "#55ded2",
    visionCircleColor: "#5ce1d626",
    portraitColor: "blue",
  }),
  Object.freeze({
    color: "#7dd3fc",
    projectileColor: "#bae6fd",
    minimapColor: "#8edbff",
    stageColor: "#c5ecff",
    waveColor: "#71ccfa",
    visionCircleColor: "#7dd3fc26",
    portraitColor: "blue",
  }),
  Object.freeze({
    color: "#6ee7b7",
    projectileColor: "#a7f3d0",
    minimapColor: "#80f0c3",
    stageColor: "#bbf7dc",
    waveColor: "#5edfaa",
    visionCircleColor: "#6ee7b726",
    portraitColor: "blue",
  }),
]);

const SINGLE_ENEMY_SIDE_PALETTES = Object.freeze([
  Object.freeze({
    color: "#ff8692",
    projectileColor: "#ffc0bd",
    minimapColor: "#ff95a0",
    stageColor: "#ffc2ba",
    waveColor: "#ff6f9f",
    visionCircleColor: "#ff95a026",
    portraitColor: "red",
  }),
  Object.freeze({
    color: "#ff9f5a",
    projectileColor: "#ffc79c",
    minimapColor: "#ffac6f",
    stageColor: "#ffd2af",
    waveColor: "#ff8e47",
    visionCircleColor: "#ff9f5a26",
    portraitColor: "red",
  }),
  Object.freeze({
    color: "#f78fb3",
    projectileColor: "#fbc0d4",
    minimapColor: "#fa9ebf",
    stageColor: "#fccad9",
    waveColor: "#f37aa4",
    visionCircleColor: "#f78fb326",
    portraitColor: "red",
  }),
]);

const MULTI_SIDE_PALETTES = Object.freeze([
  SELF_PALETTE,
  SINGLE_ENEMY_SIDE_PALETTES[0],
  Object.freeze({
    color: "#ffd166",
    projectileColor: "#ffe5a3",
    minimapColor: "#ffd97d",
    stageColor: "#ffebb5",
    waveColor: "#f6c149",
    visionCircleColor: "#ffd16626",
    portraitColor: "red",
  }),
  Object.freeze({
    color: "#c49bff",
    projectileColor: "#dec7ff",
    minimapColor: "#cfaeff",
    stageColor: "#e3d1ff",
    waveColor: "#b585ff",
    visionCircleColor: "#c49bff26",
    portraitColor: "red",
  }),
  Object.freeze({
    color: "#7ce38b",
    projectileColor: "#b4f2bd",
    minimapColor: "#8eeaa0",
    stageColor: "#c4f7cb",
    waveColor: "#63d976",
    visionCircleColor: "#7ce38b26",
    portraitColor: "blue",
  }),
  SINGLE_ENEMY_SIDE_PALETTES[1],
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function teamBySeatStrict<State extends BattleState>(
  state: State | null | undefined, seat: unknown,
): State["teams"][keyof State["teams"]] | null;
export function teamBySeatStrict(state: unknown, seat: unknown): unknown;
export function teamBySeatStrict(input: unknown, seat: unknown): unknown {
  const state = input as UncheckedState;
  if (typeof seat !== "string" || seat.length === 0 || !isPlainObject(state?.teams)) {
    return null;
  }
  return Object.hasOwn(state.teams, seat) ? state.teams[seat] || null : null;
}

export function resolveStateSeatOrder(state: UncheckedState): readonly string[] {
  if (!isPlainObject(state?.teams)) {
    return Object.freeze([]);
  }
  if (Array.isArray(state.seatOrder) && state.seatOrder.length > 0) {
    const seats: string[] = [];
    const seen = new Set<string>();
    for (const seat of state.seatOrder) {
      if (typeof seat === "string" && !seen.has(seat) && Object.hasOwn(state.teams, seat)) {
        seen.add(seat);
        seats.push(seat);
      }
    }
    return Object.freeze(seats);
  }
  const keys = Object.keys(state.teams);
  if (keys.length === 2 && Object.hasOwn(state.teams, "A") && Object.hasOwn(state.teams, "B")) {
    return LEGACY_SEAT_ORDER;
  }
  return Object.freeze(keys);
}

function validateOutcome(
  outcome: unknown, seatOrder: readonly string[], teams: Readonly<Record<string, unknown>>,
): OutcomeValidation {
  if (outcome === null || outcome === undefined) {
    return { ok: true };
  }
  if (!isPlainObject(outcome)) {
    return { ok: false, message: "战斗状态包含非法的终局结果字段" };
  }
  if (outcome.type === SIDE_OUTCOME_TYPES.DRAW) {
    if (outcome.winnerSideId !== null || !Array.isArray(outcome.winnerSeats) || outcome.winnerSeats.length !== 0) {
      return { ok: false, message: "平局终局结果字段不合法" };
    }
    return { ok: true };
  }
  if (outcome.type === SIDE_OUTCOME_TYPES.WIN) {
    if (!isValidTopologyId(outcome.winnerSideId)) {
      return { ok: false, message: "获胜阵营标识不合法" };
    }
    const expectedSeats = seatOrder.filter((seat) => (teams[seat] as { sideId?: unknown })?.sideId === outcome.winnerSideId);
    if (expectedSeats.length === 0) {
      return { ok: false, message: `获胜阵营 ${outcome.winnerSideId} 不属于本局已注册阵营` };
    }
    if (
      !Array.isArray(outcome.winnerSeats)
      || outcome.winnerSeats.length !== expectedSeats.length
      || expectedSeats.some((seat, index) => (outcome.winnerSeats as readonly unknown[])[index] !== seat)
    ) {
      return { ok: false, message: `获胜席位集合必须与阵营 ${outcome.winnerSideId} 的全部参与席位一致` };
    }
    return { ok: true };
  }
  return { ok: false, message: `未知的终局结果类型：${String(outcome.type)}` };
}

/**
 * 校验解码后的战斗状态是否符合已协商的 schema 契约。
 * 未知 schema 或非法多舰队拓扑将被明确拒绝，禁止静默回退为双席残局。
 */
export function validateBattleStateSchema(
  state: unknown, { allowedSchemas = SUPPORTED_STATE_SCHEMAS }: ValidationOptions = {},
): BattleStateValidation {
  if (!isPlainObject(state) || !isPlainObject(state.teams)) {
    return {
      ok: false,
      code: "invalid_battle_state",
      schema: null,
      message: "战斗状态缺少有效舰队数据结构",
    };
  }

  const allowedSet = allowedSchemas instanceof Set
    ? allowedSchemas
    : new Set(Array.isArray(allowedSchemas) ? allowedSchemas : SUPPORTED_STATE_SCHEMAS);

  const hasExplicitSchema = state.schema !== undefined && state.schema !== null && state.schema !== "";
  const schema = hasExplicitSchema ? state.schema : LEGACY_STATE_SCHEMA;

  if (typeof schema !== "string" || !allowedSet.has(schema)) {
    return {
      ok: false,
      code: "unsupported_state_schema",
      schema: String(schema),
      message: `不支持的战斗状态协议版本：${String(schema)}`,
    };
  }

  if (schema === LEGACY_STATE_SCHEMA) {
    if (!isPlainObject(state.teams.A) || !isPlainObject(state.teams.B)) {
      return {
        ok: false,
        code: "invalid_battle_state",
        schema,
        message: "双席战斗状态缺少 A 或 B 舰队数据",
      };
    }
    const teamKeys = Object.keys(state.teams);
    if (teamKeys.length !== 2 || teamKeys.some((key) => key !== "A" && key !== "B")) {
      return {
        ok: false,
        code: "invalid_battle_state",
        schema,
        message: "双席战斗状态包含超出 A/B 的额外席位",
      };
    }
    if (
      (state.teams.A.seat !== undefined && state.teams.A.seat !== "A")
      || (state.teams.B.seat !== undefined && state.teams.B.seat !== "B")
    ) {
      return {
        ok: false,
        code: "invalid_battle_state",
        schema,
        message: "双席战斗状态舰队内 seat 字段与 A/B 键不一致",
      };
    }
    if (state.seatOrder !== undefined && state.seatOrder !== null) {
      if (
        !Array.isArray(state.seatOrder)
        || state.seatOrder.length !== 2
        || state.seatOrder[0] !== "A"
        || state.seatOrder[1] !== "B"
      ) {
        return {
          ok: false,
          code: "invalid_battle_state",
          schema,
          message: "双席战斗状态 seatOrder 必须与 A/B 席位完全一致",
        };
      }
    }
    return {
      ok: true,
      code: "ok",
      schema,
      seatOrder: LEGACY_SEAT_ORDER,
      message: "",
    };
  }

  if (schema === MULTI_FLEET_STATE_SCHEMA) {
    if (!Array.isArray(state.seatOrder) || state.seatOrder.length < 2) {
      return {
        ok: false,
        code: "invalid_battle_state",
        schema,
        message: "多舰队状态缺少有效的 seatOrder",
      };
    }
    const seatSet = new Set<string>();
    const fleets = [];
    for (const seat of state.seatOrder) {
      if (!isValidTopologyId(seat) || seatSet.has(seat)) {
        return {
          ok: false,
          code: "invalid_battle_state",
          schema,
          message: `多舰队状态包含非法或重复席位：${String(seat)}`,
        };
      }
      if (!Object.hasOwn(state.teams, seat) || !isPlainObject(state.teams[seat])) {
        return {
          ok: false,
          code: "invalid_battle_state",
          schema,
          message: `多舰队状态缺少席位 ${seat} 的舰队数据`,
        };
      }
      const team = state.teams[seat];
      if (team.seat !== undefined && team.seat !== seat) {
        return {
          ok: false,
          code: "invalid_battle_state",
          schema,
          message: `多舰队状态席位键 ${seat} 与舰队内 seat 字段不一致`,
        };
      }
      if (!isValidTopologyId(team.sideId)) {
        return {
          ok: false,
          code: "invalid_battle_state",
          schema,
          message: `席位 ${seat} 缺少有效的阵营标识 sideId`,
        };
      }
      seatSet.add(seat);
      fleets.push({ seat, sideId: team.sideId });
    }

    const teamKeys = Object.keys(state.teams);
    if (teamKeys.length !== seatSet.size || teamKeys.some((key) => !seatSet.has(key))) {
      return {
        ok: false,
        code: "invalid_battle_state",
        schema,
        message: "多舰队状态 teams 与 seatOrder 成员集合不一致",
      };
    }

    const outcomeCheck = validateOutcome(state.outcome, state.seatOrder, state.teams);
    if (!outcomeCheck.ok) {
      return {
        ok: false,
        code: "invalid_battle_state",
        schema,
        message: outcomeCheck.message,
      };
    }

    try {
      createTeamRelations({ fleets, seatOrder: state.seatOrder });
    } catch (error) {
      return {
        ok: false,
        code: "invalid_battle_state",
        schema,
        message: error instanceof Error ? error.message : "多舰队拓扑关系校验失败",
      };
    }

    return {
      ok: true,
      code: "ok",
      schema,
      seatOrder: Object.freeze([...state.seatOrder]),
      message: "",
    };
  }

  return {
    ok: false,
    code: "unsupported_state_schema",
    schema,
    message: `不支持的战斗状态协议版本：${schema}`,
  };
}

export function isTeamEliminated(
  team: { readonly ships: Partial<Record<ShipKey, Pick<BattleShip, "alive">>> } | null | undefined,
): boolean {
  if (!team?.ships) return true;
  return !(["main", "sub1", "sub2"] as const).some((key) => Boolean(team.ships[key]?.alive));
}

function resolvePaletteForTeam({
  isLegacy,
  seat,
  sideId,
  team,
  relation,
  spectating,
  alliedIndex,
  enemyIndex,
  enemySideOrder,
  allSideOrder,
  sideMemberIndex,
}: {
  isLegacy: boolean;
  seat: string;
  sideId: string | null;
  team: ViewTeam;
  relation: Relation;
  spectating: boolean;
  alliedIndex: number;
  enemyIndex: number;
  enemySideOrder: readonly (string | null)[];
  allSideOrder: readonly (string | null)[];
  sideMemberIndex: number;
}): Palette {
  if (isLegacy) {
    const fallbackColor = seat === "B" ? "#ff8692" : "#65d9ff";
    const fallbackProjectile = seat === "B" ? "#ffc0bd" : "#9be8ff";
    return {
      color: team?.color || fallbackColor,
      projectileColor: team?.projectileColor || fallbackProjectile,
      minimapColor: LEGACY_MINIMAP_COLORS[seat] || team?.color || fallbackColor,
      stageColor: LEGACY_STAGE_COLORS[seat] || team?.color || fallbackColor,
      waveColor: LEGACY_WAVE_COLORS[seat] || team?.color || fallbackColor,
      visionCircleColor: LEGACY_VISION_COLORS[seat] || "#79dcff26",
      portraitColor: seat === "B" ? "red" : "blue",
    };
  }

  if (!spectating && relation === "self") {
    return SELF_PALETTE;
  }
  if (!spectating && relation === "ally") {
    return ALLY_PALETTES[alliedIndex % ALLY_PALETTES.length];
  }
  if (!spectating && relation === "enemy") {
    if (enemySideOrder.length <= 1) {
      return SINGLE_ENEMY_SIDE_PALETTES[enemyIndex % SINGLE_ENEMY_SIDE_PALETTES.length];
    }
    const sideIdx = Math.max(0, enemySideOrder.indexOf(sideId));
    // 避开索引 0（留给己方青蓝），为多个敌对阵营分配高对比区分色。
    return MULTI_SIDE_PALETTES[(sideIdx + 1) % MULTI_SIDE_PALETTES.length];
  }

  // 观战视角或无受控席位视角：两阵营采用蓝/红系区分同阵营成员，多阵营混战各用高对比主色。
  if (allSideOrder.length <= 2) {
    const sideIdx = Math.max(0, allSideOrder.indexOf(sideId));
    if (sideIdx === 0) {
      const blueSet = [SELF_PALETTE, ...ALLY_PALETTES];
      return blueSet[sideMemberIndex % blueSet.length];
    }
    return SINGLE_ENEMY_SIDE_PALETTES[sideMemberIndex % SINGLE_ENEMY_SIDE_PALETTES.length];
  }
  const sideIdx = Math.max(0, allSideOrder.indexOf(sideId));
  return MULTI_SIDE_PALETTES[sideIdx % MULTI_SIDE_PALETTES.length];
}

function buildRelationsFromState(
  state: { readonly teams: Readonly<Record<string, ViewTeam>> }, seatOrder: readonly string[],
): TeamRelations | null {
  const fleets = [];
  for (const seat of seatOrder) {
    const team = state.teams[seat];
    const sideId = isValidTopologyId(team?.sideId)
      ? team.sideId
      : (LEGACY_SIDE_MAP[seat] || `side_${seat}`);
    fleets.push({ seat, sideId });
  }
  if (fleets.length === 0) {
    return null;
  }
  return createTeamRelations({ fleets, seatOrder });
}

/**
 * 构造统一的只读显示上下文 BattleView。
 * 不回写权威状态，不把缺失的 controlledSeat 静默回退为 "A"。
 */
export function createBattleView({
  state,
  controlledSeat = null,
  inspectedSeat = null,
  spectating = false,
  radar = null,
  visibleEnemyIds = null,
}: BattleViewOptions = {}) {
  const seatOrder = resolveStateSeatOrder(state);
  const schema = state?.schema === MULTI_FLEET_STATE_SCHEMA ? MULTI_FLEET_STATE_SCHEMA : LEGACY_STATE_SCHEMA;
  const isLegacy = schema === LEGACY_STATE_SCHEMA
    && seatOrder.length === 2
    && seatOrder[0] === "A"
    && seatOrder[1] === "B";

  const relations = state?.teams ? buildRelationsFromState(state, seatOrder) : null;
  const normalizedSpectating = Boolean(spectating);
  const resolvedControlledSeat = !normalizedSpectating
    && typeof controlledSeat === "string"
    && relations?.hasSeat(controlledSeat)
    ? controlledSeat
    : null;
  const controlledSideId = resolvedControlledSeat && relations
    ? relations.sideOfSeat(resolvedControlledSeat)
    : null;

  const resolvedInspectedSeat = typeof inspectedSeat === "string" && relations?.hasSeat(inspectedSeat)
    ? inspectedSeat
    : resolvedControlledSeat;

  const alliedSeats = resolvedControlledSeat && relations
    ? relations.alliedSeatsOf(resolvedControlledSeat)
    : Object.freeze([]);
  const hostileSeats = resolvedControlledSeat && relations
    ? relations.enemySeatsOf(resolvedControlledSeat)
    : Object.freeze([]);
  const alliedSeatSet = new Set<string | null | undefined>(alliedSeats);
  const hostileSeatSet = new Set(hostileSeats);

  const allSideOrder: string[] = [];
  const sideMemberCounts = new Map<string | null, number>();
  const enemySideOrder: string[] = [];
  for (const seat of seatOrder) {
    const sideId = relations ? relations.sideOfSeat(seat) : null;
    if (sideId && !allSideOrder.includes(sideId)) {
      allSideOrder.push(sideId);
    }
    if (hostileSeatSet.has(seat) && sideId && !enemySideOrder.includes(sideId)) {
      enemySideOrder.push(sideId);
    }
  }

  let alliedCounter = 0;
  let enemyCounter = 0;
  const teams: BattleViewEntry[] = [];
  const teamEntryBySeat = new Map<string, BattleViewEntry>();
  const colorBySeat = new Map<string, string>();
  const projectileColorBySeat = new Map<string, string>();

  for (const seat of seatOrder) {
    const team = teamBySeatStrict(state, seat);
    if (!team) continue;
    const sideId = relations ? relations.sideOfSeat(seat) : null;
    const sideMemberIndex = sideMemberCounts.get(sideId) || 0;
    sideMemberCounts.set(sideId, sideMemberIndex + 1);

    let relation: Relation = "neutral";
    if (normalizedSpectating) {
      relation = "spectator";
    } else if (seat === resolvedControlledSeat) {
      relation = "self";
    } else if (alliedSeatSet.has(seat)) {
      relation = "ally";
    } else if (hostileSeatSet.has(seat)) {
      relation = "enemy";
    }

    const alliedIndex = relation === "ally" ? alliedCounter++ : 0;
    const enemyIndex = relation === "enemy" ? enemyCounter++ : 0;

    const palette = resolvePaletteForTeam({
      isLegacy,
      seat,
      sideId,
      team,
      relation,
      spectating: normalizedSpectating,
      alliedIndex,
      enemyIndex,
      enemySideOrder,
      allSideOrder,
      sideMemberIndex,
    });

    const entry = Object.freeze({
      seat,
      sideId,
      team,
      relation,
      isControlled: seat === resolvedControlledSeat,
      isAlly: relation === "ally",
      isEnemy: relation === "enemy",
      isFriendly: relation === "self" || relation === "ally",
      color: palette.color,
      projectileColor: palette.projectileColor,
      minimapColor: palette.minimapColor,
      stageColor: palette.stageColor,
      waveColor: palette.waveColor,
      visionCircleColor: palette.visionCircleColor,
      portraitColor: palette.portraitColor,
      labelTag: isLegacy ? "" : seat,
    });

    teams.push(entry);
    teamEntryBySeat.set(seat, entry);
    colorBySeat.set(seat, entry.color);
    projectileColorBySeat.set(seat, entry.projectileColor);
  }

  const frozenTeams = Object.freeze(teams);
  const orderedTeams = Object.freeze(teams.map((entry) => entry.team));
  const controlledTeam = resolvedControlledSeat ? (teamEntryBySeat.get(resolvedControlledSeat)?.team || null) : null;
  const inspectedTeam = resolvedInspectedSeat ? (teamEntryBySeat.get(resolvedInspectedSeat)?.team || null) : null;
  const alliedTeams = Object.freeze(teams.filter((entry) => entry.isAlly).map((entry) => entry.team));
  const hostileTeams = Object.freeze(teams.filter((entry) => entry.isEnemy).map((entry) => entry.team));

  // 可见敌单位集合严格来自接收者权限；观战由 revealAll 控制，不伪造可见集。
  let resolvedVisibleEnemyIds: ReadonlySet<number>;
  if (normalizedSpectating) {
    resolvedVisibleEnemyIds = new Set();
  } else if (visibleEnemyIds instanceof Set) {
    resolvedVisibleEnemyIds = new Set(visibleEnemyIds);
  } else if (Array.isArray(visibleEnemyIds)) {
    resolvedVisibleEnemyIds = new Set(visibleEnemyIds);
  } else if (controlledTeam && Array.isArray(controlledTeam.visibleEnemyIds)) {
    resolvedVisibleEnemyIds = new Set(controlledTeam.visibleEnemyIds);
  } else {
    resolvedVisibleEnemyIds = new Set();
  }

  // 私有雷达仅属于当前受控席位，观众和无控制席位不得消费任何私有雷达。
  const resolvedRadar = !normalizedSpectating && resolvedControlledSeat ? (radar || null) : null;
  const revealAll = normalizedSpectating || state?.phase === "finished";

  function teamEntry(seat: unknown): BattleViewEntry | null {
    return typeof seat === "string" ? (teamEntryBySeat.get(seat) || null) : null;
  }

  function isEnemyVisible(entityId: number): boolean {
    if (revealAll) return true;
    return resolvedVisibleEnemyIds.has(entityId);
  }

  function isTeamVisibleWithoutFog(seat: string | null | undefined): boolean {
    if (revealAll) return true;
    if (!resolvedControlledSeat) return false;
    return seat === resolvedControlledSeat || alliedSeatSet.has(seat);
  }

  function isShipVisible(
    team: Pick<BattleTeam, "seat"> | null | undefined, ship: Pick<BattleShip, "id" | "alive"> | null | undefined,
  ): boolean {
    if (!ship?.alive) return false;
    const seat = team?.seat;
    if (isTeamVisibleWithoutFog(seat)) return true;
    return resolvedVisibleEnemyIds.has(ship.id);
  }

  return Object.freeze({
    isBattleView: true,
    schema,
    isLegacy,
    state: state || null,
    seatOrder,
    controlledSeat: resolvedControlledSeat,
    controlledSideId,
    inspectedSeat: resolvedInspectedSeat,
    spectating: normalizedSpectating,
    revealAll,
    relations,
    alliedSeats,
    hostileSeats,
    teams: frozenTeams,
    orderedTeams,
    controlledTeam,
    inspectedTeam,
    alliedTeams,
    hostileTeams,
    visibleEnemyIds: resolvedVisibleEnemyIds,
    radar: resolvedRadar,
    teamEntry,
    teamBySeat: (seat: string | null) => teamEntry(seat)?.team || null,
    relationOfSeat: (seat: string): Relation => teamEntry(seat)?.relation || "neutral",
    displayColorForSeat: (seat: string) => teamEntry(seat)?.color || "#65d9ff",
    projectileColorForSeat: (seat: string) => projectileColorBySeat.get(seat) || null,
    projectileColorBySeat: projectileColorBySeat as ReadonlyMap<string, string>,
    isEnemyVisible,
    isTeamVisibleWithoutFog,
    isShipVisible,
  });
}

/**
 * 在共享渲染入口把旧版 frame 参数统一归一化为 BattleView。
 * 旧调用方（单人夹具、专项绘制测试）无需在每个子渲染器里各自维护 A/B 特判。
 */
export function ensureBattleView(frame: RenderFrame | BattleView | { readonly battleView: BattleView } | null | undefined): BattleView;
export function ensureBattleView(frame: RenderFrame | BattleView | null | undefined): BattleView {
  if (!frame) {
    return createBattleView({ state: null });
  }
  if (frame.isBattleView) {
    return frame;
  }
  if (frame.battleView?.isBattleView) {
    return frame.battleView;
  }
  const spectating = Boolean(frame.spectating);
  const controlledSeat = spectating
    ? null
    : (frame.controlledSeat !== undefined
      ? frame.controlledSeat
      : (frame.ownTeam?.seat || null));
  return createBattleView({
    state: frame.state || null,
    controlledSeat,
    inspectedSeat: frame.inspectedSeat ?? null,
    spectating,
    radar: frame.radar ?? null,
    visibleEnemyIds: frame.visibleEnemyIds ?? null,
  });
}
