import type { TestMessage, TestState, Waiter } from "./fixtures/messages.mjs";
import assert from "node:assert/strict";
import { spawnTestServer } from "./fixtures/game-server.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import WebSocket from "ws";

const { defaultFfaSpawns, defaultTeamSpawns } = await import("../shared/game/runtime/match-topology.js");
const { createMatchRuntime } = await import("../server/match-runtime.js");
const { beginRoomMatch } = await import("../server/room-state.js");
const { UNCONTROLLED_ROOM_CLOSE_DELAY_MS } = await import("../server/config.js");

const {
  DEFAULT_TEAM_LOADOUT,
  DEFAULT_WORLD_SIZE,
  MatchSimulation,
} = await import("../shared/game-core.js");
const {
  MULTI_FLEET_STATE_SCHEMA,
  ROOM_FORMAT_IDS,
  ROOM_FORMATS,
  SUPPORTED_STATE_SCHEMAS,
} = await import("../shared/protocol/room-formats.js");
const { RULESET_VERSION } = await import("../shared/protocol/ruleset-version.js");
const { GAME_VERSION } = await import("../shared/game-version.js");
const { Room } = await import("../server/room.js");
const { createRoomRegistry } = await import("../server/room-registry.js");
const { createRoomLifecycle } = await import("../server/room-lifecycle.js");
const { buildServerMatchStatisticsRecord } = await import("../server/statistics-records.js");
const { createStatisticsStore } = await import("../server/statistics-store.js");

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseListeningPort(output: string) {
  const match = output.match(/网络对战服务器已启动 ws:\/\/localhost:(\d+)/);
  return match ? Number(match[1]) : 0;
}

class WsClient {
  declare ws: WebSocket & { _closeCode?: number; _closeMessage?: Buffer };
  declare messages: TestMessage[];
  declare waiters: Set<Waiter>;
  declare url: string;
  declare name: string;
  declare playerId: string;

  constructor(url: string, name = "玩家") {
    this.url = url;
    this.name = name;
    this.ws = new WebSocket(url);
    this.messages = [];
    this.waiters = new Set();
    this.ws.on("message", (raw) => {
      let message = null;
      try {
        message = JSON.parse(String(raw));
      } catch (_error) {
        return;
      }
      this.messages.push(message);
      for (const waiter of [...this.waiters]) {
        if (waiter.predicate(message)) {
          this.waiters.delete(waiter);
          clearTimeout(waiter.timer);
          waiter.resolve(message);
        }
      }
    });
  }

  async open() {
    await Promise.race([
      new Promise((resolve, reject) => {
        this.ws.once("open", resolve);
        this.ws.once("error", reject);
      }),
      delay(3000).then(() => {
        throw new Error(`${this.name} 连接超时`);
      }),
    ]);
    return this;
  }

  send(payload: object) {
    this.ws.send(JSON.stringify(payload));
  }

  clearMessages() {
    this.messages.length = 0;
  }

  waitFor(predicate: Waiter["predicate"], label = "消息", timeoutMs = 4000) {
    const existing = this.messages.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise<TestMessage>((resolve, reject) => {
      const waiter = {
        predicate,
        resolve,
        timer: setTimeout(() => {
          this.waiters.delete(waiter);
          reject(new Error(`${this.name} 等待 ${label} 超时`));
        }, timeoutMs),
      };
      this.waiters.add(waiter);
    });
  }

  async hello({
    rulesetVersion = RULESET_VERSION,
    roomKinds = ["standard", "tournament"],
    stateSchemas = [...SUPPORTED_STATE_SCHEMAS],
    roomFormats = [...ROOM_FORMAT_IDS],
  } = {}) {
    const connected = await this.waitFor((m) => m.type === "connected", "connected");
    this.playerId = connected.playerId;
    this.send({
      type: "protocol_hello",
      protocolVersion: 2,
      rulesetVersion,
      roomKinds,
      stateSchemas,
      roomFormats,
    });
    this.send({ type: "set_name", name: this.name });
    return connected;
  }

  close() {
    try {
      this.ws.close();
    } catch (_error) {
      // 忽略关闭错误
    }
  }
}

async function startLoopbackServer({ maxActiveAiSeats = 12, countdownMs = 150 } = {}) {
  const statsDir = await mkdtemp(join(tmpdir(), "haruhi-ai-fill-server-"));
  const child = spawnTestServer({
    env: {
      ...process.env,
      PORT: "0",
      STATS_DATA_DIR: statsDir,
      PVP_COUNTDOWN_MS: String(countdownMs),
      FINISHED_ROOM_CLOSE_DELAY_MS: "400",
      MAX_ACTIVE_AI_SEATS: String(maxActiveAiSeats),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stdout = "";
  let stderr = "";
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`回环服务启动超时：${stdout}\n${stderr}`));
    }, 5000);
    child.stdout!.on("data", (chunk) => {
      stdout += String(chunk);
      const listeningPort = parseListeningPort(stdout);
      if (listeningPort > 0) {
        clearTimeout(timer);
        resolve(listeningPort);
      }
    });
    child.stderr!.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`回环服务提前退出 (${code})：${stdout}\n${stderr}`));
    });
  });

  return {
    url: `ws://localhost:${port}`,
    statsDir,
    async stop() {
      child.kill("SIGTERM");
      await Promise.race([
        new Promise((resolve) => child.once("exit", resolve)),
        delay(2000),
      ]);
      await rm(statsDir, { recursive: true, force: true });
    },
  };
}

