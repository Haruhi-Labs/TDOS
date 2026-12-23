import type { OnlineRoom } from "../src/online/room-readiness.js";
type RoomSample = Partial<OnlineRoom> & Pick<OnlineRoom, "kind" | "status" | "players">;
import assert from "node:assert/strict";

const { evaluateSideEliminationOutcome } = await import("../shared/game/rules/side-outcome.js");

const {
  buildServerUrlCandidates,
  defaultServerUrl,
  isLocalHostname,
} = await import("../src/online/connection-target.js");
const { createThrottleCommandState } = await import("../src/online/throttle-command-state.js");
const { createStatePatch } = await import("../shared/network-patch.js");

const {
  createOnlineSnapshotTransport,
  DEFAULT_INTERP_MS,
} = await import("../src/online/snapshot-transport.js");
const { teamBySeatStrict, validateBattleStateSchema } = await import("../src/battle/battle-view.js");
const { evaluateRoomFormatCapability } = await import("../shared/protocol/room-formats.js");
const { RULESET_VERSION } = await import("../shared/protocol/ruleset-version.js");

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
const sentMessages: {type?: string; pingId?: number}[] = [];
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
    evaluateRoomFormatCapability(formatId, sentMessages.at(-1) as Parameters<typeof evaluateRoomFormatCapability>[1]).ok,
    true,
    `握手消息应通过服务端 ${formatId} 能力校验`,
  );
}

transport.handleConnected({
  playerId: "empty-format-player",
  protocolVersion: 2,
  rulesetVersion: RULESET_VERSION,
  roomFormats: [],
});
assert.deepEqual([...transport.state.negotiatedRoomFormats], [], "服务端显式禁用所有玩法时不得开放 duel");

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
assert.equal(firstSnapshot!.state, fullState);
assert.equal(transport.state.serverSnapshotRate, 20);
// @ts-expect-error 冻结视图在运行时也必须拒绝写入。
assert.throws(() => { transport.state.rulesetCompatible = false; }, TypeError);
// @ts-expect-error 冻结视图在运行时也必须拒绝写入。
assert.throws(() => { firstSnapshot!.state.teams.A.hullRatio = 0; }, TypeError);
// @ts-expect-error 只读集合不能通过变更方法绕过保护。
assert.throws(() => { transport.state.snapshots.shift(); }, TypeError);
assert.equal(transport.state.latestSnapshot!.tick, 30);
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
assert.deepEqual(secondSnapshot!.state, nextState);
assert.equal(transport.state.snapshots.length, 2);
assert.equal(transport.state.snapshotArrivalMs, 70);

transport.sendPingProbe();
const ping = sentMessages.at(-1);
currentTime += 80;
transport.handlePong({ pingId: ping!.pingId, serverRecvTime: currentTime - 45, serverSendTime: currentTime - 40 });
assert.equal(transport.state.pingMs, 80);
// @ts-expect-error 时间线不得公开内部传输状态。
assert.equal(transport.state.pendingPings, undefined, "调用方不得访问可写探针集合");
assert.ok(connectionUiUpdates >= 2);

