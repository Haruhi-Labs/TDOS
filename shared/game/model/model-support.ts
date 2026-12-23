type AiTopology = { seatOrder: readonly string[]; fleets: readonly { seat: string; sideId: string }[] };
export type EntityOwner = { entityIds?: { value: number } | null };
import type { Rng } from "../foundation/rng.js";
import type { Zone } from "../foundation/math.js";
import type { Ship } from "./ship.js";
import type { Team, EnemyView, CombatUnit } from "./team.js";
import type { ProjectileProfile } from "./projectile.js";
import type { CHARACTER_ASSEMBLY } from "../characters/assembly/character-assembly.js";
import type { SkillMeta } from "../systems/skill-cycle.js";
import type { PurgePort } from "../systems/vision-wave-purge.js";
import type { PlainData } from "../../data/plain-data.js";

export type TrainingStats = Record<"hp" | "energy" | "speed" | "turnRate" | "accel" | "energyRegen" | "moveDrain" | "vision" | "range" | "damage" | "fireRate", number>;
export type FleetOwner = Team;
export type { EnemyView, CombatUnit };

export interface ModelWorld extends EntityOwner {
  readonly bunnyHaruhiActive?: boolean;
  readonly rng: Rng;
  readonly visionWavePurgePort: PurgePort;
  readonly teamA: Team | null;
  readonly teamB: Team | null;
  readonly zones: readonly Zone[];
  readonly seatOrder: readonly string[];
  readonly relations: ReturnType<typeof import("../rules/team-relations.js").createTeamRelations>;
  teamBySeat(seat: string): Team | null;
  hostilePairs(): readonly (readonly [Team, Team])[];
  discardProjectilesFrom(sourceId: number): void;
  spawnAnnouncementKey(x: number, y: number, key: string, args?: Record<string, PlainData>, color?: string, fallback?: string): void;
  readonly elapsed: number;
  readonly tick: number;
  readonly worldSize: number;
  readonly mapPadding: number;
  readonly rules: typeof CHARACTER_ASSEMBLY.rules;
  readonly shipEffects: typeof CHARACTER_ASSEMBLY.shipEffects;
  readonly projectShip: typeof CHARACTER_ASSEMBLY.projectShip;
  allTeams(): readonly Team[];
  enemyTeamsOf(seat: string): readonly Team[];
  hostileView(seat: string): EnemyView;
  clampX(x: number, padding?: number): number;
  clampY(y: number, padding?: number): number;
  zoneById(id: number): Zone;
  recordAttack(seat: string, kind: string, count?: number): void;
  recordAction(seat: string, action: string): void;
  recordShipLoss(seat: string): void;
  recordDamage(source: CombatUnit | null, target: CombatUnit, loss: number, kind: string | null): void;
  onShipDestroyed(ship: Ship, source: CombatUnit | null): void;
  queueHeroPower(ship: Ship, meta: SkillMeta): void;
  spawnProjectile(profile: ProjectileProfile): void;
  spawnBurst(x: number, y: number, color: string, radius: number): void;
  spawnFloatingText(x: number, y: number, text: string, color: string): void;
  spawnFloatingTextKey(x: number, y: number, text: string, args?: Record<string, PlainData>, color?: string, fallback?: string): void;
  spawnKoizumiBarrierImpact(impact: {
    x: number; y: number; teamSeat: string; sourceSeat: string | null;
    kind: "beam" | "projectile" | "break" | "ram"; ramKind?: string | null;
  }): void;
}

// 跨实体的数值、标识分配和纯辅助规则；不持有对局或实体引用。
import { CHARACTER_DEFS } from "../characters/catalog.js";
import { freezePlainData } from "../../data/plain-data.js";

export const TAU = Math.PI * 2;
export const BEAM_CHARGE_DURATION = 1.05;
export const BEAM_VISUAL_DURATION = 0.26;
export const BEAM_BASE_RANGE = 1460;
export const BEAM_HIT_RADIUS = 11;
export const BEAM_DAMAGE_RATIOS = Object.freeze({
  single: 0.28,
  double: 0.21,
  triple: 0.18,
});
// 护盾逐颗结算剩余次数，但受击动画无需跟着炮弹数量无限增长。
// 15 次/秒已经能连续表现密集火力，同时把单人绘制和多人状态同步控制在稳定上限。
export const KOIZUMI_BARRIER_PROJECTILE_IMPACT_INTERVAL = 1 / 15;
export { FUTURE_1096_FORMS, FUTURE_1096_BASE_FORM } from "../characters/future1096/flagship-form.js";
export const DEG_TO_RAD = Math.PI / 180;

export function beamDamageRatioForHitCount(hitCount: number) {
  if (hitCount >= 3) return BEAM_DAMAGE_RATIOS.triple;
  if (hitCount === 2) return BEAM_DAMAGE_RATIOS.double;
  return BEAM_DAMAGE_RATIOS.single;
}

