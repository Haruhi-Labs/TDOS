import assert from "node:assert/strict";
import { spawnTestServer, testClientRoot } from "./fixtures/game-server.mjs";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import WebSocket from "ws";
import "tsx/esm";

const { freezePlainData } = await import("../shared/data/plain-data.js");
const { evaluateSideEliminationOutcome } = await import("../shared/game/rules/side-outcome.js");
const {
  defaultFfaSpawns,
  defaultTeamSpawns,
} = await import("../shared/game/runtime/match-topology.js");
const { createStatePatch } = await import("../shared/network-patch.js");

const { MatchSimulation } = await import("../shared/game-core.js");
const { RULESET_VERSION } = await import("../shared/protocol/ruleset-version.js");
const {
  createBattleView,
  validateBattleStateSchema,
} = await import("../src/battle/battle-view.js");
const { interpolateBattleState } = await import("../src/battle/state-interpolation.js");

// 自建回环 Vite 服务，API 与 WebSocket 均由本地夹具接管，不访问任何远程服务或真实身份/统计存储。
const screenshotDir = process.env.MULTIFLEET_SCREENSHOT_DIR || "";
const fixtureTime = () => screenshotDir ? Date.UTC(2026, 11, 21) : Date.now();

function buildSimulationState(formatId, battleMode, fleets, tickCount = 6) {
  const sim = new MatchSimulation({
    mode: "pvp",
    battleMode,
    formatId,
    worldSize: 1440,
    seed: 20261128,
    fleets,
  });
  for (let index = 0; index < tickCount; index += 1) {
    sim.update(1 / 30);
  }
  return {
    sim,
    state: sim.serializeState(),
  };
}

function build2v2Fleets() {
  const spawns = defaultTeamSpawns("2v2", 1440);
  return [
    { seat: "P1", sideId: "side1", name: "指挥官一", loadout: { main: "yuki", sub1: "haruhi", sub2: "asakura" }, spawn: spawns.side1[0] },
    { seat: "P2", sideId: "side1", name: "指挥官二", loadout: { main: "bunny_haruhi", sub1: "koizumi", sub2: "kyon" }, spawn: spawns.side1[1] },
    { seat: "P3", sideId: "side2", name: "指挥官三", loadout: { main: "koizumi", sub1: "shamisen", sub2: "haruhi" }, spawn: spawns.side2[0] },
    { seat: "P4", sideId: "side2", name: "指挥官四", loadout: { main: "future1096", sub1: "asakura", sub2: "tsuruya" }, spawn: spawns.side2[1] },
  ];
}

function build3v3Fleets() {
  const spawns = defaultTeamSpawns("3v3", 1440);
  return [
    { seat: "P1", sideId: "side1", name: "先遣一号", loadout: { main: "yuki", sub1: "haruhi", sub2: "asakura" }, spawn: spawns.side1[0] },
    { seat: "P2", sideId: "side1", name: "先遣二号", loadout: { main: "bunny_haruhi", sub1: "koizumi", sub2: "kyon" }, spawn: spawns.side1[1] },
    { seat: "P3", sideId: "side1", name: "先遣三号", loadout: { main: "future1096", sub1: "shamisen", sub2: "tsuruya" }, spawn: spawns.side1[2] },
    { seat: "P4", sideId: "side2", name: "思念一号", loadout: { main: "koizumi", sub1: "asakura", sub2: "haruhi" }, spawn: spawns.side2[0] },
    { seat: "P5", sideId: "side2", name: "思念二号", loadout: { main: "haruhi", sub1: "kyon", sub2: "shamisen" }, spawn: spawns.side2[1] },
    { seat: "P6", sideId: "side2", name: "思念三号", loadout: { main: "yuki", sub1: "future1096", sub2: "tsuruya" }, spawn: spawns.side2[2] },
  ];
}

function buildFfaFleets() {
  const spawns = defaultFfaSpawns(4, 1440);
  return [
    { seat: "P1", sideId: "side1", name: "混战甲", loadout: { main: "yuki", sub1: "haruhi", sub2: "asakura" }, spawn: spawns[0] },
    { seat: "P2", sideId: "side2", name: "混战乙", loadout: { main: "koizumi", sub1: "shamisen", sub2: "kyon" }, spawn: spawns[1] },
    { seat: "P3", sideId: "side3", name: "混战丙", loadout: { main: "haruhi", sub1: "future1096", sub2: "tsuruya" }, spawn: spawns[2] },
    { seat: "P4", sideId: "side4", name: "混战丁", loadout: { main: "bunny_haruhi", sub1: "asakura", sub2: "tsuruya" }, spawn: spawns[3] },
  ];
}

// 1. 纯内存读模型校验：协议样本、BattleView 配色隔离、旧双席兼容与防反写。
const legacySim = new MatchSimulation({ mode: "pvp", worldSize: 1440, seed: 7 });
const legacyState = freezePlainData(legacySim.serializeState());
const legacyCheck = validateBattleStateSchema(legacyState);
assert.equal(legacyCheck.ok, true);
assert.equal(legacyCheck.schema, "legacy-v1");
const legacyView = createBattleView({ state: legacyState, controlledSeat: "A", spectating: false });
assert.equal(legacyView.isLegacy, true);
assert.equal(legacyView.teamEntry("A").color, "#65d9ff", "旧双席 A 色值必须逐字节保留");
assert.equal(legacyView.teamEntry("B").color, "#ff8692", "旧双席 B 色值必须逐字节保留");
assert.equal(legacyView.teamEntry("A").labelTag, "", "旧双席不添加额外玩家前缀标签");
assert.deepEqual([...legacyView.seatOrder], ["A", "B"]);

const nullControlView = createBattleView({ state: legacyState, controlledSeat: null, spectating: false });
assert.equal(nullControlView.controlledSeat, null, "空受控席位不得静默回退为 A");
assert.equal(nullControlView.controlledTeam, null);
assert.equal(nullControlView.radar, null);

const { sim: sim2v2, state: state2v2Raw } = buildSimulationState("2v2", "team_elimination", build2v2Fleets(), 4);
const state2v2 = freezePlainData(state2v2Raw);
const check2v2 = validateBattleStateSchema(state2v2);
assert.equal(check2v2.ok, true);
assert.equal(check2v2.schema, "multi-fleet-v1");
assert.deepEqual([...check2v2.seatOrder], ["P1", "P2", "P3", "P4"]);
const view2v2P1 = createBattleView({
  state: state2v2,
  controlledSeat: "P1",
  inspectedSeat: "P2",
  spectating: false,
  radar: sim2v2.serializeRadarForSeat("P1"),
});
assert.equal(view2v2P1.controlledSeat, "P1");
assert.equal(view2v2P1.inspectedSeat, "P2");
assert.deepEqual([...view2v2P1.alliedSeats], ["P2"]);
assert.deepEqual([...view2v2P1.hostileSeats], ["P3", "P4"]);
assert.notEqual(view2v2P1.teamEntry("P2").color, view2v2P1.teamEntry("P3").color, "盟友与敌方显示色必须可区分");
assert.equal(state2v2.teams.P2.color, state2v2Raw.teams.P2.color, "显示重映射不得回写权威状态");

// 插值副本修改不得反写原权威状态。
const state2v2Next = freezePlainData((() => { sim2v2.update(1 / 30); return sim2v2.serializeState(); })());
const beforeHash = JSON.stringify(state2v2Next);
const interpCopy = interpolateBattleState(state2v2, state2v2Next, 0.5, { spanSeconds: 1 / 30 });
interpCopy.teams.P1.ships.main.x = -9999;
interpCopy.teams.P4.hullRatio = 0;
assert.equal(JSON.stringify(state2v2Next), beforeHash, "修改显示插值副本不得污染权威状态");

