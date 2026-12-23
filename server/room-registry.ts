import { Room } from "./room.js";
import { copyPlainData } from "../shared/data/plain-data.js";
import { cloneLoadout, DEFAULT_AI_LOADOUT, randomAiLoadout } from "../shared/game/characters/catalog.js";
import { getRoomFormat, seatsForSide } from "../shared/protocol/room-formats.js";
import { ROOM_CAPACITY } from "./config.js";
import type { GameIdentity } from "./game-identity.js";
import type { WebSocket } from "ws";
import type { ShipKey } from "../shared/protocol/match-actions.js";
import type { RoomFormatId } from "../shared/protocol/room-formats.js";
import type { Loadout, PlayerRow, RoomResult, RosterEntry } from "./room.js";

type CloneLoadout = (loadout: Loadout) => Loadout;

export interface Player {
  id: string;
  name: string;
  loadout: Loadout;
  ws: WebSocket;
  roomId: string | null;
  seat: string | null;
  spectating: boolean;
  selectedShipKey: ShipKey;
  rateLimits: Map<string, { tokens: number; updatedAt: number }>;
  networkProtocolVersion: number;
  rulesetVersion: string;
  rulesetCompatible: boolean;
  supportsTournamentRooms: boolean;
  supportedStateSchemas: Set<string>;
  supportedRoomFormats: Set<string>;
  statisticsProfile: { clientId: string; nickname: string; faction: string; locale: string } | null;
  identity: GameIdentity | null;
}
type RegistryOptions = {
  players?: Map<string, Player>;
  rooms?: Map<string, Room>;
  resetSnapshotStream?: (player: Player) => void;
  resetPlayerInputs?: (player: Player) => void;
};
type Allocation = { ok: true; seat: string; sideId: string | null } | { ok: false; message: string };
export type RoomRegistry = ReturnType<typeof createRoomRegistry>;

function randomSixDigitId() {
  return String(Math.floor(Math.random() * 900000 + 100000));
}

