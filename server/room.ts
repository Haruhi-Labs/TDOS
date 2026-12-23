import { copyPlainData, freezePlainData } from "../shared/data/plain-data.js";
import { readonlyIdSet } from "../shared/data/readonly-id-set.js";
import { DEFAULT_AI_DIFFICULTY, isValidAiDifficulty } from "../shared/game/ai/params/difficulty.js";
import { getRoomFormat } from "../shared/protocol/room-formats.js";
import { UNCONTROLLED_ROOM_CLOSE_DELAY_MS } from "./config.js";

import type { MatchSimulation } from "../shared/game-core.js";
import type { RoomFormat, RoomFormatId } from "../shared/protocol/room-formats.js";
import type { BattleTeam, BattleOutcome } from "../shared/protocol/battle-state.types.js";

export type RoomStatus = "waiting" | "countdown" | "running" | "finished";
export type Loadout = BattleTeam["loadout"];
type SeatMap<Value> = Readonly<Record<string, Value>>;
type Bot = Readonly<{ name: string; loadout: Loadout }>;
type BotCommandResult = { ok: true; changed: boolean } | { ok: false; changed: false; code: string };
export type RosterEntry = Bot & Readonly<{ seat: string; sideId: string | null; isBot: boolean }>;
export type PlayerRow = {
  seat: string; sideId?: string | null; name: string; playerId: string | null; loadout: Loadout | null;
  isBot: boolean; ready?: boolean; connected?: boolean;
};
export type RoomResult = {
  roomId: string; finishedAt: number; winnerSeat: string | null; players: readonly PlayerRow[]; endReason?: string;
  formatId?: RoomFormatId; battleMode?: RoomFormat["battleMode"]; outcome?: BattleOutcome | null;
};
type RunningMatch = Omit<MatchSimulation, "phase"> & {
  phase: "running" | "finished";
  bunnyHaruhiActive?: boolean;
};
type RoomState = {
  id: string; ownerId: string | null; code: string | null; mode: "ai" | "pvp"; visibility: "private" | "public";
  kind: "standard" | "tournament"; status: RoomStatus; formatId: RoomFormatId; createdAt: number;
  countdownEndsAt: number | null; startedAt: number | null; finishedAt: number | null; closesAt: number | null;
  match: RunningMatch | null; result: RoomResult | null; aiLoadout: Loadout | null; aiDifficulty: string;
};
type RoomOptions = Partial<RoomState> & {
  seats?: SeatMap<string | null>; ready?: SeatMap<boolean>; botSeats?: SeatMap<Bot | null>; spectators?: Iterable<string>;
};
type BeginOptions = {
  createMatch: () => MatchSimulation | null; countdownMs?: number; now?: () => number;
  matchRoster?: readonly RosterEntry[] | null;
};
export interface Room extends Readonly<RoomState> {}

