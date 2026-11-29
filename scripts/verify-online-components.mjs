import assert from "node:assert/strict";
import {
  buildServerUrlCandidates,
  defaultServerUrl,
  isLocalHostname,
} from "../src/online/connection-target.js";
import {
  createOnlineSnapshotTransport,
  DEFAULT_INTERP_MS,
} from "../src/online/snapshot-transport.js";
import { createThrottleCommandState } from "../src/online/throttle-command-state.js";
import { createStatePatch } from "../shared/network-patch.js";
import { validateBattleStateSchema } from "../src/battle/battle-view.js";
import { evaluateSideEliminationOutcome } from "../shared/game/rules/side-outcome.js";
import { evaluateRoomFormatCapability } from "../shared/protocol/room-formats.js";
import { RULESET_VERSION } from "../shared/protocol/ruleset-version.js";

assert.equal(isLocalHostname("localhost"), true);
assert.equal(isLocalHostname("192.168.1.20"), true);
assert.equal(isLocalHostname("172.31.0.8"), true);
assert.equal(isLocalHostname("haruyuki.cn"), false);

const forced = buildServerUrlCandidates({
  locationObject: {
    search: "?ws=wss%3A%2F%2Fdebug.example%2Fsocket",
    protocol: "https:",
    host: "haruyuki.cn",
    hostname: "haruyuki.cn",
  },
  baseUrl: "/game/",
});
assert.deepEqual(forced, ["wss://debug.example/socket"]);

const production = buildServerUrlCandidates({
  locationObject: {
    search: "",
    protocol: "https:",
    host: "test.haruyuki.cn",
    hostname: "test.haruyuki.cn",
  },
  baseUrl: "/game/",
});
assert.deepEqual(production, [
  "wss://test.haruyuki.cn/game/ws/",
  "wss://test.haruyuki.cn:21246/",
]);
assert.equal(
  defaultServerUrl({
    locationObject: {
      search: "",
      protocol: "https:",
      host: "test.haruyuki.cn",
      hostname: "test.haruyuki.cn",
    },
    baseUrl: "/game/",
  }),
  production[0],
);

const local = buildServerUrlCandidates({
  locationObject: {
    search: "",
    protocol: "http:",
    host: "127.0.0.1:5174",
    hostname: "127.0.0.1",
  },
  baseUrl: "/",
});
assert.deepEqual(local, [
  "ws://127.0.0.1:5174/ws/",
  "ws://127.0.0.1:21246/",
  "ws://localhost:21246/",
]);

let currentTime = 10_000;
const sentMessages = [];
let connectionUiUpdates = 0;
let playerId = null;
const transport = createOnlineSnapshotTransport({
  isConnected: () => true,
  onPlayerId: (id) => { playerId = id; },
  nowMs: () => currentTime,
  socketSend: (payload) => {
    sentMessages.push(payload);
    return true;
  },
  updateConnectionUi: () => { connectionUiUpdates += 1; },
  log: () => {},
});

transport.handleConnected({
  playerId: "player-a",
  protocolVersion: 2,
  rulesetVersion: RULESET_VERSION,
  tickRate: 30,
  snapshotRate: 15,
  serverTime: 10_025,
});
assert.equal(playerId, "player-a");
assert.equal(transport.state.serverSnapshotRate, 15);
assert.equal(transport.state.clockOffsetMs, 25);
assert.equal(transport.state.rulesetCompatible, true);
assert.equal(transport.state.rulesetStatus, "compatible");
assert.deepEqual(sentMessages.at(-1), {
  type: "protocol_hello",
  protocolVersion: 2,
  rulesetVersion: RULESET_VERSION,
  roomKinds: ["standard", "tournament"],
  stateSchemas: ["legacy-v1", "multi-fleet-v1"],
  roomFormats: ["duel", "2v2", "3v3", "ffa"],
});
for (const formatId of ["duel", "2v2", "3v3", "ffa"]) {
  assert.equal(
    evaluateRoomFormatCapability(formatId, sentMessages.at(-1)).ok,
    true,
    `握手消息应通过服务端 ${formatId} 能力校验`,
  );
}

transport.handleConnected({
  playerId: "legacy-player",
  protocolVersion: 1,
  tickRate: 30,
  snapshotRate: 15,
});
assert.equal(transport.state.rulesetCompatible, true, "未声明规则版本的旧服务端应保持兼容");
assert.equal(transport.state.rulesetStatus, "legacy");

