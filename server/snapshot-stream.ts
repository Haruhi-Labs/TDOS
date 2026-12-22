import { freezePlainData } from "../shared/data/plain-data.js";
import { SNAPSHOT_RATE } from "../shared/game/foundation/constants.js";
import { createStatePatch } from "../shared/network-patch.js";
import {
  CONGESTION_ACK_AGE_MS,
  CONGESTION_BUFFERED_BYTES,
  CONGESTION_INFLIGHT_SNAPSHOTS,
  MAX_DELTA_TO_FULL_RATIO,
  MAX_SNAPSHOT_BUFFERED_BYTES,
  PLAYER_STREAM_DIVISORS,
  SEVERE_CONGESTION_ACK_AGE_MS,
  SEVERE_CONGESTION_BUFFERED_BYTES,
  SEVERE_CONGESTION_INFLIGHT_SNAPSHOTS,
  SNAPSHOT_KEYFRAME_INTERVAL,
  SPECTATOR_STREAM_DIVISORS,
  STREAM_RECOVERY_STABLE_MS,
} from "./config.js";
import type { WebSocket } from "ws";
import type { BattleState } from "../shared/protocol/battle-state.types.js";

type Recipient = { ws: WebSocket; networkProtocolVersion: number };
type StreamStats = Record<"streamTierChanges" | "skippedSnapshots" | "snapshotMessages" | "snapshotRawBytes" | "keyframes" | "deltas", number>;
type Delivery = { viewKey?: string } & (
  | { spectating: true; ackSeq?: 0; radar?: never }
  | { spectating?: false; ackSeq?: number; radar?: object | null }
);
export type SnapshotFrame = Readonly<{
  roomId: string;
  roomSnapshotSeq: number;
  tick: number;
  simTime: number;
  serverTime: number;
  state: BattleState;
  stateBytes: number;
  stateText?: string;
}>;
type SnapshotHeader = {
  roomId: string;
  snapshotSeq: number;
  serverFrame: number;
  tick: number;
  simTime: number;
  serverTime: number;
  snapshotRate: number;
  streamTier: number;
  ackSeq: number;
  spectating?: true;
  radar?: object;
};
type Stream = {
  sequence: number;
  lastState: BattleState | null;
  lastStateBytes?: number;
  lastRoomSnapshotSeq: number;
  lastKeyframeRoomSeq: number;
  lastKeyframeSeq: number;
  lastKeyframeBytes: number;
  forceKeyframe: boolean;
  rateTier: number;
  phase: number;
  lastDeliveryAckSeq: number;
  lastDeliveryAckAt: number;
  healthySince: number;
};