export function createRoomRegistry({
  players = new Map(),
  rooms = new Map(),
  resetSnapshotStream = () => {},
  resetPlayerInputs = () => {},
}: RegistryOptions = {}) {
  function getPlayerById(playerId: string | null) {
    if (!playerId) {
      return null;
    }
    return players.get(playerId) || null;
  }

  function activeRoomCount() {
    let count = 0;
    for (const room of rooms.values()) {
      if (room.status === "countdown" || room.status === "running") {
        count += 1;
      }
    }
    return count;
  }

  function roomAiSeatCount(room: Room) {
    if (!room) return 0;
    if (room.match && Array.isArray(room.match.aiSeats)) {
      return room.match.aiSeats.length;
    }
    if ((room.formatId || "duel") === "duel" && room.mode === "ai") {
      return 1;
    }
    return seatOrderOf(room).filter((seat) => (
      room.isBotSeat ? room.isBotSeat(seat) : Boolean(room.botSeats?.[seat])
    )).length;
  }

  function activeAiSeatCount() {
    let count = 0;
    for (const room of rooms.values()) {
      if (room.status !== "countdown" && room.status !== "running") {
        continue;
      }
      count += Array.isArray(room.match?.aiSeats) ? room.match.aiSeats.length : 0;
    }
    return count;
  }

  function streamCapacityUnits() {
    let units = 0;
    for (const player of players.values()) {
      if (!player.roomId) {
        continue;
      }
      const room = rooms.get(player.roomId);
      if (!room || (room.status !== "countdown" && room.status !== "running")) {
        continue;
      }
      units += player.spectating ? 1 : player.seat ? 2 : 0;
    }
    return units;
  }

  function createRoomId() {
    let id = "";
    do {
      id = randomSixDigitId();
    } while (rooms.has(id));
    return id;
  }

  function createPrivateCode() {
    const existing = new Set([...rooms.values()].map((room) => room.code).filter(Boolean));
    let code = "";
    do {
      code = randomSixDigitId();
    } while (existing.has(code));
    return code;
  }

  function seatOrderOf(room: Room): readonly string[] {
    if (Array.isArray(room?.seatOrder) && room.seatOrder.length > 0) {
      return room.seatOrder;
    }
    return Object.keys(room?.seats || { A: null, B: null });
  }

  // 保持真人在席语义，用于连接发送、房主转移和普通房无人回收。
  function connectedCount(room: Room) {
    if (!room) return 0;
    return seatOrderOf(room).map((seat) => room.seats?.[seat]).filter(Boolean).length;
  }

  function isSeatOccupied(room: Room, seat: string) {
    if (!room || !seat) return false;
    return room.isSeatOccupied
      ? room.isSeatOccupied(seat)
      : Boolean(room.seats?.[seat] || room.botSeats?.[seat]);
  }

  function occupiedCount(room: Room) {
    if (!room) return 0;
    return seatOrderOf(room).filter((seat) => isSeatOccupied(room, seat)).length;
  }

  function seatedPlayers(room: Room) {
    const list: { seat: string; sideId: string | null; player: Player }[] = [];
    if (!room) return list;
    for (const seat of seatOrderOf(room)) {
      const player = getPlayerById(room.seats?.[seat]);
      if (player) {
        list.push({
          seat,
          sideId: room.sideOfSeat ? room.sideOfSeat(seat) : null,
          player,
        });
      }
    }
    return list;
  }

  function roomSpectators(room: Room) {
    const list: Player[] = [];
    if (!room || !room.spectators) {
      return list;
    }
    for (const playerId of [...room.spectators]) {
      const player = getPlayerById(playerId);
      if (player && player.roomId === room.id && player.spectating) {
        list.push(player);
      }
    }
    return list;
  }

  function pruneRoomSpectators(room: Room) {
    const activeIds = new Set(roomSpectators(room).map((player) => player.id));
    room.retainSpectators(activeIds);
  }

  function spectatorCount(room: Room) {
    return roomSpectators(room).length;
  }

  function findAvailableSeat(room: Room, requestedSideId: unknown = null): Allocation {
    const format = room.format || getRoomFormat(room.formatId || "duel");
    const hasSideRequest = requestedSideId !== undefined && requestedSideId !== null && requestedSideId !== "";
    if (hasSideRequest) {
      if (typeof requestedSideId !== "string" || !(format.sides as readonly string[]).includes(requestedSideId)) {
        return { ok: false, message: "无效的阵营选择" };
      }
      const candidates = seatsForSide(format.formatId, requestedSideId);
      const seat = candidates.find((key) => !isSeatOccupied(room, key));
      if (!seat) {
        return { ok: false, message: "目标阵营已满" };
      }
      return { ok: true, seat, sideId: requestedSideId };
    }

    if (format.sideCapacity > 1) {
      // 组队模式未指定阵营时优先平衡分配到人数较少的阵营。
      let chosenSide = null;
      let chosenSeat = null;
      let minOccupied = Infinity;
      for (const sideId of format.sides) {
        const candidates = seatsForSide(format.formatId, sideId);
        const occupied = candidates.filter((key) => isSeatOccupied(room, key)).length;
        const freeSeat = candidates.find((key) => !isSeatOccupied(room, key));
        if (freeSeat && occupied < minOccupied) {
          minOccupied = occupied;
          chosenSide = sideId;
          chosenSeat = freeSeat;
        }
      }
      if (!chosenSeat) {
        return { ok: false, message: "房间已满或不可加入" };
      }
      return { ok: true, seat: chosenSeat, sideId: chosenSide };
    }

    const freeSeat = format.seats.find((key) => !isSeatOccupied(room, key));
    if (!freeSeat) {
      return { ok: false, message: "房间已满或不可加入" };
    }
    return { ok: true, seat: freeSeat, sideId: (format.seatSideMap as Record<string, string>)[freeSeat] };
  }

  function seatPlayerRows(room: Room): PlayerRow[] {
    const formatId = room.formatId || "duel";
    if (formatId === "duel" && room.mode === "ai") {
      const playerA = getPlayerById(room.seats.A);
      return [
        {
          seat: "A",
          name: playerA ? playerA.name : "空位",
          playerId: playerA ? playerA.id : null,
          loadout: playerA ? (cloneLoadout as CloneLoadout)(playerA.loadout) : null,
          isBot: false,
          ready: Boolean(room.ready?.A),
        },
        {
          seat: "B",
          name: "统合思念体AI",
          playerId: null,
          loadout: (cloneLoadout as CloneLoadout)(room.aiLoadout || DEFAULT_AI_LOADOUT),
          isBot: true,
        },
      ];
    }

    if (Array.isArray(room.matchRoster) && room.matchRoster.length > 0) {
      return room.matchRoster.map((entry: RosterEntry) => {
        const isBot = Boolean(entry.isBot);
        const onlinePlayer = isBot ? null : getPlayerById(room.seats[entry.seat]);
        const disconnected = !isBot && Boolean(room.disconnectedSeats?.has(entry.seat));
        const row: PlayerRow = {
          seat: entry.seat,
          name: isBot ? entry.name : (onlinePlayer ? onlinePlayer.name : entry.name),
          playerId: isBot ? null : (onlinePlayer ? onlinePlayer.id : null),
          loadout: (cloneLoadout as CloneLoadout)(entry.loadout),
          isBot,
          ready: isBot ? true : Boolean(room.ready?.[entry.seat]),
          connected: isBot ? true : (Boolean(onlinePlayer) && !disconnected),
        };
        if (formatId !== "duel") {
          row.sideId = entry.sideId;
        }
        return row;
      });
    }

    return seatOrderOf(room).map((seat) => {
      const bot = room.botSeats?.[seat] || null;
      if (bot) {
        const row: PlayerRow = {
          seat,
          name: bot.name,
          playerId: null,
          loadout: (cloneLoadout as CloneLoadout)(bot.loadout),
          isBot: true,
          ready: true,
          connected: true,
        };
        if (formatId !== "duel") {
          row.sideId = room.seatSides?.[seat] || null;
        }
        return row;
      }
      const player = getPlayerById(room.seats[seat]);
      const row: PlayerRow = {
        seat,
        name: player ? player.name : "空位",
        playerId: player ? player.id : null,
        loadout: player ? (cloneLoadout as CloneLoadout)(player.loadout) : null,
        isBot: false,
        ready: Boolean(room.ready?.[seat]),
        connected: Boolean(player),
      };
      if (formatId !== "duel") {
        row.sideId = room.seatSides?.[seat] || null;
      }
      return row;
    });
  }

  function buildMatchResult(room: Room, now = Date.now()): RoomResult {
    const formatId = room.formatId || "duel";
    if (formatId === "duel") {
      return {
        roomId: room.id,
        winnerSeat: room.match ? room.match.winnerSeat : null,
        ...(room.match?.endReason ? { endReason: room.match.endReason } : {}),
        finishedAt: now,
        players: seatPlayerRows(room).map((row) => ({
          ...row,
          loadout: row.loadout ? (cloneLoadout as CloneLoadout)(row.loadout) : null,
        })),
      };
    }

    return {
      roomId: room.id,
      formatId,
      battleMode: room.battleMode,
      winnerSeat: null,
      outcome: room.match?.outcome ? copyPlainData(room.match.outcome) : null,
      ...(room.match?.endReason ? { endReason: room.match.endReason } : {}),
      finishedAt: now,
      players: seatPlayerRows(room).map((row) => ({
        ...row,
        loadout: row.loadout ? (cloneLoadout as CloneLoadout)(row.loadout) : null,
      })),
    };
  }

  function displayPlayerRows(room: Room): PlayerRow[] {
    if (room && room.result && Array.isArray(room.result.players)) {
      return copyPlainData<readonly PlayerRow[]>(room.result.players);
    }
    return seatPlayerRows(room);
  }

  function buildRoomStatePayload(room: Room, viewerId: string | null = null) {
    const formatId = room.formatId || "duel";
    const isMultiFleet = formatId !== "duel";
    const viewer = viewerId ? getPlayerById(viewerId) : null;
    const isHost = Boolean(viewer && viewer.roomId === room.id && room.kind === "tournament" && room.ownerId === viewer.id);
    const isOwner = Boolean(viewer && viewer.roomId === room.id && room.ownerId === viewer.id);
    const isMember = viewer && viewer.roomId === room.id && (!viewer.spectating || isHost || isOwner);
    const result = room.result || null;
    const roomPayload = {
      roomId: room.id,
      mode: room.mode,
      kind: room.kind || "standard",
      ...(isMultiFleet
        ? {
            formatId,
            battleMode: room.battleMode,
            stateSchema: room.stateSchema,
            capacity: room.capacity,
            minPlayers: room.format.minPlayers,
            sideCapacity: room.format.sideCapacity,
            sides: [...room.format.sides],
            ownerId: room.ownerId || null,
          }
        : {}),
      ...((isMultiFleet || room.kind === "tournament" || room.mode === "ai")
        ? { aiDifficulty: room.aiDifficulty || "master" }
        : {}),
      visibility: room.visibility,
      hostName: getPlayerById(room.ownerId)?.name || "",
      code: room.visibility === "private" && isMember ? room.code : null,
      status: room.status,
      countdownEndsAt: room.countdownEndsAt || null,
      players: displayPlayerRows(room),
      spectatorCount: spectatorCount(room),
      winnerSeat: result ? result.winnerSeat : room.match ? room.match.winnerSeat : null,
      ...(isMultiFleet
        ? {
            outcome: result
              ? copyPlainData(result.outcome ?? null)
              : room.match?.outcome
                ? copyPlainData(room.match.outcome)
                : null,
          }
        : {}),
      ...((result?.endReason || room.match?.endReason) ? { endReason: result?.endReason || room.match!.endReason } : {}),
      finishedAt: result ? result.finishedAt : room.finishedAt,
      closesAt: room.closesAt || null,
      createdAt: room.createdAt,
    };

    const viewerSideId = viewer?.seat && room.sideOfSeat ? room.sideOfSeat(viewer.seat) : null;
    const selfPayload = viewer
      ? {
          playerId: viewer.id,
          seat: viewer.seat,
          ...(isMultiFleet ? { sideId: viewerSideId, isOwner } : {}),
          spectating: Boolean(viewer.spectating),
          isHost,
          loadout: (cloneLoadout as CloneLoadout)(viewer.loadout),
        }
      : null;

    return {
      type: "room_state",
      room: roomPayload,
      self: selfPayload,
    };
  }

  function buildLobbyPayload(now = Date.now()) {
    const list = [];
    for (const room of rooms.values()) {
      if (room.visibility !== "public") {
        continue;
      }
      const formatId = room.formatId || "duel";
      const isMultiFleet = formatId !== "duel";
      const firstSeatId = seatOrderOf(room)[0];
      const host = getPlayerById(room.ownerId || (firstSeatId ? room.seats[firstSeatId] : null));
      const resultHost = room.result && Array.isArray(room.result.players)
        ? room.result.players.find((row) => row.seat === firstSeatId) || room.result.players[0]
        : null;
      const rows = displayPlayerRows(room);
      if (!isMultiFleet) {
        list.push({
          roomId: room.id,
          mode: room.mode,
          kind: room.kind || "standard",
          visibility: room.visibility,
          status: room.status,
          count: room.mode === "ai" ? connectedCount(room) : occupiedCount(room),
          capacity: ROOM_CAPACITY,
          spectatorCount: spectatorCount(room),
          hostName: host ? host.name : resultHost ? resultHost.name : "未知",
          // 大厅只公开双方昵称与席位，不传播身份或统计字段。
          combatants: rows.map(({ seat, name, isBot, playerId }) => ({
            seat, name, isBot, occupied: Boolean(playerId || isBot),
          })),
          createdAt: room.createdAt,
        });
      } else {
        list.push({
          roomId: room.id,
          mode: room.mode,
          kind: room.kind || "standard",
          formatId,
          battleMode: room.battleMode,
          visibility: room.visibility,
          status: room.status,
          count: occupiedCount(room),
          capacity: room.capacity,
          minPlayers: room.format.minPlayers,
          sides: [...room.format.sides],
          spectatorCount: spectatorCount(room),
          hostName: host ? host.name : resultHost ? resultHost.name : "未知",
          combatants: rows.map(({ seat, sideId, name, isBot, playerId }) => ({
            seat, sideId, name, isBot, occupied: Boolean(playerId || isBot),
          })),
          createdAt: room.createdAt,
        });
      }
    }
    list.sort((a, b) => b.createdAt - a.createdAt);
    return { type: "lobby", rooms: list, now };
  }

  function resetPlayerRoomState(player: Player) {
    player.roomId = null;
    player.seat = null;
    player.spectating = false;
    resetPlayerInputs(player);
    resetSnapshotStream(player);
  }

  function assignPlayerToRoom(player: Player, room: Room, seat: string) {
    if (!room.occupySeat(seat, player.id)) return false;
    player.roomId = room.id;
    player.seat = seat;
    player.spectating = false;
    resetPlayerInputs(player);
    player.selectedShipKey = "main";
    resetSnapshotStream(player);
    return true;
  }

  function switchPlayerSeat(player: Player, room: Room, targetSeat: string) {
    if (!player || !room || !player.seat) return false;
    if (!room.switchSeat(player.seat, targetSeat, player.id)) return false;
    player.seat = targetSeat;
    return true;
  }

  function assignSpectatorToRoom(player: Player, room: Room) {
    pruneRoomSpectators(room);
    if (!room.addSpectator(player.id)) return false;
    player.roomId = room.id;
    player.seat = null;
    player.spectating = true;
    resetPlayerInputs(player);
    player.selectedShipKey = "main";
    resetSnapshotStream(player);
    return true;
  }

  function createRoomRecord(visibility: unknown, mode: unknown, now = Date.now(), kind: unknown = "standard", formatId: RoomFormatId = "duel") {
    const safeVisibility = visibility === "private" ? "private" : "public";
    const safeMode = mode === "ai" ? "ai" : "pvp";
    const format = getRoomFormat(formatId);
    if (!format) {
      throw new Error(`不支持的房间玩法格式：${String(formatId)}`);
    }
    return new Room({
      id: createRoomId(),
      formatId: format.formatId,
      mode: safeMode,
      kind: safeMode === "pvp" && kind === "tournament" ? "tournament" : "standard",
      ownerId: null,
      visibility: safeVisibility,
      code: safeVisibility === "private" ? createPrivateCode() : null,
      status: "waiting",
      countdownEndsAt: null,
      createdAt: now,
      startedAt: null,
      match: null,
      finishedAt: null,
      closesAt: null,
      result: null,
      spectators: new Set(),
      // AI 房每房生成一次随机阵容，房间展示与开局共用同一份。
      aiLoadout: safeMode === "ai" ? randomAiLoadout() : null,
    });
  }

  function validShipKey(shipKey: unknown): ShipKey {
    return shipKey === "main" || shipKey === "sub1" || shipKey === "sub2" ? shipKey : "main";
  }

  function selectedShipsForRoom(room: Room) {
    const seats = Array.isArray(room?.match?.seatOrder) && room.match.seatOrder.length > 0
      ? room.match.seatOrder
      : seatOrderOf(room);
    const result: Record<string, ShipKey> = {};
    for (const seat of seats) {
      const player = getPlayerById(room.seats?.[seat]);
      result[seat] = validShipKey(player ? player.selectedShipKey : "main");
    }
    return result;
  }

  function findPrivateRoom(code: string) {
    return [...rooms.values()].find((room) => room.visibility === "private" && room.code === code) || null;
  }

  return {
    activeAiSeatCount,
    activeRoomCount,
    assignPlayerToRoom,
    assignSpectatorToRoom,
    buildLobbyPayload,
    buildMatchResult,
    buildRoomStatePayload,
    connectedCount,
    createRoomRecord,
    findAvailableSeat,
    findPrivateRoom,
    getPlayerById,
    isSeatOccupied,
    occupiedCount,
    resetPlayerRoomState,
    pruneRoomSpectators,
    roomAiSeatCount,
    roomSpectators,
    seatPlayerRows,
    seatedPlayers,
    selectedShipsForRoom,
    spectatorCount,
    streamCapacityUnits,
    switchPlayerSeat,
    validShipKey,
  };
}