transport.handleConnected({
  playerId: "mismatch-player",
  protocolVersion: 2,
  rulesetVersion: "ruleset-20260701-01",
  tickRate: 30,
  snapshotRate: 15,
});
assert.equal(transport.state.rulesetCompatible, false, "显式规则版本冲突必须阻止进入对局");
assert.equal(transport.state.rulesetStatus, "mismatch");

transport.handleConnected({
  playerId: "player-a",
  protocolVersion: 2,
  rulesetVersion: RULESET_VERSION,
  tickRate: 30,
  snapshotRate: 15,
  serverTime: 10_025,
});

const fullState = { phase: "running", winnerSeat: null, teams: { A: { hullRatio: 1 }, B: { hullRatio: 1 } } };
const firstSnapshot = transport.receiveSnapshot({
  type: "snapshot",
  snapshotSeq: 1,
  snapshotRate: 20,
  simTime: 1,
  serverTime: 10_025,
  state: fullState,
});
assert.equal(firstSnapshot.state, fullState);
assert.equal(transport.state.serverSnapshotRate, 20);
assert.throws(() => { transport.state.rulesetCompatible = false; }, TypeError);
assert.throws(() => { firstSnapshot.state.teams.A.hullRatio = 0; }, TypeError);
assert.throws(() => { transport.state.snapshots.shift(); }, TypeError);
assert.equal(transport.state.latestSnapshot.tick, 30);
assert.deepEqual(sentMessages.at(-1), { type: "snapshot_ack", snapshotSeq: 1 });

currentTime += 70;
const nextState = { ...fullState, teams: { ...fullState.teams, A: { hullRatio: 0.75 } } };
const secondSnapshot = transport.receiveSnapshot({
  type: "snapshot_delta",
  snapshotSeq: 2,
  baseSnapshotSeq: 1,
  tick: 32,
  simTime: 32 / 30,
  serverTime: 10_095,
  patch: createStatePatch(fullState, nextState),
});
assert.deepEqual(secondSnapshot.state, nextState);
assert.equal(transport.state.snapshots.length, 2);
assert.equal(transport.state.snapshotArrivalMs, 70);

transport.sendPingProbe();
const ping = sentMessages.at(-1);
currentTime += 80;
transport.handlePong({ pingId: ping.pingId, serverRecvTime: currentTime - 45, serverSendTime: currentTime - 40 });
assert.equal(transport.state.pingMs, 80);
assert.equal(transport.state.pendingPings, undefined, "调用方不得访问可写探针集合");
assert.ok(connectionUiUpdates >= 2);

transport.handleRulesetMismatch({ serverRulesetVersion: "其他版本" });
assert.equal(transport.state.rulesetCompatible, false);
assert.equal(transport.state.serverRulesetVersion, "其他版本");
transport.resetMatchState();
assert.equal(transport.state.snapshots.length, 0);
assert.equal(transport.state.latestSnapshot, null);
assert.equal(transport.state.decodedSnapshotState, undefined, "差量基线属于传输内部状态");

const throttleCommands = createThrottleCommandState({ maxAckHoldMs: 1200 });
assert.equal(throttleCommands.valueFor("main", 1), 1);
assert.equal(throttleCommands.record("main", 12, 1.4, 20_000), true);
assert.equal(
  throttleCommands.valueFor("main", 1),
  1.4,
  "换挡往返期间不应被旧权威快照覆盖",
);
throttleCommands.reconcile({ ackSeq: 11, ships: { main: { throttle: 1 } }, nowMs: 20_050 });
assert.equal(throttleCommands.valueFor("main", 1), 1.4, "未确认换挡被过早清除");
throttleCommands.reconcile({ ackSeq: 12, ships: { main: { throttle: 1 } }, nowMs: 20_100 });
assert.equal(throttleCommands.valueFor("main", 1), 1.4, "刚确认但尚未反映的换挡没有保留等待窗口");
throttleCommands.reconcile({ ackSeq: 12, ships: { main: { throttle: 1.4 } }, nowMs: 20_150 });
assert.equal(throttleCommands.valueFor("main", 1.4), 1.4, "权威快照确认换挡后档位异常");

throttleCommands.record("sub1", 13, 0.7, 21_000);
throttleCommands.reconcile({ ackSeq: 13, ships: { sub1: { throttle: 1 } }, nowMs: 21_100 });
throttleCommands.reconcile({ ackSeq: 13, ships: { sub1: { throttle: 1 } }, nowMs: 22_301 });
assert.equal(throttleCommands.valueFor("sub1", 1), 1, "未生效的换挡意图超时后仍覆盖权威状态");

