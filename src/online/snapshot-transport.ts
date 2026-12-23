import { freezePlainData } from "../../shared/data/plain-data.js";
import { clamp, lerp } from "../../shared/game/foundation/math.js";
import { applyStatePatch } from "../../shared/network-patch.js";
import {
  evaluateRulesetCompatibility,
  RULESET_VERSION,
} from "../../shared/protocol/ruleset-version.js";
import { ROOM_FORMAT_IDS } from "../../shared/protocol/room-formats.js";
import {
  LEGACY_STATE_SCHEMA,
  SUPPORTED_STATE_SCHEMAS,
  validateBattleStateSchema,
} from "../battle/battle-view.js";
import { resolveNegotiatedRoomFormats } from "./room-readiness.js";
import { t } from "../i18n.js";
import type { BattleState } from "../../shared/protocol/battle-state.types.js";
import type { StatePatch } from "../../shared/network-patch.js";
import type { RoomFormatId, StateSchema } from "../../shared/protocol/room-formats.js";
import type { RulesetCompatibility } from "../../shared/protocol/ruleset-version.js";
import type { BattleRadar, BattleStateValidation } from "../battle/battle-view.js";

type SchemaError = Readonly<{ code: string; schema: string | null; message: string }>;
type TransportRequest =
  | { type: "ping"; pingId: number; clientTime: number }
  | { type: "protocol_hello"; roomKinds: string[]; protocolVersion: 2; rulesetVersion: string; stateSchemas: string[]; roomFormats: string[] }
  | { type: "snapshot_ack" | "snapshot_resync"; snapshotSeq: number };
type TransportOptions = {
  nowMs: () => number;
  socketSend: (request: TransportRequest) => boolean;
  updateConnectionUi: () => void;
  updateNetworkReadout?: () => void;
  log: (message: string) => void;
  isConnected?: () => boolean;
  onPlayerId?: (id: string | null) => void;
  allowedStateSchemas?: readonly string[];
  declaredRoomFormats?: readonly RoomFormatId[];
  onStateSchemaError?: (error: SchemaError) => void;
};
type Handshake = {
  playerId?: string;
  build?: unknown;
  tickRate?: unknown;
  snapshotRate?: unknown;
  snapshotIntervalMs?: unknown;
  protocolVersion?: unknown;
  rulesetVersion?: unknown;
  stateSchemas?: unknown;
  roomFormats?: unknown;
  roomFeatures?: unknown;
  serverTime?: unknown;
};
type Pong = { pingId?: unknown; clientTime?: unknown; serverRecvTime?: unknown; serverSendTime?: unknown; serverTime?: unknown };
export type SnapshotMessage = {
  roomId?: string;
  serverFrame?: number;
  ackSeq?: number;
  streamTier?: number;
  tick?: unknown;
  simTime?: unknown;
  serverTime?: unknown;
  snapshotRate?: unknown;
  snapshotSeq?: number;
} & ({ spectating: true; radar?: never } | { spectating?: false; radar?: BattleRadar | null })
  & ({ type: "snapshot"; state: unknown } | { type: "snapshot_delta"; baseSnapshotSeq: number; patch?: StatePatch | null });
export type OnlineSnapshot = Readonly<{
  tick: number;
  simTime: number;
  serverTimeMs: number;
  snapshotSeq: number;
  receivedAtMs: number;
  state: BattleState;
  radar: BattleRadar | null;
}>;
interface TransportState {
  pendingPings: Map<number, number>;
  pingTimer: number | null;
  pingMs: number;
  jitterMs: number;
  interpDelayMs: number;
  pingSeq: number;
  rttVarianceMs: number;
  bestClockRttMs: number;
  clockOffsetMs: number;
  clockReady: boolean;
  serverTickRate: number;
  serverSnapshotRate: number;
  networkProtocolVersion: number;
  serverRulesetVersion: string;
  rulesetStatus: RulesetCompatibility["status"] | "pending";
  rulesetCompatible: boolean;
  serverStateSchemas: readonly string[];
  serverRoomFormats: readonly string[];
  serverRoomFeatures: readonly string[];
  negotiatedRoomFormats: readonly RoomFormatId[];
  snapshotIntervalMs: number;
  snapshots: OnlineSnapshot[];
  latestSnapshot: OnlineSnapshot | null;
  lastSnapshotTick: number;
  lastSnapshotSeq: number;
  decodedSnapshotState: BattleState | null;
  decodedSnapshotSeq: number;
  activeStateSchema: StateSchema | null;
  schemaCompatible: boolean;
  schemaError: SchemaError | null;
  lastSnapshotAckSentAt: number;
  lastAckedSnapshotSeq: number;
  lastSnapshotArriveAtMs: number;
  snapshotArrivalMs: number;
  snapshotArrivalJitterMs: number;
  snapshotLossRatio: number;
  snapshotReorderRatio: number;
}
export type Timeline = Readonly<Omit<TransportState, "pendingPings" | "pingTimer" | "decodedSnapshotState" | "snapshots"> & {
  snapshots: readonly OnlineSnapshot[];
}>;

