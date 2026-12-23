import { execFile } from "node:child_process";
import { spawnTestServer } from "./fixtures/game-server.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { cpus, arch, platform, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import WebSocket from "ws";
const { applyStatePatch } = await import("../shared/network-patch.js");

const { getRoomFormat, ROOM_FORMAT_IDS, SUPPORTED_STATE_SCHEMAS } = await import("../shared/protocol/room-formats.js");
const { RULESET_VERSION } = await import("../shared/protocol/ruleset-version.js");

const execFileAsync = promisify(execFile);

function positiveInteger(value: unknown, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function percentile(values: number[], ratio: number) {
  if (!values.length) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))];
}

function round(value: number, digits = 2) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseArg(name: string, fallback = "") {
  const prefix = `--${name}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  if (found) return found.slice(prefix.length);
  if (process.argv.includes(`--${name}`)) return "1";
  return fallback;
}

const DENSE_LOADOUTS = [
  { main: "yuki", sub1: "bunny_haruhi", sub2: "asakura" },
  { main: "koizumi", sub1: "haruhi", sub2: "shamisen" },
  { main: "future1096", sub1: "kyon", sub2: "tsuruya" },
  { main: "bunny_haruhi", sub1: "koizumi", sub2: "shamisen" },
  { main: "yuki", sub1: "asakura", sub2: "haruhi" },
  { main: "tsuruya", sub1: "future1096", sub2: "kyon" },
];

const configuredUrl = String(process.env.NETWORK_WS_URL || "").trim();
const shouldStartServer = !configuredUrl;
const matrixRequested = parseArg("matrix") === "1" || String(process.env.NETWORK_FORMAT || "").trim().toLowerCase() === "matrix";
const aiFillRequested = parseArg("ai-fill") === "1";
const requestedFormat = (parseArg("format") || String(process.env.NETWORK_FORMAT || "duel")).trim().toLowerCase();
const defaultRoomCount = positiveInteger(process.env.NETWORK_ROOMS, matrixRequested ? 1 : 3);
const defaultSpectatorsPerRoom = positiveInteger(process.env.NETWORK_SPECTATORS_PER_ROOM, matrixRequested ? 2 : 4);
const defaultDurationSeconds = positiveInteger(process.env.NETWORK_DURATION_SECONDS, matrixRequested ? 8 : 15);
const defaultFfaPlayers = Math.max(3, Math.min(6, positiveInteger(process.env.NETWORK_FFA_PLAYERS, 6)));
const unackedClientCount = Math.max(0, Number(process.env.NETWORK_UNACKED_CLIENTS) || 0);
const ackRecoverySeconds = Math.max(0, Number(process.env.NETWORK_ACK_RECOVERY_SECONDS) || 0);
const dropDeltaClientCount = Math.max(0, Number(process.env.NETWORK_DROP_DELTA_CLIENTS) || 0);
const legacyClientCount = Math.max(0, Number(process.env.NETWORK_LEGACY_CLIENTS) || 0);
const radarLoadoutEnabled = String(process.env.NETWORK_RADAR_LOADOUT || "") === "1";
const denseRolesEnv = process.env.NETWORK_DENSE_ROLES;

type Message = {
  type: string;
  protocolVersion?: number;
  room: { roomId: string; status: string; players: { isBot?: boolean; playerId?: string; ready?: boolean; seat: string; loadout?: object }[] };
  self?: { seat?: string; spectating?: boolean };
};
type Waiter = {
  predicate: (message: Message) => boolean;
  resolve: (message: Message) => void;
  timer: NodeJS.Timeout;
};
type Metrics = Record<string, number>;
type ProcessSample = { cpu: number; rssMb: number };

class LoadClient {
  declare wsUrl: string;
  declare role: string;
  declare roomIndex: number;
  declare index: number;
  declare ws: (WebSocket & { _socket?: { bytesRead: number } }) | null;
  declare messages: Message[];
  declare waiters: Set<Waiter>;
  declare measuring: boolean;
  declare startWireBytes: number;
  declare snapshotRawBytes: number;
  declare keyframeRawBytes: number;
  declare deltaRawBytes: number;
  declare snapshotCount: number;
  declare snapshotArrivalTimes: number[];
  declare snapshotSeqs: number[];
  declare keyframeCount: number;
  declare deltaCount: number;
  declare decodedState: import('../shared/protocol/battle-state.types.js').BattleState & {seatOrder?: readonly string[]} | null;
  declare decodedSeq: number;
  declare protocolError: string | null;
  declare deliveryAckEnabled: boolean;
  declare lastDeliveryAckAt: number;
  declare snapshotRates: number[];
  declare streamTiers: number[];
  declare dropNextDelta: boolean;
  declare droppedDelta: boolean;
  declare resyncRequests: number;
  declare protocolNegotiationEnabled: boolean;
  declare networkProtocolVersion: number;
  declare inputSeq: number;
  declare pendingInputSentAt: Map<number, number>;
  declare inputAckLatenciesMs: number[];
  declare observedSeatCounts: Set<number>;
  declare missingSeatDetected: boolean;
  declare expectedSeatsPerRoom: number;

  constructor(wsUrl: string, role: string, roomIndex: number, index: number) {
    this.wsUrl = wsUrl;
    this.role = role;
    this.roomIndex = roomIndex;
    this.index = index;
    this.ws = null;
    this.messages = [];
    this.waiters = new Set();
    this.measuring = false;
    this.startWireBytes = 0;
    this.snapshotRawBytes = 0;
    this.keyframeRawBytes = 0;
    this.deltaRawBytes = 0;
    this.snapshotCount = 0;
    this.snapshotArrivalTimes = [];
    this.snapshotSeqs = [];
    this.keyframeCount = 0;
    this.deltaCount = 0;
    this.decodedState = null;
    this.decodedSeq = 0;
    this.protocolError = null;
    this.deliveryAckEnabled = true;
    this.lastDeliveryAckAt = 0;
    this.snapshotRates = [];
    this.streamTiers = [];
    this.dropNextDelta = false;
    this.droppedDelta = false;
    this.resyncRequests = 0;
    this.protocolNegotiationEnabled = true;
    this.networkProtocolVersion = 1;
    this.inputSeq = 0;
    this.pendingInputSentAt = new Map();
    this.inputAckLatenciesMs = [];
    this.observedSeatCounts = new Set();
    this.missingSeatDetected = false;
    this.expectedSeatsPerRoom = 2;
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl, {
      perMessageDeflate: true,
    });
    this.ws.on("message", (data) => {
      const raw = String(data);
      let message = null;
      try {
        message = JSON.parse(raw);
      } catch (_error) {
        return;
      }
      this.messages.push(message);
      if (this.messages.length > 200) {
        this.messages.splice(0, this.messages.length - 200);
      }
      if (this.measuring && message.type === "snapshot_delta" && this.dropNextDelta && !this.droppedDelta) {
        // 模拟浏览器漏掉一帧解码：下一帧应检测基线不连续并请求关键帧。
        this.droppedDelta = true;
        return;
      }
      const now = performance.now();
      if (message.type === "snapshot") {
        this.decodedState = message.state;
        this.decodedSeq = Number(message.snapshotSeq) || 0;
      } else if (message.type === "snapshot_delta") {
        const baseSeq = Number(message.baseSnapshotSeq) || 0;
        if (!this.decodedState || baseSeq !== this.decodedSeq) {
          this.resyncRequests += 1;
          if (this.resyncRequests > 3 || this.ws?.readyState !== WebSocket.OPEN) {
            this.protocolError = `差量基线反复不连续：需要 ${baseSeq}，本地为 ${this.decodedSeq}`;
          } else {
            this.send({
              type: "snapshot_resync",
              snapshotSeq: this.decodedSeq,
            });
          }
          return;
        }
        try {
          this.decodedState = applyStatePatch(this.decodedState, message.patch ?? null) as typeof this.decodedState;
          this.decodedSeq = Number(message.snapshotSeq) || 0;
        } catch (error) {
          this.protocolError = error instanceof Error ? error.message : String(error);
        }
      }

      if (message.type === "snapshot" || message.type === "snapshot_delta") {
        const ackSeq = Number(message.ackSeq) || 0;
        if (ackSeq > 0 && this.pendingInputSentAt.size > 0) {
          for (const [seq, sentAt] of [...this.pendingInputSentAt.entries()]) {
            if (seq <= ackSeq) {
              this.inputAckLatenciesMs.push(Math.max(0, now - sentAt));
              this.pendingInputSentAt.delete(seq);
            }
          }
        }
        if (this.decodedState?.teams) {
          const seatCount = Array.isArray(this.decodedState.seatOrder)
            ? this.decodedState.seatOrder.length
            : Object.keys(this.decodedState.teams).length;
          this.observedSeatCounts.add(seatCount);
          if (seatCount !== this.expectedSeatsPerRoom) {
            this.missingSeatDetected = true;
          }
        }
      }

      if (this.measuring && (message.type === "snapshot" || message.type === "snapshot_delta")) {
        const byteLen = Buffer.byteLength(raw);
        this.snapshotRawBytes += byteLen;
        this.snapshotCount += 1;
        this.snapshotArrivalTimes.push(now);
        this.snapshotSeqs.push(Number(message.snapshotSeq) || 0);
        this.snapshotRates.push(Number(message.snapshotRate) || 0);
        this.streamTiers.push(Number(message.streamTier) || 0);
        if (message.type === "snapshot") {
          this.keyframeCount += 1;
          this.keyframeRawBytes += byteLen;
        } else {
          this.deltaCount += 1;
          this.deltaRawBytes += byteLen;
        }
      }
      if (
        this.deliveryAckEnabled &&
        this.networkProtocolVersion >= 2 &&
        !this.protocolError &&
        this.ws?.readyState === WebSocket.OPEN &&
        (message.type === "snapshot" || message.type === "snapshot_delta")
      ) {
        if (message.type === "snapshot" || now - this.lastDeliveryAckAt >= 200) {
          this.send({
            type: "snapshot_ack",
            snapshotSeq: Number(message.snapshotSeq) || 0,
          });
          this.lastDeliveryAckAt = now;
        }
      }
      for (const waiter of [...this.waiters]) {
        if (waiter.predicate(message)) {
          this.waiters.delete(waiter);
          clearTimeout(waiter.timer);
          waiter.resolve(message);
        }
      }
    });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`连接超时：${this.role}-${this.roomIndex}-${this.index}`)), 5000);
      this.ws!.once("open", () => {
        clearTimeout(timer);
        resolve();
      });
      this.ws!.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    const connected = await this.waitFor((message) => message.type === "connected");
    if (this.protocolNegotiationEnabled && Number(connected.protocolVersion) >= 2) {
      this.networkProtocolVersion = 2;
      this.send({
        type: "protocol_hello",
        protocolVersion: 2,
        rulesetVersion: RULESET_VERSION,
        roomKinds: ["standard", "tournament"],
        stateSchemas: [...SUPPORTED_STATE_SCHEMAS],
        roomFormats: [...ROOM_FORMAT_IDS],
      });
    }
  }

  send(payload: object) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error(`连接未就绪：${this.role}-${this.roomIndex}-${this.index}`);
    }
    this.ws.send(JSON.stringify(payload));
  }

  sendTrackedInput(action: import('../shared/protocol/match-actions.js').MatchAction) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this.inputSeq += 1;
    this.pendingInputSentAt.set(this.inputSeq, performance.now());
    this.send({ type: "input", seq: this.inputSeq, action });
  }

  waitFor(predicate: Waiter['predicate'], timeoutMs = 8000) {
    const existing = [...this.messages].reverse().find(predicate);
    if (existing) {
      return Promise.resolve(existing);
    }
    return new Promise<Message>((resolve, reject) => {
      const waiter = {
        predicate,
        resolve,
        timer: setTimeout(() => {
          this.waiters.delete(waiter);
          reject(new Error(`等待服务器消息超时：${this.role}-${this.roomIndex}-${this.index}`));
        }, timeoutMs),
      };
      this.waiters.add(waiter);
    });
  }

  beginMeasure() {
    this.measuring = true;
    this.startWireBytes = Number(this.ws?._socket?.bytesRead) || 0;
    this.snapshotRawBytes = 0;
    this.keyframeRawBytes = 0;
    this.deltaRawBytes = 0;
    this.snapshotCount = 0;
    this.snapshotArrivalTimes = [];
    this.snapshotSeqs = [];
    this.keyframeCount = 0;
    this.deltaCount = 0;
    this.snapshotRates = [];
    this.streamTiers = [];
    this.inputAckLatenciesMs = [];
    this.pendingInputSentAt.clear();
  }

  finishMeasure() {
    this.measuring = false;
    const endWireBytes = Number(this.ws?._socket?.bytesRead) || this.startWireBytes;
    const gaps = [];
    for (let i = 1; i < this.snapshotArrivalTimes.length; i += 1) {
      gaps.push(this.snapshotArrivalTimes[i] - this.snapshotArrivalTimes[i - 1]);
    }
    let maxSeqGap = 0;
    for (let i = 1; i < this.snapshotSeqs.length; i += 1) {
      maxSeqGap = Math.max(maxSeqGap, this.snapshotSeqs[i] - this.snapshotSeqs[i - 1]);
    }
    return {
      role: this.role,
      wireBytes: Math.max(0, endWireBytes - this.startWireBytes),
      snapshotRawBytes: this.snapshotRawBytes,
      keyframeRawBytes: this.keyframeRawBytes,
      deltaRawBytes: this.deltaRawBytes,
      snapshotCount: this.snapshotCount,
      arrivalP50Ms: percentile(gaps, 0.5),
      arrivalP95Ms: percentile(gaps, 0.95),
      arrivalMaxMs: gaps.length ? Math.max(...gaps) : 0,
      maxSeqGap,
      keyframes: this.keyframeCount,
      deltas: this.deltaCount,
      protocolError: this.protocolError,
      resyncRequests: this.resyncRequests,
      protocolVersion: this.networkProtocolVersion,
      minSnapshotRate: this.snapshotRates.length ? Math.min(...this.snapshotRates) : 0,
      maxSnapshotRate: this.snapshotRates.length ? Math.max(...this.snapshotRates) : 0,
      finalSnapshotRate: this.snapshotRates.at(-1) || 0,
      maxStreamTier: Math.max(0, ...this.streamTiers),
      inputAckLatenciesMs: [...this.inputAckLatenciesMs],
      missingSeatDetected: this.missingSeatDetected,
      observedSeatCounts: [...this.observedSeatCounts],
    };
  }

  close() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      this.ws.terminate();
    }
  }
}

async function sampleServerProcess(serverProc: import("node:child_process").ChildProcess | null, samples: ProcessSample[]) {
  if (!serverProc || serverProc.exitCode !== null) {
    return;
  }
  try {
    const { stdout } = await execFileAsync("ps", ["-o", "%cpu=,rss=", "-p", String(serverProc.pid)]);
    const [cpuRaw, rssRaw] = stdout.trim().split(/\s+/);
    const cpu = Number(cpuRaw);
    const rssKb = Number(rssRaw);
    if (Number.isFinite(cpu) && Number.isFinite(rssKb)) {
      samples.push({ cpu, rssMb: rssKb / 1024 });
    }
  } catch (_error) {
    // 压测结果仍可使用网络数据，进程采样失败不应中断整轮测试。
  }
}

function summarize(results: ReturnType<LoadClient['finishMeasure']>[], role: string, durationSeconds: number) {
  const selected = results.filter((item) => item.role === role);
  const wireBytes = selected.reduce((sum, item) => sum + item.wireBytes, 0);
  const rawBytes = selected.reduce((sum, item) => sum + item.snapshotRawBytes, 0);
  const keyframeRawBytes = selected.reduce((sum, item) => sum + item.keyframeRawBytes, 0);
  const deltaRawBytes = selected.reduce((sum, item) => sum + item.deltaRawBytes, 0);
  const keyframes = selected.reduce((sum, item) => sum + item.keyframes, 0);
  const deltas = selected.reduce((sum, item) => sum + item.deltas, 0);
  const snapshots = selected.reduce((sum, item) => sum + item.snapshotCount, 0);
  const allAckLatencies = selected.flatMap((item) => item.inputAckLatenciesMs || []);
  return {
    connections: selected.length,
    snapshots,
    snapshotsPerSecondPerConnection: round(snapshots / Math.max(1, selected.length) / durationSeconds),
    wireKBpsTotal: round(wireBytes / durationSeconds / 1024),
    rawKBpsTotal: round(rawBytes / durationSeconds / 1024),
    wireBytesPerSnapshot: snapshots ? round(wireBytes / snapshots) : 0,
    rawBytesPerSnapshot: snapshots ? round(rawBytes / snapshots) : 0,
    keyframeBytesAvg: keyframes ? round(keyframeRawBytes / keyframes) : 0,
    deltaBytesAvg: deltas ? round(deltaRawBytes / deltas) : 0,
    arrivalP95Ms: round(percentile(selected.map((item) => item.arrivalP95Ms), 0.95)),
    arrivalMaxMs: round(Math.max(0, ...selected.map((item) => item.arrivalMaxMs))),
    maxSeqGap: Math.max(0, ...selected.map((item) => item.maxSeqGap)),
    keyframes,
    deltas,
    minSnapshotRate: selected.length ? Math.min(...selected.map((item) => item.minSnapshotRate)) : 0,
    maxSnapshotRate: selected.length ? Math.max(...selected.map((item) => item.maxSnapshotRate)) : 0,
    minFinalSnapshotRate: selected.length ? Math.min(...selected.map((item) => item.finalSnapshotRate)) : 0,
    maxFinalSnapshotRate: selected.length ? Math.max(...selected.map((item) => item.finalSnapshotRate)) : 0,
    maxStreamTier: Math.max(0, ...selected.map((item) => item.maxStreamTier)),
    resyncRequests: selected.reduce((sum, item) => sum + item.resyncRequests, 0),
    legacyConnections: selected.filter((item) => item.protocolVersion < 2).length,
    missingSeatConnections: selected.filter((item) => item.missingSeatDetected).length,
    ...(role === "player"
      ? {
          inputAckP50Ms: round(percentile(allAckLatencies, 0.5)),
          inputAckP95Ms: round(percentile(allAckLatencies, 0.95)),
          inputAckMaxMs: round(allAckLatencies.length ? Math.max(...allAckLatencies) : 0),
          inputAckSamples: allAckLatencies.length,
        }
      : {}),
  };
}

function summarizeServerMetrics(metricEvents: Metrics[]) {
  if (!metricEvents.length) {
    return {
      samples: 0,
      tickCountTotal: 0,
      tickMedianMs: 0,
      tickP95Ms: 0,
      tickMaxMs: 0,
      eventLoopDelayP50Ms: 0,
      eventLoopDelayP95Ms: 0,
      eventLoopDelayMaxMs: 0,
      catchUpTicksTotal: 0,
      maxLoopTicks: 0,
      maxBufferedBytes: 0,
    };
  }
  const medians = metricEvents.map((m) => Number(m.tickMedianMs) || 0).filter((v) => v > 0);
  const p95s = metricEvents.map((m) => Number(m.tickP95Ms) || 0).filter((v) => v > 0);
  const eldP50s = metricEvents.map((m) => Number(m.eventLoopDelayP50Ms) || 0).filter((v) => v > 0);
  const eldP95s = metricEvents.map((m) => Number(m.eventLoopDelayP95Ms) || 0).filter((v) => v > 0);
  return {
    samples: metricEvents.length,
    tickCountTotal: metricEvents.reduce((sum, m) => sum + (Number(m.tickCount) || 0), 0),
    tickMedianMs: round(percentile(medians, 0.5), 3),
    tickP95Ms: round(percentile(p95s, 0.95), 3),
    tickMaxMs: round(Math.max(0, ...metricEvents.map((m) => Number(m.tickMaxMs) || 0)), 3),
    eventLoopDelayP50Ms: round(percentile(eldP50s, 0.5), 3),
    eventLoopDelayP95Ms: round(percentile(eldP95s, 0.95), 3),
    eventLoopDelayMaxMs: round(Math.max(0, ...metricEvents.map((m) => Number(m.eventLoopDelayMaxMs) || 0)), 3),
    catchUpTicksTotal: metricEvents.reduce((sum, m) => sum + (Number(m.catchUpTicks) || 0), 0),
    maxLoopTicks: Math.max(0, ...metricEvents.map((m) => Number(m.maxLoopTicks) || 0)),
    maxBufferedBytes: Math.max(0, ...metricEvents.map((m) => Number(m.maxBufferedBytes) || 0)),
  };
}

async function runSingleScenario({
  formatId,
  roomCount,
  playersPerRoom,
  spectatorsPerRoom,
  durationSeconds,
  denseRoles,
  aiFillMode = false,
  roomKind = "standard",
  humanPlayersPerRoom = null,
  forceLocalServer = false,
}: { formatId: string; roomCount: number; playersPerRoom?: number; spectatorsPerRoom: number; durationSeconds: number;
  denseRoles: boolean; aiFillMode?: boolean; roomKind?: string; humanPlayersPerRoom?: number | null; forceLocalServer?: boolean }) {
  const format = getRoomFormat(formatId);
  if (!format) {
    throw new Error(`不支持的压测玩法格式：${formatId}`);
  }
  const actualPlayersPerRoom = formatId === "ffa"
    ? Math.max(format.minPlayers, Math.min(format.maxPlayers, playersPerRoom || defaultFfaPlayers))
    : format.capacity;
  const actualHumanPlayers = humanPlayersPerRoom !== null
    ? humanPlayersPerRoom
    : actualPlayersPerRoom;
  const expectedAiSeatsPerRoom = aiFillMode ? Math.max(0, actualPlayersPerRoom - actualHumanPlayers) : 0;
  const isTournamentHost = roomKind === "tournament";
  const localPort = positiveInteger(process.env.NETWORK_PORT, 23000 + Math.floor(Math.random() * 1500));
  const useLocalServer = forceLocalServer || shouldStartServer;
  const wsUrl = useLocalServer ? `ws://127.0.0.1:${localPort}` : configuredUrl;

  let localServer: ReturnType<typeof spawnTestServer> | null = null;
  let localStatisticsDataDir = null;
  const serverMetricEvents: Metrics[] = [];
  const clients: LoadClient[] = [];

  try {
    if (useLocalServer) {
      localStatisticsDataDir = await mkdtemp(join(tmpdir(), "haruhi-load-statistics-"));
      const neededStreamUnits = Math.max(64, roomCount * (actualHumanPlayers * 2 + spectatorsPerRoom + (isTournamentHost ? 1 : 0)) + 16);
      const serverEnv: NodeJS.ProcessEnv = {
        ...process.env,
        PORT: String(localPort),
        STATS_DATA_DIR: localStatisticsDataDir,
        PVP_COUNTDOWN_MS: "400",
        NETWORK_METRICS_INTERVAL_MS: "2000",
        MAX_CONNECTIONS: String(Math.max(80, roomCount * (actualHumanPlayers + spectatorsPerRoom + 1) + 16)),
        MAX_ROOMS: String(Math.max(20, roomCount + 8)),
        MAX_ACTIVE_ROOMS: String(Math.max(12, roomCount + 4)),
        MAX_STREAM_CAPACITY_UNITS: String(neededStreamUnits),
      };
      if (forceLocalServer) {
        delete serverEnv.NETWORK_WS_URL;
        delete serverEnv.GAME_AUTH_PUBLIC_KEY;
        delete serverEnv.STATS_HASH_SALT;
      }
      localServer = spawnTestServer({
        env: serverEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let output = "";
      let lineBuf = "";
      localServer.stdout!.on("data", (chunk) => {
        const text = String(chunk);
        output += text;
        lineBuf += text;
        const lines = lineBuf.split("\n");
        lineBuf = lines.pop() || "";
        for (const line of lines) {
          const prefix = "网络指标 ";
          const idx = line.indexOf(prefix);
          if (idx >= 0) {
            try {
              serverMetricEvents.push(JSON.parse(line.slice(idx + prefix.length)));
            } catch (_error) {}
          }
        }
      });
      localServer.stderr!.on("data", (chunk) => { output += String(chunk); });
      await Promise.race([
        new Promise<void>((resolve, reject) => {
          const check = setInterval(() => {
            if (output.includes("网络对战服务器已启动")) {
              clearInterval(check);
              resolve();
            }
            if (localServer!.exitCode !== null) {
              clearInterval(check);
              reject(new Error(`本地服务器提前退出：${output.trim()}`));
            }
          }, 20);
        }),
        delay(6000).then(() => {
          throw new Error(`本地服务器启动超时：${output.trim()}`);
        }),
      ]);
    }

    const rooms: { players: LoadClient[]; host: LoadClient | null; spectators: LoadClient[]; roomId: string | null; botLoadouts: { seat: string; loadout: object | null }[] }[] = [];
    for (let roomIndex = 0; roomIndex < roomCount; roomIndex += 1) {
      const players = Array.from(
        { length: actualHumanPlayers },
        (_unused, index) => {
          const client = new LoadClient(wsUrl, "player", roomIndex, index);
          client.expectedSeatsPerRoom = actualPlayersPerRoom;
          return client;
        },
      );
      const host = isTournamentHost
        ? (() => {
            const client = new LoadClient(wsUrl, "spectator", roomIndex, spectatorsPerRoom);
            client.expectedSeatsPerRoom = actualPlayersPerRoom;
            return client;
          })()
        : null;
      const spectators = Array.from(
        { length: spectatorsPerRoom },
        (_unused, index) => {
          const client = new LoadClient(wsUrl, "spectator", roomIndex, index);
          client.expectedSeatsPerRoom = actualPlayersPerRoom;
          return client;
        },
      );
      rooms.push({ players, host, spectators, roomId: null, botLoadouts: [] });
      clients.push(...players, ...(host ? [host] : []), ...spectators);
    }

    if (formatId === "duel" && legacyClientCount > 0) {
      for (const client of clients.slice(Math.max(0, clients.length - legacyClientCount))) {
        client.protocolNegotiationEnabled = false;
      }
    }
    await Promise.all(clients.map((client) => client.connect()));

    const unackedClients = clients.slice(Math.max(0, clients.length - unackedClientCount));
    for (const client of unackedClients) {
      client.deliveryAckEnabled = false;
    }
    for (const client of clients.slice(0, dropDeltaClientCount)) {
      client.dropNextDelta = true;
    }

    // 创建房间并配置角色阵容。
    await Promise.all(
      rooms.map(async (room, roomIndex) => {
        const owner = room.host || room.players[0];
        owner.send({ type: "set_name", name: `压测主机${roomIndex}` });
        if (!room.host) {
          if (denseRoles) {
            owner.send({ type: "set_loadout", loadout: DENSE_LOADOUTS[0] });
          } else if (radarLoadoutEnabled) {
            owner.send({ type: "set_loadout", loadout: { main: "yuki", sub1: "haruhi", sub2: "koizumi" } });
          }
        }
        const createPayload: { type: string; visibility: string; mode: string; kind: string; formatId?: string } = { type: "create_room", visibility: "public", mode: "pvp", kind: roomKind };
        if (formatId !== "duel") {
          createPayload.formatId = formatId;
        }
        owner.send(createPayload);
        const state = await owner.waitFor(
          (message) => message.type === "room_state"
            && message.room?.status === "waiting"
            && (isTournamentHost ? message.self?.spectating === true : Boolean(message.self?.seat)),
        );
        room.roomId = state.room.roomId;
      }),
    );

    // 其余玩家加入房间，并在 AI 填充模式下填充 Bot。
    await Promise.all(
      rooms.map(async (room, roomIndex) => {
        const owner = room.host || room.players[0];
        const joinStartIdx = room.host ? 0 : 1;
        for (let idx = joinStartIdx; idx < room.players.length; idx += 1) {
          const member = room.players[idx];
          member.send({ type: "set_name", name: `压测客机${roomIndex}-${idx}` });
          if (denseRoles) {
            member.send({ type: "set_loadout", loadout: DENSE_LOADOUTS[idx % DENSE_LOADOUTS.length] });
          } else if (radarLoadoutEnabled) {
            member.send({ type: "set_loadout", loadout: { main: "yuki", sub1: "kyon", sub2: "tsuruya" } });
          }
          member.send({ type: "join_room", roomId: room.roomId });
          await member.waitFor(
            (message) => message.type === "room_state" && message.room?.roomId === room.roomId && Boolean(message.self?.seat),
          );
        }

        if (aiFillMode && expectedAiSeatsPerRoom > 0) {
          owner.send({ type: "fill_bots" });
          const filledRoomState = await owner.waitFor(
            (message) => message.type === "room_state"
              && message.room?.roomId === room.roomId
              && (message.room.players || []).filter((row) => row.isBot).length === expectedAiSeatsPerRoom,
          );
          room.botLoadouts = (filledRoomState.room.players || [])
            .filter((row) => row.isBot)
            .map((row) => ({ seat: row.seat, loadout: row.loadout || null }));
        }

        if (formatId !== "duel" || isTournamentHost) {
          for (const member of room.players) {
            member.send({ type: "set_ready", ready: true });
          }
          if (room.players.length > 0) {
            await owner.waitFor(
              (message) => message.type === "room_state"
                && message.room?.roomId === room.roomId
                && (message.room.players || []).filter((row) => row.playerId).length === room.players.length
                && (message.room.players || []).filter((row) => row.playerId).every((row) => row.ready),
            );
          }
          owner.send({ type: "start_match" });
        }
      }),
    );

    await Promise.all(
      rooms.map((room) => {
        const owner = room.host || room.players[0];
        return owner.waitFor(
          (message) => message.type === "room_state" && message.room?.roomId === room.roomId && message.room?.status === "running",
          10000,
        );
      }),
    );

    await Promise.all(
      rooms.flatMap((room) =>
        room.spectators.map(async (spectator) => {
          spectator.send({ type: "spectate_room", roomId: room.roomId });
          await spectator.waitFor(
            (message) =>
              message.type === "room_state" &&
              message.room?.roomId === room.roomId &&
              message.self?.spectating === true,
          );
        }),
      ),
    );

    // 初始移动、分离与自动侦查，触发真实交战与密集技能负载。
    for (const room of rooms) {
      room.players.forEach((member, idx) => {
        const angle = (Math.PI * 2 * idx) / room.players.length;
        const endX = Math.round(720 + Math.cos(angle) * 140);
        const endY = Math.round(720 + Math.sin(angle) * 140);
        member.sendTrackedInput({ type: "split", level: 1 });
        member.sendTrackedInput({ type: "set_route", shipKey: "main", endX, endY, throttle: 1.4, anchorToMain: true });
        member.sendTrackedInput({ type: "configure_auto_scout", enabled: true, zoneId: 5 });
        if (denseRoles) {
          member.sendTrackedInput({ type: "cast_flagship_skill", zoneId: 5 });
          member.sendTrackedInput({ type: "cast_sub_skill", shipKey: "sub1", zoneId: 5 });
        }
      });
    }

    await delay(300);
    serverMetricEvents.length = 0;
    for (const client of clients) {
      client.beginMeasure();
    }
    if (ackRecoverySeconds > 0 && unackedClients.length > 0) {
      setTimeout(() => {
        for (const client of unackedClients) {
          client.deliveryAckEnabled = true;
        }
      }, ackRecoverySeconds * 1000).unref();
    }

    // 压测期间定期发送航线与技能动作以测量真实输入确认延迟。
    let pulseTick = 0;
    const inputTimer = setInterval(() => {
      pulseTick += 1;
      for (const room of rooms) {
        room.players.forEach((member, idx) => {
          const endX = Math.round(720 + Math.cos(pulseTick * 0.4 + idx) * 180);
          const endY = Math.round(720 + Math.sin(pulseTick * 0.4 + idx) * 180);
          member.sendTrackedInput({ type: "set_route", shipKey: "main", endX, endY, throttle: 1.2, anchorToMain: true });
        });
      }
    }, 1000);

    const processSamples: ProcessSample[] = [];
    let sampling = false;
    const sampleTimer = setInterval(async () => {
      if (sampling) return;
      sampling = true;
      await sampleServerProcess(localServer, processSamples);
      sampling = false;
    }, 500);

    await delay(durationSeconds * 1000);
    clearInterval(inputTimer);
    clearInterval(sampleTimer);
    await sampleServerProcess(localServer, processSamples);

    const results = clients.map((client) => client.finishMeasure());
    const protocolError = results.find((item) => item.protocolError);
    if (protocolError) {
      throw new Error(`快照协议校验失败：${protocolError.protocolError}`);
    }
    const missingSeat = results.find((item) => item.missingSeatDetected);
    if (missingSeat) {
      throw new Error(`席位完整性校验失败：期望 ${actualPlayersPerRoom} 席，观测到 ${JSON.stringify(missingSeat.observedSeatCounts)}`);
    }

    const wireBytes = results.reduce((sum, item) => sum + item.wireBytes, 0);
    const rawBytes = results.reduce((sum, item) => sum + item.snapshotRawBytes, 0);
    const tickSummary = summarizeServerMetrics(serverMetricEvents);
    return {
      scenario: {
        formatId,
        roomKind,
        url: wsUrl,
        localServer: useLocalServer,
        rooms: roomCount,
        playersPerRoom: actualPlayersPerRoom,
        humanPlayers: roomCount * actualHumanPlayers,
        aiSeats: roomCount * expectedAiSeatsPerRoom,
        spectators: roomCount * (spectatorsPerRoom + (isTournamentHost ? 1 : 0)),
        totalConnections: clients.length,
        durationSeconds,
        denseRoles: Boolean(denseRoles && actualHumanPlayers > 0),
        botLoadoutMode: aiFillMode && expectedAiSeatsPerRoom > 0 ? "random_bot_loadout" : "none",
        ...(aiFillMode && expectedAiSeatsPerRoom > 0
          ? { botLoadouts: rooms.map((room) => room.botLoadouts) }
          : {}),
        radarLoadout: radarLoadoutEnabled,
        tickBudgetMs: 33.33,
      },
      total: {
        wireKBps: round(wireBytes / durationSeconds / 1024),
        snapshotRawKBps: round(rawBytes / durationSeconds / 1024),
        compressionRatio: rawBytes > 0 ? round(wireBytes / rawBytes, 4) : 0,
      },
      players: summarize(results, "player", durationSeconds),
      spectators: summarize(results, "spectator", durationSeconds),
      server: {
        ...tickSummary,
        cpuAveragePercent: round(
          processSamples.reduce((sum, sample) => sum + sample.cpu, 0) / Math.max(1, processSamples.length),
        ),
        cpuMaxPercent: round(Math.max(0, ...processSamples.map((sample) => sample.cpu))),
        rssStartMb: round(processSamples[0]?.rssMb || 0),
        rssEndMb: round(processSamples.at(-1)?.rssMb || 0),
        rssMaxMb: round(Math.max(0, ...processSamples.map((sample) => sample.rssMb))),
      },
    };
  } finally {
    for (const client of clients) {
      client.close();
    }
    await delay(80);
    if (localServer && localServer.exitCode === null) {
      localServer.kill("SIGTERM");
      await Promise.race([
        new Promise((resolve) => localServer!.once("exit", resolve)),
        delay(1500),
      ]);
      if (localServer.exitCode === null) {
        localServer.kill("SIGKILL");
      }
    }
    if (localStatisticsDataDir) {
      await rm(localStatisticsDataDir, { recursive: true, force: true });
    }
  }
}

async function main() {
  const environment = {
    platform: platform(),
    arch: arch(),
    cpuModel: cpus()[0]?.model || "unknown",
    cpuCores: cpus().length,
    nodeVersion: process.version,
  };

  if (aiFillRequested) {
    const duration = positiveInteger(process.env.NETWORK_DURATION_SECONDS, 15);
    const specs = [
      {
        formatId: "3v3",
        roomCount: 1,
        playersPerRoom: 6,
        humanPlayersPerRoom: 1,
        spectatorsPerRoom: 2,
        durationSeconds: duration,
        denseRoles: true,
        aiFillMode: true,
        roomKind: "standard",
        forceLocalServer: true,
      },
      {
        formatId: "ffa",
        roomCount: 1,
        playersPerRoom: 6,
        humanPlayersPerRoom: 0,
        spectatorsPerRoom: 2,
        durationSeconds: duration,
        denseRoles: false,
        aiFillMode: true,
        roomKind: "tournament",
        forceLocalServer: true,
      },
      {
        formatId: "3v3",
        roomCount: 2,
        playersPerRoom: 6,
        humanPlayersPerRoom: 0,
        spectatorsPerRoom: 2,
        durationSeconds: duration,
        denseRoles: false,
        aiFillMode: true,
        roomKind: "tournament",
        forceLocalServer: true,
      },
    ];
    const reports = [];
    for (const spec of specs) {
      reports.push(await runSingleScenario(spec));
    }
    console.log(JSON.stringify({ environment, aiFill: reports }, null, 2));
    return;
  }

  if (matrixRequested) {
    const specs = [
      { formatId: "duel", roomCount: defaultRoomCount, playersPerRoom: 2, spectatorsPerRoom: defaultSpectatorsPerRoom, durationSeconds: defaultDurationSeconds, denseRoles: true },
      { formatId: "2v2", roomCount: defaultRoomCount, playersPerRoom: 4, spectatorsPerRoom: defaultSpectatorsPerRoom, durationSeconds: defaultDurationSeconds, denseRoles: true },
      { formatId: "3v3", roomCount: defaultRoomCount, playersPerRoom: 6, spectatorsPerRoom: defaultSpectatorsPerRoom, durationSeconds: defaultDurationSeconds, denseRoles: true },
      { formatId: "ffa", roomCount: defaultRoomCount, playersPerRoom: defaultFfaPlayers, spectatorsPerRoom: defaultSpectatorsPerRoom, durationSeconds: defaultDurationSeconds, denseRoles: true },
    ];
    const reports = [];
    for (const spec of specs) {
      reports.push(await runSingleScenario(spec));
    }
    console.log(JSON.stringify({ environment, matrix: reports }, null, 2));
    return;
  }

  const denseRoles = denseRolesEnv !== undefined
    ? denseRolesEnv === "1"
    : requestedFormat !== "duel";
  const report = await runSingleScenario({
    formatId: requestedFormat,
    roomCount: defaultRoomCount,
    playersPerRoom: requestedFormat === "ffa" ? defaultFfaPlayers : undefined,
    spectatorsPerRoom: defaultSpectatorsPerRoom,
    durationSeconds: defaultDurationSeconds,
    denseRoles,
  });
  console.log(JSON.stringify({ environment, ...report }, null, 2));
}

try {
  await main();
} catch (error) {
  console.error(`网络压力测试失败：${error instanceof Error ? error.stack || error.message : String(error)}`);
  process.exitCode = 1;
}