export const FLAGSHIP_TURN_PENALTIES = {
  1: 1.14,
  2: 0.88,
  3: 0.68,
  4: 0.62,
};


// 尾击:炮弹从目标「尾部射界」方向命中时伤害放大。判定范围与尾部射界(0x 火力带)完全一致——
// 即来袭方向相对目标朝向的夹角 |θ| > 150°(正后 60° 锥)。
export const REAR_STRIKE_MIN_DEG = 150;
export const REAR_STRIKE_MULT = 1.2;
// 小目标闪避:对体型小于参考半径的目标(侦察机/僚机等)炮弹有概率打空——半径越小概率越高,
// 上限温和,避免过度压制(主舰等正常体型半径≥参考值,完全不受影响)。
export const SMALL_TARGET_REF_RADIUS = 8;
export const SMALL_TARGET_MAX_MISS = 0.3;
// 编队取舍:不分离(同队 ≥2 艘)时,受到的伤害有该比例改由同队其它船平摊(集体抗压);
// 分离/单飞(同队仅 1 艘)时开火频率 ×该倍率(火力更猛)。二者由「同队成员数」互斥切换。
export const FORMATION_DAMAGE_SHARE = 0.3;
export const SOLO_FIRE_RATE_BONUS = 1.2;
// 长门旗舰将本队释放的侦察机改造为战斗僚机。视野引用长门舰船基础值，
// 攻击射程与这份视野保持一致；射速引用长门舰炮基础值，伤害集中定义在这里。
export const YUKI_COMBAT_SCOUT_STATS = Object.freeze({
  vision: CHARACTER_DEFS.yuki.stats.vision,
  damage: 16,
  fireRate: CHARACTER_DEFS.yuki.stats.fireRate,
});
export const YUKI_COMBAT_SCOUT_LAUNCH_COUNT = 1;

export const TEAM_COLORS = {
  A: "#65d9ff",
  B: "#ff8692",
};

export const TEAM_PROJECTILE_COLORS = {
  A: "#9be8ff",
  B: "#ffc0bd",
};

export const TEAM_HUNT_COLORS = Object.freeze({
  A: "#8fe8ff",
  B: "#ff9eb8",
});

// 非 A/B 席位按 seatOrder 下标从该固定调色板派生展示色值，不从外部配置注入。
export const FLEET_PRESENTATION_PALETTE = freezePlainData([
  { color: TEAM_COLORS.A, projectileColor: TEAM_PROJECTILE_COLORS.A, huntColor: TEAM_HUNT_COLORS.A },
  { color: TEAM_COLORS.B, projectileColor: TEAM_PROJECTILE_COLORS.B, huntColor: TEAM_HUNT_COLORS.B },
  { color: "#7ce38b", projectileColor: "#b4f2bd", huntColor: "#9ef0a9" },
  { color: "#ffd166", projectileColor: "#ffe5a3", huntColor: "#ffdc85" },
  { color: "#c49bff", projectileColor: "#dec7ff", huntColor: "#d3b5ff" },
  { color: "#ff9f5a", projectileColor: "#ffc79c", huntColor: "#ffb57d" },
  { color: "#5ce1d6", projectileColor: "#9ef0e8", huntColor: "#82ebe1" },
  { color: "#f78fb3", projectileColor: "#fbc0d4", huntColor: "#faa7c4" },
]);

export const HARUHI_SUPPORT_ANNOUNCEMENT_KEYS = Object.freeze({
  alien: "找到了宇宙人！",
  time_traveler: "找到了未来人！",
  otherworlder: "找到了异世界人！",
  esper: "找到了超能力者！",
});

