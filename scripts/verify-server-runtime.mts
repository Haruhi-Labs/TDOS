import assert from "node:assert/strict";

const { defaultFfaSpawns } = await import("../shared/game/runtime/match-topology.js");

const { beginRoomMatch, startRoomRunning, finishRoomMatch } = await import("../server/room-state.js");
const { createInputQueue } = await import("../server/input-queue.js");
const { FINISHED_ROOM_CLOSE_DELAY_MS, UNCONTROLLED_ROOM_CLOSE_DELAY_MS } = await import("../server/config.js");
const { createMatchRuntime } = await import("../server/match-runtime.js");

const { Room } = await import("../server/room.js");
const { DEFAULT_WORLD_SIZE, MatchSimulation } = await import("../shared/game-core.js");

function createPlayer(id: string) {
  return { id } as import('../server/room-registry.js').Player;
}

function roomStateOwnershipCheck() {
  let clock = 100;
  let creations = 0;
  // @ts-expect-error 非法的旧结果不能成为新建房间的状态。
  const room = new Room({ mode: "pvp", status: "waiting", result: { old: true } });
  for (const field of ["status", "match", "result", "ownerId", "snapshotSeq", "snapshotAccumulator", "seats", "ready", "spectators"]) {
    // @ts-expect-error 外部写入或越权访问必须失败。
    assert.throws(() => { room[field] = null; }, TypeError, `${field} 只能由所有者提交`);
  }
    // @ts-expect-error 外部写入或越权访问必须失败。
  assert.throws(() => { room.seats.A = "外部席位"; }, TypeError);
  // @ts-expect-error 不允许通过公开投影修改内部集合。
  assert.equal(room.spectators.add, undefined);
  for (let sequence = 0; sequence < 50; sequence += 1) room.nextSnapshotSequence();
  assert.throws(() => beginRoomMatch(room, {
    createMatch: () => { throw new Error("模拟构造失败"); },
    countdownMs: 3000,
    now: () => clock++,
  }), /模拟构造失败/);
  assert.equal(room.status, "waiting", "构造失败必须保持 waiting 状态");
  assert.equal(room.startedAt, null, "构造失败不得写入 startedAt");
  assert.equal(room.countdownEndsAt, null, "构造失败不得遗留倒计时");
  assert.equal(room.match, null, "构造失败不得写入模拟对象");

  const createMatch = () => {
    creations += 1;
    assert.equal(room.status, "waiting", "构造前置期间房间状态应保持 waiting");
    return { phase: "running" } as InstanceType<typeof MatchSimulation>;
  };
  assert.equal(beginRoomMatch(room, { createMatch, countdownMs: 3000, now: () => clock++ }), true);
  assert.equal(room.startedAt, 100);
  assert.equal(room.countdownEndsAt, 3100);
  assert.equal(room.result, null);
  assert.equal(room.snapshotSeq, 0);
  assert.equal(beginRoomMatch(room, { createMatch }), false);
  assert.equal(creations, 1, "重复开局不得替换模拟");
  assert.equal(startRoomRunning(room, 3099), false);
  assert.equal(startRoomRunning(room, 3100), true);
  assert.equal(room.countdownEndsAt, null);
  assert.equal(finishRoomMatch(room, 3200, 1000, () => assert.fail("未结束不得构建结果")), false);
  room.match!.phase = "finished";
  assert.equal(finishRoomMatch(room, 3200, 1000, (target) => {
    assert.equal(target.status, "finished");
    assert.equal(target.closesAt, 4200);
    return { winnerSeat: "A" } as import("../server/room.js").RoomResult;
  }), true);
  assert.equal(finishRoomMatch(room, 3300, 1000, () => assert.fail("不得重复结算")), false);
  assert.throws(() => { room.result!.winnerSeat = "B"; }, TypeError);
  assert.equal(room.nextSnapshotSequence(), 1);
  assert.equal(room.nextSnapshotSequence(), 2);
}

