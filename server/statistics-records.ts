import { GAME_VERSION } from "../shared/game-version.js";
import { RULESET_VERSION } from "../shared/protocol/ruleset-version.js";
import { MULTI_FLEET_STATE_SCHEMA } from "../shared/game/rules/side-outcome.js";
import { NETWORK_BUILD } from "./config.js";
import { anonymizeStatisticsPlayerId } from "./statistics-store.js";
import type { Room, Loadout } from "./room.js";
import type { Player } from "./room-registry.js";
import type { BattleOutcome } from "../shared/protocol/battle-state.types.js";

export type ParticipantSource = Partial<Pick<Player, "name" | "id" | "statisticsProfile">> & { isBot?: boolean };
type Sources = Record<string, ParticipantSource | null>;
type Summary = {
  schema?: string;
  battleMode: string;
  formatId?: string;
  seatOrder?: string[];
  durationSeconds: number;
  tick: number;
  winnerSeat?: string | null;
  outcome?: BattleOutcome | null;
  teams: Record<string, { loadout: Loadout; sideId?: string }>;
  telemetry?: { teams?: Record<string, unknown> };
};
type MultiOptions = {
  id?: string; summary?: Summary; playersBySeat?: Record<string, (ParticipantSource & { player?: ParticipantSource }) | null>;
  hashSalt?: string;
  now?: number;
  gameVersion?: string;
  buildId?: string;
  rulesetVersion?: string;
  networkBuild?: string;
  startedAt?: number;
  difficulty?: string;
  source?: string;
  verified?: boolean;
  environment?: object;
};
type MatchOptions = {
  room: Room;
  getPlayerById: (id: string) => ParticipantSource | null;
  fallbackParticipantsBySeat?: Sources | null;
  hashSalt?: string;
  now?: number;
};
type SoloReport = {
  eventId?: unknown;
  gameVersion?: unknown;
  buildId?: unknown;
  rulesetVersion?: unknown;
  difficulty?: unknown;
  startedAt?: unknown;
  environment?: unknown;
  summary?: Partial<Summary>;
  profile?: Record<string, unknown>;
};

const SUPPORTED_MULTI_FLEET_MODES = new Set(["team_elimination", "ffa_elimination"]);

function playerProfile(player: ParticipantSource | null | undefined, hashSalt = "") {
  const profile: Partial<NonNullable<Player["statisticsProfile"]>> = player?.statisticsProfile || {};
  return {
    idHash: anonymizeStatisticsPlayerId(profile.clientId || player?.id, hashSalt),
    nickname: profile.nickname || player?.name || "",
    faction: profile.faction || "",
    locale: profile.locale || "",
  };
}

function simulationParticipant(
  simulationSummary: Summary, seat: string, player: ParticipantSource | null, loadout: Loadout, isBot: boolean, hashSalt: string,
) {
  return {
    seat,
    isBot,
    player: isBot ? {} : playerProfile(player, hashSalt),
    loadout,
    finalState: simulationSummary.teams?.[seat],
  };
}

/**
 * 从多舰队结算读模型构造 schemaVersion=3 的统计记录，不持有权威对局对象。
 */