console.log("联机组件校验通过：连接目标、时钟校准、快照差量、换挡确认与队列维护保持一致。");

assert.deepEqual(buildServerUrlCandidates({
  locationObject: { host: "haruyuki.cn", hostname: "haruyuki.cn", protocol: "https:", search: "?ws=wss://star.haruyuki.cn/ws/" },
  baseUrl: "/test-game/",
}), ["wss://haruyuki.cn/test-game/ws/"], "测试服不得回落或被查询参数改向正式联机服务");

// 结算视图持有自身显示生命周期，外部只提供冻结读模型和显式事件回调。
const { createOnlineResultView } = await import("../src/online/result-view.js");
const { t } = await import("../src/i18n.js");
const oldDocument = globalThis.document;
const subtitle = { textContent: "" };
const eyebrow = { textContent: "" };
const cardClasses = new Set();
const resultCard = {
  classList: {
    add: (...names) => names.forEach((name) => cardClasses.add(name)),
    remove: (...names) => names.forEach((name) => cardClasses.delete(name)),
  },
};
globalThis.document = {
  getElementById: (id) => {
    if (id === "resultSub") return subtitle;
    if (id === "resultEyebrow") return eyebrow;
    if (id === "resultCard") return resultCard;
    return null;
  },
};
try {
  const classes = new Set();
  const ui = {
    overlay: { classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name) } },
    overlayTitle: { textContent: "" },
  };
  const context = Object.freeze({ seat: "A", spectating: false, room: Object.freeze({ roomId: "test-result", closesAt: 0 }) });
  const winners = [];
  const logs = [];
  const result = createOnlineResultView({ getContext: () => context, ui, log: (value) => logs.push(value), onWinner: (winner) => winners.push(winner) });
  result.show("A");
  result.show("A");
  assert.equal(logs.length, 1, "重复快照不得重复记录结算");
  assert.deepEqual(winners, ["A", "A"]);
  assert.equal(classes.has("hidden"), false);
  result.close();
  assert.equal(classes.has("hidden"), true);
  result.show("B");
  assert.equal(logs.length, 2, "关闭后下一次展示应重新生成结算");
  result.reset();
  result.show(null);
  assert.equal(logs.length, 3, "重开应清除显示去重状态");
  assert.equal(winners.at(-1), null);
  assert.equal(context.seat, "A", "视图不能反写会话上下文");
  result.close();

  // 多舰队阵营终局：P1 所在 side1 获胜必须显示胜利（含已淘汰队友），P3 显示失败，room_state.outcome 同样生效。
  const side1WinOutcome = evaluateSideEliminationOutcome({
    elapsed: 45,
    fleets: [
      { seat: "P1", sideId: "side1", alive: false },
      { seat: "P2", sideId: "side1", alive: true },
      { seat: "P3", sideId: "side2", alive: false },
      { seat: "P4", sideId: "side2", alive: false },
    ],
  });
  const mfPlayers = [
    { seat: "P1", sideId: "side1", name: "甲一" },
    { seat: "P2", sideId: "side1", name: "甲二" },
    { seat: "P3", sideId: "side2", name: "乙一" },
    { seat: "P4", sideId: "side2", name: "乙二" },
  ];
  let mfContext = Object.freeze({
    seat: "P1",
    sideId: "side1",
    spectating: false,
    outcome: side1WinOutcome,
    room: Object.freeze({ roomId: "mf-res", closesAt: 0, players: mfPlayers, outcome: side1WinOutcome }),
  });
  const mfLogs = [];
  const mfResult = createOnlineResultView({
    getContext: () => mfContext,
    ui,
    log: (value) => mfLogs.push(value),
  });
  mfResult.show(side1WinOutcome);
  assert.equal(cardClasses.has("result-win"), true, "side1 获胜时 P1（即使已淘汰）必须套用胜利样式");
  assert.equal(eyebrow.textContent, "VICTORY", "side1 获胜时 P1 必须显示 VICTORY 眉标");
  assert.equal(ui.overlayTitle.textContent, t("胜利"), "side1 获胜时 P1（即使已淘汰）必须显示胜利而非失败");
  mfResult.close();

  // 不显式传参、仅由 room_state 注入 context.outcome 时也应正确判定。
  mfResult.show(null);
  assert.equal(cardClasses.has("result-win"), true, "应消费房间终局消息中的 outcome 套用胜利样式");
  assert.equal(ui.overlayTitle.textContent, t("胜利"), "应消费房间终局消息中的 outcome");
  mfResult.close();

  mfContext = Object.freeze({
    seat: "P3",
    sideId: "side2",
    spectating: false,
    outcome: side1WinOutcome,
    room: Object.freeze({ roomId: "mf-res", closesAt: 0, players: mfPlayers, outcome: side1WinOutcome }),
  });
  mfResult.show(side1WinOutcome);
  assert.equal(cardClasses.has("result-lose"), true, "side1 获胜时 side2 成员 P3 必须套用失败样式");
  assert.equal(eyebrow.textContent, "DEFEAT", "side1 获胜时 side2 成员 P3 必须显示 DEFEAT 眉标");
  assert.equal(ui.overlayTitle.textContent, t("失败"), "side1 获胜时 side2 成员 P3 必须显示失败");
  mfResult.close();

  mfContext = Object.freeze({
    seat: null,
    sideId: null,
    spectating: true,
    outcome: side1WinOutcome,
    room: Object.freeze({ roomId: "mf-res", closesAt: 0, players: mfPlayers, outcome: side1WinOutcome }),
  });
  mfResult.show(side1WinOutcome);
  assert.equal(cardClasses.has("result-draw"), true, "观战视角应套用观战结算样式");
  assert.equal(eyebrow.textContent, "SPECTATE", "观战视角必须显示 SPECTATE 眉标");
  assert.equal(ui.overlayTitle.textContent, t("{seat}获胜", { seat: t("第一阵营") }), "观战视角应显示获胜阵营");
  mfResult.close();

  const drawOutcome = evaluateSideEliminationOutcome({
    elapsed: 50,
    fleets: [
      { seat: "P1", sideId: "side1", alive: false },
      { seat: "P2", sideId: "side1", alive: false },
      { seat: "P3", sideId: "side2", alive: false },
      { seat: "P4", sideId: "side2", alive: false },
    ],
  });
  mfContext = Object.freeze({
    seat: "P1",
    sideId: "side1",
    spectating: false,
    outcome: drawOutcome,
    room: Object.freeze({ roomId: "mf-res", closesAt: 0, players: mfPlayers, outcome: drawOutcome }),
  });
  mfResult.show(drawOutcome);
  assert.equal(cardClasses.has("result-draw"), true, "多舰队平局必须套用平局样式");
  assert.equal(eyebrow.textContent, "STALEMATE", "多舰队平局必须显示 STALEMATE 眉标");
  assert.equal(ui.overlayTitle.textContent, t("战斗结束"), "多舰队平局必须显示平局结算");
  mfResult.close();
} finally {
  if (oldDocument === undefined) delete globalThis.document;
  else globalThis.document = oldDocument;
}
console.log("结算视图边界通过：冻结上下文、显式事件、显示去重、重置与多舰队阵营胜负判定。");