class SnapshotSchedule {
  #elapsed = 0;
  #sequence = 0;
  get elapsed() { return this.#elapsed; }
  get sequence() { return this.#sequence; }
  reset() { this.#elapsed = 0; this.#sequence = 0; }
  next() { return ++this.#sequence; }
  advance(dt: number, interval: number, send: () => void) {
    this.#elapsed += dt;
    while (this.#elapsed >= interval) {
      this.#elapsed -= interval;
      send();
    }
  }
}

function buildSeatRecord<Value extends Bot | string | boolean | null>(
  seatOrder: readonly string[], source: SeatMap<Value> | null | undefined, defaultValue: Value, freezeValue = false,
): SeatMap<Value> {
  const record: Record<string, Value> = {};
  for (const seat of seatOrder) {
    const value = source && Object.hasOwn(source, seat) ? source[seat] : defaultValue;
    record[seat] = freezeValue && value ? freezePlainData(copyPlainData<Bot | string | boolean>(value)) as Value : value;
  }
  return Object.freeze(record);
}

// 房间聚合独占成员、阵营归属与对局生命周期；调度器独占快照时钟，外部只能读取状态或提交领域命令。
export class Room {
  #format: RoomFormat;
  #state: RoomState;
  #seats: SeatMap<string | null>;
  #botSeats: SeatMap<Bot | null>;
  #ready: SeatMap<boolean>;
  #spectators: ReadonlySet<string>;
  #disconnectedSeats: ReadonlySet<string>;
  #matchRoster: readonly RosterEntry[] | null;
  #uncontrolledSince: number | null = null;
  #schedule = new SnapshotSchedule();

  constructor({
    formatId = "duel",
    seats,
    botSeats,
    ready,
    spectators = [],
    ...initial
  }: RoomOptions = {}) {
    if (
      Object.hasOwn(initial, "snapshotSeq")
      || Object.hasOwn(initial, "snapshotAccumulator")
      || Object.hasOwn(initial, "disconnectedSeats")
      || Object.hasOwn(initial, "matchRoster")
    ) {
      throw new Error("快照调度或运行期成员状态不能从房间记录注入");
    }
    const format = getRoomFormat(formatId);
    if (!format) {
      throw new Error(`不支持的房间玩法格式：${String(formatId)}`);
    }
    this.#format = format;

    const defaults = {
      ownerId: null,
      status: "waiting",
      countdownEndsAt: null,
      startedAt: null,
      match: null,
      finishedAt: null,
      closesAt: null,
      result: null,
      aiLoadout: null,
      aiDifficulty: DEFAULT_AI_DIFFICULTY,
      kind: "standard",
      formatId: format.formatId,
    };
    this.#state = { ...defaults, ...initial, formatId: format.formatId } as RoomState;
    if (!isValidAiDifficulty(this.#state.aiDifficulty)) {
      throw new Error(`不支持的AI难度：${String(this.#state.aiDifficulty)}`);
    }
    this.#state.aiLoadout = freezePlainData(copyPlainData(this.#state.aiLoadout));
    this.#state.result = freezePlainData(copyPlainData(this.#state.result));
    this.#seats = buildSeatRecord(format.seats, seats, null);
    this.#botSeats = buildSeatRecord(format.seats, botSeats, null, true);
    this.#ready = buildSeatRecord(format.seats, ready, false);
    this.#spectators = readonlyIdSet(spectators);
    this.#disconnectedSeats = readonlyIdSet([]);
    this.#matchRoster = null;
    for (const key of Object.keys(this.#state)) {
      Object.defineProperty(this, key, {
        enumerable: true,
        get: () => this.#state[key as keyof RoomState],
      });
    }
  }

  get format() { return this.#format; }
  get battleMode() { return this.#format.battleMode; }
  get stateSchema() { return this.#format.stateSchema; }
  get capacity() { return this.#format.capacity; }
  get seatOrder() { return this.#format.seats; }
  get seatSides() { return this.#format.seatSideMap as SeatMap<string>; }
  get seats() { return this.#seats; }
  get botSeats() { return this.#botSeats; }
  get ready() { return this.#ready; }
  get spectators() { return this.#spectators; }
  get disconnectedSeats() { return this.#disconnectedSeats; }
  get matchRoster() { return this.#matchRoster; }
  get snapshotAccumulator() { return this.#schedule.elapsed; }
  get snapshotSeq() { return this.#schedule.sequence; }
  nextSnapshotSequence() { return this.#schedule.next(); }
  advanceSnapshots(dt: number, interval: number, send: () => void) { this.#schedule.advance(dt, interval, send); }

  seatOfPlayer(playerId: string | null) {
    if (!playerId) return null;
    for (const seat of this.#format.seats) {
      if (this.#seats[seat] === playerId) return seat;
    }
    return null;
  }

  sideOfSeat(seat: string) {
    return Object.hasOwn(this.#format.seatSideMap, seat) ? (this.#format.seatSideMap as SeatMap<string>)[seat] : null;
  }

  assignHost(playerId: string) {
    if (this.status !== "waiting" || this.kind !== "tournament" || this.ownerId) return false;
    this.#state.ownerId = playerId;
    return true;
  }

  assignOwner(playerId: string | null) {
    if (this.kind === "tournament") return false;
    if (playerId === null) {
      this.#state.ownerId = null;
      return true;
    }
    if (!playerId || !Object.values(this.#seats).includes(playerId)) return false;
    this.#state.ownerId = playerId;
    return true;
  }

  isBotSeat(seat: string) {
    return Boolean(seat && Object.hasOwn(this.#botSeats, seat) && this.#botSeats[seat]);
  }

  isSeatOccupied(seat: string) {
    return Boolean(seat && Object.hasOwn(this.#seats, seat) && (this.#seats[seat] || this.#botSeats[seat]));
  }

  occupySeat(seat: string, playerId: string) {
    if (
      this.status !== "waiting"
      || !(this.#format.seats as readonly string[]).includes(seat)
      || !playerId
      || this.isSeatOccupied(seat)
      || Object.values(this.#seats).includes(playerId)
      || this.#spectators.has(playerId)
    ) {
      return false;
    }
    this.#seats = Object.freeze({ ...this.#seats, [seat]: playerId });
    this.#ready = Object.freeze({ ...this.#ready, [seat]: false });
    return true;
  }

  switchSeat(fromSeat: string, toSeat: string, playerId: string) {
    if (
      this.status !== "waiting"
      || !this.#format.allowSideSwitch
      || !(this.#format.seats as readonly string[]).includes(fromSeat)
      || !(this.#format.seats as readonly string[]).includes(toSeat)
      || fromSeat === toSeat
      || !playerId
      || this.#seats[fromSeat] !== playerId
      || this.isSeatOccupied(toSeat)
    ) {
      return false;
    }
    this.#seats = Object.freeze({
      ...this.#seats,
      [fromSeat]: null,
      [toSeat]: playerId,
    });
    this.#ready = Object.freeze({
      ...this.#ready,
      [fromSeat]: false,
      [toSeat]: false,
    });
    return true;
  }

  setBotSeat(seat: string, { enabled, name = "", loadout = null }: { enabled?: boolean; name?: string; loadout?: Loadout | null } = {}): BotCommandResult {
    if (this.status !== "waiting") {
      return { ok: false, changed: false, code: "bot_manage_locked" };
    }
    if (!(this.#format.seats as readonly string[]).includes(seat)) {
      return { ok: false, changed: false, code: "invalid_seat" };
    }
    if (typeof enabled !== "boolean") {
      return { ok: false, changed: false, code: "invalid_bot_payload" };
    }
    if (this.#seats[seat]) {
      return { ok: false, changed: false, code: "seat_occupied_by_player" };
    }
    if (enabled) {
      if (this.#botSeats[seat]) {
        return { ok: true, changed: false };
      }
      if (!name || !loadout || typeof loadout !== "object") {
        return { ok: false, changed: false, code: "invalid_bot_payload" };
      }
      this.#botSeats = Object.freeze({
        ...this.#botSeats,
        [seat]: freezePlainData(copyPlainData({ name, loadout })),
      });
      this.#ready = buildSeatRecord(this.#format.seats, null, false);
      return { ok: true, changed: true };
    }
    if (!this.#botSeats[seat]) {
      return { ok: true, changed: false };
    }
    this.#botSeats = Object.freeze({
      ...this.#botSeats,
      [seat]: null,
    });
    this.#ready = buildSeatRecord(this.#format.seats, null, false);
    return { ok: true, changed: true };
  }

  fillBotSeats(plan: (Bot & { seat: string })[] = []): BotCommandResult {
    if (this.status !== "waiting") {
      return { ok: false, changed: false, code: "bot_manage_locked" };
    }
    if (!Array.isArray(plan)) {
      return { ok: false, changed: false, code: "invalid_bot_payload" };
    }
    if (plan.length === 0) {
      return { ok: true, changed: false };
    }
    const nextBots = { ...this.#botSeats };
    const seen = new Set<string>();
    for (const entry of plan) {
      if (!entry || typeof entry !== "object") {
        return { ok: false, changed: false, code: "invalid_bot_payload" };
      }
      const { seat, name, loadout } = entry;
      if (!(this.#format.seats as readonly string[]).includes(seat) || seen.has(seat)) {
        return { ok: false, changed: false, code: "invalid_seat" };
      }
      if (this.isSeatOccupied(seat)) {
        return { ok: false, changed: false, code: "seat_occupied_by_player" };
      }
      if (!name || !loadout || typeof loadout !== "object") {
        return { ok: false, changed: false, code: "invalid_bot_payload" };
      }
      seen.add(seat);
      nextBots[seat] = freezePlainData(copyPlainData({ name, loadout }));
    }
    this.#botSeats = Object.freeze(nextBots);
    this.#ready = buildSeatRecord(this.#format.seats, null, false);
    return { ok: true, changed: true };
  }

  setAiDifficulty(difficulty: string): BotCommandResult {
    if (this.status !== "waiting") {
      return { ok: false, changed: false, code: "bot_manage_locked" };
    }
    if (!isValidAiDifficulty(difficulty)) {
      return { ok: false, changed: false, code: "invalid_bot_difficulty" };
    }
    if (this.#state.aiDifficulty === difficulty) {
      return { ok: true, changed: false };
    }
    this.#state.aiDifficulty = difficulty;
    this.#ready = buildSeatRecord(this.#format.seats, null, false);
    return { ok: true, changed: true };
  }

  releaseSeat(playerId: string) {
    const seats = { ...this.#seats };
    let releasedSeat = null;
    for (const seat of this.#format.seats) {
      if (seats[seat] === playerId) {
        seats[seat] = null;
        releasedSeat = seat;
      }
    }
    let promoted = null;
    if (this.status === "waiting") {
      if (this.formatId === "duel" && this.kind === "standard") {
        if (!seats.A && seats.B) {
          promoted = seats.B;
          seats.A = seats.B;
          seats.B = null;
        }
      } else {
        this.#ready = buildSeatRecord(this.#format.seats, null, false);
      }
    } else if (this.status === "running" && this.formatId !== "duel" && releasedSeat) {
      this.#disconnectedSeats = readonlyIdSet([...this.#disconnectedSeats, releasedSeat]);
    }
    this.#seats = Object.freeze(seats);
    return promoted;
  }

  setReady(seat: string, playerId: string, ready: boolean) {
    if (
      this.status !== "waiting"
      || (this.kind !== "tournament" && !this.#format.requiresReady)
      || typeof ready !== "boolean"
      || !playerId
      || this.#seats[seat] !== playerId
    ) {
      return false;
    }
    this.#ready = Object.freeze({ ...this.#ready, [seat]: ready });
    return true;
  }

  addSpectator(playerId: string) {
    if (!playerId || Object.values(this.#seats).includes(playerId) || this.#spectators.has(playerId)) return false;
    this.#spectators = readonlyIdSet([...this.#spectators, playerId]);
    return true;
  }

  removeSpectator(playerId: string) {
    this.#spectators = readonlyIdSet([...this.#spectators].filter((id) => id !== playerId));
  }

  retainSpectators(ids: ReadonlySet<string>) {
    this.#spectators = readonlyIdSet([...this.#spectators].filter((id) => ids.has(id)));
  }

  begin({ createMatch, countdownMs = 0, now = Date.now, matchRoster = null }: BeginOptions) {
    if (this.status === "countdown" || this.status === "running") return false;
    const match = createMatch();
    if (!match) return false;
    const frozenRoster = matchRoster ? freezePlainData(copyPlainData(matchRoster)) : null;
    const needsCountdown = this.mode === "pvp";
    const startedAt = now();
    this.#state.status = needsCountdown ? "countdown" : "running";
    this.#state.startedAt = startedAt;
    this.#state.countdownEndsAt = needsCountdown ? startedAt + countdownMs : null;
    this.#state.match = match;
    this.#schedule.reset();
    this.#state.finishedAt = null;
    this.#state.closesAt = null;
    this.#state.result = null;
    this.#disconnectedSeats = readonlyIdSet([]);
    this.#matchRoster = frozenRoster;
    this.#uncontrolledSince = null;
    return true;
  }

  startRunning(now: number) {
    if (this.status !== "countdown" || !this.match || now < Number(this.countdownEndsAt || 0)) return false;
    this.#state.status = "running";
    this.#state.countdownEndsAt = null;
    return true;
  }

  shouldCloseUncontrolledMatch(now: number) {
    if (this.formatId === "duel" || this.status !== "running" || this.match?.phase !== "running") return false;
    // 按存活的主副舰区分已淘汰席位与暂时禁控席位，给还能自动行动的舰机（含已启用 AI）留出结算时间。
    const aiSeats = new Set(Array.isArray(this.match?.aiSeats) ? this.match.aiSeats : []);
    const hasActiveFleet = this.seatOrder.some((seat) => (
      (this.#seats[seat] || aiSeats.has(seat))
      && this.match!.teamBySeat(seat)?.getPlayerShips().some((ship: { alive: boolean }) => ship.alive)
    ));
    if (hasActiveFleet) {
      this.#uncontrolledSince = null;
      return false;
    }
    this.#uncontrolledSince ??= now;
    return now - this.#uncontrolledSince >= UNCONTROLLED_ROOM_CLOSE_DELAY_MS;
  }

  finish(now: number, delay: number, buildResult: (room: Room, time: number) => RoomResult) {
    if (this.status !== "running" || this.match?.phase !== "finished") return false;
    this.#state.status = "finished";
    this.#state.finishedAt = now;
    this.#state.closesAt = now + delay;
    this.#state.result = freezePlainData(copyPlainData(buildResult(this, now)));
    return true;
  }
}