export function buildMultiFleetStatisticsRecord({
  id,
  summary,
  playersBySeat = {},
  hashSalt = "",
  now = Date.now(),
  gameVersion = GAME_VERSION,
  buildId = process.env.GAME_BUILD_ID || "local",
  rulesetVersion = RULESET_VERSION,
  networkBuild = NETWORK_BUILD,
  startedAt,
  difficulty = "",
  source = "server",
  verified = true,
  environment = {},
}: MultiOptions = {}) {
  if (!summary || typeof summary !== "object") return null;
  if (summary.schema !== MULTI_FLEET_STATE_SCHEMA) return null;
  if (!SUPPORTED_MULTI_FLEET_MODES.has(summary.battleMode)) return null;
  if (!Array.isArray(summary.seatOrder) || summary.seatOrder.length === 0) return null;
  if (!summary.outcome || typeof summary.outcome !== "object") return null;

  const durationSeconds = Math.max(0, Number(summary.durationSeconds) || 0);
  const participants = summary.seatOrder.map((seat) => {
    const teamSummary = summary.teams?.[seat];
    const playerEntry = Object.hasOwn(playersBySeat, seat) ? playersBySeat[seat] : null;
    const isBot = Boolean(playerEntry?.isBot);
    const player = playerEntry && Object.hasOwn(playerEntry, "player") ? playerEntry.player : playerEntry;
    return {
      seat,
      sideId: teamSummary?.sideId,
      isBot,
      player: isBot ? {} : playerProfile(player, hashSalt),
      loadout: teamSummary?.loadout,
      contribution: summary.telemetry?.teams?.[seat],
      finalState: teamSummary,
    };
  });

  return {
    schemaVersion: 3 as const,
    id: String(id || "").trim(),
    mode: "multi_fleet",
    formatId: summary.formatId,
    battleMode: summary.battleMode,
    source,
    verified: Boolean(verified),
    gameVersion,
    buildId,
    rulesetVersion,
    networkBuild,
    campaign: summary.formatId,
    difficulty: String(difficulty || "").slice(0, 24),
    startedAt: Number.isFinite(Number(startedAt)) ? Number(startedAt) : now - durationSeconds * 1000,
    finishedAt: now,
    durationSeconds,
    tick: summary.tick,
    outcome: {
      type: summary.outcome.type,
      winnerSideId: summary.outcome.winnerSideId,
      winnerSeats: Array.isArray(summary.outcome.winnerSeats) ? [...summary.outcome.winnerSeats] : [],
      ...(summary.outcome.reason ? { reason: summary.outcome.reason } : {}),
    },
    telemetry: summary.telemetry,
    environment,
    participants,
  };
}

export function buildServerMatchStatisticsRecord({
  room,
  getPlayerById,
  fallbackParticipantsBySeat = null,
  hashSalt = "",
  now = Date.now(),
}: MatchOptions) {
  if (!room?.match) return null;
  const summary = room.match.statisticsSummary() as Summary;
  if (summary?.schema === MULTI_FLEET_STATE_SCHEMA) {
    if (!SUPPORTED_MULTI_FLEET_MODES.has(summary.battleMode)) return null;
    const aiSeatSet = new Set(Array.isArray(room.match?.aiSeats) ? room.match.aiSeats : []);
    const playersBySeat: Sources = {};
    for (const seat of summary.seatOrder || []) {
      const fallback = fallbackParticipantsBySeat && Object.hasOwn(fallbackParticipantsBySeat, seat)
        ? fallbackParticipantsBySeat[seat]
        : null;
      const isBot = aiSeatSet.has(seat) || Boolean(room.isBotSeat?.(seat)) || Boolean(fallback?.isBot);
      if (isBot) {
        playersBySeat[seat] = { isBot: true };
        continue;
      }
      const playerId = room.seats && Object.hasOwn(room.seats, seat) ? room.seats[seat] : null;
      const online = playerId && typeof getPlayerById === "function" ? getPlayerById(playerId) : null;
      playersBySeat[seat] = online || fallback || null;
    }
    const hasBots = Object.values(playersBySeat).some((entry) => Boolean(entry?.isBot));
    return buildMultiFleetStatisticsRecord({
      id: `server:${room.id}:${room.startedAt || room.createdAt}`,
      summary,
      playersBySeat,
      hashSalt,
      now,
      startedAt: room.startedAt || room.createdAt,
      difficulty: hasBots ? (room.aiDifficulty || "master") : "",
      source: "server",
      verified: true,
    });
  }
  // 当前旧榜单只比较标准战斗规则；控制席位相同不代表规则口径相同。
  if (summary.battleMode && summary.battleMode !== "standard") return null;
  const aiSeatSet = new Set(
    Array.isArray(room.match?.aiSeats)
      ? room.match.aiSeats
      : (room.mode === "ai" ? ["B"] : []),
  );
  const resolveLegacySeat = (seat: string) => {
    const fallback = fallbackParticipantsBySeat && Object.hasOwn(fallbackParticipantsBySeat, seat)
      ? fallbackParticipantsBySeat[seat]
      : null;
    const isBot = aiSeatSet.has(seat) || Boolean(room.isBotSeat?.(seat)) || Boolean(fallback?.isBot);
    if (isBot) {
      return { isBot: true, player: null };
    }
    const playerId = room.seats && Object.hasOwn(room.seats, seat) ? room.seats[seat] : null;
    const online = playerId && typeof getPlayerById === "function" ? getPlayerById(playerId) : null;
    return { isBot: false, player: online || fallback || null };
  };
  const seatA = resolveLegacySeat("A");
  const seatB = resolveLegacySeat("B");
  const hasBots = seatA.isBot || seatB.isBot;
  const mode = hasBots ? "online_ai" : "multiplayer";
  return {
    id: `server:${room.id}:${room.startedAt || room.createdAt}`,
    mode,
    source: "server",
    verified: true,
    gameVersion: GAME_VERSION,
    buildId: process.env.GAME_BUILD_ID || "local",
    rulesetVersion: RULESET_VERSION,
    networkBuild: NETWORK_BUILD,
    campaign: hasBots ? "online_ai" : "pvp",
    difficulty: hasBots ? (room.aiDifficulty || "master") : "",
    startedAt: room.startedAt || room.createdAt,
    finishedAt: now,
    durationSeconds: summary.durationSeconds,
    tick: summary.tick,
    winnerSeat: summary.winnerSeat,
    telemetry: summary.telemetry,
    environment: {},
    participants: [
      simulationParticipant(summary, "A", seatA.player, summary.teams.A.loadout, seatA.isBot, hashSalt),
      simulationParticipant(summary, "B", seatB.player, summary.teams.B.loadout, seatB.isBot, hashSalt),
    ],
  };
}