export function createSnapshotStream({ networkStats, now = Date.now }: { networkStats: StreamStats; now?: () => number }) {
  let nextSnapshotStreamPhase = 0;
  const streams = new WeakMap<Recipient, Stream>();
  const framePatches = new WeakMap<SnapshotFrame, Map<string, string>>();
  const frameTexts = new WeakMap<SnapshotFrame, string>();

  function send(ws: WebSocket, payload: unknown) {
    if (!ws || ws.readyState !== 1) {
      return;
    }
    ws.send(JSON.stringify(payload));
  }
  
  function sendToPlayer(player: Recipient | null, payload: unknown) {
    if (!player) {
      return;
    }
    send(player.ws, payload);
  }
  
  function resetSnapshotStream(player: Recipient) {
    if (!player) {
      return;
    }
    nextSnapshotStreamPhase += 1;
    streams.set(player, {
      sequence: 0,
      lastState: null,
      lastRoomSnapshotSeq: 0,
      lastKeyframeRoomSeq: 0,
      lastKeyframeSeq: 0,
      lastKeyframeBytes: 0,
      forceKeyframe: true,
      rateTier: 0,
      phase: nextSnapshotStreamPhase,
      lastDeliveryAckSeq: 0,
      lastDeliveryAckAt: now(),
      healthySince: 0,
    });
  }
  
  function requestKeyframe(player: Recipient) {
    const stream = streams.get(player);
    if (stream) stream.forceKeyframe = true;
  }

  function upgradeProtocol(player: Recipient) {
    const stream = streams.get(player);
    if (!stream) return;
    stream.forceKeyframe = true;
    stream.lastState = null;
    // 握手前的兼容全量帧不要求客户端补交到达确认。
    stream.lastDeliveryAckSeq = stream.sequence;
    stream.lastDeliveryAckAt = now();
  }

  function acknowledge(player: Recipient, sequence: number) {
    const stream = streams.get(player);
    if (!stream || !Number.isInteger(sequence) || sequence <= stream.lastDeliveryAckSeq || sequence > stream.sequence) return false;
    stream.lastDeliveryAckSeq = sequence;
    stream.lastDeliveryAckAt = now();
    return true;
  }

  function rateTierFor(player: Recipient) {
    return streams.get(player)?.rateTier || 0;
  }

  function streamDivisors(options: Delivery) {
    return options.spectating ? SPECTATOR_STREAM_DIVISORS : PLAYER_STREAM_DIVISORS;
  }
  
  function updateStreamCongestion(player: Recipient, now: number, options: Delivery, frame: SnapshotFrame) {
    const stream = streams.get(player)!;
    const bufferedBytes = Number(player.ws.bufferedAmount) || 0;
    const inFlight = Math.max(0, stream.sequence - stream.lastDeliveryAckSeq);
    // 已全部确认时没有在途数据，等待阶段即使很久没有新 ACK 也不属于拥塞。
    const ackAge = inFlight > 0 ? Math.max(0, now - stream.lastDeliveryAckAt) : 0;
    // 仅在大型关键帧实际仍在途未确认时，临时放宽单帧排队门槛；
    // 关键帧确认后立即恢复常规差量阈值，避免多帧差量积压被掩盖。
    const keyframeInFlight = stream.lastKeyframeSeq > stream.lastDeliveryAckSeq && stream.lastKeyframeBytes > 0;
    const bufferedLimit = keyframeInFlight
      ? Math.min(
          SEVERE_CONGESTION_BUFFERED_BYTES / 2,
          Math.max(CONGESTION_BUFFERED_BYTES, Math.ceil(1.25 * stream.lastKeyframeBytes)),
        )
      : CONGESTION_BUFFERED_BYTES;
    const severe =
      bufferedBytes >= SEVERE_CONGESTION_BUFFERED_BYTES ||
      inFlight >= SEVERE_CONGESTION_INFLIGHT_SNAPSHOTS ||
      ackAge >= SEVERE_CONGESTION_ACK_AGE_MS;
    const congested =
      severe ||
      bufferedBytes >= bufferedLimit ||
      inFlight >= CONGESTION_INFLIGHT_SNAPSHOTS ||
      ackAge >= CONGESTION_ACK_AGE_MS;
    const maxTier = streamDivisors(options).length - 1;
    const previousTier = stream.rateTier;
  
    if (severe && stream.rateTier < maxTier) {
      stream.rateTier = maxTier;
      stream.healthySince = 0;
    } else if (congested && stream.rateTier < 1) {
      stream.rateTier = 1;
      stream.healthySince = 0;
    } else if (congested) {
      stream.healthySince = 0;
    } else {
      const healthy =
        bufferedBytes < 8 * 1024 &&
        inFlight <= 5 &&
        ackAge < 800;
      if (!healthy || stream.rateTier <= 0) {
        stream.healthySince = 0;
      } else if (!stream.healthySince) {
        stream.healthySince = now;
      } else if (now - stream.healthySince >= STREAM_RECOVERY_STABLE_MS) {
        stream.rateTier -= 1;
        stream.healthySince = 0;
      }
    }
    if (stream.rateTier !== previousTier) {
      networkStats.streamTierChanges += 1;
    }
  }
  
  function sendSnapshotToPlayer(player: Recipient, frame: SnapshotFrame, options: Delivery = {}) {
    if (!player || !player.ws || player.ws.readyState !== 1) {
      return false;
    }
    // 战场快照是可替换状态，不应在慢连接上无限排队。积压超过阈值时直接跳过旧帧，
    // 等发送缓冲恢复后再下发最新快照，避免延迟从数百毫秒滚成数秒并拖高进程内存。
    if (player.ws.bufferedAmount > MAX_SNAPSHOT_BUFFERED_BYTES) {
      networkStats.skippedSnapshots += 1;
      if (streams.get(player)) {
        streams.get(player)!.forceKeyframe = true;
      }
      return false;
    }
  
    if (!streams.get(player)) {
      resetSnapshotStream(player);
    }
    const stream = streams.get(player)!;
    const currentTime = now();
    const supportsDeltaProtocol = Number(player.networkProtocolVersion) >= 2;
    if (supportsDeltaProtocol) {
      updateStreamCongestion(player, currentTime, options, frame);
    } else {
      stream.rateTier = 0;
      stream.healthySince = 0;
    }
    const divisors = streamDivisors(options);
    const divisor = divisors[Math.min(stream.rateTier, divisors.length - 1)];
    if (!stream.forceKeyframe && frame.roomSnapshotSeq % divisor !== stream.phase % divisor) {
      return false;
    }
    const snapshotSeq = stream.sequence + 1;
    const header: SnapshotHeader = {
      roomId: frame.roomId,
      snapshotSeq,
      serverFrame: frame.roomSnapshotSeq,
      tick: frame.tick,
      simTime: frame.simTime,
      serverTime: frame.serverTime,
      snapshotRate: SNAPSHOT_RATE / divisor,
      streamTier: stream.rateTier,
      ackSeq: Number(options.ackSeq) || 0,
    };
    if (options.spectating) {
      header.spectating = true;
    }
    // 长门雷达回波属于席位私有的间接情报，不进入共享 state / 差量缓存；
    // 只有该长门玩家自己的消息头携带回波；公开 state 仅含不带回波的 radarSweep。
    if (options.radar) {
      header.radar = options.radar;
    }
  
    const keyframeDue =
      !supportsDeltaProtocol ||
      stream.forceKeyframe ||
      !stream.lastState ||
      frame.roomSnapshotSeq - stream.lastKeyframeRoomSeq >= SNAPSHOT_KEYFRAME_INTERVAL;
    let serialized = null;
    let serializedBytes = 0;
    let keyframe = keyframeDue;
  
    if (!keyframeDue) {
      const baseRoomSeq = stream.lastRoomSnapshotSeq;
      const cacheKey = `${String(options.viewKey || "shared")}:${baseRoomSeq}`;
      if (!framePatches.has(frame)) framePatches.set(frame, new Map());
      const patchCache = framePatches.get(frame)!;
      let patchText = patchCache.get(cacheKey);
      if (!patchCache.has(cacheKey)) {
        // 同一房间、同一视图权限与基线序号的连接复用差量 JSON 文本，
        // 避免连接数增加后重复遍历及序列化战场状态，并隔离不同权限视图。
        patchText = JSON.stringify(createStatePatch(stream.lastState, frame.state));
        patchCache.set(cacheKey, patchText);
      }
      const deltaHeader = JSON.stringify({
        type: "snapshot_delta", ...header, baseSnapshotSeq: stream.sequence,
      });
      const deltaText = deltaHeader.slice(0, -1) + ',"patch":' + patchText + '}';
      const privateBytes = options.radar ? Buffer.byteLength(JSON.stringify(options.radar)) : 0;
      const deltaBytes = Buffer.byteLength(deltaText);
      if (deltaBytes <= (frame.stateBytes + privateBytes) * MAX_DELTA_TO_FULL_RATIO) {
        serialized = deltaText;
        serializedBytes = deltaBytes;
      } else {
        keyframe = true;
      }
    }
  
    if (!serialized) {
      let stateText = frame.stateText ?? frameTexts.get(frame);
      if (stateText === undefined) {
        stateText = JSON.stringify(frame.state);
        frameTexts.set(frame, stateText);
      }
      const fullHeader = JSON.stringify({ type: "snapshot", ...header });
      serialized = fullHeader.slice(0, -1) + ',"state":' + stateText + '}';
      serializedBytes = Buffer.byteLength(serialized);
    }
  
    player.ws.send(serialized);
    networkStats.snapshotMessages += 1;
    networkStats.snapshotRawBytes += serializedBytes;
    if (keyframe) {
      networkStats.keyframes += 1;
    } else {
      networkStats.deltas += 1;
    }
    stream.sequence = snapshotSeq;
    stream.lastState = freezePlainData(frame.state);
    stream.lastStateBytes = frame.stateBytes;
    stream.lastRoomSnapshotSeq = frame.roomSnapshotSeq;
    stream.forceKeyframe = false;
    if (keyframe) {
      stream.lastKeyframeRoomSeq = frame.roomSnapshotSeq;
      stream.lastKeyframeSeq = snapshotSeq;
      stream.lastKeyframeBytes = serializedBytes;
    }
    return true;
  }
  

  return { send, sendToPlayer, resetSnapshotStream, sendSnapshotToPlayer, requestKeyframe, upgradeProtocol, acknowledge, rateTierFor };
}