function memberOwnershipCheck() {
  const room = new Room({ id: "members", mode: "pvp", kind: "tournament" });
  assert.equal(room.assignHost("host"), true);
  assert.equal(room.assignHost("other"), false);
  assert.equal(room.occupySeat("A", "a"), true);
  assert.equal(room.occupySeat("B", "a"), false);
  assert.equal(room.occupySeat("A", "b"), false);
  assert.equal(room.addSpectator("a"), false);
  assert.equal(room.addSpectator("viewer"), true);
  assert.equal(room.occupySeat("B", "viewer"), false);
  assert.equal(room.setReady("A", "b", true), false);
  const before = room.ready;
  assert.equal(room.setReady("A", "a", true), true);
  assert.equal(before.A, false, "历史就绪快照不可被后续提交改变");
  const seats = room.seats;
  room.releaseSeat("a");
  assert.equal(seats.A, "a");
  assert.deepEqual(room.ready, { A: false, B: false });
}

function inputQueueCheck() {
  const networkStats = { coalescedInputs: 0 };
  const queue = createInputQueue({ networkStats });
  const player = createPlayer("a");

  assert.equal(queue.queueInput(player, {
    seq: 1,
    action: { type: "set_throttle", shipKey: "main", throttle: 0.4 },
  }), true, "合法输入应进入队列");
  queue.queueInput(player, {
    seq: 2,
    action: { type: "set_throttle", shipKey: "main", throttle: 0.8 },
  });
  assert.equal(queue.inspect(player).pendingSequences.length, 1, "同舰连续推进输入应合并为最新值");
  assert.equal(queue.inspect(player).pendingSequences[0], 2, "合并后应保留最新输入序号");
  assert.equal(networkStats.coalescedInputs, 1, "输入合并应计入网络指标");

  queue.queueInput(player, {
    seq: 3,
    action: { type: "set_throttle", shipKey: "sub1", throttle: 1 },
  });
  assert.equal(queue.inspect(player).pendingSequences.length, 2, "不同舰船的推进输入不得相互覆盖");
  assert.equal(queue.queueInput(player, {
    seq: 2,
    action: { type: "split", level: 1 },
  }), false, "重复或倒序输入应被拒绝");

  for (let seq = 4; seq <= 103; seq += 1) {
    queue.queueInput(player, { seq, action: { type: "fire", direction: "front" } });
  }
  assert.equal(queue.inspect(player).pendingSequences.length, 90, "积压输入应保持现有 90 条上限");

  const applied: {seat: string; action: {seq?: number; nested?: {value: number}}}[] = [];
  const applyPlayer = createPlayer("apply");
  for (let seq = 1; seq <= 35; seq += 1) {
    queue.queueInput(applyPlayer, { seq, action: { type: "test", seq } });
  }
  const room = new Room({
    seats: { A: applyPlayer.id, B: null },
    match: {
      // @ts-expect-error 只记录输入顺序，不伪造权威接受结果。
      applyActionForSeat(seat, action) {
        applied.push({ seat, action: action as {seq?: number; nested?: {value: number}} });
      },
    },
  });
  queue.applyQueuedInputs(room, (id) => id === applyPlayer.id ? applyPlayer : null);
  assert.equal(applied.length, 30, "每个逻辑帧每位玩家最多处理 30 条输入");
  assert.equal(queue.inspect(applyPlayer).lastProcessedSeq, 30, "确认序号应跟随最后处理的输入");
  assert.equal(queue.inspect(applyPlayer).pendingSequences.length, 5, "未处理输入应留到后续逻辑帧");
  // @ts-expect-error 不允许通过公开投影修改内部集合。
  assert.equal(applyPlayer.inputQueue, undefined, "连接记录不得持有可写输入队列");
  // @ts-expect-error 只读集合不能通过变更方法绕过保护。
  assert.throws(() => queue.inspect(applyPlayer).pendingSequences.pop(), TypeError);
  queue.reset(applyPlayer);
  assert.deepEqual(queue.inspect(applyPlayer).pendingSequences, []);
  assert.equal(queue.inspect(applyPlayer).lastProcessedSeq, 0);
  const action = { type: "test", seq: 1, nested: { value: 1 } };
  queue.queueInput(applyPlayer, { seq: 1, action });
  action.nested!.value = 9;
  queue.applyQueuedInputs(room, (id) => id === applyPlayer.id ? applyPlayer : null);
  assert.equal(applied.at(-1)!.action.nested!.value, 1, "提交后修改原动作不得影响待执行队列");
}

