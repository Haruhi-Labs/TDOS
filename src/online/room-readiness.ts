import {
  DEFAULT_AI_DIFFICULTY,
  isValidAiDifficulty,
} from "../../shared/game/ai/params/difficulty.js";
import {
  getRoomFormat,
  isSupportedRoomFormat,
  ROOM_FORMAT_IDS,
  seatsForSide,
} from "../../shared/protocol/room-formats.js";
import { roomFormatLabel, t } from "../i18n.js";
import type { RoomFormatId } from "../../shared/protocol/room-formats.js";
import type { Loadout } from "../profile.js";
import type { BattleOutcome } from "../../shared/protocol/battle-state.types.js";

export type RoomPlayer = Readonly<{
  seat: string;
  name: string;
  sideId?: string | null;
  playerId: string | null;
  loadout: Loadout | null;
  isBot: boolean;
  ready?: boolean;
  connected?: boolean;
}>;
type RoomInfo = Readonly<{
  roomId: string;
  kind?: "standard" | "tournament";
  mode: "pvp" | "ai";
  formatId?: RoomFormatId;
  status: "waiting" | "countdown" | "running" | "finished";
  hostName: string;
  visibility: "private" | "public";
  sides?: readonly string[];
  spectatorCount: number;
  minPlayers?: number;
}>;
export type LobbyRoom = RoomInfo & Readonly<{
  count: number;
  capacity: number;
  combatants: readonly (Pick<RoomPlayer, "seat" | "sideId" | "name" | "isBot"> & { occupied: boolean })[];
}>;
export type OnlineRoom = RoomInfo & Readonly<{
  stateSchema?: string;
  ownerId?: string | null;
  code?: string | null;
  aiDifficulty?: string;
  players: readonly RoomPlayer[];
  outcome?: BattleOutcome | null;
  closesAt?: number | null;
  winnerSeat?: string | null;
  endReason?: string;
}>;
export type RoomActions = {
  onSetSide?: (sideId: string) => void;
  onSetSeatBot?: (seat: string, enabled: boolean) => void;
  onFillBots?: () => void;
  onSetBotDifficulty?: (difficulty: string) => void;
};
type Capabilities = {
  room?: OnlineRoom | null;
  isOwner?: boolean;
  isHost?: boolean;
  roomFeatures?: readonly string[];
  compatible?: boolean;
};

// 房间格式能力协商、阵营席位摘要与权威开局条件判定（纯读模型，不修改任何房间状态）。

export const CLIENT_ROOM_FORMATS = Object.freeze([...ROOM_FORMAT_IDS]);
export const BOT_FILL_FEATURE = "bot_fill_v1";
export const BOT_DIFFICULTY_FEATURE = "bot_difficulty_v1";

export const AI_DIFFICULTY_OPTIONS = Object.freeze([
  Object.freeze({ key: "easy", label: "简单", sub: "AI 舰队数值 ×0.8 · 反应迟钝" }),
  Object.freeze({ key: "normal", label: "普通", sub: "AI 舰队数值 ×1.0 · 标准反应" }),
  Object.freeze({ key: "hard", label: "困难", sub: "AI 舰队数值 ×1.2 · 反应敏捷" }),
  Object.freeze({ key: "master", label: "极限", sub: "AI 舰队数值 ×1.0 · 强化学习版AI" }),
]);

export function resolveAiDifficultyKey(level: unknown) {
  return isValidAiDifficulty(level) ? level as string : DEFAULT_AI_DIFFICULTY;
}

export function aiDifficultyMeta(level: unknown) {
  const key = resolveAiDifficultyKey(level);
  const option = AI_DIFFICULTY_OPTIONS.find((item) => item.key === key)
    || AI_DIFFICULTY_OPTIONS.find((item) => item.key === DEFAULT_AI_DIFFICULTY)!;
  return Object.freeze({
    key: option.key,
    label: t(option.label),
    sub: t(option.sub),
  });
}

function isSeatEntryOccupied(entry?: RoomPlayer): entry is RoomPlayer {
  return Boolean(entry && (entry.playerId || entry.isBot));
}

function isSeatEntryReady(entry?: RoomPlayer) {
  return Boolean(entry && (entry.isBot || entry.ready));
}

export function resolveNegotiatedRoomFormats(serverFormats: unknown, clientFormats: readonly RoomFormatId[] = CLIENT_ROOM_FORMATS) {
  const clientSet = new Set(
    Array.isArray(clientFormats)
      ? clientFormats.filter((id) => isSupportedRoomFormat(id))
      : CLIENT_ROOM_FORMATS,
  );
  const serverList = Array.isArray(serverFormats)
    ? serverFormats
    : ["duel"];
  const serverSet = new Set(serverList.filter((id) => isSupportedRoomFormat(id)));
  return Object.freeze(ROOM_FORMAT_IDS.filter((id) => clientSet.has(id) && serverSet.has(id)));
}