transport.handleRulesetMismatch({ serverRulesetVersion: "其他版本" });
assert.equal(transport.state.rulesetCompatible, false);
assert.equal(transport.state.serverRulesetVersion, "其他版本");
transport.resetMatchState();
assert.equal(transport.state.snapshots.length, 0);
assert.equal(transport.state.latestSnapshot, null);
// @ts-expect-error 时间线不得公开内部传输状态。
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
const {
  canSpectateRoom,
  evaluateRoomStartState,
  formatRoomTitle,
  isRoomFormatAvailable,
  resolveNegotiatedRoomFormats,
} = await import("../src/online/room-readiness.js");
const { t } = await import("../src/i18n.js");
const oldDocument = globalThis.document;
const subtitle = { textContent: "" };
const eyebrow = { textContent: "" };
const cardClasses = new Set();
const resultCard = {
  classList: {
    add: (...names: string[]) => names.forEach((name: string) => cardClasses.add(name)),
    remove: (...names: string[]) => names.forEach((name: string) => cardClasses.delete(name)),
  },
};
(globalThis as { document: Pick<Document, 'getElementById'> }).document = {
  getElementById: (id: string) => {
    if (id === "resultSub") return subtitle;
    if (id === "resultEyebrow") return eyebrow;
    if (id === "resultCard") return resultCard;
    return null;
  },
} as { getElementById(id: string): object | null } & Pick<Document, "getElementById">;
try {
  const classes = new Set();
  const ui = {
    overlay: { classList: { add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name) } },
    overlayTitle: { textContent: "" },
  };
  const context = Object.freeze({ seat: "A", spectating: false, room: Object.freeze({ roomId: "test-result", closesAt: 0 }) });
  const winners: unknown[] = [];
  const logs = [];
  const result = createOnlineResultView({ getContext: () => context as ReturnType<Parameters<typeof createOnlineResultView>[0]['getContext']>, ui: ui as typeof ui & Parameters<typeof createOnlineResultView>[0]['ui'], log: (value) => logs.push(value), onWinner: (winner) => winners.push(winner) });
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
  let mfContext: object = Object.freeze({
    seat: "P1",
    sideId: "side1",
    spectating: false,
    outcome: side1WinOutcome,
    room: Object.freeze({ roomId: "mf-res", closesAt: 0, players: mfPlayers, outcome: side1WinOutcome }),
  });
  const mfLogs = [];
  const mfResult = createOnlineResultView({
    getContext: () => mfContext as ReturnType<Parameters<typeof createOnlineResultView>[0]['getContext']>,
    ui: ui as typeof ui & Parameters<typeof createOnlineResultView>[0]['ui'],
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

  // 多舰队新协议缺失/未知/非法 outcome 必须走明确协议错误态，绝不当作平局。
  for (const invalidOutcome of [
    null,
    { type: "unknown_type", winnerSideId: "side1", winnerSeats: ["P1", "P2"] },
    { type: "win", winnerSideId: "side1", winnerSeats: ["P1"] },
    { type: "draw", winnerSideId: "side1", winnerSeats: [] },
  ]) {
    mfContext = Object.freeze({
      seat: "P1",
      sideId: "side1",
      spectating: false,
      formatId: "2v2",
      stateSchema: "multi-fleet-v1",
      outcome: invalidOutcome,
      room: Object.freeze({
        roomId: "mf-bad",
        formatId: "2v2",
        stateSchema: "multi-fleet-v1",
        closesAt: 0,
        players: mfPlayers,
        outcome: invalidOutcome,
      }),
    });
    mfResult.show(invalidOutcome);
    assert.equal(cardClasses.has("result-error"), true, "多舰队异常终局必须套用协议错误样式");
    assert.equal(cardClasses.has("result-draw"), false, "多舰队异常终局不得当作平局样式");
    assert.equal(eyebrow.textContent, "PROTOCOL ERROR", "多舰队异常终局必须显示 PROTOCOL ERROR");
    assert.equal(ui.overlayTitle.textContent, t("结算数据异常"), "多舰队异常终局必须提示结算数据异常");
    mfResult.close();
  }
} finally {
  if (oldDocument === undefined) delete (globalThis as Partial<Pick<typeof globalThis, "document">>).document;
  else globalThis.document = oldDocument;
}
console.log("结算视图边界通过：冻结上下文、显式事件、显示去重、重置、多舰队阵营胜负与异常终局协议错误态。");

// 房间格式能力协商与状态表校验：严格对齐服务端开局条件与权限分离。
{
  assert.deepEqual([...resolveNegotiatedRoomFormats(["duel"])], ["duel"]);
  assert.deepEqual([...resolveNegotiatedRoomFormats(["duel", "2v2", "3v3", "ffa", "unknown_mode"])], ["duel", "2v2", "3v3", "ffa"]);
  assert.deepEqual([...resolveNegotiatedRoomFormats(["duel", "2v2", "3v3"], ["duel", "2v2"])], ["duel", "2v2"]);
  assert.deepEqual([...resolveNegotiatedRoomFormats(["2v2"], ["duel"])], [], "服务端与客户端没有共同格式时不得补出 duel");
  assert.deepEqual([...resolveNegotiatedRoomFormats([], ["duel"])], [], "服务端显式公布空格式列表时不得补出 duel");
  assert.deepEqual([...resolveNegotiatedRoomFormats(["unknown_mode"], ["duel"])], [], "服务端未公布已知格式时不得开放入口");
  assert.equal(isRoomFormatAvailable("2v2", ["duel"]), false, "未协商通过的格式不得对大厅开放");
  assert.equal(isRoomFormatAvailable("3v3", ["duel", "2v2", "3v3", "ffa"]), true);

  // 2v2：未满、未就绪、阵营不平衡均不得开局；全员就绪且两阵营各 2 席才可开局。
  const makeRow = (seat: string, sideId: string, playerId: string | null, ready: boolean) => ({ seat, sideId, playerId, name: playerId || "空位", ready } as import("../src/online/room-readiness.js").RoomPlayer);
  const twoVTwoShort = (evaluateRoomStartState as (room: RoomSample) => ReturnType<typeof evaluateRoomStartState>)({
    formatId: "2v2",
    kind: "standard",
    status: "waiting",
    players: [
      makeRow("P1", "side1", "u1", true),
      makeRow("P2", "side1", "u2", true),
      makeRow("P3", "side2", "u3", true),
      makeRow("P4", "side2", null, false),
    ],
  });
  assert.equal(twoVTwoShort.canStart, false);
  assert.equal(twoVTwoShort.reasonCode, "insufficient_players");

  const twoVTwoNotReady = (evaluateRoomStartState as (room: RoomSample) => ReturnType<typeof evaluateRoomStartState>)({
    formatId: "2v2",
    kind: "standard",
    status: "waiting",
    players: [
      makeRow("P1", "side1", "u1", true),
      makeRow("P2", "side1", "u2", false),
      makeRow("P3", "side2", "u3", true),
      makeRow("P4", "side2", "u4", true),
    ],
  });
  assert.equal(twoVTwoNotReady.canStart, false);
  assert.equal(twoVTwoNotReady.reasonCode, "players_not_ready");

  const twoVTwoReady = (evaluateRoomStartState as (room: RoomSample) => ReturnType<typeof evaluateRoomStartState>)({
    formatId: "2v2",
    kind: "standard",
    status: "waiting",
    players: [
      makeRow("P1", "side1", "u1", true),
      makeRow("P2", "side1", "u2", true),
      makeRow("P3", "side2", "u3", true),
      makeRow("P4", "side2", "u4", true),
    ],
  });
  assert.equal(twoVTwoReady.canStart, true);
  assert.equal(twoVTwoReady.reasonCode, "ok");

  // 3v3：需 6 席全满、双方各 3 席且全员就绪。
  const threeVThreeReady = (evaluateRoomStartState as (room: RoomSample) => ReturnType<typeof evaluateRoomStartState>)({
    formatId: "3v3",
    kind: "standard",
    status: "waiting",
    players: [
      makeRow("P1", "side1", "u1", true),
      makeRow("P2", "side1", "u2", true),
      makeRow("P3", "side1", "u3", true),
      makeRow("P4", "side2", "u4", true),
      makeRow("P5", "side2", "u5", true),
      makeRow("P6", "side2", "u6", true),
    ],
  });
  assert.equal(threeVThreeReady.canStart, true);
  assert.equal(threeVThreeReady.occupiedCount, 6);

  // FFA：2 人拒绝，3–6 人全员就绪允许开局。
  const ffaTwo = (evaluateRoomStartState as (room: RoomSample) => ReturnType<typeof evaluateRoomStartState>)({
    formatId: "ffa",
    kind: "standard",
    status: "waiting",
    players: [
      makeRow("P1", "side1", "u1", true),
      makeRow("P2", "side2", "u2", true),
    ],
  });
  assert.equal(ffaTwo.canStart, false);
  assert.equal(ffaTwo.reasonCode, "insufficient_players");

  const ffaThreeReady = (evaluateRoomStartState as (room: RoomSample) => ReturnType<typeof evaluateRoomStartState>)({
    formatId: "ffa",
    kind: "standard",
    status: "waiting",
    players: [
      makeRow("P1", "side1", "u1", true),
      makeRow("P2", "side2", "u2", true),
      makeRow("P3", "side3", "u3", true),
    ],
  });
  assert.equal(ffaThreeReady.canStart, true);

  assert.equal(formatRoomTitle({ roomId: "100001", kind: "tournament", mode: "pvp" } as { formatId?: string; roomId?: string; kind: string; } & Parameters<typeof formatRoomTitle>[0]), `${t("比赛房间")} · 100001`);
  assert.ok(formatRoomTitle({ roomId: "100002", formatId: "2v2", kind: "standard", mode: "pvp" } as { formatId?: string; roomId?: string; kind: string; } & Parameters<typeof formatRoomTitle>[0]).includes("100002"));
  assert.equal(canSpectateRoom({ formatId: "2v2", kind: "standard", status: "waiting" } as { formatId?: string; roomId?: string; kind: string; } & Parameters<typeof canSpectateRoom>[0]), true);
  assert.equal(canSpectateRoom({ formatId: "duel", kind: "standard", status: "waiting" } as { formatId?: string; roomId?: string; kind: string; } & Parameters<typeof canSpectateRoom>[0]), false);
  assert.equal(canSpectateRoom({ formatId: "duel", kind: "tournament", status: "waiting" } as { formatId?: string; roomId?: string; kind: string; } & Parameters<typeof canSpectateRoom>[0]), true);
}
console.log("房间格式协商、开局状态表与观战可用性校验通过。");

// 多舰队状态协议校验、差量补帧恢复及未知/损坏协议拒绝边界。
{
  const schemaErrors = [];
  const multiSent: {type?: string; pingId?: number}[] = [];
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

  const makeFleet = (seat: string, sideId: string, hullRatio = 1) => ({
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
    // @ts-expect-error 雷达隔离测试仅提供目标编号与坐标。
    radar: { active: true, angle: 0.4, contacts: [{ id: 1, targetId: 31, x: 500, y: 500 }] },
  });
  assert.ok(snap1, "合法的四席 multi-fleet-v1 快照应通过校验");
  assert.equal(multiTransport.state.activeStateSchema, "multi-fleet-v1");
  assert.equal(multiTransport.state.schemaCompatible, true);
  assert.deepEqual((snap1.state as import("../shared/protocol/battle-state.types.js").MultiFleetBattleState).seatOrder, ["P1", "P2", "P3", "P4"]);
  const reversed = { ...fourSeatState, outcome: { type: "win", winnerSideId: "side1", winnerSeats: ["P2", "P1"] } };
  assert.deepEqual(validateBattleStateSchema(reversed), {
    ok: false, code: "invalid_battle_state", schema: "multi-fleet-v1", message: "获胜席位集合必须与阵营 side1 的全部参与席位一致",
  });
  assert.equal(validateBattleStateSchema(fourSeatState, { allowedSchemas: new Set(["legacy-v1"]) }).code, "unsupported_state_schema");
  const unknown = { ...fourSeatState, schema: "future" };
  assert.equal(validateBattleStateSchema(unknown, { allowedSchemas: ["future"] }).code, "unsupported_state_schema");
  // @ts-expect-error 冻结视图在运行时也必须拒绝写入。
  assert.throws(() => { snap1.radar!.contacts[0].x = 0; }, TypeError, "私有雷达读模型必须冻结");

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
  assert.deepEqual((snap2.state as import("../shared/protocol/battle-state.types.js").MultiFleetBattleState).outcome, { type: "win", winnerSideId: "side1", winnerSeats: ["P1", "P2"] });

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
    { schema: null, teams: { A: {}, B: {} } },
    { schema: "", teams: { A: {}, B: {} } },
    {
      teams: { A: makeFleet("A", "side1"), B: makeFleet("B", "side2") },
    },
    {
      schema: "legacy-v1",
      seatOrder: ["A", "B"],
      teams: { A: makeFleet("A", "side1"), B: makeFleet("B", "side2") },
    },
  ]) {
    const original = structuredClone(validLegacy);
    const check = validateBattleStateSchema(validLegacy);
    assert.equal(check.ok, true, "合法 legacy-v1 双席状态应校验通过");
    assert.equal(check.schema, "legacy-v1");
    assert.deepEqual(validLegacy, original, "校验不得向旧快照补字段");
    assert.equal(teamBySeatStrict(validLegacy, "A"), validLegacy.teams.A);
    assert.equal(teamBySeatStrict(validLegacy, "toString"), null);
    assert.equal(teamBySeatStrict(validLegacy, ""), null);
    assert.ok(Object.isFrozen(check.seatOrder));
    assert.deepEqual(check.seatOrder, ["A", "B"]);
  }
}
console.log("多舰队快照传输协议校验与异常拒绝边界通过。");