// 多舰队状态协议校验、差量补帧恢复及未知/损坏协议拒绝边界。
{
  const schemaErrors = [];
  const multiSent = [];
  let multiNow = 50_000;
  const multiTransport = createOnlineSnapshotTransport({
    isConnected: () => true,
    nowMs: () => multiNow,
    socketSend: (payload) => {
      multiSent.push(payload);
      return true;
    },
    updateConnectionUi: () => {},
    log: () => {},
    onStateSchemaError: (error) => schemaErrors.push(error),
  });
  multiTransport.handleConnected({
    playerId: "multi-p1",
    protocolVersion: 2,
    rulesetVersion: RULESET_VERSION,
    stateSchemas: ["legacy-v1", "multi-fleet-v1"],
    roomFormats: ["duel", "2v2", "3v3", "ffa"],
    tickRate: 30,
    snapshotRate: 15,
    serverTime: 50_010,
  });
  assert.deepEqual([...multiTransport.state.serverStateSchemas], ["legacy-v1", "multi-fleet-v1"]);
  assert.deepEqual([...multiTransport.state.serverRoomFormats], ["duel", "2v2", "3v3", "ffa"]);

  const makeFleet = (seat, sideId, hullRatio = 1) => ({
    seat,
    sideId,
    name: `舰队-${seat}`,
    hullRatio,
    ships: {
      main: { id: Number(seat.slice(1)) * 10 + 1, key: "main", alive: true, hp: 100, maxHp: 100 },
      sub1: { id: Number(seat.slice(1)) * 10 + 2, key: "sub1", alive: true, hp: 100, maxHp: 100 },
      sub2: { id: Number(seat.slice(1)) * 10 + 3, key: "sub2", alive: true, hp: 100, maxHp: 100 },
    },
  });
  const fourSeatState = {
    schema: "multi-fleet-v1",
    battleMode: "team_elimination",
    formatId: "2v2",
    seatOrder: ["P1", "P2", "P3", "P4"],
    phase: "running",
    outcome: null,
    elapsed: 1,
    teams: {
      P1: makeFleet("P1", "side1", 1),
      P2: makeFleet("P2", "side1", 1),
      P3: makeFleet("P3", "side2", 1),
      P4: makeFleet("P4", "side2", 1),
    },
  };
  const snap1 = multiTransport.receiveSnapshot({
    type: "snapshot",
    snapshotSeq: 1,
    tick: 30,
    simTime: 1,
    serverTime: 50_010,
    state: fourSeatState,
    radar: { active: true, angle: 0.4, contacts: [{ id: 1, targetId: 31, x: 500, y: 500 }] },
  });
  assert.ok(snap1, "合法的四席 multi-fleet-v1 快照应通过校验");
  assert.equal(multiTransport.state.activeStateSchema, "multi-fleet-v1");
  assert.equal(multiTransport.state.schemaCompatible, true);
  assert.deepEqual(snap1.state.seatOrder, ["P1", "P2", "P3", "P4"]);
  assert.throws(() => { snap1.radar.contacts[0].x = 0; }, TypeError, "私有雷达读模型必须冻结");

  multiNow += 66;
  const authoritativeWinOutcome = evaluateSideEliminationOutcome({
    elapsed: 2,
    fleets: [
      { seat: "P1", sideId: "side1", alive: true },
      { seat: "P2", sideId: "side1", alive: false },
      { seat: "P3", sideId: "side2", alive: false },
      { seat: "P4", sideId: "side2", alive: false },
    ],
  });
  const finishedFourSeat = {
    ...fourSeatState,
    phase: "finished",
    elapsed: 2,
    outcome: authoritativeWinOutcome,
    teams: {
      ...fourSeatState.teams,
      P3: makeFleet("P3", "side2", 0),
      P4: makeFleet("P4", "side2", 0),
    },
  };
  const snap2 = multiTransport.receiveSnapshot({
    type: "snapshot_delta",
    snapshotSeq: 2,
    baseSnapshotSeq: 1,
    tick: 60,
    simTime: 2,
    serverTime: 50_076,
    patch: createStatePatch(fourSeatState, finishedFourSeat),
  });
  assert.ok(snap2, "四席差量快照含权威求值器输出的 win outcome 应还原成功");
  assert.deepEqual(snap2.state.outcome, { type: "win", winnerSideId: "side1", winnerSeats: ["P1", "P2"] });

  // 丢 delta 后触发补帧，全量快照应恢复一致。
  const dropped = multiTransport.receiveSnapshot({
    type: "snapshot_delta",
    snapshotSeq: 4,
    baseSnapshotSeq: 3,
    tick: 90,
    simTime: 3,
    patch: null,
  });
  assert.equal(dropped, null);
  assert.deepEqual(multiSent.at(-1), { type: "snapshot_resync", snapshotSeq: 2 });

  // 未知 schema 必须明确拒绝并清空残局显示，禁止静默回退 A/B。
  const unknownRejected = multiTransport.receiveSnapshot({
    type: "snapshot",
    snapshotSeq: 5,
    tick: 120,
    simTime: 4,
    state: {
      schema: "future-fleet-v9",
      seatOrder: ["A", "B"],
      teams: { A: { seat: "A", sideId: "side1" }, B: { seat: "B", sideId: "side2" } },
    },
  });
  assert.equal(unknownRejected, null, "未知状态 schema 必须被拒绝");
  assert.equal(multiTransport.state.schemaCompatible, false);
  assert.equal(multiTransport.state.schemaError?.code, "unsupported_state_schema");
  assert.equal(multiTransport.state.latestSnapshot, null, "协议不兼容时不得保留残局快照");
  assert.equal(multiTransport.state.snapshots.length, 0);
  assert.equal(schemaErrors.length, 1);

  // 非法 seatOrder / 缺失 sideId / 非法 outcome 均须拒绝。
  const badPayloads = [
    {
      schema: "multi-fleet-v1",
      seatOrder: ["P1", "P1"],
      teams: { P1: makeFleet("P1", "side1") },
    },
    {
      schema: "multi-fleet-v1",
      seatOrder: ["P1", "P2"],
      teams: { P1: { seat: "P1" }, P2: makeFleet("P2", "side2") },
    },
    {
      schema: "multi-fleet-v1",
      seatOrder: ["P1", "P2"],
      teams: { P1: makeFleet("P1", "side1"), P2: makeFleet("P2", "side2") },
      outcome: { type: "win", winnerSideId: "side1", winnerSeats: ["P2"] },
    },
    {
      schema: "multi-fleet-v1",
      seatOrder: ["P1", "P2", "P3", "P4"],
      teams: {
        P1: makeFleet("P1", "side1"),
        P2: makeFleet("P2", "side1"),
        P3: makeFleet("P3", "side2"),
        P4: makeFleet("P4", "side2"),
      },
      outcome: { type: "win", winnerSideId: "side1", winnerSeats: ["P1"] },
    },
    {
      schema: "multi-fleet-v1",
      seatOrder: ["P1", "P2"],
      teams: { P1: makeFleet("P1", "side1"), P2: makeFleet("P2", "side2") },
      outcome: { type: "side_victory", winnerSideId: "side1", winnerSeats: ["P1"] },
    },
    {
      schema: "multi-fleet-v1",
      seatOrder: ["P1", "P2"],
      teams: { P1: makeFleet("P1", "side1"), P2: makeFleet("P2", "side2") },
      outcome: { type: "draw", winnerSideId: "side1", winnerSeats: [] },
    },
    // legacy-v1（含省略 schema）若夹带额外席位或非法 seatOrder，必须明确拒绝而非静默截断为 A/B。
    {
      seatOrder: ["A", "B", "P3"],
      teams: {
        A: makeFleet("A", "side1"),
        B: makeFleet("B", "side2"),
        P3: makeFleet("P3", "side2"),
      },
    },
    {
      schema: "legacy-v1",
      seatOrder: ["A", "B", "P3"],
      teams: {
        A: makeFleet("A", "side1"),
        B: makeFleet("B", "side2"),
        P3: makeFleet("P3", "side2"),
      },
    },
    {
      schema: "legacy-v1",
      teams: {
        A: makeFleet("A", "side1"),
        B: makeFleet("B", "side2"),
        P3: makeFleet("P3", "side2"),
      },
    },
    {
      schema: "legacy-v1",
      seatOrder: ["A", "B", "P3"],
      teams: {
        A: makeFleet("A", "side1"),
        B: makeFleet("B", "side2"),
      },
    },
    {
      schema: "legacy-v1",
      seatOrder: ["B", "A"],
      teams: {
        A: makeFleet("A", "side1"),
        B: makeFleet("B", "side2"),
      },
    },
    {
      schema: "legacy-v1",
      seatOrder: ["A"],
      teams: {
        A: makeFleet("A", "side1"),
        B: makeFleet("B", "side2"),
      },
    },
    {
      schema: "legacy-v1",
      teams: {
        A: { ...makeFleet("A", "side1"), seat: "P1" },
        B: makeFleet("B", "side2"),
      },
    },
  ];
  for (const badState of badPayloads) {
    const directCheck = validateBattleStateSchema(badState);
    assert.equal(directCheck.ok, false, "validateBattleStateSchema 必须直接拒绝非法拓扑或终局结果");
    assert.equal(directCheck.code, "invalid_battle_state");

    multiTransport.resetMatchState();
    const res = multiTransport.receiveSnapshot({
      type: "snapshot",
      snapshotSeq: 1,
      tick: 1,
      simTime: 0.1,
      state: badState,
    });
    assert.equal(res, null, "非法多舰队拓扑、双席多余席位或终局结果必须被拒绝");
    assert.equal(multiTransport.state.schemaCompatible, false);
    assert.equal(multiTransport.state.schemaError?.code, "invalid_battle_state");
  }

  // 合法 legacy-v1（省略或显式声明 seatOrder: ["A", "B"]）保持兼容通过。
  for (const validLegacy of [
    {
      teams: { A: makeFleet("A", "side1"), B: makeFleet("B", "side2") },
    },
    {
      schema: "legacy-v1",
      seatOrder: ["A", "B"],
      teams: { A: makeFleet("A", "side1"), B: makeFleet("B", "side2") },
    },
  ]) {
    const check = validateBattleStateSchema(validLegacy);
    assert.equal(check.ok, true, "合法 legacy-v1 双席状态应校验通过");
    assert.deepEqual(check.seatOrder, ["A", "B"]);
  }
}
console.log("多舰队快照传输协议校验与异常拒绝边界通过。");