export function buildSoloStatisticsRecord(payload: SoloReport, player: Player, { hashSalt = "", now = Date.now() } = {}) {
  const summary = payload?.summary && typeof payload.summary === "object" ? payload.summary : {};
  if (summary.schema === MULTI_FLEET_STATE_SCHEMA) return null;
  if (summary.battleMode && summary.battleMode !== "standard") return null;
  const profile = payload?.profile && typeof payload.profile === "object" ? payload.profile : {};
  const eventId = String(payload?.eventId || "").trim().slice(0, 80);
  return {
    id: eventId ? `solo:${eventId}` : "",
    mode: "solo" as const,
    source: "client_solo",
    verified: false as const,
    gameVersion: payload?.gameVersion,
    buildId: payload?.buildId,
    rulesetVersion: String(payload?.rulesetVersion || player?.rulesetVersion || "").slice(0, 80),
    networkBuild: NETWORK_BUILD,
    campaign: "standard",
    difficulty: String(payload?.difficulty || "normal").slice(0, 24),
    startedAt: Number(payload?.startedAt) || now - Math.max(0, Number(summary.durationSeconds) || 0) * 1000,
    finishedAt: now,
    durationSeconds: summary.durationSeconds,
    tick: summary.tick,
    winnerSeat: summary.winnerSeat,
    telemetry: summary.telemetry,
    environment: payload?.environment || {},
    participants: [
      {
        seat: "A",
        isBot: false,
        player: {
          clientId: profile.clientId || player?.statisticsProfile?.clientId || "",
          nickname: profile.nickname || player?.name || "",
          faction: profile.faction || "",
          locale: profile.locale || "",
        },
        loadout: summary.teams?.A?.loadout,
        finalState: summary.teams?.A,
      },
      {
        seat: "B",
        isBot: true,
        player: {},
        loadout: summary.teams?.B?.loadout,
        finalState: summary.teams?.B,
      },
    ],
  };
}