// AI 填充能力协商、占席读模型与三语错误码/Bot 名翻译校验。
{
  const {
    aiDifficultyMeta,
    BOT_DIFFICULTY_FEATURE,
    evaluateRoomStartState,
    resolveBotFillCapabilities,
  } = await import("../src/online/room-readiness.js");
  const { getLocale, setLocale, t, translateServerText } = await import("../src/i18n.js");
  const { RULESET_VERSION } = await import("../shared/protocol/ruleset-version.js");
  const { SUPPORTED_STATE_SCHEMAS } = await import("../shared/protocol/room-formats.js");

  const featureTransport = createOnlineSnapshotTransport({
    nowMs: () => 1000,
    socketSend: () => true,
    updateConnectionUi: () => {},
    log: () => {},
  });
  assert.deepEqual([...featureTransport.state.serverRoomFeatures], [], "初始连接状态不应默认声明 bot_fill_v1");

  featureTransport.handleConnected({
    // @ts-expect-error 握手夹具传入含消息类型的完整旧包。
    type: "connected",
    playerId: "p-feature",
    rulesetVersion: RULESET_VERSION,
    protocolVersion: 2,
    stateSchemas: SUPPORTED_STATE_SCHEMAS,
    roomFormats: ["duel", "2v2", "3v3", "ffa"],
    roomFeatures: ["bot_fill_v1", BOT_DIFFICULTY_FEATURE],
  });
  assert.deepEqual([...featureTransport.state.serverRoomFeatures], ["bot_fill_v1", BOT_DIFFICULTY_FEATURE]);

  featureTransport.resetConnectionState();
  assert.deepEqual([...featureTransport.state.serverRoomFeatures], [], "断连重置后必须清空 roomFeatures");

  featureTransport.handleConnected({
    // @ts-expect-error 握手夹具传入含消息类型的完整旧包。
    type: "connected",
    playerId: "p-legacy",
    rulesetVersion: RULESET_VERSION,
    protocolVersion: 2,
    stateSchemas: SUPPORTED_STATE_SCHEMAS,
    roomFormats: ["duel", "2v2"],
  });
  assert.deepEqual([...featureTransport.state.serverRoomFeatures], [], "旧服务端缺少 roomFeatures 时按不支持处理");

  const mixed2v2Room = {
    roomId: "mix-2v2",
    formatId: "2v2",
    kind: "standard",
    status: "waiting",
    players: [
      { seat: "P1", sideId: "side1", playerId: "h1", isBot: false, ready: false },
      { seat: "P2", sideId: "side1", playerId: null, isBot: true, ready: true },
      { seat: "P3", sideId: "side2", playerId: null, isBot: true, ready: true },
      { seat: "P4", sideId: "side2", playerId: null, isBot: true, ready: true },
    ],
  };
  const mixedStart = evaluateRoomStartState(mixed2v2Room as typeof mixed2v2Room & Parameters<typeof evaluateRoomStartState>[0]);
  assert.equal(mixedStart.occupiedCount, 4);
  assert.equal(mixedStart.humanCount, 1);
  assert.equal(mixedStart.botCount, 3);
  assert.equal(mixedStart.readyCount, 3);
  assert.equal(mixedStart.canStart, false);

  const mixedReadyRoom = {
    ...mixed2v2Room,
    players: mixed2v2Room.players.map((row) => (row.seat === "P1" ? { ...row, ready: true } : row)),
  };
  assert.equal(evaluateRoomStartState(mixedReadyRoom as typeof mixedReadyRoom & Parameters<typeof evaluateRoomStartState>[0]).canStart, true, "Bot 默认就绪，真人全就绪即可开局");

  const ownerCapsOnlyFill = resolveBotFillCapabilities({
    room: mixed2v2Room as typeof mixed2v2Room & import("../src/online/room-readiness.js").OnlineRoom,
    isOwner: true,
    isHost: false,
    roomFeatures: ["bot_fill_v1"],
    compatible: true,
  });
  assert.equal(ownerCapsOnlyFill.canManage, true);
  assert.equal(ownerCapsOnlyFill.supportsDifficulty, false, "未声明 bot_difficulty_v1 时不得开启难度选择");
  assert.equal(ownerCapsOnlyFill.canManageDifficulty, false);
  assert.equal(ownerCapsOnlyFill.aiDifficulty, "master");

  const ownerCapsWithDiff = resolveBotFillCapabilities({
    room: { ...mixed2v2Room, aiDifficulty: "easy" } as RoomSample & OnlineRoom & typeof mixed2v2Room,
    isOwner: true,
    isHost: false,
    roomFeatures: ["bot_fill_v1", BOT_DIFFICULTY_FEATURE],
    compatible: true,
  });
  assert.equal(ownerCapsWithDiff.supportsDifficulty, true);
  assert.equal(ownerCapsWithDiff.canManageDifficulty, true);
  assert.equal(ownerCapsWithDiff.aiDifficulty, "easy");

  const memberCapsWithDiff = resolveBotFillCapabilities({
    room: { ...mixed2v2Room, aiDifficulty: "hard" } as RoomSample & OnlineRoom & typeof mixed2v2Room,
    isOwner: false,
    isHost: false,
    roomFeatures: ["bot_fill_v1", BOT_DIFFICULTY_FEATURE],
    compatible: true,
  });
  assert.equal(memberCapsWithDiff.canManage, false, "非房主不得管理普通多席房 AI");
  assert.equal(memberCapsWithDiff.supportsDifficulty, true, "非房主应可只读查看房间 AI 难度");
  assert.equal(memberCapsWithDiff.canManageDifficulty, false, "非房主不得修改 AI 难度");
  assert.equal(memberCapsWithDiff.aiDifficulty, "hard");

  const incompatibleWithDiff = resolveBotFillCapabilities({
    room: { ...mixed2v2Room, aiDifficulty: "easy" } as RoomSample & OnlineRoom & typeof mixed2v2Room,
    isOwner: true,
    isHost: false,
    roomFeatures: ["bot_fill_v1", BOT_DIFFICULTY_FEATURE],
    compatible: false,
  });
  assert.equal(incompatibleWithDiff.supported, false, "规则不兼容时不得开放 AI 管理能力");
  assert.equal(incompatibleWithDiff.canManage, false);
  assert.equal(incompatibleWithDiff.canManageDifficulty, false);
  assert.equal(incompatibleWithDiff.supportsDifficulty, true, "规则不兼容时仍应按服务端能力只读反映房间当前难度");
  assert.equal(incompatibleWithDiff.aiDifficulty, "easy");

  const legacyOnlyFillWithUnexpectedDiff = resolveBotFillCapabilities({
    room: { ...mixed2v2Room, aiDifficulty: "easy" } as RoomSample & OnlineRoom & typeof mixed2v2Room,
    isOwner: true,
    isHost: false,
    roomFeatures: ["bot_fill_v1"],
    compatible: true,
  });
  assert.equal(legacyOnlyFillWithUnexpectedDiff.supportsDifficulty, false);
  assert.equal(legacyOnlyFillWithUnexpectedDiff.aiDifficulty, "master", "服务端不支持难度选择时 aiDifficulty 应回落默认极限以保证标题与描述一致");

  assert.equal(resolveBotFillCapabilities({
    room: { ...mixed2v2Room, status: "countdown" } as RoomSample & OnlineRoom & typeof mixed2v2Room,
    isOwner: true,
    isHost: false,
    roomFeatures: ["bot_fill_v1", BOT_DIFFICULTY_FEATURE],
    compatible: true,
  }).canManageDifficulty, false, "倒计时阶段禁止修改 AI 难度");
  assert.equal(resolveBotFillCapabilities({
    room: { roomId: "std-duel", formatId: "duel", kind: "standard", status: "waiting", players: [] } as RoomSample & OnlineRoom & {players: never[]},
    isOwner: true,
    isHost: false,
    roomFeatures: ["bot_fill_v1"],
    compatible: true,
  }).supported, false, "普通 duel 房不开放 AI 填充控件");
  assert.equal(resolveBotFillCapabilities({
    room: { roomId: "tour-duel", formatId: "duel", kind: "tournament", status: "waiting", players: [] } as RoomSample & OnlineRoom & {players: never[]},
    isOwner: false,
    isHost: true,
    roomFeatures: ["bot_fill_v1"],
    compatible: true,
  }).canManage, true, "duel 比赛房对主持人开放 AI 填充");

  const prevLocale = getLocale();
  try {
    setLocale("zh-CN");
    assert.equal(translateServerText("统合思念体AI P3"), "统合思念体AI P3");
    assert.equal(aiDifficultyMeta("master").label, "极限");
    assert.equal(aiDifficultyMeta("easy").sub, "AI 舰队数值 ×0.8 · 反应迟钝");
    assert.equal(t("AI 难度：极限（固定）"), "AI 难度：极限（固定）");
    setLocale("en");
    assert.equal(translateServerText("统合思念体AI P3"), "Data Overmind AI P3");
    assert.equal(translateServerText("当前房间不支持AI填充", "bot_fill_unsupported"), "This room does not support AI fill");
    assert.equal(translateServerText("服务器AI席位容量已满", "server_ai_seat_limit"), "Server AI seat capacity limit reached");
    assert.equal(translateServerText("无效的AI难度", "invalid_bot_difficulty"), "Invalid AI difficulty");
    assert.equal(aiDifficultyMeta("master").label, "Master");
    assert.equal(aiDifficultyMeta("normal").sub, "AI fleet stats ×1.0 · Standard reactions");
    setLocale("ja");
    assert.equal(translateServerText("统合思念体AI P3"), "統合思念体AI P3");
    assert.equal(translateServerText("只有房主可以管理AI席位", "bot_manage_owner_only"), "ルーム主のみAI席を管理できます");
    assert.equal(translateServerText("无效的AI难度", "invalid_bot_difficulty"), "AI難易度の指定が無効です");
    assert.equal(aiDifficultyMeta("master").label, "極限");
    assert.equal(t("AI 难度：极限（固定）"), "AI難易度：極限（固定）");
  } finally {
    setLocale(prevLocale);
  }
}
console.log("AI 填充能力协商、占席读模型与三语本地化校验通过。");