function matchLifecycleCheck() {
  let time = 1100;
  let inputApplications = 0;
  let snapshots = 0;
  let roomStates = 0;
  let lobbyBroadcasts = 0;
  let roomCloses = 0;
  let closeReason = null;
  let updates = 0;
  let finishedCallbacks = 0;
  const room = new Room({
    id: "room",
    status: "countdown",
    countdownEndsAt: 1200,
    // @ts-expect-error 调度测试只注入时钟和阶段推进能力。
    match: {
      phase: "running",
      update() {
        updates += 1;
        if (updates === 2) {
          this.phase = "finished";
        }
      },
    },
  });
  const rooms = new Map([[room.id, room]]);
  const runtime = createMatchRuntime({
    rooms,
    applyQueuedInputs() { inputApplications += 1; },
    sendSnapshot() { snapshots += 1; },
    sendRoomStateToMembers() { roomStates += 1; },
    broadcastLobby() { lobbyBroadcasts += 1; },
    // @ts-expect-error 生命周期夹具只返回本断言消费的结算字段。
    buildMatchResult(target) { return { roomId: target.id, finishedAt: time }; },
    closeRoom(roomId, reason) {
      roomCloses += 1;
      closeReason = reason;
      rooms.delete(roomId);
    },
    onMatchFinished(target) {
      finishedCallbacks += 1;
      assert.equal(target.id, room.id, "统计回调应收到已完成房间");
    },
    now: () => time,
    schedule() {},
    tickDt: 0.1,
    snapshotInterval: 0.2,
    maxCatchupSteps: 2,
  });

  runtime.tickRooms();
  assert.equal(updates, 0, "倒计时结束前权威模拟不得推进");
  time = 1200;
  runtime.tickRooms();
  assert.equal(room.status, "running", "倒计时到点后应进入运行状态");
  assert.equal(inputApplications, 1, "进入运行状态的同一逻辑帧应开始消费输入");
  assert.equal(snapshots, 1, "倒计时结束时应立即发送权威快照");

  time = 1300;
  runtime.tickRooms();
  assert.equal(room.status, "finished", "模拟结束后房间应进入结算状态");
  assert.equal(snapshots, 3, "常规快照与最终快照均不得遗漏");
  assert.equal(roomStates, 2, "倒计时结束与结算时均应广播房间状态");
  assert.equal(lobbyBroadcasts, 2, "房间关键状态变化均应刷新大厅");
  assert.equal(room.result!.roomId, room.id, "结算数据应来自统一结果构建器");
  assert.equal(finishedCallbacks, 1, "同一场对局只能触发一次统计回调");
  assert.equal(
    room.closesAt,
    room.finishedAt! + FINISHED_ROOM_CLOSE_DELAY_MS,
    "结算房间应设置服务端权威的十秒关闭截止时间",
  );

  time = room.closesAt - 1;
  runtime.tickRooms();
  assert.equal(roomCloses, 0, "十秒倒计时结束前不得提前关闭结算房间");
  assert.equal(finishedCallbacks, 1, "结算等待期间不得重复统计同一场对局");
  time = room.closesAt;
  runtime.tickRooms();
  assert.equal(roomCloses, 1, "十秒倒计时到点后必须强制关闭结算房间");
  assert.equal(closeReason, "对局结束，已返回大厅", "自动回收应使用统一结算关闭原因");
  assert.equal(rooms.has(room.id), false, "自动回收后房间不得继续留在注册表中");
}