export const DEFAULT_INTERP_MS = 120;
const MIN_INTERP_MS = 75;
const MAX_INTERP_MS = 280;
const SNAPSHOT_HISTORY_SECONDS = 6;
const PING_INTERVAL_MS = 1000;
const SNAPSHOT_ACK_INTERVAL_MS = 250;

export function createOnlineSnapshotTransport({
  nowMs,
  socketSend,
  updateConnectionUi,
  updateNetworkReadout = updateConnectionUi,
  log,
  isConnected = () => false,
  onPlayerId = () => {},
  allowedStateSchemas = SUPPORTED_STATE_SCHEMAS,
  declaredRoomFormats = ROOM_FORMAT_IDS,
  onStateSchemaError = () => {},
}: TransportOptions) {
  // 连接时钟、收包历史与差量基线只由传输模块持有。
  const state = { pendingPings: new Map<number, number>(), pingTimer: null } as TransportState;
  let snapshotsView: readonly OnlineSnapshot[] | null = Object.freeze([]);
  function invalidateSnapshotsView() {
    snapshotsView = null;
  }

  function resetConnectionState() {
    state.pingMs = 0;
    state.jitterMs = 0;
    state.interpDelayMs = DEFAULT_INTERP_MS;
    state.pingSeq = 0;
    state.pendingPings.clear();
    state.rttVarianceMs = 0;
    state.bestClockRttMs = Infinity;
    state.clockOffsetMs = 0;
    state.clockReady = false;
    state.serverTickRate = 30;
    state.serverSnapshotRate = 20;
    state.networkProtocolVersion = 1;
    state.serverRulesetVersion = "";
    state.rulesetStatus = "pending";
    state.rulesetCompatible = false;
    state.serverStateSchemas = Object.freeze([LEGACY_STATE_SCHEMA]);
    state.serverRoomFormats = Object.freeze(["duel"]);
    state.serverRoomFeatures = Object.freeze([]);
    state.negotiatedRoomFormats = resolveNegotiatedRoomFormats(["duel"], declaredRoomFormats);
    state.snapshotIntervalMs = 1000 / state.serverSnapshotRate;
  }

  function resetMatchState() {
    state.snapshots = [];
    snapshotsView = Object.freeze([]);
    state.latestSnapshot = null;
    state.lastSnapshotTick = 0;
    state.lastSnapshotSeq = 0;
    state.decodedSnapshotState = null;
    state.decodedSnapshotSeq = 0;
    state.activeStateSchema = null;
    state.schemaCompatible = true;
    state.schemaError = null;
    state.lastSnapshotAckSentAt = 0;
    state.lastAckedSnapshotSeq = 0;
    state.lastSnapshotArriveAtMs = 0;
    state.snapshotArrivalMs = 0;
    state.snapshotArrivalJitterMs = 0;
    state.snapshotLossRatio = 0;
    state.snapshotReorderRatio = 0;
  }

  function updateInterpolationDelay() {
    const baseBufferMs = Math.max(MIN_INTERP_MS, state.snapshotIntervalMs * 1.35);
    const latencyBudget = state.pingMs * 0.22;
    const jitterBudget = Math.max(state.rttVarianceMs, state.snapshotArrivalJitterMs, state.jitterMs) * 1.6;
    const lossBudget = state.snapshotLossRatio * state.snapshotIntervalMs * 1.6;
    const reorderBudget = state.snapshotReorderRatio * state.snapshotIntervalMs * 1.1;
    const target = baseBufferMs + latencyBudget + jitterBudget + lossBudget + reorderBudget + 20;
    const minDelay = Math.max(MIN_INTERP_MS, state.snapshotIntervalMs * 1.05);
    const maxDelay = Math.max(MAX_INTERP_MS, state.snapshotIntervalMs * 4.5);
    state.interpDelayMs = clamp(lerp(state.interpDelayMs, target, 0.28), minDelay, maxDelay);
    updateNetworkReadout();
  }

  function sendPingProbe() {
    if (!isConnected()) return;
    state.pingSeq += 1;
    const pingId = state.pingSeq;
    const clientTime = nowMs();
    state.pendingPings.set(pingId, clientTime);
    if (state.pendingPings.size > 40) {
      const oldestKey = state.pendingPings.keys().next().value;
      if (oldestKey !== undefined) state.pendingPings.delete(oldestKey);
    }
    socketSend({ type: "ping", pingId, clientTime });
  }

  function startPingLoop() {
    stopPingLoop();
    sendPingProbe();
    state.pingTimer = window.setInterval(sendPingProbe, PING_INTERVAL_MS);
  }

  function stopPingLoop() {
    if (state.pingTimer) {
      clearInterval(state.pingTimer);
      state.pingTimer = null;
    }
    state.pendingPings.clear();
  }

  function handlePong(message: Pong) {
    const receivedClientMs = nowMs();
    const pingId = Number(message.pingId);
    const fallbackSentMs = Number(message.clientTime) || 0;
    let sentClientMs = fallbackSentMs;
    if (Number.isInteger(pingId) && state.pendingPings.has(pingId)) {
      sentClientMs = state.pendingPings.get(pingId)!;
      state.pendingPings.delete(pingId);
    }
    if (!sentClientMs) return;
    const roundTripTime = receivedClientMs - sentClientMs;
    if (!Number.isFinite(roundTripTime) || roundTripTime <= 0 || roundTripTime > 5000) return;

    if (!Number.isFinite(state.pingMs) || state.pingMs <= 0) {
      state.pingMs = roundTripTime;
    } else {
      state.rttVarianceMs = lerp(state.rttVarianceMs, Math.abs(roundTripTime - state.pingMs), 0.22);
      state.pingMs = lerp(state.pingMs, roundTripTime, 0.28);
    }

    const serverReceivedMs = Number(message.serverRecvTime);
    const serverSentMs = Number(message.serverSendTime);
    const serverTimeMs = Number(message.serverTime);
    let offsetSample = null;
    if (Number.isFinite(serverReceivedMs) && Number.isFinite(serverSentMs)) {
      offsetSample = ((serverReceivedMs - sentClientMs) + (serverSentMs - receivedClientMs)) * 0.5;
    } else if (Number.isFinite(serverTimeMs)) {
      offsetSample = serverTimeMs + roundTripTime * 0.5 - receivedClientMs;
    }

    if (Number.isFinite(offsetSample)) {
      state.bestClockRttMs = Math.min(state.bestClockRttMs + 0.2, roundTripTime);
      if (!state.clockReady) {
        state.clockOffsetMs = offsetSample!;
        state.clockReady = true;
      } else {
        const tightSample = roundTripTime <= state.bestClockRttMs + 8;
        state.clockOffsetMs = lerp(state.clockOffsetMs, offsetSample!, tightSample ? 0.2 : 0.06);
      }
    }

    state.jitterMs = lerp(state.jitterMs, Math.max(state.rttVarianceMs, state.snapshotArrivalJitterMs), 0.18);
    updateInterpolationDelay();
    if (updateNetworkReadout !== updateConnectionUi) updateConnectionUi();
  }

  function handleConnected(message: Handshake) {
    onPlayerId(message.playerId || null);
    const build = String(message.build || "").trim();
    log(build ? t("服务器版本：{build}", { build }) : t("服务器版本信息缺失，可能仍在运行旧版服务端"));

    const tickRate = Number(message.tickRate);
    const snapshotRate = Number(message.snapshotRate);
    const snapshotIntervalMs = Number(message.snapshotIntervalMs);
    const protocolVersion = Number(message.protocolVersion);
    const rulesetCompatibility = evaluateRulesetCompatibility(message.rulesetVersion);
    state.serverRulesetVersion = rulesetCompatibility.remoteVersion;
    state.rulesetStatus = rulesetCompatibility.status;
    state.rulesetCompatible = rulesetCompatibility.compatible;
    if (rulesetCompatibility.status === "legacy") {
      log(t("服务器未声明规则版本，将使用旧版兼容模式"));
    } else if (!rulesetCompatibility.compatible) {
      log(t("规则版本不兼容：客户端 {client}，服务器 {server}", {
        client: RULESET_VERSION,
        server: rulesetCompatibility.remoteVersion,
      }));
    }
    state.networkProtocolVersion = Number.isInteger(protocolVersion) && protocolVersion >= 2 ? protocolVersion : 1;
    state.serverStateSchemas = Array.isArray(message.stateSchemas) && message.stateSchemas.length > 0
      ? Object.freeze(message.stateSchemas.filter((item) => typeof item === "string" && item.length > 0))
      : Object.freeze([LEGACY_STATE_SCHEMA]);
    state.serverRoomFormats = Array.isArray(message.roomFormats)
      ? Object.freeze(message.roomFormats.filter((item) => typeof item === "string" && item.length > 0))
      : Object.freeze(["duel"]);
    state.serverRoomFeatures = Array.isArray(message.roomFeatures)
      ? Object.freeze(message.roomFeatures.filter((item) => typeof item === "string" && item.length > 0))
      : Object.freeze([]);
    state.negotiatedRoomFormats = resolveNegotiatedRoomFormats(state.serverRoomFormats, declaredRoomFormats);
    if (Number.isFinite(tickRate) && tickRate >= 5) state.serverTickRate = tickRate;
    if (Number.isFinite(snapshotRate) && snapshotRate >= 2) {
      state.serverSnapshotRate = snapshotRate;
      state.snapshotIntervalMs = 1000 / state.serverSnapshotRate;
    } else if (Number.isFinite(snapshotIntervalMs) && snapshotIntervalMs >= 15) {
      state.snapshotIntervalMs = snapshotIntervalMs;
    }

    const serverTime = Number(message.serverTime);
    if (Number.isFinite(serverTime)) {
      state.clockOffsetMs = serverTime - nowMs();
      state.clockReady = true;
    }
    if (state.networkProtocolVersion >= 2) {
      const advertisedSchemas = Array.isArray(allowedStateSchemas)
        ? allowedStateSchemas.filter((item) => typeof item === "string" && item.length > 0)
        : [...SUPPORTED_STATE_SCHEMAS];
      const advertisedFormats = Array.isArray(declaredRoomFormats)
        ? declaredRoomFormats.filter((item) => typeof item === "string" && item.length > 0)
        : [...ROOM_FORMAT_IDS];
      socketSend({
        type: "protocol_hello",
        roomKinds: ["standard", "tournament"],
        protocolVersion: 2,
        rulesetVersion: RULESET_VERSION,
        stateSchemas: advertisedSchemas,
        roomFormats: advertisedFormats,
      });
    }
    updateInterpolationDelay();
    if (updateNetworkReadout !== updateConnectionUi) updateConnectionUi();
  }

  function handleRulesetMismatch(message: { serverRulesetVersion?: unknown }) {
    state.rulesetCompatible = false;
    state.rulesetStatus = "mismatch";
    state.serverRulesetVersion = String(message.serverRulesetVersion || state.serverRulesetVersion || "");
  }

  function updateSnapshotStats(snapshot: OnlineSnapshot) {
    if (state.lastSnapshotArriveAtMs > 0) {
      const arrivalGap = Math.max(0, snapshot.receivedAtMs - state.lastSnapshotArriveAtMs);
      state.snapshotArrivalMs = state.snapshotArrivalMs <= 0
        ? arrivalGap
        : lerp(state.snapshotArrivalMs, arrivalGap, 0.16);
      state.snapshotArrivalJitterMs = lerp(
        state.snapshotArrivalJitterMs,
        Math.abs(arrivalGap - state.snapshotIntervalMs),
        0.24,
      );
    }
    state.lastSnapshotArriveAtMs = snapshot.receivedAtMs;

    if (snapshot.tick < state.lastSnapshotTick) {
      state.snapshotReorderRatio = lerp(state.snapshotReorderRatio, 1, 0.16);
    } else {
      state.snapshotReorderRatio = lerp(state.snapshotReorderRatio, 0, 0.06);
      state.lastSnapshotTick = Math.max(state.lastSnapshotTick, snapshot.tick);
    }

    if (snapshot.snapshotSeq > 0) {
      if (state.lastSnapshotSeq > 0) {
        if (snapshot.snapshotSeq <= state.lastSnapshotSeq) {
          state.snapshotReorderRatio = lerp(state.snapshotReorderRatio, 1, 0.22);
        } else {
          const lost = Math.max(0, snapshot.snapshotSeq - state.lastSnapshotSeq - 1);
          state.snapshotLossRatio = lerp(state.snapshotLossRatio, lost > 0 ? clamp(lost / 3, 0, 1) : 0, 0.22);
        }
      }
      state.lastSnapshotSeq = Math.max(state.lastSnapshotSeq, snapshot.snapshotSeq);
    } else {
      state.snapshotLossRatio = lerp(state.snapshotLossRatio, 0, 0.04);
    }
    state.jitterMs = lerp(state.jitterMs, Math.max(state.rttVarianceMs, state.snapshotArrivalJitterMs), 0.16);
  }

  function insertSnapshot(snapshot: OnlineSnapshot) {
    const list = state.snapshots;
    const len = list.length;
    if (len === 0 || snapshot.tick > list[len - 1].tick) {
      // 常规顺序到达：O(1) 追加，避免每帧扫描与全量排序。
      list.push(snapshot);
    } else if (snapshot.tick === list[len - 1].tick) {
      list[len - 1] = snapshot;
    } else {
      const existingIndex = list.findIndex((item) => item.tick === snapshot.tick);
      if (existingIndex >= 0) list[existingIndex] = snapshot;
      else {
        list.push(snapshot);
        list.sort((left, right) => left.tick !== right.tick
          ? left.tick - right.tick
          : left.receivedAtMs - right.receivedAtMs);
      }
    }

    const latest = list[list.length - 1] || null;
    state.latestSnapshot = latest;
    if (!latest) {
      invalidateSnapshotsView();
      return;
    }
    const minimumTick = Math.max(0, latest.tick - Math.ceil(state.serverTickRate * SNAPSHOT_HISTORY_SECONDS));
    let dropCount = 0;
    while (dropCount < list.length && list[dropCount].tick < minimumTick) dropCount += 1;
    if (dropCount > 0) list.splice(0, dropCount);
    if (list.length > 260) list.splice(0, list.length - 260);
    invalidateSnapshotsView();
  }

  function rejectSchemaState(validation: BattleStateValidation) {
    const schemaError = freezePlainData({
      code: validation.code || "unsupported_state_schema",
      schema: validation.schema ?? null,
      message: validation.message || t("不支持的战斗状态协议版本，请刷新页面"),
    });
    state.schemaCompatible = false;
    state.schemaError = schemaError;
    state.activeStateSchema = null;
    state.snapshots = [];
    snapshotsView = Object.freeze([]);
    state.latestSnapshot = null;
    state.decodedSnapshotState = null;
    state.decodedSnapshotSeq = 0;
    log(t("战斗状态协议不兼容：{message}", { message: schemaError.message }));
    onStateSchemaError(schemaError);
    return null;
  }

  function decodeSnapshotState(message: SnapshotMessage): BattleState | null {
    const snapshotSeq = Number(message.snapshotSeq) || 0;
    if (message.type === "snapshot") {
      if (!message.state || typeof message.state !== "object") return null;
      const validation = validateBattleStateSchema(message.state, { allowedSchemas: allowedStateSchemas });
      if (!validation.ok) return rejectSchemaState(validation);
      state.decodedSnapshotState = freezePlainData(message.state as BattleState);
      state.decodedSnapshotSeq = snapshotSeq;
      state.activeStateSchema = validation.schema;
      state.schemaCompatible = true;
      state.schemaError = null;
      return message.state as BattleState;
    }
    if (message.type !== "snapshot_delta") return null;

    if (!state.schemaCompatible && state.schemaError) {
      return null;
    }

    const baseSnapshotSeq = Number(message.baseSnapshotSeq) || 0;
    if (!state.decodedSnapshotState || baseSnapshotSeq !== state.decodedSnapshotSeq) {
      socketSend({ type: "snapshot_resync", snapshotSeq: state.decodedSnapshotSeq });
      return null;
    }
    try {
      const patched = applyStatePatch(state.decodedSnapshotState, message.patch ?? null);
      const validation = validateBattleStateSchema(patched, { allowedSchemas: allowedStateSchemas });
      if (!validation.ok) return rejectSchemaState(validation);
      state.decodedSnapshotState = freezePlainData(patched as BattleState);
      state.decodedSnapshotSeq = snapshotSeq;
      state.activeStateSchema = validation.schema;
      state.schemaCompatible = true;
      state.schemaError = null;
      return state.decodedSnapshotState;
    } catch (_error) {
      state.decodedSnapshotState = null;
      state.decodedSnapshotSeq = 0;
      socketSend({ type: "snapshot_resync", snapshotSeq: 0 });
      return null;
    }
  }

  function sendSnapshotDeliveryAck(snapshotSeq: number, force = false) {
    if (state.networkProtocolVersion < 2 || !Number.isInteger(snapshotSeq) || snapshotSeq <= 0) return;
    const currentTime = nowMs();
    if (!force && currentTime - state.lastSnapshotAckSentAt < SNAPSHOT_ACK_INTERVAL_MS) return;
    if (socketSend({ type: "snapshot_ack", snapshotSeq })) {
      state.lastSnapshotAckSentAt = currentTime;
      state.lastAckedSnapshotSeq = snapshotSeq;
    }
  }

  function receiveSnapshot(message: SnapshotMessage): OnlineSnapshot | null {
    const snapshotRate = Number(message.snapshotRate);
    if (Number.isFinite(snapshotRate) && snapshotRate >= 2 && snapshotRate !== state.serverSnapshotRate) {
      state.serverSnapshotRate = snapshotRate;
      state.snapshotIntervalMs = 1000 / snapshotRate;
    }
    const decodedState = decodeSnapshotState(message);
    if (!decodedState) return null;

    const snapshotSeq = Number(message.snapshotSeq) || 0;
    sendSnapshotDeliveryAck(snapshotSeq, message.type === "snapshot");
    const simulationTime = Number(message.simTime) || 0;
    const tickValue = Number(message.tick);
    const tick = Number.isFinite(tickValue) && tickValue > 0
      ? Math.round(tickValue)
      : Math.max(0, Math.round(simulationTime * state.serverTickRate));
    const snapshot = {
      tick,
      simTime: simulationTime,
      serverTimeMs: Number(message.serverTime) || 0,
      snapshotSeq,
      receivedAtMs: nowMs(),
      state: decodedState,
      radar: freezePlainData(message.radar || null),
    };
    Object.freeze(snapshot);
    updateSnapshotStats(snapshot);
    insertSnapshot(snapshot);
    return snapshot;
  }

  resetConnectionState();
  resetMatchState();
  const publicKeys = Object.keys(state).filter((key) => !["pendingPings", "pingTimer", "decodedSnapshotState"].includes(key));
  const readState = Object.freeze(Object.defineProperties({}, Object.fromEntries(publicKeys.map((key) => [key, {
    enumerable: true,
    get: () => {
      if (key !== "snapshots") return state[key as keyof TransportState];
      if (!snapshotsView) snapshotsView = Object.freeze([...state.snapshots]);
      return snapshotsView;
    },
  }])))) as Timeline;

  function pruneBefore(targetTick: number) {
    const list = state.snapshots;
    const cutoff = targetTick - state.serverTickRate * 0.6;
    let dropCount = 0;
    while (list.length - dropCount > 4 && list[dropCount + 1].tick < cutoff) {
      dropCount += 1;
    }
    if (dropCount > 0) {
      list.splice(0, dropCount);
      invalidateSnapshotsView();
    }
  }

  return {
    state: readState,
    pruneBefore,
    sendPingProbe,
    handleConnected,
    handleRulesetMismatch,
    handlePong,
    receiveSnapshot,
    resetConnectionState,
    resetMatchState,
    startPingLoop,
    stopPingLoop,
    updateInterpolationDelay,
  };
}