function unitRoomAndLifecycleChecks() {
  assert.equal(ROOM_FORMATS.duel.supportsAi, true);
  assert.equal(ROOM_FORMATS.duel.supportsAiFill, true);
  for (const formatId of ["2v2", "3v3", "ffa"] as const) {
    assert.equal(ROOM_FORMATS[formatId as keyof typeof ROOM_FORMATS].supportsAi, false);
    assert.equal(ROOM_FORMATS[formatId as keyof typeof ROOM_FORMATS].supportsAiFill, true);
  }

  // 1. Room 原子批量填充、幂等、与真人冲突检查
  const players = new Map();
  const rooms = new Map();
  const sent: {playerId: string; payload: unknown}[] = [];
  const registry = createRoomRegistry({ players, rooms });
  let startResult = true;
  const lifecycle = createRoomLifecycle({
    rooms,
    registry,
    sendToPlayer: (player, payload) => sent.push({ playerId: player.id, payload }),
    sendRoomStateToMembers: () => {},
    broadcastLobby: () => {},
    startMatch: () => startResult,
  });

  const makePlayer = (id: string, name: string) => {
    const p = {
      id,
      name,
      loadout: { ...DEFAULT_TEAM_LOADOUT },
      roomId: null,
      seat: null,
      spectating: false,
      selectedShipKey: "main",
      supportsTournamentRooms: true,
      rulesetVersion: RULESET_VERSION,
      supportedStateSchemas: new Set(SUPPORTED_STATE_SCHEMAS),
      supportedRoomFormats: new Set(ROOM_FORMAT_IDS),
    } as import("../server/room-registry.js").Player;
    players.set(id, p);
    return p;
  };

  const p1 = makePlayer("p1", "房主");
  const p2 = makePlayer("p2", "队员");
  const created = lifecycle.createRoom(p1, "public", "pvp", "standard", "2v2") as { room: import("../server/room.js").Room; ok: boolean };
  assert.equal(created.ok, true);
  const room = created.room;

  // 批量填充包含无效席位或真人占席时不得部分写入
  const badPlan = room.fillBotSeats([
    { seat: "P2", name: "Bot P2", loadout: DEFAULT_TEAM_LOADOUT },
    { seat: "P1", name: "Bot P1", loadout: DEFAULT_TEAM_LOADOUT },
  ]);
  assert.equal(badPlan.ok, false);
  assert.equal(badPlan.code, "seat_occupied_by_player");
  assert.equal(room.isBotSeat("P2"), false, "批量失败不得留下半填充状态");

  // 正常批量填充与幂等
  const fill1 = lifecycle.fillBots(p1, {});
  assert.equal(fill1.ok, true);
  assert.equal(fill1.changed, true);
  const loadoutP2 = JSON.stringify(room.botSeats.P2!.loadout);
  lifecycle.setPlayerReady(p1, true);
  assert.equal(room.ready.P1, true);

  // 重复填充或重复设置同席 Bot 不重置就绪、不重抽阵容
  const fill2 = lifecycle.fillBots(p1, {});
  assert.equal(fill2.ok, true);
  assert.equal(fill2.changed, false);
  const dupSet = lifecycle.setSeatBot(p1, { seat: "P2", enabled: true });
  assert.equal(dupSet.ok, true);
  assert.equal(dupSet.changed, false);
  assert.equal(room.ready.P1, true, "幂等请求不得重置真人就绪");
  assert.equal(JSON.stringify(room.botSeats.P2!.loadout), loadoutP2, "幂等请求不得重抽阵容");

  // 房间统一 AI 难度：默认 master、非法拒绝、变更重置真人就绪并保留既有 Bot 阵容、幂等不重置就绪
  assert.equal(room.aiDifficulty, "master");
  assert.equal(lifecycle.setBotDifficulty(p1, { difficulty: "unknown" }).ok, false, "非法 AI 难度应被拒绝");
  assert.equal(lifecycle.setBotDifficulty(p1, { difficulty: "easy", seat: "P2" }).ok, false, "多余字段应被拒绝");
  assert.equal(room.ready.P1, true, "失败的难度修改不得重置就绪");
  const diffChanged = lifecycle.setBotDifficulty(p1, { difficulty: "easy" });
  assert.equal(diffChanged.ok, true);
  assert.equal(diffChanged.changed, true);
  assert.equal(room.aiDifficulty, "easy");
  assert.equal(room.ready.P1, false, "切换 AI 难度后应重置真人就绪");
  assert.equal(JSON.stringify(room.botSeats.P2!.loadout), loadoutP2, "切换 AI 难度不得重抽既有 Bot 阵容");
  assert.equal(lifecycle.setPlayerReady(p1, true).ok, true);
  const diffDup = lifecycle.setBotDifficulty(p1, { difficulty: "easy" });
  assert.equal(diffDup.ok, true);
  assert.equal(diffDup.changed, false);
  assert.equal(room.ready.P1, true, "重复设置相同难度应幂等且不重置真人就绪");

  // 真人无法通过 joinRoom 或 setSide 进入 Bot 席位
  assert.equal(lifecycle.joinRoom(p2, room).ok, false, "Bot 占满时真人不能加入");
  assert.equal(lifecycle.setSeatBot(p1, { seat: "P2", enabled: false }).ok, true);
  assert.equal(room.ready.P1, false, "实际移除 Bot 后应重置真人就绪");
  assert.equal(lifecycle.joinRoom(p2, room, { sideId: "side1" }).ok, true);
  assert.equal(p2.seat, "P2");

  // 换阵营遇到 Bot 占满时拒绝
  assert.equal(lifecycle.setPlayerSide(p2, "side2").ok, false);

  // 普通房等待时房主离开仍有真人 -> 转移房主并保留 Bot
  lifecycle.setPlayerReady(p2, true);
  lifecycle.leaveRoom(p1);
  assert.equal(room.ownerId, p2.id, "房主离开后应转移给其余真人");
  assert.equal(room.isBotSeat("P3"), true, "房主转移应保留 Bot 席位");
  assert.equal(room.ready.P2, false, "房主离开后剩余真人应重新就绪");

  // 普通房最后一名真人离开 -> 即使仍有 Bot 也关闭房间
  lifecycle.leaveRoom(p2);
  assert.equal(rooms.has(room.id), false, "最后一名真人离开普通房应关闭房间");

  // 开局构造失败保持 waiting 与原席位/就绪
  const p3 = makePlayer("p3", "新房主");
  const created2 = lifecycle.createRoom(p3, "public", "pvp", "standard", "ffa") as { room: import("../server/room.js").Room; ok: boolean };
  const room2 = created2.room;
  assert.equal(lifecycle.fillBots(p3, {}).ok, true);
  assert.equal(lifecycle.setPlayerReady(p3, true).ok, true);
  startResult = false;
  const startFail = lifecycle.startRoomMatch(p3);
  assert.equal(startFail.ok, false);
  assert.equal(room2.status, "waiting", "开局失败必须保持 waiting");
  assert.equal(room2.ready.P1, true, "开局失败必须保持原就绪状态");
  assert.equal(room2.isBotSeat("P6"), true, "开局失败必须保持原 Bot 配置");

  // 传统 duel 自动开赛失败时，加入者不得占住 B 席或收到成功结果。
  const duelOwner = makePlayer("duel-owner", "对决房主");
  const duelJoiner = makePlayer("duel-joiner", "对决加入者");
  const duelRoom = (lifecycle.createRoom(duelOwner, "public", "pvp", "standard", "duel") as {room: import("../server/room.js").Room}).room;
  const duelJoinResult = lifecycle.joinRoom(duelJoiner, duelRoom);
  assert.equal(duelJoinResult.ok, false);
  assert.equal(duelRoom.status, "waiting");
  assert.equal(duelRoom.seats.B, null);
  assert.equal(duelJoiner.roomId, null);
  assert.equal(duelJoiner.seat, null);

  // duel 比赛房大厅人数和占席标记都应计入 Bot。
  const duelHost = makePlayer("duel-host", "比赛主持");
  const tournament = (lifecycle.createRoom(duelHost, "public", "pvp", "tournament", "duel") as {room: import("../server/room.js").Room}).room;
  assert.equal(lifecycle.fillBots(duelHost, {}).ok, true);
  const tournamentLobby = registry.buildLobbyPayload().rooms.find((row) => row.roomId === tournament.id);
  assert.equal(tournamentLobby!.count, 2);
  assert.equal(tournamentLobby!.combatants.every((row) => row.isBot && row.occupied), true);

  // 2. 运行期 60 秒无人可操作残局回收：AI 存活时不关闭；真人与 AI 都阵亡时才在 60 秒后关闭
  const ffaRoom = new Room({
    id: "uncontrolled-ai-check",
    formatId: "ffa",
    mode: "pvp",
    kind: "tournament",
    ownerId: "host",
    botSeats: {
      P2: { name: "统合思念体AI P2", loadout: DEFAULT_TEAM_LOADOUT },
      P3: { name: "统合思念体AI P3", loadout: DEFAULT_TEAM_LOADOUT },
    },
    seats: { P1: "human1" },
  });
  const ffaSpawns = defaultFfaSpawns(3, DEFAULT_WORLD_SIZE);
  const fleets = [
    { seat: "P1", sideId: "side1", name: "玩家1", loadout: DEFAULT_TEAM_LOADOUT, spawn: ffaSpawns[0] },
    { seat: "P2", sideId: "side2", name: "AI2", loadout: DEFAULT_TEAM_LOADOUT, spawn: ffaSpawns[1] },
    { seat: "P3", sideId: "side3", name: "AI3", loadout: DEFAULT_TEAM_LOADOUT, spawn: ffaSpawns[2] },
  ];
  beginRoomMatch(ffaRoom, {
    countdownMs: 0,
    now: () => 1000,
    createMatch: () => new MatchSimulation({
      mode: "pvp",
      battleMode: "ffa_elimination",
      formatId: "ffa",
      worldSize: DEFAULT_WORLD_SIZE,
      fleets,
      aiSeats: ["P2", "P3"],
      aiDifficulty: "master",
    }),
  });
  ffaRoom.startRunning(1000);

  // 真人舰队全灭但 AI 仍有存活主副舰：超过 60 秒也不得触发残局关闭
  const attacker = ffaRoom.match!.teamBySeat("P2")!.getPlayerShips()[0];
  for (const ship of ffaRoom.match!.teamBySeat("P1")!.getPlayerShips()) {
    for (let hit = 0; ship.alive && hit < 20; hit += 1) {
      // @ts-expect-error 保留旧伤害类型参数的运行时调用。
      ship.takeDamage(ship.maxHp, attacker, ffaRoom.match, "projectile");
    }
  }
  assert.equal(ffaRoom.shouldCloseUncontrolledMatch(1000), false);
  assert.equal(ffaRoom.shouldCloseUncontrolledMatch(1000 + UNCONTROLLED_ROOM_CLOSE_DELAY_MS + 5000), false, "AI 仍有存活主副舰时不得关闭");

  // AI 也全部阵亡（无可控主副舰），60 秒后关闭
  for (const seat of ["P2", "P3"]) {
    for (const ship of ffaRoom.match!.teamBySeat(seat)!.getPlayerShips()) {
      for (let hit = 0; ship.alive && hit < 20; hit += 1) {
        // @ts-expect-error 保留旧伤害类型参数的运行时调用。
        ship.takeDamage(ship.maxHp, attacker, ffaRoom.match, "projectile");
      }
    }
  }
  assert.equal(ffaRoom.shouldCloseUncontrolledMatch(100_000), false);
  assert.equal(ffaRoom.shouldCloseUncontrolledMatch(100_000 + UNCONTROLLED_ROOM_CLOSE_DELAY_MS), true, "真人与 AI 都无存活主副舰且超过 60 秒应关闭");
}