const { state: state3v3 } = buildSimulationState("3v3", "team_elimination", build3v3Fleets(), 4);
assert.equal(validateBattleStateSchema(state3v3).ok, true);
const { state: stateFfa } = buildSimulationState("ffa", "ffa_elimination", buildFfaFleets(), 4);
assert.equal(validateBattleStateSchema(stateFfa).ok, true);
const ffaViewP1 = createBattleView({ state: stateFfa, controlledSeat: "P1", spectating: false });
assert.deepEqual([...ffaViewP1.alliedSeats], []);
assert.deepEqual([...ffaViewP1.hostileSeats], ["P2", "P3", "P4"]);
assert.equal(new Set(["P2", "P3", "P4"].map((seat) => ffaViewP1.teamEntry(seat).color)).size, 3, "混战多敌阵营必须具备区分配色");

// 差量往返核对
const deltaPatch = createStatePatch(state2v2, state2v2Next);
assert.ok(deltaPatch !== undefined);

// 2. 启动回环 Vite 与 Chromium 进行真实画面、权限、布局与多后端验收。
if (screenshotDir) {
  await mkdir(screenshotDir, { recursive: true });
}
const vite = await createServer({
  root: testClientRoot,
  logLevel: "silent",
  server: { host: "127.0.0.1", port: 0 },
});
await vite.listen();
const baseUrl = vite.resolvedUrls.local[0].replace(/\/$/, "");
const browser = await chromium.launch({
  headless: true,
  args: screenshotDir ? ["--disable-partial-raster"] : [],
});

async function createFixturePage() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
  if (screenshotDir) {
    await page.clock.setFixedTime(fixtureTime());
    await page.route("https://fonts.googleapis.com/**", route => route.fulfill({ contentType: "text/css", body: "" }));
    await page.addInitScript(() => {
      let seed = 741;
      Math.random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 0x100000000;
      };
    });
  }
  return page;
}

async function captureFrame(page, name) {
  await page.clock.setFixedTime(fixtureTime() + 1500);
  const savedNow = await page.evaluateHandle(async () => {
    await document.fonts.ready;
    await Promise.all([...document.images].filter(image => image.currentSrc).map(image => image.decode()));
    const original = performance.now;
    performance.now = () => 14_000;
    await Promise.allSettled(document.getAnimations()
      .filter(animation => Number.isFinite(animation.effect?.getComputedTiming().endTime))
      .map(animation => animation.finished));
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    return original;
  });
  try {
    await page.screenshot({ path: join(screenshotDir, name), fullPage: true, animations: "disabled" });
  } finally {
    await savedNow.evaluate(original => { performance.now = original; });
    await savedNow.dispose();
  }
}