export function normalizeAiSeats(mode = "pvp", aiSeats?: unknown, registeredSeats?: Iterable<string>, options: { legacyNormalize?: boolean } = {}): string[] {
  if (registeredSeats !== undefined) {
    if (!registeredSeats || typeof registeredSeats[Symbol.iterator] !== "function" || typeof registeredSeats === "string") {
      throw new TypeError("已注册席位集合必须是可迭代对象");
    }
    const legacyNormalize = Boolean(options?.legacyNormalize);
    const orderedSeats = [];
    const registeredSet = new Set();
    for (const seat of registeredSeats) {
      if (typeof seat !== "string" || seat.length === 0) {
        throw new TypeError("已注册席位必须是非空字符串");
      }
      if (!registeredSet.has(seat)) {
        registeredSet.add(seat);
        orderedSeats.push(seat);
      }
    }

    const resolveCandidateSeat = (rawSeat: unknown) => {
      if (typeof rawSeat !== "string") {
        throw new Error(`非法 AI 席位：${String(rawSeat)} 不在已注册席位集合中`);
      }
      const seat = legacyNormalize ? rawSeat.trim().toUpperCase() : rawSeat;
      if (!registeredSet.has(seat)) {
        throw new Error(`非法 AI 席位：${rawSeat} 不在已注册席位集合中`);
      }
      return seat;
    };

    if (aiSeats === undefined) {
      if (mode === "ai") {
        if (orderedSeats.length === 2 && orderedSeats[0] === "A" && orderedSeats[1] === "B") {
          return ["B"];
        }
        throw new Error("显式席位拓扑在 ai 模式下必须明确指定 aiSeats");
      }
      return [];
    }
    if (aiSeats === "all") {
      return [...orderedSeats];
    }
    if (aiSeats === null) {
      return [];
    }

    let candidates;
    if (Array.isArray(aiSeats)) {
      candidates = aiSeats;
    } else if (typeof aiSeats === "object") {
      candidates = [];
      for (const [rawSeat, enabled] of Object.entries(aiSeats)) {
        const seat = resolveCandidateSeat(rawSeat);
        if (Boolean(enabled)) {
          candidates.push(seat);
        }
      }
    } else {
      candidates = [aiSeats];
    }

    const result = [];
    const seen = new Set();
    for (const rawSeat of candidates) {
      const seat = resolveCandidateSeat(rawSeat);
      if (!seen.has(seat)) {
        seen.add(seat);
        result.push(seat);
      }
    }
    return result;
  }

  let source = aiSeats;
  if (source === undefined) {
    source = mode === "ai" ? ["B"] : [];
  }

  if (source === "all") {
    source = ["A", "B"];
  } else if (!Array.isArray(source)) {
    if (source && typeof source === "object") {
      source = Object.entries(source)
        .filter(([, enabled]) => Boolean(enabled))
        .map(([seat]) => seat);
    } else if (source == null) {
      source = [];
    } else {
      source = [source];
    }
  }

  return Array.from(
    new Set(
      (source as unknown[])
        .map((seat) => String(seat || "").trim().toUpperCase())
        .filter((seat) => seat === "A" || seat === "B"),
    ),
  );
}

// 内置 AI 策略支持合法对局拓扑：精确 A/B 双舰队对立拓扑、对称双阵营（2v2/3v3）及 3～6 支独立阵营混战（FFA）。
export function isSupportedAiTopology(topology: AiTopology) {
  if (!topology || typeof topology !== "object" || Array.isArray(topology)) return false;
  const seatOrder = topology.seatOrder;
  const fleets = topology.fleets;
  if (!Array.isArray(seatOrder) || !Array.isArray(fleets)) return false;
  if (seatOrder.length !== fleets.length || fleets.length < 2 || fleets.length > 6) return false;

  const seenSeats = new Set();
  const sideCounts = new Map();
  for (let index = 0; index < fleets.length; index += 1) {
    const fleet = fleets[index];
    if (!fleet || typeof fleet !== "object" || Array.isArray(fleet)) return false;
    const { seat, sideId } = fleet;
    if (typeof seat !== "string" || seat.length === 0 || seatOrder[index] !== seat) return false;
    if (seenSeats.has(seat)) return false;
    if (typeof sideId !== "string" || sideId.length === 0) return false;
    seenSeats.add(seat);
    sideCounts.set(sideId, (sideCounts.get(sideId) || 0) + 1);
  }

  if (fleets.length === 2) {
    return seatOrder[0] === "A" && seatOrder[1] === "B" && sideCounts.size === 2;
  }
  if (sideCounts.size === fleets.length) {
    return fleets.length >= 3 && fleets.length <= 6;
  }
  if (sideCounts.size === 2) {
    const [firstCount, secondCount] = [...sideCounts.values()];
    return firstCount === secondCount && (firstCount === 2 || firstCount === 3);
  }
  return false;
}

export function assertSupportedAiSeatsForTopology(topology: AiTopology, aiSeats: readonly string[] = []) {
  if (!topology || !Array.isArray(topology.seatOrder) || topology.seatOrder.length === 0) {
    throw new TypeError("校验 AI 支持范围时必须提供有效的开局拓扑");
  }
  if (!Array.isArray(aiSeats)) {
    throw new TypeError("aiSeats 必须是席位数组");
  }
  const registeredSet = new Set(topology.seatOrder);
  for (const seat of aiSeats) {
    if (typeof seat !== "string" || !registeredSet.has(seat)) {
      throw new Error(`非法 AI 席位：${String(seat)} 不在已注册席位集合中`);
    }
  }
  if (aiSeats.length === 0) {
    return;
  }
  if (!isSupportedAiTopology(topology)) {
    throw new Error(`非法或不支持的 AI 拓扑配置（请求席位：${aiSeats.join(", ")}）`);
  }
}

let globalEntityId = 1;
// 带种子的对局使用自己的计数器，初值与递增方式和全局计数器相同；其余对局沿用全局计数器。
export function nextEntityId(match?: EntityOwner | null) {
  const local = match?.entityIds;
  if (local) {
    local.value += 1;
    return local.value;
  }
  globalEntityId += 1;
  return globalEntityId;
}

export function __resetEntityIds(state = 1) {
  globalEntityId = state;
}