async function statisticsIsolationAndRecoveryChecks() {
  const dir = await mkdtemp(join(tmpdir(), "haruhi-ai-fill-stats-"));
  try {
    let store = createStatisticsStore({ dataDir: dir, hashSalt: "ai-fill-salt", currentVersion: GAME_VERSION });
    await store.ready();

    const makeDuelSim = (aiSeats: string[]) => new MatchSimulation({
      mode: "pvp",
      worldSize: DEFAULT_WORLD_SIZE,
      aiSeats,
      aiDifficulty: "master",
      teamLoadouts: {
        A: { main: "haruhi", sub1: "yuki", sub2: "future1096" },
        B: { main: "kyon", sub1: "koizumi", sub2: "asakura" },
      },
    });
    const finishSim = (sim: InstanceType<typeof MatchSimulation>, winnerSeat = "A") => {
      const attacker = sim.teamBySeat(winnerSeat)!.getPlayerShips()[0];
      for (const team of sim.allTeams()) {
        if (team.seat === winnerSeat) continue;
        for (const ship of team.getPlayerShips()) {
          for (let hit = 0; ship.alive && hit < 30; hit += 1) {
            // @ts-expect-error 保留旧伤害类型参数的运行时调用。
            ship.takeDamage(ship.maxHp, attacker, sim, "projectile");
          }
        }
      }
      sim.update(1 / 30);
      assert.equal(sim.phase, "finished", "模拟应自然进入 finished");
    };

    // 1. duel 比赛房（A 为 AI，B 为真人）-> 统计模式应为 online_ai，不进公开 multiplayer 榜
    const duelSim = makeDuelSim(["A"]);
    finishSim(duelSim, "A");
    const duelRoom = new Room({
      id: "duel-tourney-bot",
      formatId: "duel",
      mode: "pvp",
      kind: "tournament",
      aiDifficulty: "normal",
      startedAt: 1_700_000_000_000,
      seats: { B: "humanB" },
      botSeats: { A: { name: "统合思念体AI A", loadout: duelSim.teamA!.loadout } },
      match: duelSim,
    });
    const duelRecord = buildServerMatchStatisticsRecord({
      room: duelRoom,
      getPlayerById: (id) => (id === "humanB" ? { id: "humanB", name: "玩家乙", statisticsProfile: { clientId: "cid-b", nickname: "玩家乙" } as NonNullable<import("../server/room-registry.js").Player["statisticsProfile"]> } : null),
      hashSalt: "ai-fill-salt",
      now: 1_700_000_120_000,
    });
    assert.equal(duelRecord!.mode, "online_ai");
    assert.equal(duelRecord!.difficulty, "normal", "含 Bot 的 duel 比赛统计应记录房间 AI 难度");
    assert.equal(duelRecord!.participants[0].isBot, true);
    assert.deepEqual(duelRecord!.participants[0].player, {});
    assert.equal(duelRecord!.participants[1].isBot, false);
    assert.equal((await store.record(duelRecord, { trusted: true })).accepted, true);

    // 2. 即使手工构造一条漏标为 mode: "multiplayer" 但含 Bot 的记录，公开榜也必须整局跳过
    const mislabeledDuel = {
      ...duelRecord,
      id: "server:mislabeled-duel:1",
      mode: "multiplayer",
    };
    assert.equal((await store.record(mislabeledDuel, { trusted: true })).accepted, true);

    // 3. 纯真人 duel 应正常进入公开 multiplayer 榜
    const pureDuelSim = makeDuelSim([]);
    finishSim(pureDuelSim, "A");
    const pureDuelRoom = new Room({
      id: "duel-pure-pvp",
      formatId: "duel",
      mode: "pvp",
      kind: "tournament",
      startedAt: 1_700_000_200_000,
      seats: { A: "humanA", B: "humanB" },
      match: pureDuelSim,
    });
    const pureDuelRecord = buildServerMatchStatisticsRecord({
      room: pureDuelRoom,
      getPlayerById: (id) => ({ id, name: id, statisticsProfile: { clientId: `cid-${id}`, nickname: id } as NonNullable<import("../server/room-registry.js").Player["statisticsProfile"]> }),
      hashSalt: "ai-fill-salt",
      now: 1_700_000_320_000,
    });
    assert.equal(pureDuelRecord!.mode, "multiplayer");
    assert.equal((await store.record(pureDuelRecord, { trusted: true })).accepted, true);

    // 4. 含 Bot 的 2v2 多席对局：整局跳过公开榜（包括同局真人），但保留归档与真人私有履历
    const spawns2v2 = defaultTeamSpawns("2v2", DEFAULT_WORLD_SIZE);
    const sim2v2 = new MatchSimulation({
      mode: "pvp",
      battleMode: "team_elimination",
      formatId: "2v2",
      worldSize: DEFAULT_WORLD_SIZE,
      aiSeats: ["P2", "P3", "P4"],
      aiDifficulty: "master",
      fleets: [
        { seat: "P1", sideId: "side1", name: "玩家1", loadout: { main: "haruhi", sub1: "yuki", sub2: "future1096" }, spawn: spawns2v2.side1[0] },
        { seat: "P2", sideId: "side1", name: "AI2", loadout: { main: "kyon", sub1: "koizumi", sub2: "asakura" }, spawn: spawns2v2.side1[1] },
        { seat: "P3", sideId: "side2", name: "AI3", loadout: { main: "yuki", sub1: "asakura", sub2: "tsuruya" }, spawn: spawns2v2.side2[0] },
        { seat: "P4", sideId: "side2", name: "AI4", loadout: { main: "future1096", sub1: "haruhi", sub2: "kyon" }, spawn: spawns2v2.side2[1] },
      ],
    });
    const attacker2v2 = sim2v2.teamBySeat("P1")!.getPlayerShips()[0];
    for (const seat of ["P3", "P4"]) {
      for (const ship of sim2v2.teamBySeat(seat)!.getPlayerShips()) {
        for (let hit = 0; ship.alive && hit < 30; hit += 1) {
          // @ts-expect-error 保留旧伤害类型参数的运行时调用。
          ship.takeDamage(ship.maxHp, attacker2v2, sim2v2, "projectile");
        }
      }
    }
    sim2v2.update(1 / 30);
    assert.equal(sim2v2.phase, "finished", "2v2 模拟应自然进入 finished");
    const room2v2Bot = new Room({
      id: "2v2-with-bots",
      formatId: "2v2",
      mode: "pvp",
      startedAt: 1_700_000_400_000,
      seats: { P1: "human1" },
      botSeats: {
        P2: { name: "统合思念体AI P2", loadout: sim2v2.teamBySeat("P2")!.loadout },
        P3: { name: "统合思念体AI P3", loadout: sim2v2.teamBySeat("P3")!.loadout },
        P4: { name: "统合思念体AI P4", loadout: sim2v2.teamBySeat("P4")!.loadout },
      },
      match: sim2v2,
    });
    const rec2v2Bot = buildServerMatchStatisticsRecord({
      room: room2v2Bot,
      getPlayerById: (id) => (id === "human1" ? { id: "human1", name: "真人1", statisticsProfile: { clientId: "cid-1", nickname: "真人1" } as NonNullable<import("../server/room-registry.js").Player["statisticsProfile"]> } : null),
      hashSalt: "ai-fill-salt",
      now: 1_700_000_480_000,
    });
    assert.equal((await store.record(rec2v2Bot, { trusted: true })).accepted, true);
    // 重复写入被去重
    assert.equal((await store.record(rec2v2Bot, { trusted: true })).reason, "duplicate");
    assert.equal((await store.record({ ...rec2v2Bot, id: "server:2v2-with-bots:other-version", gameVersion: "v99.0" }, { trusted: true })).accepted, true);

    const checkAssertions = (targetStore: typeof store) => {
      const duelBoard = targetStore.publicLeaderboard(GAME_VERSION);
      assert.equal(duelBoard.modes.multiplayer.matches, 1, "公开 duel 榜只能计入纯真人局");
      assert.equal(duelBoard.modes.multiplayer.lineups.length, 2, "公开 duel 榜只能包含纯真人局的 2 个阵容");
      assert.equal(targetStore.publicLeaderboard("v99.0").modes.multiplayer.matches, 0, "其他版本的含 AI 局也不得进入公开 duel 榜");

      const board2v2 = targetStore.formatLeaderboard({ gameVersion: GAME_VERSION, formatId: "2v2" });
      assert.equal(board2v2.matches, 0, "含 Bot 的 2v2 整局不得计入公开榜");
      assert.equal(board2v2.lineups.length, 0, "含 Bot 的 2v2 同局真人阵容也不得计入公开榜");
      assert.equal(targetStore.formatLeaderboard({ gameVersion: "v99.0", formatId: "2v2" }).matches, 0, "其他版本的含 AI 局也不得进入公开多席榜");
      assert.doesNotMatch(JSON.stringify({ duelBoard, board2v2 }), /cid-|玩家乙|真人1/, "公开统计不得携带身份或昵称");

      const diag = targetStore.diagnostics();
      assert.equal(diag.totalRecords, 5, "总归档数应包含各版本的含 AI 局");
      assert.equal(diag.trackedPlayers, 4, "Bot 不得生成玩家履历，只应有 4 名真人");
    };

    checkAssertions(store);
    await store.flush();

    // 重新创建 store 恢复，验证与即时聚合完全一致
    store = createStatisticsStore({ dataDir: dir, hashSalt: "ai-fill-salt", currentVersion: GAME_VERSION });
    await store.ready();
    checkAssertions(store);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function websocketIntegrationChecks() {
  // 配额设小一点（MAX_ACTIVE_AI_SEATS=4）以验证旧 AI 房共用配额、边界拒绝与释放
  const server = await startLoopbackServer({ maxActiveAiSeats: 4, countdownMs: 120 });
  const clients: WsClient[] = [];
  const connectClient = async (name: string, helloOpts?: Parameters<WsClient['hello']>[0]) => {
    const client = new WsClient(server.url, name);
    clients.push(client);
    await client.open();
    const connected = await client.hello(helloOpts);
    return { client, connected };
  };

  try {
    // 1. connected 声明 roomFeatures: ["bot_fill_v1", "bot_difficulty_v1"]
    const { client: owner, connected: ownerConnected } = await connectClient("房主");
    assert.ok(Array.isArray(ownerConnected.roomFeatures) && ownerConnected.roomFeatures.includes("bot_fill_v1"), "connected 必须声明 bot_fill_v1");
    assert.ok(ownerConnected.roomFeatures.includes("bot_difficulty_v1"), "connected 必须声明 bot_difficulty_v1");

    const { client: member, connected: memberConnected } = await connectClient("成员");
    const { client: legacyClient } = await connectClient("旧端", { rulesetVersion: "" });

    // 2. 多席 mode: "ai" 仍被拒绝
    owner.clearMessages();
    owner.send({ type: "create_room", visibility: "public", mode: "ai", formatId: "2v2" });
    const aiReject = await owner.waitFor((m) => m.type === "error", "多席 AI 建房拒绝");
    assert.equal(aiReject.code, "format_ai_unsupported");

    // 3. 普通 duel 房不支持 set_seat_bot / fill_bots
    owner.clearMessages();
    owner.send({ type: "create_room", visibility: "public", mode: "pvp", formatId: "duel" });
    await owner.waitFor((m) => m.type === "room_state" && m.room?.status === "waiting", "duel 房间状态");
    owner.send({ type: "set_seat_bot", seat: "B", enabled: true });
    const duelReject = await owner.waitFor((m) => m.type === "error", "普通 duel 拒绝 Bot 填充");
    assert.equal(duelReject.code, "bot_fill_unsupported");
    owner.send({ type: "leave_room" });
    await owner.waitFor((m) => m.type === "lobby", "返回大厅");

    // 4. 普通 2v2 房：房主建房 -> 成员加入 -> 权限/参数/冲突校验 -> 一键填满 -> 就绪开赛
    owner.clearMessages();
    owner.send({ type: "create_room", visibility: "public", mode: "pvp", formatId: "2v2" });
    const createdState = await owner.waitFor((m) => m.type === "room_state" && m.room?.formatId === "2v2", "2v2 建房");
    const roomId2v2 = createdState.room.roomId;

    member.clearMessages();
    member.send({ type: "join_room", roomId: roomId2v2, sideId: "side1" });
    await member.waitFor((m) => m.type === "room_state" && m.room?.players?.some((p) => p.seat === "P2" && p.playerId), "成员入座 P2");

    // 非房主越权操作拒绝
    member.clearMessages();
    member.send({ type: "fill_bots" });
    assert.equal((await member.waitFor((m) => m.type === "error", "非房主越权")).code, "bot_manage_owner_only");
    member.clearMessages();
    member.send({ type: "set_bot_difficulty", difficulty: "easy" });
    assert.equal((await member.waitFor((m) => m.type === "error", "非房主修改难度越权")).code, "bot_manage_owner_only");

    // 非法难度与多余字段拒绝
    owner.clearMessages();
    owner.send({ type: "set_bot_difficulty", difficulty: "insane" });
    assert.equal((await owner.waitFor((m) => m.type === "error", "非法 AI 难度拒绝")).code, "invalid_bot_difficulty");
    owner.clearMessages();
    owner.send({ type: "set_bot_difficulty", difficulty: "easy", seat: "P3" });
    assert.equal((await owner.waitFor((m) => m.type === "error", "修改难度携带多余字段拒绝")).code, "invalid_bot_payload");

    // 多余配置字段拒绝
    owner.clearMessages();
    owner.send({ type: "set_seat_bot", seat: "P3", enabled: true, difficulty: "master" });
    assert.equal((await owner.waitFor((m) => m.type === "error", "多余字段拒绝")).code, "invalid_bot_payload");

    // 无效席位拒绝
    owner.clearMessages();
    owner.send({ type: "set_seat_bot", seat: "P9", enabled: true });
    assert.equal((await owner.waitFor((m) => m.type === "error", "无效席位拒绝")).code, "invalid_seat");

    // 真人占席拒绝（enabled: true 和 enabled: false 都拒绝）
    owner.clearMessages();
    owner.send({ type: "set_seat_bot", seat: "P2", enabled: false });
    assert.equal((await owner.waitFor((m) => m.type === "error", "真人占席拒绝")).code, "seat_occupied_by_player");

    // 一键填满 2v2 (P3, P4 为 Bot)
    owner.clearMessages();
    owner.send({ type: "fill_bots" });
    const filledState = await owner.waitFor(
      (m) => m.type === "room_state" && m.room?.players?.filter((p) => p.isBot).length === 2,
      "2v2 填满 AI",
    );
    const botRows = filledState.room.players.filter((p) => p.isBot);
    assert.deepEqual(botRows.map((r) => r.seat), ["P3", "P4"]);
    assert.ok(botRows.every((r) => r.playerId === null && r.connected === true && r.ready === true && r.loadout));

    // 大厅 count 与 combatants.occupied 反映占席（4/4）
    const lobbyFull = await legacyClient.waitFor(
      (m) => m.type === "lobby" && m.rooms?.find((r) => r.roomId === roomId2v2)?.count === 4,
      "大厅满员人数",
    );
    const lobbyRoom = lobbyFull.rooms.find((r) => r.roomId === roomId2v2);
    assert.equal(lobbyRoom!.combatants.every((c) => c.occupied === true), true);

    // 真人就绪后修改房间统一难度为 easy：广播 aiDifficulty=easy、保留 Bot 阵容并重置真人就绪
    owner.send({ type: "set_ready", ready: true });
    member.send({ type: "set_ready", ready: true });
    await owner.waitFor((m) => m.type === "room_state" && m.room?.players?.every((p) => p.ready), "全员就绪");

    const loadoutsBeforeDiff = botRows.map((r) => r.loadout);
    owner.clearMessages();
    owner.send({ type: "set_bot_difficulty", difficulty: "easy" });
    const easyState = await owner.waitFor(
      (m) => m.type === "room_state" && m.room?.aiDifficulty === "easy",
      "切换房间 AI 难度为 easy",
    );
    assert.equal(easyState.room.players.filter((p) => p.playerId).every((p) => p.ready === false), true, "切换难度应重置真人就绪");
    assert.deepEqual(easyState.room.players.filter((p) => p.isBot).map((r) => r.loadout), loadoutsBeforeDiff, "切换难度不得重抽 Bot 阵容");
    owner.send({ type: "set_bot_difficulty", difficulty: "master" });
    const fleetState = await owner.waitFor(m => m.type === "room_state" && m.room?.aiDifficulty === "master", "启用强化学习舰队");
    assert.deepEqual(fleetState.room.players.filter(p => p.isBot).map(p => p.loadout), loadoutsBeforeDiff);

    // 重新就绪并开局
    owner.send({ type: "set_ready", ready: true });
    member.send({ type: "set_ready", ready: true });
    await owner.waitFor((m) => m.type === "room_state" && m.room?.players?.every((p) => p.ready), "改难度后重新就绪");

    owner.clearMessages();
    owner.send({ type: "start_match" });
    await owner.waitFor((m) => m.type === "room_state" && m.room?.status === "countdown", "倒计时");

    // 倒计时阶段禁止修改 AI 席位与 AI 难度
    owner.clearMessages();
    owner.send({ type: "set_seat_bot", seat: "P3", enabled: false });
    assert.equal((await owner.waitFor((m) => m.type === "error", "倒计时锁定")).code, "bot_manage_locked");
    owner.clearMessages();
    owner.send({ type: "set_bot_difficulty", difficulty: "hard" });
    assert.equal((await owner.waitFor((m) => m.type === "error", "倒计时锁定修改难度")).code, "bot_manage_locked");

    const running = await owner.waitFor((m) => m.type === "room_state" && m.room?.status === "running", "进入 running");
    assert.equal(running.room.aiDifficulty, "master");

    // 5. 配额验证：当前 2v2 已占 2 AI 席；再开 1 局旧 duel AI 训练房（+1 = 3 席）
    const { client: soloAi } = await connectClient("旧AI房玩家");
    soloAi.clearMessages();
    soloAi.send({ type: "create_room", visibility: "public", mode: "ai", formatId: "duel" });
    await soloAi.waitFor((m) => m.type === "room_state" && m.room?.status === "running", "旧 AI 房开打");

    // 此时已占 3 AI 席，配额上限 4。主持建 duel 比赛房配双 AI（需要 2 席，3+2=5 > 4）应被拒绝并保持 waiting
    const { client: host } = await connectClient("比赛主持");
    host.clearMessages();
    host.send({ type: "create_room", visibility: "public", mode: "pvp", kind: "tournament", formatId: "duel" });
    await host.waitFor((m) => m.type === "room_state" && m.room?.kind === "tournament", "duel 比赛房");

    // 未声明当前规则版本的旧端即使能建 duel 比赛房，也不能管理 Bot（不能通过旧端兼容例外修改 Bot）
    legacyClient.clearMessages();
    legacyClient.send({ type: "create_room", visibility: "private", mode: "pvp", kind: "tournament", formatId: "duel" });
    await legacyClient.waitFor((m) => m.type === "room_state" && m.room?.kind === "tournament", "旧端 duel 比赛房");
    legacyClient.clearMessages();
    legacyClient.send({ type: "set_seat_bot", seat: "A", enabled: true });
    const legacyBotReject = await legacyClient.waitFor((m) => m.type === "error", "旧端规则版本拦截");
    assert.equal(legacyBotReject.code, "multi_fleet_ruleset_required");
    legacyClient.send({ type: "leave_room" });
    await legacyClient.waitFor((m) => m.type === "lobby", "旧端离开返回大厅");

    // 声明不匹配规则版本的客户端直接被 RULESET_GUARDED_MESSAGE_TYPES 拦截
    const { client: mismatchClient } = await connectClient("旧版本端", { rulesetVersion: "0.0.0-mismatch" });
    mismatchClient.clearMessages();
    mismatchClient.send({ type: "set_seat_bot", seat: "A", enabled: true });
    assert.equal((await mismatchClient.waitFor((m) => m.type === "ruleset_mismatch", "规则版本不匹配拦截")).type, "ruleset_mismatch");

    host.send({ type: "fill_bots" });
    await host.waitFor((m) => m.type === "room_state" && m.room?.players?.filter((p) => p.isBot).length === 2, "duel 比赛双 AI");
    host.send({ type: "set_bot_difficulty", difficulty: "easy" });
    await host.waitFor((m) => m.type === "room_state" && m.room?.aiDifficulty === "easy", "duel 比赛切换 easy 难度");

    host.clearMessages();
    host.send({ type: "start_match" });
    const quotaReject = await host.waitFor((m) => m.type === "error", "AI 配额不足拒绝");
    assert.equal(quotaReject.code, "server_ai_seat_limit");

    // 释放旧 AI 房（离开关闭），配额回到 2；再开 duel 双 AI 比赛（2+2=4 <= 4）应成功！
    soloAi.send({ type: "leave_room" });
    await delay(80);

    host.clearMessages();
    host.send({ type: "start_match" });
    await host.waitFor((m) => m.type === "room_state" && m.room?.status === "countdown", "duel 双 AI 比赛开局倒计时");
    const hostSnapshot = await host.waitFor((m) => m.type === "snapshot" && m.state?.teams?.A?.ships?.main, "主持人获取 easy 难度全视野首帧快照");
    assert.equal(
      Math.round(hostSnapshot.state.teams.A.ships.main.maxHp),
      Math.round(new MatchSimulation({
        mode: "pvp",
        teamLoadouts: { A: hostSnapshot.state.teams.A.loadout, B: hostSnapshot.state.teams.B.loadout },
        aiSeats: ["A", "B"],
        aiDifficulty: "easy",
      }).teamA!.ships.main.maxHp),
      "服务端开局快照中 Bot 血量必须按所选 easy 难度让分生效",
    );
    const duelRunning = await host.waitFor((m) => m.type === "room_state" && m.room?.status === "running", "duel 双 AI 比赛运行中");
    assert.equal(duelRunning.room.aiDifficulty, "easy");
    assert.equal(duelRunning.room.players.every((p) => p.isBot && p.connected), true);

    // 此时配额已满 (4/4)，新建旧 AI 房应在建房前被拒绝且不残留房间
    soloAi.clearMessages();
    soloAi.send({ type: "create_room", visibility: "public", mode: "ai", formatId: "duel" });
    assert.equal((await soloAi.waitFor((m) => m.type === "error", "旧 AI 房配额拒绝")).code, "server_ai_seat_limit");

    // 6. 普通 2v2 房房主离开后若仍有真人在场则继续运行并转移房主；全部真人离开后即使仍有 Bot 也关闭并释放配额
    member.clearMessages();
    owner.send({ type: "leave_room" });
    const memberAfterOwnerLeft = await member.waitFor(
      (m) => m.type === "room_state"
        && m.room?.roomId === roomId2v2
        && m.room?.status === "running"
        && m.room?.ownerId === memberConnected.playerId,
      "房主离开后普通 2v2 房应继续运行并将房主转移给剩余成员",
    );
    const p1RowAfterOwnerLeft = memberAfterOwnerLeft.room.players.find((p) => p.seat === "P1");
    assert.equal(p1RowAfterOwnerLeft?.connected, false, "离房房主席位应标记为已离线");
    assert.equal(
      memberAfterOwnerLeft.room.players.filter((p) => p.isBot && p.connected).length,
      2,
      "2v2 房内 Bot 席位应保持在线运行",
    );

    member.clearMessages();
    member.send({ type: "leave_room" });
    await member.waitFor((m) => m.type === "lobby", "最后一名真人离开 2v2 房返回大厅");
    // 2v2 普通房无真人应立即关闭并释放 2 席 AI 配额，此时新建旧 AI 房（2+1=3 <= 4）应可成功
    soloAi.clearMessages();
    soloAi.send({ type: "create_room", visibility: "public", mode: "ai", formatId: "duel" });
    await soloAi.waitFor((m) => m.type === "room_state" && m.room?.status === "running", "2v2 释放配额后旧 AI 房应可开局");
    soloAi.send({ type: "leave_room" });
    await soloAi.waitFor((m) => m.type === "lobby", "旧 AI 房离开返回大厅");

    // 比赛房主持仍在且含 AI 时持续运行，主持离开才关闭
    host.send({ type: "leave_room" });
    await host.waitFor((m) => m.type === "lobby", "主持离开返回大厅");
    await delay(80);

    // 7. 验证比赛房主持全 AI (FFA 6 AI) 正常开局与主持断连关闭
    const { client: ffaHost } = await connectClient("FFA主持");
    ffaHost.send({ type: "create_room", visibility: "public", mode: "pvp", kind: "tournament", formatId: "ffa" });
    await ffaHost.waitFor((m) => m.type === "room_state" && m.room?.formatId === "ffa", "FFA 比赛房");
    ffaHost.send({ type: "fill_bots" });
    await ffaHost.waitFor((m) => m.type === "room_state" && m.room?.players?.filter((p) => p.isBot).length === 6, "FFA 6 AI");
    // 4 席配额下 6 AI 拒绝
    ffaHost.clearMessages();
    ffaHost.send({ type: "start_match" });
    assert.equal((await ffaHost.waitFor((m) => m.type === "error", "FFA 6 AI 超配额")).code, "server_ai_seat_limit");

    // 移除 2 个 Bot 变成 4 AI FFA 比赛房 -> 成功开局，且全 AI 无真人参战者也正常运行
    ffaHost.send({ type: "set_seat_bot", seat: "P5", enabled: false });
    ffaHost.send({ type: "set_seat_bot", seat: "P6", enabled: false });
    await ffaHost.waitFor((m) => m.type === "room_state" && m.room?.players?.filter((p) => p.isBot).length === 4, "FFA 4 AI");
    ffaHost.clearMessages();
    ffaHost.send({ type: "start_match" });
    await ffaHost.waitFor((m) => m.type === "room_state" && m.room?.status === "running", "FFA 全 AI 比赛运行中");

    // 观察者加入观看全 AI 比赛，主持断连后观察者收到 room_closed
    const { client: watcher } = await connectClient("观众");
    const ffaLobby = await watcher.waitFor((m) => m.type === "lobby" && m.rooms?.some((r) => r.formatId === "ffa" && r.status === "running"), "FFA 大厅可见");
    const ffaRoomId = ffaLobby.rooms.find((r) => r.formatId === "ffa" && r.status === "running")!.roomId;
    watcher.send({ type: "spectate_room", roomId: ffaRoomId });
    await watcher.waitFor((m) => m.type === "room_state" && m.self?.spectating === true, "观众进入 FFA");
    watcher.clearMessages();
    ffaHost.close();
    const closedMsg = await watcher.waitFor((m) => m.type === "room_closed", "主持断连关闭房间");
    assert.equal(closedMsg.reasonCode, "tournament_host_left");
  } finally {
    for (const client of clients) client.close();
    await server.stop();
  }
}

async function websocketFormatMatrixChecks() {
  const server = await startLoopbackServer({ maxActiveAiSeats: 12, countdownMs: 80 });
  const clients: WsClient[] = [];
  try {
    for (const name of ["格式房主", "比赛选手"]) {
      const client = await new WsClient(server.url, name).open();
      clients.push(client);
      await client.hello();
    }
    const [host, human] = clients;

    const startCase = async ({ formatId, kind = "standard", visibility = "public", botSeat = null, botCount = null }: {formatId: string; kind?: string; visibility?: string; botSeat?: string | null; botCount?: number | null}) => {
      host.clearMessages();
      host.send({ type: "create_room", visibility, mode: "pvp", kind, formatId });
      const created = await host.waitFor(
        (m) => m.type === "room_state" && m.room?.status === "waiting" && (m.room.formatId || "duel") === formatId,
        `${formatId} ${kind} 建房`,
      );
      const roomId = created.room.roomId;
      if (botSeat === "A") {
        host.send({ type: "set_seat_bot", seat: "A", enabled: true });
        await host.waitFor((m) => m.type === "room_state" && m.room?.players?.some((p) => p.seat === "A" && p.isBot), "A 席 AI");
      }
      if (botSeat) {
        human.clearMessages();
        human.send({ type: "join_room", roomId });
        const humanSeat = botSeat === "A" ? "B" : "A";
        await human.waitFor((m) => m.type === "room_state" && m.self?.seat === humanSeat, "比赛选手入座");
        if (botSeat === "B") {
          host.send({ type: "set_seat_bot", seat: "B", enabled: true });
          await host.waitFor((m) => m.type === "room_state" && m.room?.players?.some((p) => p.seat === "B" && p.isBot), "B 席 AI");
        }
        human.send({ type: "set_ready", ready: true });
        await host.waitFor((m) => m.type === "room_state" && m.room?.players?.every((p) => p.ready), "比赛选手就绪");
      } else if (botCount === 2) {
        host.send({ type: "set_seat_bot", seat: "P2", enabled: true });
        host.send({ type: "set_seat_bot", seat: "P3", enabled: true });
        await host.waitFor((m) => m.type === "room_state" && m.room?.players?.filter((p) => p.isBot).length === 2, "FFA 三席准备");
      } else {
        host.send({ type: "fill_bots" });
        const expected = ROOM_FORMATS[formatId as keyof typeof ROOM_FORMATS].capacity - (kind === "standard" ? 1 : 0);
        await host.waitFor((m) => m.type === "room_state" && m.room?.players?.filter((p) => p.isBot).length === expected, "AI 填充");
      }
      if (kind === "standard") {
        host.send({ type: "set_ready", ready: true });
        await host.waitFor((m) => m.type === "room_state" && m.room?.players?.filter((p) => p.playerId).every((p) => p.ready), "真人就绪");
      }
      host.clearMessages();
      host.send({ type: "start_match" });
      const running = await host.waitFor((m) => m.type === "room_state" && m.room?.roomId === roomId && m.room.status === "running", `${formatId} 开局`);
      assert.equal(running.room.players.filter((p) => p.isBot).length, botSeat ? 1 : botCount ?? ROOM_FORMATS[formatId as keyof typeof ROOM_FORMATS].capacity - (kind === "standard" ? 1 : 0));
      if (visibility === "private") assert.equal(running.room.visibility, "private");
      host.clearMessages();
      if (botSeat) human.clearMessages();
      host.send({ type: "leave_room" });
      await host.waitFor((m) => m.type === "lobby", "离房回大厅");
      if (botSeat) await human.waitFor((m) => m.type === "room_closed", "主持离开关闭比赛房");
    };

    for (const formatId of ["2v2", "3v3", "ffa"] as const) {
      await startCase({ formatId, visibility: "private" });
    }
    await startCase({ formatId: "3v3" });
    await startCase({ formatId: "ffa", botCount: 2 });
    for (const formatId of ["2v2", "3v3"]) {
      await startCase({ formatId, kind: "tournament" });
    }
    for (const botSeat of ["A", "B"] as const) {
      await startCase({ formatId: "duel", kind: "tournament", botSeat });
    }
  } finally {
    for (const client of clients) client.close();
    await server.stop();
  }
}

unitRoomAndLifecycleChecks();
await statisticsIsolationAndRecoveryChecks();
await websocketIntegrationChecks();
await websocketFormatMatrixChecks();
console.log("多人 AI 填充服务端与统计隔离校验通过：权限/版本/幂等/批量事务/配额/残局回收与整局公开榜隔离均已验证。");