export function isRoomFormatAvailable(formatId: unknown, negotiatedFormats: readonly RoomFormatId[] = CLIENT_ROOM_FORMATS) {
  const normalized = formatId || "duel";
  if (!isSupportedRoomFormat(normalized)) return false;
  return Array.isArray(negotiatedFormats) ? negotiatedFormats.includes(normalized) : false;
}

export function roomFormatDescription(formatId: string) {
  if (formatId === "2v2") return t("4人 · 每阵营2席 · 全员就绪后由房主开始");
  if (formatId === "3v3") return t("6人 · 每阵营3席 · 全员就绪后由房主开始");
  if (formatId === "ffa") return t("3–6人 · 各自为战 · 全员就绪后由房主开始");
  return t("2人 · 对手加入即倒计时开战");
}

export function formatRoomTitle(room: RoomInfo | null) {
  const formatId = room?.formatId || "duel";
  if (formatId === "duel") {
    const prefix = room?.kind === "tournament"
      ? t("比赛房间")
      : room?.mode === "ai"
        ? t("AI房")
        : t("玩家对战房");
    return `${prefix} · ${room?.roomId || ""}`;
  }
  const base = roomFormatLabel(formatId);
  const kindTag = room?.kind === "tournament" ? ` · ${t("比赛房间")}` : "";
  return `${base}${kindTag} · ${room?.roomId || ""}`;
}

export function canSpectateRoom(room: RoomInfo | null) {
  if (!room) return false;
  const formatId = room.formatId || "duel";
  const isMultiFleet = formatId !== "duel";
  if (room.status === "running") return true;
  if ((room.kind === "tournament" || isMultiFleet) && ["waiting", "countdown"].includes(room.status)) {
    return true;
  }
  return false;
}

export function evaluateRoomStartState(room?: OnlineRoom | null) {
  const formatId = room?.formatId || "duel";
  const format = getRoomFormat(formatId);
  if (!room || !format) {
    return Object.freeze({
      formatId,
      format: null,
      isMultiFleet: false,
      isTournament: Boolean(room?.kind === "tournament"),
      occupiedCount: 0,
      humanCount: 0,
      botCount: 0,
      readyCount: 0,
      capacity: 0,
      minPlayers: 0,
      maxPlayers: 0,
      sides: Object.freeze([]),
      sidesBalanced: false,
      allReady: false,
      canStart: false,
      reasonCode: "unsupported_room_format",
      statusText: t("不支持的房间玩法格式"),
    });
  }

  const isMultiFleet = format.formatId !== "duel";
  const isTournament = room.kind === "tournament";
  const rows = Array.isArray(room.players) ? room.players : [];
  const rowBySeat = new Map<string, RoomPlayer>();
  for (const row of rows) {
    if (row && typeof row.seat === "string") {
      rowBySeat.set(row.seat, row);
    }
  }

  const sides = Object.freeze(format.sides.map((sideId) => {
    const seats = seatsForSide(format.formatId, sideId);
    const entries = Object.freeze(seats.map((seat) => {
      const existing = rowBySeat.get(seat);
      return existing || {
        seat,
        sideId,
        name: "空位",
        playerId: null,
        loadout: null,
        isBot: false,
        ready: false,
        connected: false,
      };
    }));
    const occupied = entries.filter(isSeatEntryOccupied).length;
    return Object.freeze({
      sideId,
      seats,
      entries,
      occupiedCount: occupied,
      capacity: format.sideCapacity,
      hasEmptySeat: occupied < format.sideCapacity,
    });
  }));

  const occupiedEntries = format.seats
    .map((seat) => rowBySeat.get(seat))
    .filter(isSeatEntryOccupied);
  const occupiedCount = occupiedEntries.length;
  const humanCount = occupiedEntries.filter((entry) => Boolean(entry.playerId)).length;
  const botCount = occupiedEntries.filter((entry) => Boolean(entry.isBot)).length;
  const readyCount = occupiedEntries.filter(isSeatEntryReady).length;
  const allReady = occupiedCount > 0 && readyCount === occupiedCount;

  if (room.status !== "waiting") {
    return Object.freeze({
      formatId: format.formatId,
      format,
      isMultiFleet,
      isTournament,
      occupiedCount,
      humanCount,
      botCount,
      readyCount,
      capacity: format.capacity,
      minPlayers: format.minPlayers,
      maxPlayers: format.maxPlayers,
      sides,
      sidesBalanced: format.sideCapacity > 1
        ? sides.every((side) => side.occupiedCount === format.sideCapacity)
        : occupiedCount >= format.minPlayers,
      allReady,
      canStart: false,
      reasonCode: "room_not_waiting",
      statusText: t("房间不在等待状态"),
    });
  }

  if (!isMultiFleet) {
    const canStart = isTournament
      && occupiedCount === 2
      && allReady;
    const statusText = occupiedCount < 2
      ? t("等待选手加入")
      : canStart
        ? t("等待主持人开赛")
        : t("选手准备中");
    return Object.freeze({
      formatId: format.formatId,
      format,
      isMultiFleet: false,
      isTournament,
      occupiedCount,
      humanCount,
      botCount,
      readyCount,
      capacity: format.capacity,
      minPlayers: format.minPlayers,
      maxPlayers: format.maxPlayers,
      sides,
      sidesBalanced: occupiedCount === 2,
      allReady,
      canStart,
      reasonCode: canStart ? "ok" : (occupiedCount < 2 ? "insufficient_players" : "tournament_not_ready"),
      statusText,
    });
  }

  if (format.formatId === "2v2" || format.formatId === "3v3") {
    const sidesBalanced = sides.every((side) => side.occupiedCount === format.sideCapacity)
      && occupiedCount === format.capacity;
    let reasonCode = "ok";
    let statusText = isTournament
      ? t("全员已就绪，等待主持人开赛")
      : t("全员已就绪，等待房主开局");

    if (occupiedCount < format.minPlayers) {
      reasonCode = "insufficient_players";
      statusText = t("等待玩家加入（{count}/{required}）", { count: occupiedCount, required: format.capacity });
    } else if (!sidesBalanced) {
      reasonCode = "unbalanced_sides";
      statusText = t("请先确保各阵营人数满员");
    } else if (!allReady) {
      reasonCode = "players_not_ready";
      statusText = t("等待全员就绪（{ready}/{total}）", { ready: readyCount, total: occupiedCount });
    }

    return Object.freeze({
      formatId: format.formatId,
      format,
      isMultiFleet: true,
      isTournament,
      occupiedCount,
      humanCount,
      botCount,
      readyCount,
      capacity: format.capacity,
      minPlayers: format.minPlayers,
      maxPlayers: format.maxPlayers,
      sides,
      sidesBalanced,
      allReady,
      canStart: reasonCode === "ok",
      reasonCode,
      statusText,
    });
  }

  // ffa：人数满足 [minPlayers, maxPlayers] 且全员已就绪。
  let reasonCode = "ok";
  let statusText = isTournament
    ? t("全员已就绪，等待主持人开赛")
    : t("全员已就绪，等待房主开局");
  if (occupiedCount < format.minPlayers || occupiedCount > format.maxPlayers) {
    reasonCode = "insufficient_players";
    statusText = t("等待至少 {min} 名玩家加入（当前 {count}）", { min: format.minPlayers, count: occupiedCount });
  } else if (!allReady) {
    reasonCode = "players_not_ready";
    statusText = t("等待全员就绪（{ready}/{total}）", { ready: readyCount, total: occupiedCount });
  }

  return Object.freeze({
    formatId: format.formatId,
    format,
    isMultiFleet: true,
    isTournament,
    occupiedCount,
    humanCount,
    botCount,
    readyCount,
    capacity: format.capacity,
    minPlayers: format.minPlayers,
    maxPlayers: format.maxPlayers,
    sides,
    sidesBalanced: occupiedCount >= format.minPlayers && occupiedCount <= format.maxPlayers,
    allReady,
    canStart: reasonCode === "ok",
    reasonCode,
    statusText,
  });
}