function catchupLimitCheck() {
  let updates = 0;
  const room = new Room({
    id: "catchup",
    status: "running",
    // @ts-expect-error 调度测试只注入时钟和阶段推进能力。
    match: {
      phase: "running",
      update() { updates += 1; },
    },
  });
  const runtime = createMatchRuntime({
    rooms: new Map([[room.id, room]]),
    applyQueuedInputs() {},
    sendSnapshot() {},
    sendRoomStateToMembers() {},
    broadcastLobby() {},
    // @ts-expect-error 生命周期夹具只返回本断言消费的结算字段。
    buildMatchResult() { return null; },
    closeRoom() {},
    now: () => 0,
    schedule() {},
    tickDt: 0.1,
    snapshotInterval: 10,
    maxCatchupSteps: 2,
  });
  assert.equal(runtime.advanceLoop(1000), 2, "单轮追帧不得超过配置上限");
  assert.equal(updates, 2, "追帧上限应同时约束模拟更新次数");
  assert.equal(runtime.advanceLoop(1100), 1, "触发上限后应丢弃过期积压而非持续追赶");
}

function uncontrolledMatchCheck({ leaveFirst, naturalFinish }: {leaveFirst: boolean; naturalFinish: boolean}) {
  let now = 100;
  const room = new Room({ id: "uncontrolled", formatId: "ffa", mode: "pvp" });
  const fleets = defaultFfaSpawns(3, DEFAULT_WORLD_SIZE).map((spawn, index) => {
    const seat = room.seatOrder[index];
    room.occupySeat(seat, seat);
    return {
      seat,
      sideId: room.sideOfSeat(seat),
      name: seat,
      loadout: { main: "kyon", sub1: "koizumi", sub2: "asakura" },
      spawn,
    };
  });
  const match = new MatchSimulation({ mode: "pvp", formatId: room.formatId, battleMode: room.battleMode, fleets: fleets as import("../shared/game/runtime/battle-runtime.js").MatchOptions["fleets"], seed: 33 });
  room.begin({ createMatch: () => match, now: () => now });
  room.startRunning(now);
  const rooms = new Map([[room.id, room]]);
  const closed: unknown[] = [];
  let recorded = 0;
  const runtime = createMatchRuntime({
    rooms,
    applyQueuedInputs() {},
    sendSnapshot() {},
    sendRoomStateToMembers() {},
    broadcastLobby() {},
    // @ts-expect-error 生命周期夹具只返回本断言消费的结算字段。
    buildMatchResult(target) { return target.match!.outcome; },
    closeRoom(id, reason) { closed.push(reason); rooms.delete(id); },
    onMatchFinished() { recorded += 1; },
    now: () => now,
  });
  const destroyFleet = (seat: string, attackerSeat: string) => {
    const attacker = match.teamBySeat(attackerSeat)!.ships.main;
        const { sub1, sub2, main } = match.teamBySeat(seat)!.ships;
    for (const target of [sub1, sub2, main]) {
      // @ts-expect-error 保留旧伤害参数下的淘汰行为。
      for (let hit = 0; target.alive && hit < 20; hit += 1) target.takeDamage(target.maxHp, attacker, match, "projectile");
      assert.equal(target.alive, false, "场景须由真实伤害消灭主副舰");
    }
  };
  const leave = () => { room.releaseSeat("P2"); room.releaseSeat("P3"); };
  if (leaveFirst) leave();
  else destroyFleet("P1", "P2");
  runtime.tickRooms();
  now += UNCONTROLLED_ROOM_CLOSE_DELAY_MS + 1;
  runtime.tickRooms();
  assert.deepEqual(closed, [], "还有在线玩家能继续操作时，不应开始残局回收计时");
  if (leaveFirst) destroyFleet("P1", "P2");
  else leave();
  runtime.tickRooms();
  now += UNCONTROLLED_ROOM_CLOSE_DELAY_MS - 1;
  runtime.tickRooms();
  assert.equal(room.status, "running", "应保留自动行动和自然结算的时间");

  if (naturalFinish) destroyFleet("P2", "P3");
  now += 1;
  runtime.tickRooms();
  if (naturalFinish) {
    assert.equal(room.status, "finished");
    assert.equal((room.result as {winnerSideId: string} | null)!.winnerSideId, room.sideOfSeat("P3"));
    assert.deepEqual(closed, [], "同一帧自然终局优先于行政回收");
    assert.equal(recorded, 1, "自然终局仍正常统计");
  } else {
    assert.deepEqual(closed, ["已无玩家可继续操作，房间已关闭"]);
    assert.equal(rooms.size, 0);
    assert.equal(room.result, null);
    assert.equal(recorded, 0, "行政回收不应伪造终局或计入统计");
  }
}