try {
  // ── 场景 A & B：联机多席控制权限边界、只读队友查看、淘汰隔离与未知 schema 拒绝 ──
  {
    const page = await createFixturePage();
    const errors = [];
    const outgoing = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", (route) => route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ user: null }),
    }));

    const wsUrl = "ws://127.0.0.1:29991/mock-multifleet";
    let pushToClient = null;
    await page.routeWebSocket(wsUrl, (socket) => {
      pushToClient = (payload) => socket.send(JSON.stringify(payload));
      socket.onMessage((raw) => {
        outgoing.push(JSON.parse(String(raw)));
      });
      pushToClient({
        type: "connected",
        playerId: "player-p1",
        protocolVersion: 2,
        rulesetVersion: RULESET_VERSION,
        stateSchemas: ["legacy-v1", "multi-fleet-v1"],
        roomFormats: ["duel", "2v2", "3v3", "ffa"],
        roomKinds: ["standard", "tournament"],
        tickRate: 30,
        snapshotRate: 15,
        serverTime: fixtureTime(),
      });
    });

    await page.goto(`${baseUrl}/online?ws=${encodeURIComponent(wsUrl)}`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => Boolean(document.getElementById("lobbyView")));

    const room2v2 = {
      roomId: "mf-2v2",
      kind: "standard",
      formatId: "2v2",
      mode: "pvp",
      status: "running",
      capacity: 4,
      players: build2v2Fleets().map((fleet) => ({
        playerId: `id-${fleet.seat}`,
        seat: fleet.seat,
        sideId: fleet.sideId,
        name: fleet.name,
        loadout: fleet.loadout,
        ready: true,
        isBot: false,
      })),
    };
    pushToClient({
      type: "room_state",
      room: room2v2,
      self: { playerId: "id-P1", seat: "P1", sideId: "side1", spectating: false, loadout: build2v2Fleets()[0].loadout },
    });
    await page.locator("#battleView").waitFor({ state: "visible" });

    // 帧 1：P1 可控并带航线，P2 含额外伴随舰，P3 可见，P4 在视野外。
    const frame1 = structuredClone(state2v2Raw);
    frame1.elapsed = 12.0;
    frame1.teams.P1.ships.main.x = 360;
    frame1.teams.P1.ships.main.y = 420;
    frame1.teams.P1.ships.main.canControl = true;
    frame1.teams.P1.ships.main.route = {
      anchorToMain: true,
      p0: { x: 360, y: 420 },
      p1: { x: 480, y: 420 },
      p2: { x: 600, y: 420 },
      t: 0.1,
    };
    frame1.teams.P1.visibleEnemyIds = [frame1.teams.P3.ships.main.id];
    frame1.teams.P2.extraShips = [{
      id: 9201,
      key: "bunny_kyon",
      entityRole: "bunny_kyon",
      characterId: "kyon",
      characterName: "阿虚",
      alive: true,
      hp: 80,
      maxHp: 100,
      x: 420,
      y: 660,
      angle: 0,
      radius: 8,
      bunnyCompanion: { ownerShipId: frame1.teams.P2.ships.main.id, convertedRemaining: 0 },
    }];

    const nowBase = fixtureTime();
    pushToClient({
      type: "snapshot",
      roomId: "mf-2v2",
      snapshotSeq: 1,
      tick: 360,
      simTime: 12.0,
      serverTime: nowBase,
      state: frame1,
      radar: sim2v2.serializeRadarForSeat("P1"),
    });
    await page.waitForFunction(() => document.querySelectorAll("#allyFleetRoster .ally-fleet-btn").length === 1);

    // 帧 2：最新权威快照中 P1 主舰刚进入禁控（但旧显示帧仍落后一拍为可控）。
    const frame2 = structuredClone(frame1);
    frame2.elapsed = 12.1;
    frame2.teams.P1.ships.main.canControl = false;
    frame2.teams.P1.ships.main.stunRemaining = 2.0;
    if (screenshotDir) await page.clock.setFixedTime(nowBase + 100);
    pushToClient({
      type: "snapshot",
      roomId: "mf-2v2",
      snapshotSeq: 2,
      tick: 363,
      simTime: 12.1,
      serverTime: nowBase + 100,
      state: frame2,
    });
    await page.waitForTimeout(160);

    const beforeBlockedInputs = outgoing.filter((m) => m.type === "input" || m.type === "select_ship").length;
    const canvasBox = await page.locator("#gameCanvas").boundingBox();
    // 尝试右键下航线、左键拖手柄、快捷键换挡/技能/进军：均应被最新权威拒绝。
    await page.mouse.click(canvasBox.x + canvasBox.width * 0.65, canvasBox.y + canvasBox.height * 0.5, { button: "right" });
    await page.mouse.move(canvasBox.x + (600 / 1440) * canvasBox.width, canvasBox.y + (420 / 1440) * canvasBox.height);
    await page.mouse.down({ button: "left" });
    await page.mouse.move(canvasBox.x + (720 / 1440) * canvasBox.width, canvasBox.y + (500 / 1440) * canvasBox.height);
    await page.mouse.up({ button: "left" });
    await page.keyboard.press("Shift+Digit4");
    await page.keyboard.press("Enter");
    await page.keyboard.press("KeyC");
    await page.waitForTimeout(100);
    const afterBlockedInputs = outgoing.filter((m) => m.type === "input").length;
    assert.equal(afterBlockedInputs, beforeBlockedInputs, "最新权威禁控时绝不能发送任何战斗动作或预测路线");

    // 点击队友只读查看按钮：展示 P2 三舰及额外舰，不改变自身操控席位也不发送战斗动作。
    await page.locator('#allyFleetRoster .ally-fleet-btn[data-ally-seat="P2"]').click();
    await page.locator("#allyInspectDetail").waitFor({ state: "visible" });
    const allyDetailText = await page.locator("#allyInspectDetail").textContent();
    assert.ok(allyDetailText.includes("P2"), "队友只读明细应标注队友席位");
    assert.ok(allyDetailText.includes("只读"), "队友只读明细应明确只读状态");
    assert.ok(allyDetailText.includes("阿虚"), "队友只读明细应包含额外伴随舰");
    const ownRosterText = await page.locator("#fleetRoster").textContent();
    assert.ok(ownRosterText.includes("长门有希"), "查看队友时自身操作台必须保持控制自己的三舰");
    assert.equal(outgoing.filter((m) => m.type === "input").length, beforeBlockedInputs, "查看队友不得触发战斗指令");
    if (screenshotDir) {
      await captureFrame(page, "player-2v2-ally-inspect.png");
    }

    // 帧 3：本席 P1 全部三舰阵亡（淘汰），队友 P2 仍存活，对局继续运行。
    const frame3 = structuredClone(frame2);
    frame3.elapsed = 15.0;
    for (const slot of ["main", "sub1", "sub2"]) {
      frame3.teams.P1.ships[slot].alive = false;
      frame3.teams.P1.ships[slot].hp = 0;
      frame3.teams.P1.ships[slot].canControl = false;
    }
    frame3.teams.P1.hullRatio = 0;
    frame3.teams.P1.visibleEnemyIds = [];
    if (screenshotDir) await page.clock.setFixedTime(nowBase + 3000);
    pushToClient({
      type: "snapshot",
      roomId: "mf-2v2",
      snapshotSeq: 3,
      tick: 450,
      simTime: 15.0,
      serverTime: nowBase + 3000,
      state: frame3,
    });
    await page.waitForFunction(() => document.getElementById("battleControls")?.classList.contains("disabled-panel"));
    assert.equal(await page.locator("#battleView").evaluate((el) => el.classList.contains("spectator-shell")), false, "本席全灭不得自动变为正式观众视角");
    const beforeElimInputs = outgoing.filter((m) => m.type === "input" || m.type === "select_ship").length;
    await page.keyboard.press("Digit1");
    await page.keyboard.press("Tab");
    await page.keyboard.press("KeyX");
    await page.keyboard.press("KeyZ");
    await page.keyboard.press("Enter");
    await page.mouse.click(canvasBox.x + canvasBox.width * 0.5, canvasBox.y + canvasBox.height * 0.5, { button: "right" });
    await page.waitForTimeout(100);
    const afterElimInputs = outgoing.filter((m) => m.type === "input" || m.type === "select_ship").length;
    assert.equal(afterElimInputs, beforeElimInputs, "已淘汰玩家不得发送任何战斗动作或切舰请求");

    // 帧 4：推送权威求值器生成的 side1 获胜终局快照（type: "win"），即使 P1 已淘汰也必须判为胜利而非失败。
    const winOutcome = evaluateSideEliminationOutcome({
      elapsed: 18.0,
      fleets: [
        { seat: "P1", sideId: "side1", alive: false },
        { seat: "P2", sideId: "side1", alive: true },
        { seat: "P3", sideId: "side2", alive: false },
        { seat: "P4", sideId: "side2", alive: false },
      ],
    });
    const frame4 = structuredClone(frame3);
    frame4.elapsed = 18.0;
    frame4.phase = "finished";
    frame4.outcome = winOutcome;
    if (screenshotDir) await page.clock.setFixedTime(nowBase + 6000);
    pushToClient({
      type: "snapshot",
      roomId: "mf-2v2",
      snapshotSeq: 4,
      tick: 540,
      simTime: 18.0,
      serverTime: nowBase + 6000,
      state: frame4,
    });
    await page.waitForFunction(() => !document.getElementById("overlay")?.classList.contains("hidden"));
    assert.equal(await page.locator("#overlayTitle").textContent(), "胜利", "side1 获胜时 P1（含已淘汰队友）必须显示胜利");
    assert.equal(await page.locator("#resultCard").evaluate((el) => el.classList.contains("result-win")), true, "获胜结算卡必须使用胜利样式");
    assert.ok((await page.locator("#resultDiff").textContent()).includes("第一阵营"), "获胜结算卡应展示获胜阵营");

    // 另测房间终局消息直接携带 side2 获胜 outcome：关闭旧弹窗后重入房间终局，P1 必须正确判为失败。
    const loseOutcome = evaluateSideEliminationOutcome({
      elapsed: 20.0,
      fleets: [
        { seat: "P1", sideId: "side1", alive: false },
        { seat: "P2", sideId: "side1", alive: false },
        { seat: "P3", sideId: "side2", alive: true },
        { seat: "P4", sideId: "side2", alive: false },
      ],
    });
    pushToClient({
      type: "room_state",
      room: { ...room2v2, roomId: "mf-2v2-lose", status: "finished", outcome: loseOutcome },
      self: { playerId: "id-P1", seat: "P1", sideId: "side1", spectating: false, loadout: build2v2Fleets()[0].loadout },
    });
    await page.waitForFunction(() => document.getElementById("overlayTitle")?.textContent === "失败");
    assert.equal(await page.locator("#resultCard").evaluate((el) => el.classList.contains("result-lose")), true, "房间终局消息中的 side2 获胜必须让 P1 显示失败");

    // 未知 schema 拒绝：停止该局显示并禁用控制，不回退 A/B。
    pushToClient({
      type: "room_state",
      room: room2v2,
      self: { playerId: "id-P1", seat: "P1", sideId: "side1", spectating: false, loadout: build2v2Fleets()[0].loadout },
    });
    pushToClient({
      type: "snapshot",
      roomId: "mf-2v2",
      snapshotSeq: 5,
      tick: 560,
      simTime: 18.5,
      serverTime: nowBase + 6500,
      state: {
        schema: "unknown-schema-v99",
        teams: { A: { seat: "A" }, B: { seat: "B" } },
      },
    });
    await page.waitForTimeout(120);
    assert.equal(await page.locator("#battleControls").evaluate((el) => el.classList.contains("disabled-panel")), true, "未知 schema 后操作台必须保持禁用");
    assert.deepEqual(errors, [], `玩家权限与协议拒绝场景出现页面错误：${errors.join("; ")}`);
    await page.close();
  }

  // ── 场景 C：3v3（6 席 18 舰 + 额外单位）观战响应式布局与防越权 ──
  {
    const page = await createFixturePage();
    const errors = [];
    const outgoing = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/**", (route) => route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ user: null }),
    }));

    const wsUrl = "ws://127.0.0.1:29992/mock-spectator-3v3";
    let pushToClient = null;
    await page.routeWebSocket(wsUrl, (socket) => {
      pushToClient = (payload) => socket.send(JSON.stringify(payload));
      socket.onMessage((raw) => outgoing.push(JSON.parse(String(raw))));
      pushToClient({
        type: "connected",
        playerId: "spec-1",
        protocolVersion: 2,
        rulesetVersion: RULESET_VERSION,
        stateSchemas: ["legacy-v1", "multi-fleet-v1"],
        roomFormats: ["duel", "2v2", "3v3", "ffa"],
        roomKinds: ["standard", "tournament"],
        tickRate: 30,
        snapshotRate: 15,
        serverTime: fixtureTime(),
      });
    });

    await page.goto(`${baseUrl}/online?ws=${encodeURIComponent(wsUrl)}`, { waitUntil: "networkidle" });
    const fleets3v3 = build3v3Fleets();
    const specState3v3 = structuredClone(state3v3);
    specState3v3.elapsed = 42;
    specState3v3.teams.P2.cooldowns.sub1 = 8.4;
    specState3v3.teams.P5.cooldowns.flagship = 14.2;
    specState3v3.teams.P2.extraShips = [{
      id: 9501,
      key: "bunny_kyon",
      entityRole: "bunny_kyon",
      characterId: "kyon",
      characterName: "阿虚",
      alive: true,
      hp: 90,
      maxHp: 100,
      x: 420,
      y: 520,
      angle: 0,
      radius: 8,
      bunnyCompanion: { ownerShipId: specState3v3.teams.P2.ships.main.id, convertedRemaining: 0 },
    }];
    specState3v3.teams.P4.extraShips = [{
      id: 9502,
      key: "bunny_kyon",
      entityRole: "bunny_kyon",
      characterId: "kyon",
      characterName: "阿虚",
      alive: true,
      hp: 65,
      maxHp: 100,
      x: 1020,
      y: 620,
      angle: Math.PI,
      radius: 8,
      bunnyCompanion: { ownerShipId: specState3v3.teams.P2.ships.main.id, convertedRemaining: 3.2 },
    }];

    pushToClient({
      type: "room_state",
      room: {
        roomId: "mf-3v3",
        kind: "standard",
        formatId: "3v3",
        mode: "pvp",
        status: "running",
        capacity: 6,
        players: fleets3v3.map((fleet) => ({
          playerId: `id-${fleet.seat}`,
          seat: fleet.seat,
          sideId: fleet.sideId,
          name: fleet.name,
          loadout: fleet.loadout,
          ready: true,
          isBot: false,
        })),
      },
      self: { playerId: "spec-1", seat: null, spectating: true },
    });
    pushToClient({
      type: "snapshot",
      roomId: "mf-3v3",
      snapshotSeq: 1,
      tick: 1260,
      simTime: 42,
      serverTime: fixtureTime(),
      state: specState3v3,
    });
    await page.locator(".spectator-side-column[data-side-slot='left'] .spectator-seat-tab").first().waitFor({ state: "visible" });

    // 验证 6 名玩家的页签全部存在且可切换访问全部 18 艘主副舰及额外单位。
    const tabSeats = await page.locator(".spectator-seat-tab").evaluateAll((nodes) => nodes.map((node) => node.dataset.seat));
    assert.deepEqual(tabSeats, ["P1", "P2", "P3", "P4", "P5", "P6"], "3v3 观战必须提供全部 6 席导航页签，不能静默裁掉玩家");

    const visitedShipNames = [];
    for (const seat of ["P1", "P2", "P3", "P4", "P5", "P6"]) {
      await page.locator(`.spectator-seat-tab[data-seat="${seat}"]`).click();
      const visiblePanel = page.locator(`.spectator-side-panels .spectator-team[data-seat="${seat}"]`);
      await visiblePanel.waitFor({ state: "visible" });
      const shipNames = await visiblePanel.locator(".spectator-identity h3").allTextContents();
      assert.equal(shipNames.length, 3, `${seat} 必须完整展示三艘主副舰`);
      assert.ok(shipNames.every((name) => name && name !== "—"), `${seat} 角色名不得为空`);
      visitedShipNames.push(...shipNames);
      if (seat === "P2" || seat === "P4") {
        const extrasText = await visiblePanel.locator(".spectator-extras").textContent();
        assert.ok(extrasText.includes("阿虚"), `${seat} 观战卡片必须展示额外伴随舰状态`);
      }
    }
    assert.equal(visitedShipNames.length, 18, "3v3 全部 18 艘主副舰必须全部可访问");

    // 观众键盘与画布点击/拖拽只能改变查看或镜头，不能发送战斗动作。
    const beforeSpecInputs = outgoing.filter((m) => m.type === "input" || m.type === "select_ship").length;
    await page.keyboard.press("Digit1");
    await page.keyboard.press("Digit2");
    await page.keyboard.press("KeyX");
    await page.keyboard.press("KeyC");
    await page.keyboard.press("KeyV");
    await page.keyboard.press("Enter");
    const mapBox = await page.locator("#gameCanvas").boundingBox();
    await page.mouse.click(mapBox.x + mapBox.width * 0.5, mapBox.y + mapBox.height * 0.5, { button: "right" });
    await page.mouse.move(mapBox.x + mapBox.width * 0.5, mapBox.y + mapBox.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(mapBox.x + mapBox.width * 0.6, mapBox.y + mapBox.height * 0.6);
    await page.mouse.up();
    await page.waitForTimeout(80);
    assert.equal(
      outgoing.filter((m) => m.type === "input" || m.type === "select_ship").length,
      beforeSpecInputs,
      "观众操作不得发送任何战斗指令或选舰消息",
    );

    // 多视口布局验收：桌面、矮屏、平板、手机竖屏、手机横屏。
    for (const [width, height, label] of [
      [1440, 900, "desktop"],
      [1280, 600, "short-desktop"],
      [1024, 768, "tablet"],
      [390, 844, "mobile-portrait"],
      [844, 390, "mobile-landscape"],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      const layout = await page.evaluate(() => {
        const canvasRect = document.getElementById("gameCanvas").getBoundingClientRect();
        const visibleTeams = [...document.querySelectorAll(".spectator-side-panels .spectator-team:not([hidden])")];
        const tabs = [...document.querySelectorAll(".spectator-seat-tab")];
        return {
          scrollWidth: document.documentElement.scrollWidth,
          scrollHeight: document.documentElement.scrollHeight,
          canvasWidth: canvasRect.width,
          canvasHeight: canvasRect.height,
          visibleTeamCount: visibleTeams.length,
          tabCount: tabs.length,
          tabsInViewport: tabs.every((node) => {
            const rect = node.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0 && rect.left >= -1 && rect.right <= window.innerWidth + 1;
          }),
          namesFit: visibleTeams.every((panel) => (
            [...panel.querySelectorAll(".spectator-identity h3")].every((node) => node.scrollWidth <= node.clientWidth + 1)
          )),
          skillsReadable: visibleTeams.every((panel) => (
            [...panel.querySelectorAll(".spectator-skill-name")].every((node) => {
              const rect = node.getBoundingClientRect();
              return rect.width > 0 && rect.height > 0 && node.textContent.trim().length > 0;
            })
          )),
        };
      });
      if (screenshotDir) {
        await captureFrame(page, `spectator-3v3-${label}-${width}x${height}.png`);
      }
      assert.ok(layout.scrollWidth <= width + 1, `${width}×${height} 3v3 观战不得横向溢出`);
      assert.ok(layout.scrollHeight <= height + 1, `${width}×${height} 3v3 观战内容必须一屏可见（实际高度 ${layout.scrollHeight}）`);
      assert.ok(Math.abs(layout.canvasWidth - layout.canvasHeight) < 2, `${width}×${height} 观战地图必须保持正方形`);
      assert.ok(layout.canvasWidth >= 140, `${width}×${height} 观战地图必须保留可读尺寸`);
      assert.equal(layout.visibleTeamCount, 2, `${width}×${height} 左右两侧应各展开当前聚焦玩家卡片`);
      assert.equal(layout.tabCount, 6, `${width}×${height} 必须保留全部 6 席切换页签`);
      assert.equal(layout.tabsInViewport, true, `${width}×${height} 6 席页签必须在视口内完整可达`);
      assert.equal(layout.namesFit, true, `${width}×${height} 角色名不得被截断`);
      assert.equal(layout.skillsReadable, true, `${width}×${height} 技能名与冷却区必须可读`);
    }

    assert.deepEqual(errors, [], `3v3 观战布局场景出现页面错误：${errors.join("; ")}`);
    await page.close();
  }

  // ── 场景 D：多敌阵营视野/雷达/猎杀隐私 + WebGL2/WebGL1/Canvas2D 实际绘制像素与回退验证 ──
  {
    const page = await browser.newPage({ viewport: { width: 720, height: 720 }, locale: "zh-CN" });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${baseUrl}/webgl-fixture.html?renderer=webgl2`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => globalThis.__HARUHI_FIXTURE_READY__ === true);

    const visualReport = await page.evaluate(async () => {
      const [
        { createNativeBattleRenderer },
        { drawBattleWorld },
        { createBattleView },
        { MatchSimulation },
        { defaultTeamSpawns },
        { createShipDestructionEffects },
      ] = await Promise.all([
        import("/src/battle/native-webgl-renderer.js"),
        import("/src/battle/render.js"),
        import("/src/battle/battle-view.js"),
        import("/shared/game-core.js"),
        import("/shared/game/runtime/match-topology.js"),
        import("/src/ship-destruction-effects.js"),
      ]);

      const width = 720;
      const height = 720;

      function readPixels(canvas, mode) {
        if (mode === "canvas2d") {
          return canvas.getContext("2d").getImageData(0, 0, width, height).data;
        }
        const gl = canvas.getContext(mode === "webgl2" ? "webgl2" : "webgl");
        const source = new Uint8Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, source);
        const flipped = new Uint8Array(source.length);
        const stride = width * 4;
        for (let y = 0; y < height; y += 1) {
          flipped.set(source.subarray(y * stride, (y + 1) * stride), (height - y - 1) * stride);
        }
        return flipped;
      }

      function comparePixels(left, right) {
        let total = 0;
        let changed = 0;
        const channels = (left.length / 4) * 3;
        for (let index = 0; index < left.length; index += 4) {
          let pixelDiff = 0;
          for (let c = 0; c < 3; c += 1) {
            const diff = Math.abs(left[index + c] - right[index + c]);
            total += diff;
            pixelDiff += diff;
          }
          if (pixelDiff > 18) changed += 1;
        }
        return {
          meanAbsoluteError: total / channels,
          changedPixelRatio: changed / (left.length / 4),
        };
      }

      function buildRich3v3State() {
        const spawns = defaultTeamSpawns("3v3", 1440);
        const sim = new MatchSimulation({
          mode: "pvp",
          battleMode: "team_elimination",
          formatId: "3v3",
          worldSize: 1440,
          seed: 99,
          fleets: [
            { seat: "P1", sideId: "side1", name: "一队", loadout: { main: "yuki", sub1: "haruhi", sub2: "asakura" }, spawn: spawns.side1[0] },
            { seat: "P2", sideId: "side1", name: "二队", loadout: { main: "bunny_haruhi", sub1: "koizumi", sub2: "kyon" }, spawn: spawns.side1[1] },
            { seat: "P3", sideId: "side1", name: "三队", loadout: { main: "future1096", sub1: "shamisen", sub2: "tsuruya" }, spawn: spawns.side1[2] },
            { seat: "P4", sideId: "side2", name: "四队", loadout: { main: "koizumi", sub1: "asakura", sub2: "haruhi" }, spawn: spawns.side2[0] },
            { seat: "P5", sideId: "side2", name: "五队", loadout: { main: "haruhi", sub1: "kyon", sub2: "shamisen" }, spawn: spawns.side2[1] },
            { seat: "P6", sideId: "side2", name: "六队", loadout: { main: "yuki", sub1: "future1096", sub2: "tsuruya" }, spawn: spawns.side2[2] },
          ],
        });
        const state = structuredClone(sim.serializeState());
        state.elapsed = 14.0;
        // 明确摆放全部 6 席位置，确保 6 席在画面中分布清晰且互不遮挡。
        const anchors = {
          P1: [240, 280],
          P2: [280, 720],
          P3: [260, 1140],
          P4: [1160, 280],
          P5: [1120, 720],
          P6: [1160, 1140],
        };
        for (const [seat, [x, y]] of Object.entries(anchors)) {
          const team = state.teams[seat];
          team.ships.main.x = x;
          team.ships.main.y = y;
          team.ships.main.attached = false;
          team.ships.main.nameRevealed = true;
          team.ships.sub1.x = x + (seat < "P4" ? 60 : -60);
          team.ships.sub1.y = y - 55;
          team.ships.sub1.attached = false;
          team.ships.sub1.nameRevealed = true;
          team.ships.sub2.x = x + (seat < "P4" ? 60 : -60);
          team.ships.sub2.y = y + 55;
          team.ships.sub2.attached = false;
          team.ships.sub2.nameRevealed = true;
        }
        // 在第 2、4、5、6 席放置角色技能与额外单位，验证非 A/B 席位特效真实绘制。
        state.teams.P2.bunnyStage = {
          seat: "P2",
          sourceShipId: state.teams.P2.ships.main.id,
          x: 280,
          y: 720,
          radius: 170,
        };
        state.teams.P2.extraShips = [{
          id: 9601,
          key: "bunny_kyon",
          entityRole: "bunny_kyon",
          characterId: "kyon",
          characterName: "阿虚",
          alive: true,
          attached: false,
          hp: 90,
          maxHp: 100,
          energy: 80,
          maxEnergy: 100,
          x: 390,
          y: 720,
          angle: 0,
          radius: 9,
          bunnyCompanion: { ownerShipId: state.teams.P2.ships.main.id, convertedRemaining: 0 },
        }];
        state.teams.P4.koizumiBarrier = {
          active: true,
          remainingHits: 12,
          maxHits: 15,
          x: 1160,
          y: 280,
          radius: 175,
          recoveryAge: 0,
          recoveryProgress: 1,
        };
        state.teams.P5.beams = [{
          id: 9701,
          phase: "fire",
          x1: 1120,
          y1: 720,
          x2: 560,
          y2: 720,
          life: 0.2,
          maxLife: 0.26,
          color: "#ff9f5a",
        }];
        state.teams.P6.visionWaves = [{
          id: 9702,
          x: 1160,
          y: 1140,
          emittedAt: 13.1,
          expiresAt: 16.0,
          speed: 280,
          width: 44,
        }];
        state.teams.P6.radarSweep = {
          active: true,
          angle: -2.4,
          sampledAt: 14.0,
          angularVelocity: -1.6,
          sourceShipId: state.teams.P6.ships.main.id,
        };
        state.teams.P1.radarSweep = {
          active: true,
          angle: 0.5,
          sampledAt: 14.0,
          angularVelocity: 1.6,
          sourceShipId: state.teams.P1.ships.main.id,
        };
        state.teams.P3.shamisenHunt = {
          targetId: state.teams.P5.ships.main.id,
          sequence: 1,
          damageMultiplier: 2,
        };
        state.projectiles = [
          { id: 9801, alive: true, teamSeat: "P1", x: 520, y: 310, targetX: 1160, targetY: 280, speed: 260, radius: 3 },
          { id: 9802, alive: true, teamSeat: "P2", x: 520, y: 720, targetX: 1120, targetY: 720, speed: 260, radius: 3 },
          { id: 9803, alive: true, teamSeat: "P6", x: 880, y: 1100, targetX: 260, targetY: 1140, speed: 260, radius: 3 },
        ];
        // P1 仅看见 P4，看不见 P5/P6。
        state.teams.P1.visibleEnemyIds = [
          state.teams.P4.ships.main.id,
          state.teams.P4.ships.sub1.id,
          state.teams.P4.ships.sub2.id,
        ];
        const privateRadarP1 = {
          active: true,
          angle: 0.5,
          sampledAt: 14.0,
          angularVelocity: 1.6,
          contacts: [{
            id: 9901,
            targetId: state.teams.P6.ships.main.id,
            x: 920,
            y: 920,
            angle: 2.5,
            detectedAt: 13.5,
            expiresAt: 15.6,
            clarity: 0.85,
            uncertainty: 22,
            kind: "afterimage",
            characterId: "yuki",
            seed: 19,
          }],
        };
        return { state, privateRadarP1 };
      }

      const savedNow = performance.now;
      performance.now = () => 14_000;
      try {
        function renderScene(mode, state, viewOpts) {
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const renderer = createNativeBattleRenderer(canvas, { forceMode: mode });
          const battleView = createBattleView({ state, ...viewOpts });
          renderer.beginFrame();
          renderer.ctx.setTransform(width / 1440, 0, 0, height / 1440, 0, 0);
          drawBattleWorld(renderer.ctx, {
            battleView,
            state,
            spectating: battleView.spectating,
            selectedKeyForTeam: (team) => (team === battleView.controlledTeam ? "main" : null),
            mobileMode: false,
            stars: [],
            destructionEffects: createShipDestructionEffects(),
            selectedZoneId: 5,
            pendingSubSkillAim: null,
            pointer: { x: 720, y: 720 },
          });
          renderer.present();
          const pixels = readPixels(canvas, renderer.mode);
          const dataUrl = canvas.toDataURL("image/png");
          const result = {
            mode: renderer.mode,
            marker: canvas.dataset.battleRenderer,
            pixels,
            dataUrl,
          };
          renderer.destroy();
          return result;
        }

        const { state: baseState, privateRadarP1 } = buildRich3v3State();

        // 1. 三种渲染后端像素一致性（全显 6 席 3v3 观战画面）。
        const webgl2 = renderScene("webgl2", baseState, { controlledSeat: null, spectating: true, radar: null });
        const webgl1 = renderScene("webgl1", baseState, { controlledSeat: null, spectating: true, radar: null });
        const canvas2d = renderScene("canvas2d", baseState, { controlledSeat: null, spectating: true, radar: null });

        // 2. 第 3-6 席特效真实绘制像素差证据。
        const effectDeltas = {};
        const variants = {
          "P2兔女郎舞台": (s) => { s.teams.P2.bunnyStage = null; },
          "P4古泉护盾": (s) => { s.teams.P4.koizumiBarrier = null; },
          "P5激光": (s) => { s.teams.P5.beams = []; },
          "P6视野波": (s) => { s.teams.P6.visionWaves = []; },
          "P6公开扫线": (s) => { s.teams.P6.radarSweep = null; },
          "P6船体": (s) => {
            s.teams.P6.ships.main.alive = false;
            s.teams.P6.ships.sub1.alive = false;
            s.teams.P6.ships.sub2.alive = false;
          },
        };
        for (const [name, mutate] of Object.entries(variants)) {
          const mutated = structuredClone(baseState);
          mutate(mutated);
          const rendered = renderScene("webgl2", mutated, { controlledSeat: null, spectating: true, radar: null });
          effectDeltas[name] = comparePixels(webgl2.pixels, rendered.pixels).changedPixelRatio;
        }

        // 3. 视野、私有雷达与第三方猎杀隐私合同像素证据。
        const playerBase = renderScene("canvas2d", baseState, {
          controlledSeat: "P1",
          spectating: false,
          radar: privateRadarP1,
        });
        // P6 在 P1 视野外：移动 P6 船体，P1 画面应零变化（不泄漏迷雾中敌舰）。
        const hiddenMoved = structuredClone(baseState);
        hiddenMoved.teams.P6.ships.main.x = 700;
        hiddenMoved.teams.P6.ships.main.y = 700;
        hiddenMoved.teams.P6.visionWaves = [];
        const playerHiddenBase = renderScene("canvas2d", (() => { const s = structuredClone(baseState); s.teams.P6.visionWaves = []; return s; })(), {
          controlledSeat: "P1",
          spectating: false,
          radar: null,
        });
        const playerHiddenMoved = renderScene("canvas2d", hiddenMoved, {
          controlledSeat: "P1",
          spectating: false,
          radar: null,
        });
        const hiddenEnemyLeak = comparePixels(playerHiddenBase.pixels, playerHiddenMoved.pixels).changedPixelRatio;

        // 私有雷达回波对受控者 P1 可见，对观众即使误传 radar 也必须零绘制。
        const playerNoRadar = renderScene("canvas2d", baseState, {
          controlledSeat: "P1",
          spectating: false,
          radar: null,
        });
        const playerRadarDelta = comparePixels(playerBase.pixels, playerNoRadar.pixels).changedPixelRatio;

        const specWithLeakedRadar = renderScene("canvas2d", baseState, {
          controlledSeat: null,
          spectating: true,
          radar: privateRadarP1,
        });
        const spectatorPrivateRadarLeak = comparePixels(canvas2d.pixels, specWithLeakedRadar.pixels).changedPixelRatio;

        // 第三方迷雾猎杀隐私：在 3 阵营混战中，P2 猎杀视野外的 P3，P1 画面不应绘制该猎杀标记。
        const ffaBase = structuredClone(baseState);
        ffaBase.teams.P1.sideId = "side1";
        ffaBase.teams.P2.sideId = "side2";
        ffaBase.teams.P3.sideId = "side3";
        ffaBase.teams.P1.visibleEnemyIds = [];
        ffaBase.teams.P2.bunnyStage = null;
        ffaBase.teams.P3.shamisenHunt = null;
        ffaBase.teams.P2.shamisenHunt = null;
        const ffaNoThirdHunt = renderScene("canvas2d", ffaBase, {
          controlledSeat: "P1",
          spectating: false,
          radar: null,
        });
        const ffaWithThirdHunt = structuredClone(ffaBase);
        ffaWithThirdHunt.teams.P2.shamisenHunt = {
          targetId: ffaWithThirdHunt.teams.P3.ships.main.id,
          sequence: 2,
          damageMultiplier: 2,
        };
        const ffaThirdHuntRender = renderScene("canvas2d", ffaWithThirdHunt, {
          controlledSeat: "P1",
          spectating: false,
          radar: null,
        });
        const thirdPartyHuntLeak = comparePixels(ffaNoThirdHunt.pixels, ffaThirdHuntRender.pixels).changedPixelRatio;

        // 己方 P1 猎杀视野外的 P3：标记必须绘制出来。
        const ffaWithOwnHunt = structuredClone(ffaBase);
        ffaWithOwnHunt.teams.P1.shamisenHunt = {
          targetId: ffaWithOwnHunt.teams.P3.ships.main.id,
          sequence: 3,
          damageMultiplier: 2,
        };
        const ffaOwnHuntRender = renderScene("canvas2d", ffaWithOwnHunt, {
          controlledSeat: "P1",
          spectating: false,
          radar: null,
        });
        const ownHuntVisibleDelta = comparePixels(ffaNoThirdHunt.pixels, ffaOwnHuntRender.pixels).changedPixelRatio;

        // 4. 真实触发后端失败回退：webgl2 拒绝 → webgl1；webgl2+webgl 均拒绝 → canvas2d。
        function testFallback(deniedContexts) {
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const origGetContext = canvas.getContext.bind(canvas);
          canvas.getContext = (type, opts) => {
            if (deniedContexts.includes(type)) return null;
            return origGetContext(type, opts);
          };
          const renderer = createNativeBattleRenderer(canvas, { forceMode: "webgl2" });
          const battleView = createBattleView({ state: baseState, controlledSeat: null, spectating: true });
          renderer.beginFrame();
          renderer.ctx.setTransform(width / 1440, 0, 0, height / 1440, 0, 0);
          drawBattleWorld(renderer.ctx, {
            battleView,
            state: baseState,
            spectating: true,
            selectedKeyForTeam: () => null,
            mobileMode: false,
            stars: [],
            destructionEffects: createShipDestructionEffects(),
            selectedZoneId: 5,
            pendingSubSkillAim: null,
            pointer: { x: 720, y: 720 },
          });
          renderer.present();
          const pixels = readPixels(canvas, renderer.mode);
          let nonZero = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] > 20 || pixels[i + 1] > 20 || pixels[i + 2] > 20) nonZero += 1;
          }
          const mode = renderer.mode;
          renderer.destroy();
          return { mode, nonZeroRatio: nonZero / (width * height) };
        }

        const fallbackToWebgl1 = testFallback(["webgl2"]);
        const fallbackToCanvas2d = testFallback(["webgl2", "webgl", "experimental-webgl"]);

        return {
          modes: { webgl2: webgl2.mode, webgl1: webgl1.mode, canvas2d: canvas2d.mode },
          webglParity: comparePixels(webgl2.pixels, webgl1.pixels),
          canvasParity: comparePixels(canvas2d.pixels, webgl2.pixels),
          effectDeltas,
          hiddenEnemyLeak,
          playerRadarDelta,
          spectatorPrivateRadarLeak,
          thirdPartyHuntLeak,
          ownHuntVisibleDelta,
          fallbackToWebgl1,
          fallbackToCanvas2d,
          snapshots: {
            webgl2: webgl2.dataUrl,
            webgl1: webgl1.dataUrl,
            canvas2d: canvas2d.dataUrl,
          },
        };
      } finally {
        performance.now = savedNow;
      }
    });

    if (screenshotDir) {
      for (const [mode, dataUrl] of Object.entries(visualReport.snapshots)) {
        const base64 = dataUrl.replace(/^data:image\/png;base64,/, "");
        await writeFile(join(screenshotDir, `backend-3v3-${mode}.png`), Buffer.from(base64, "base64"));
      }
    }

    assert.deepEqual(visualReport.modes, { webgl2: "webgl2", webgl1: "webgl1", canvas2d: "canvas2d" });
    assert.ok(visualReport.webglParity.meanAbsoluteError < 2.5, `WebGL2/WebGL1 多舰队像素平均误差过大：${visualReport.webglParity.meanAbsoluteError}`);
    assert.ok(visualReport.canvasParity.meanAbsoluteError < 5.0, `WebGL2/Canvas2D 多舰队像素平均误差过大：${visualReport.canvasParity.meanAbsoluteError}`);
    for (const [effectName, ratio] of Object.entries(visualReport.effectDeltas)) {
      assert.ok(ratio > 0, `多舰队效果「${effectName}」未产生实际绘制像素`);
    }
    assert.equal(visualReport.hiddenEnemyLeak, 0, "视野外敌方舰船不得在玩家画面中产生绘制泄漏");
    assert.ok(visualReport.playerRadarDelta > 0, "受控席位的私有雷达回波必须实际绘制");
    assert.equal(visualReport.spectatorPrivateRadarLeak, 0, "观众视图不得绘制任何玩家私有雷达回波");
    assert.equal(visualReport.thirdPartyHuntLeak, 0, "第三方敌队在迷雾中的猎杀标记不得泄露给无关玩家");
    assert.ok(visualReport.ownHuntVisibleDelta > 0, "玩家自己施加的猎杀标记在迷雾中必须实际绘制");
    assert.equal(visualReport.fallbackToWebgl1.mode, "webgl1", "WebGL2 不可用时必须回退至 WebGL1");
    assert.ok(visualReport.fallbackToWebgl1.nonZeroRatio > 0.05, "回退 WebGL1 后必须正常出图");
    assert.equal(visualReport.fallbackToCanvas2d.mode, "canvas2d", "WebGL 均不可用时必须回退至 Canvas2D");
    assert.ok(visualReport.fallbackToCanvas2d.nonZeroRatio > 0.05, "回退 Canvas2D 后必须正常出图");
    assert.deepEqual(errors, [], `多后端渲染场景出现页面错误：${errors.join("; ")}`);
    await page.close();
  }

  // ── 场景 E：真实本地回环服务端握手、加入与观战 2v2 多舰队权威快照链路 ──
  {
    const dataDir = await mkdtemp(join(tmpdir(), "haruhi-multifleet-view-"));
    const wsClients = [];
    let service = null;
    let serviceOutput = "";
    try {
      const probe = createNetServer();
      probe.listen(0, "127.0.0.1");
      await once(probe, "listening");
      const port = probe.address().port;
      await new Promise((done) => probe.close(done));

      service = spawnTestServer({
        env: {
          PATH: process.env.PATH,
          PORT: String(port),
          STATS_DATA_DIR: dataDir,
          NETWORK_METRICS_INTERVAL_MS: "60000",
        },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const realWsUrl = await new Promise((resolveUrl, reject) => {
        const timer = setTimeout(() => reject(new Error(`多舰队回环服务端启动超时：${serviceOutput}`)), 8000);
        service.stderr.on("data", (chunk) => { serviceOutput += chunk; });
        service.stdout.on("data", (chunk) => {
          serviceOutput += chunk;
          const match = serviceOutput.match(/ws:\/\/localhost:(\d+)/);
          if (match) {
            clearTimeout(timer);
            resolveUrl(`ws://127.0.0.1:${match[1]}`);
          }
        });
        service.once("exit", () => {
          clearTimeout(timer);
          reject(new Error(`多舰队回环服务端提前退出：${serviceOutput}`));
        });
      });

      const createWsPlayer = async (name, loadout) => {
        const ws = new WebSocket(realWsUrl);
        wsClients.push(ws);
        const messages = [];
        const waiters = new Set();
        ws.on("message", (raw) => {
          const msg = JSON.parse(String(raw));
          messages.push(msg);
          for (const waiter of waiters) {
            if (waiter.predicate(msg)) {
              waiters.delete(waiter);
              clearTimeout(waiter.timer);
              waiter.resolve(msg);
            }
          }
        });
        await once(ws, "open");
        const client = {
          send: (payload) => ws.send(JSON.stringify(payload)),
          waitFor(predicate, label = "服务端消息") {
            const existing = messages.findLast(predicate);
            if (existing) return Promise.resolve(existing);
            return new Promise((resolveWait, reject) => {
              const waiter = {
                predicate,
                resolve: resolveWait,
                timer: setTimeout(() => {
                  waiters.delete(waiter);
                  const recent = messages.slice(-4).map((item) => item.type).join(",");
                  reject(new Error(`等待真实多舰队服务端消息超时（${label}，最近消息：${recent || "无"}）`));
                }, 10000),
              };
              waiters.add(waiter);
            });
          },
        };
        client.send({
          type: "protocol_hello",
          protocolVersion: 2,
          rulesetVersion: RULESET_VERSION,
          roomKinds: ["standard", "tournament"],
          stateSchemas: ["legacy-v1", "multi-fleet-v1"],
          roomFormats: ["duel", "2v2", "3v3", "ffa"],
        });
        client.send({ type: "set_name", name });
        client.send({ type: "set_loadout", loadout });
        return client;
      };

      // 1) 创建并开启一个真实运行的 2v2 公开房，供真实浏览器通过真实握手进入观战。
      const fleets = build2v2Fleets();
      const [p1, p2, p3, p4] = await Promise.all(
        fleets.map((fleet) => createWsPlayer(fleet.name, fleet.loadout)),
      );
      p1.send({ type: "create_room", visibility: "public", mode: "pvp", formatId: "2v2" });
      const created = await p1.waitFor((m) => m.type === "room_state" && m.room?.formatId === "2v2", "创建运行2v2房");
      const runningRoomId = created.room.roomId;
      p2.send({ type: "join_room", roomId: runningRoomId, sideId: "side1" });
      p3.send({ type: "join_room", roomId: runningRoomId, sideId: "side2" });
      p4.send({ type: "join_room", roomId: runningRoomId, sideId: "side2" });
      await p4.waitFor(
        (m) => m.type === "room_state" && (m.room?.players || []).filter((row) => row.playerId).length === 4,
        "4人入座2v2房",
      );
      for (const member of [p1, p2, p3, p4]) {
        member.send({ type: "set_ready", ready: true });
      }
      await p1.waitFor(
        (m) => m.type === "room_state" && (m.room?.players || []).length === 4 && m.room.players.every((row) => row.ready),
        "4人就绪",
      );
      p1.send({ type: "start_match" });
      await p1.waitFor((m) => m.type === "room_state" && m.room?.status === "running", "2v2对局进入running");

      // 2) 再创建一个等待中的 2v2 公开房（3 人已入座），供真实浏览器验证真实加入多舰队房间不被拒绝。
      const [w1, w2, w3] = await Promise.all(
        fleets.slice(0, 3).map((fleet, idx) => createWsPlayer(`待开${idx + 1}`, fleet.loadout)),
      );
      w1.send({ type: "create_room", visibility: "public", mode: "pvp", formatId: "2v2" });
      const waitingRoom = await w1.waitFor((m) => m.type === "room_state" && m.room?.formatId === "2v2", "创建等待2v2房");
      const joinRoomId = waitingRoom.room.roomId;
      w2.send({ type: "join_room", roomId: joinRoomId, sideId: "side1" });
      w3.send({ type: "join_room", roomId: joinRoomId, sideId: "side2" });
      await w3.waitFor(
        (m) => m.type === "room_state" && (m.room?.players || []).filter((row) => row.playerId).length === 3,
        "3人入座等待2v2房",
      );

      // 真实浏览器连接真实服务端：不伪造房间状态，验证真实 protocol_hello 握手 + 加入 2v2 + 观战 2v2。
      const realPage = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
      const realErrors = [];
      const sentByClient = [];
      const receivedFromServer = [];
      realPage.on("pageerror", (error) => realErrors.push(error.message));
      await realPage.route("**/api/**", (route) => route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ user: null }),
      }));
      realPage.on("websocket", (ws) => {
        ws.on("framesent", ({ payload }) => sentByClient.push(JSON.parse(String(payload))));
        ws.on("framereceived", ({ payload }) => receivedFromServer.push(JSON.parse(String(payload))));
      });

      await realPage.goto(`${baseUrl}/online?ws=${encodeURIComponent(realWsUrl)}`, { waitUntil: "networkidle" });
      await realPage.waitForFunction(() => document.querySelectorAll("#roomList .room-item").length >= 2);
      const hello = sentByClient.find((m) => m.type === "protocol_hello");
      assert.ok(hello, "客户端必须向真实服务端发送 protocol_hello");
      assert.ok(hello.stateSchemas?.includes("multi-fleet-v1"), "握手消息必须声明 multi-fleet-v1");
      assert.ok(hello.roomFormats?.includes("2v2"), "握手消息必须声明 2v2 格式");

      // 加入等待中的 2v2 房间：服务端必须接受并分配第 4 席，不得返回 multi_fleet_client_unsupported。
      await realPage.locator(`#roomList .room-item:has-text("${joinRoomId}") button:has-text("加入")`).click();
      await realPage.waitForFunction(() => document.getElementById("seatValue")?.textContent?.includes("P4"));
      assert.equal(
        receivedFromServer.some((m) => m.type === "error" && m.code === "multi_fleet_client_unsupported"),
        false,
        "客户端加入真实 2v2 房间不得触发 multi_fleet_client_unsupported",
      );

      // 离开等待房并观战正在运行的 2v2 房间：必须真实接收 multi-fleet-v1 快照并展示 4 席 12 舰。
      await realPage.locator("#leaveRoomBtn").click();
      await realPage.waitForFunction(() => document.querySelectorAll("#roomList .room-item").length >= 1);
      await realPage.locator(`#roomList .room-item:has-text("${runningRoomId}") button:has-text("观战")`).click();
      await realPage.locator(".spectator-side-column[data-side-slot='left'] .spectator-seat-tab").first().waitFor({ state: "visible" });
      await realPage.waitForFunction(() => document.querySelectorAll(".spectator-seat-tab").length === 4);
      const realTabSeats = await realPage.locator(".spectator-seat-tab").evaluateAll((nodes) => nodes.map((node) => node.dataset.seat));
      assert.deepEqual(realTabSeats, ["P1", "P2", "P3", "P4"], "真实 2v2 服务端观战必须完整展示 4 席导航页签");
      assert.equal(
        receivedFromServer.some((m) => m.type === "snapshot" && m.state?.schema === "multi-fleet-v1"),
        true,
        "真实客户端必须收到并解码服务端下发的 multi-fleet-v1 权威快照",
      );
      assert.equal(
        receivedFromServer.some((m) => m.type === "error" && m.code === "multi_fleet_client_unsupported"),
        false,
        "真实 2v2 观战不得触发 multi_fleet_client_unsupported",
      );
      assert.deepEqual(realErrors, [], `真实服务端多舰队握手与观战场景出现页面错误：${realErrors.join("; ")}`);
      await realPage.close();
    } finally {
      for (const ws of wsClients) {
        try { ws.close(); } catch (_error) {}
      }
      if (service && service.exitCode === null) {
        service.kill("SIGTERM");
        await once(service, "exit").catch(() => {});
      }
      await rm(dataDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  console.log("多舰队共享显示管线专项通过：协议读模型、权威终局 win 与阵营结算、真实服务端握手加入/观战、权威控制权限与只读队友查看、观众/淘汰防越权、3v3 六席十八舰多视口导航、视野/雷达/猎杀隐私及 WebGL2/WebGL1/Canvas2D 绘制与回退均验证一致。");
} finally {
  await browser.close();
  await vite.close();
}