export function resolveBotFillCapabilities({
  room,
  isOwner = false,
  isHost = false,
  roomFeatures = [],
  compatible = false,
}: Capabilities = {}) {
  const startState = evaluateRoomStartState(room);
  const format = startState.format;
  const serverSupportsBotFill = Array.isArray(roomFeatures) && roomFeatures.includes(BOT_FILL_FEATURE);
  const serverSupportsBotDifficulty = Array.isArray(roomFeatures) && roomFeatures.includes(BOT_DIFFICULTY_FEATURE);
  const isTournament = Boolean(room?.kind === "tournament");
  const roomTypeSupportsFill = isTournament ? true : Boolean(startState.isMultiFleet);
  const serverSupportsRoomFill = Boolean(
    room
    && serverSupportsBotFill
    && format?.supportsAiFill
    && roomTypeSupportsFill,
  );
  const supported = Boolean(serverSupportsRoomFill && compatible);
  const locked = Boolean(room && room.status !== "waiting");
  const isManager = isTournament ? Boolean(isHost) : Boolean(isOwner && !isHost);
  const canManage = Boolean(supported && isManager && !locked);
  const supportsDifficulty = Boolean(serverSupportsRoomFill && serverSupportsBotDifficulty);
  const canManageDifficulty = Boolean(canManage && serverSupportsBotDifficulty);
  const aiDifficulty = supportsDifficulty
    ? resolveAiDifficultyKey(room?.aiDifficulty)
    : DEFAULT_AI_DIFFICULTY;
  const hasEmptySeat = startState.occupiedCount < startState.capacity;

  return Object.freeze({
    supported,
    canManage,
    supportsDifficulty,
    canManageDifficulty,
    aiDifficulty,
    isManager,
    locked,
    hasEmptySeat,
    humanCount: startState.humanCount,
    botCount: startState.botCount,
    occupiedCount: startState.occupiedCount,
    capacity: startState.capacity,
  });
}