function multiFleetInputAndRoomOwnershipCheck() {
  const room = new Room({ id: "mf6", formatId: "3v3", mode: "pvp" });
  assert.deepEqual(room.seatOrder, ["P1", "P2", "P3", "P4", "P5", "P6"]);
  assert.equal(room.capacity, 6);
  assert.equal(room.battleMode, "team_elimination");
  // @ts-expect-error 构造器必须拒绝外部注入运行状态。
  assert.throws(() => new Room({ formatId: "3v3", disconnectedSeats: ["P1"] }), /不能从房间记录注入/);
  // @ts-expect-error 构造器必须拒绝外部注入运行状态。
  assert.throws(() => new Room({ formatId: "3v3", matchRoster: [] }), /不能从房间记录注入/);

  const queue = createInputQueue();
  const players = new Map();
  const applied: {seat: string; action: unknown}[] = [];
  for (const seat of room.seatOrder) {
    const p = { id: `user-${seat}`, roomId: room.id, seat };
    players.set(p.id, p);
    assert.equal(room.occupySeat(seat, p.id), true);
  }
  beginRoomMatch(room, {
    countdownMs: 0,
    createMatch: () => ({
      phase: "running",
      // @ts-expect-error 只记录输入顺序，不伪造权威接受结果。
      applyActionForSeat(seat, action) {
        applied.push({ seat, action });
      },
    }),
  });
  room.startRunning(Date.now());

  // 六名玩家使用完全相同的 seq=1、seq=2 并发提交，各自独立消费且不串席位；seq=2 携带伪造 seat/sideId 被拦截但仍推进 ACK
  for (const seat of room.seatOrder) {
    const p = players.get(`user-${seat}`);
    assert.equal(queue.queueInput(p, { seq: 1, action: { type: "set_throttle", shipKey: "main", throttle: 1 } }), true);
    assert.equal(queue.queueInput(p, { seq: 2, action: { type: "set_throttle", shipKey: "main", throttle: 1.4, seat: "P1", sideId: "side2" } }), true);
    assert.equal(queue.queueInput(p, { seq: 1, action: { type: "split", level: 1 } }), false, "重复 seq 应被拒绝");
  }
  queue.applyQueuedInputs(room, (id) => players.get(id) || null);
  assert.equal(applied.length, 6, "伪造身份字段的动作不得提交给模拟器");
  assert.deepEqual(applied.map((item) => item.seat), ["P1", "P2", "P3", "P4", "P5", "P6"], "六席动作应按 seatOrder 稳定消费");
  for (const seat of room.seatOrder) {
    const p = players.get(`user-${seat}`);
    assert.equal(queue.acknowledgedSequence(p), 2, "每席 ACK 应独立推进到已处理的最新序号");
  }
}

roomStateOwnershipCheck();
memberOwnershipCheck();
inputQueueCheck();
matchLifecycleCheck();
catchupLimitCheck();
uncontrolledMatchCheck({ leaveFirst: true, naturalFinish: false });
uncontrolledMatchCheck({ leaveFirst: false, naturalFinish: false });
uncontrolledMatchCheck({ leaveFirst: true, naturalFinish: true });
multiFleetInputAndRoomOwnershipCheck();
console.log("服务端运行时校验通过：输入队列与防越权、开局倒计时、正常结算与无人可操作残局回收、快照与追帧上限保持稳定。");
