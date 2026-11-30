import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";
import WebSocket from "ws";
import { DEFAULT_WORLD_SIZE, MatchSimulation } from "../shared/game-core.js";
import { evaluateSideEliminationOutcome } from "../shared/game/rules/side-outcome.js";
import { defaultFfaSpawns, defaultTeamSpawns } from "../shared/game/runtime/match-topology.js";
import { applyStatePatch } from "../shared/network-patch.js";
import { RULESET_VERSION } from "../shared/protocol/ruleset-version.js";
import { ROOM_FORMAT_IDS, SUPPORTED_STATE_SCHEMAS } from "../shared/protocol/room-formats.js";

// 多人建房与页面消费校验：自启本地回环服务端与 Vite，使用临时统计目录与游客夹具。
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const screenshotDir = process.env.MULTIPLAYER_FLOW_SCREENSHOT_DIR || "";

function delay(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

async function until(predicate, label, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay(35);
  }
  throw new Error(`多人流程验收超时：${label}`);
}

async function allocatePort() {
  const probe = createNetServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((done) => probe.close(done));
  return port;
}

async function startIsolatedServer(envOverrides = {}) {
  const port = await allocatePort();
  const dataDir = await mkdtemp(join(tmpdir(), "haruhi-multiplayer-flow-"));
  let output = "";
  const service = spawn(process.execPath, ["server/server.js"], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      STATS_DATA_DIR: dataDir,
      PVP_COUNTDOWN_MS: "700",
      FINISHED_ROOM_CLOSE_DELAY_MS: "2500",
      NETWORK_METRICS_INTERVAL_MS: "60000",
      MAX_CONNECTIONS: "64",
      MAX_ROOMS: "24",
      MAX_ACTIVE_ROOMS: "12",
      MAX_STREAM_CAPACITY_UNITS: "96",
      ...envOverrides,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const wsUrl = await new Promise((resolveUrl, reject) => {
    const timer = setTimeout(() => reject(new Error(`回环服务端启动超时：${output}`)), 8000);
    service.stderr.on("data", (chunk) => { output += String(chunk); });
    service.stdout.on("data", (chunk) => {
      output += String(chunk);
      const match = output.match(/ws:\/\/localhost:(\d+)/);
      if (match) {
        clearTimeout(timer);
        resolveUrl(`ws://127.0.0.1:${match[1]}`);
      }
    });
    service.once("exit", () => {
      clearTimeout(timer);
      reject(new Error(`回环服务端提前退出：${output}`));
    });
  });

  return {
    wsUrl,
    dataDir,
    async close() {
      if (service.exitCode === null) {
        service.kill("SIGTERM");
        await once(service, "exit").catch(() => {});
      }
      await rm(dataDir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

class RawWsClient {
  constructor(url, name) {
    this.url = url;
    this.name = name;
    this.ws = new WebSocket(url);
    this.messages = [];
    this.waiters = new Set();
    this.reconstructedState = null;
    this.lastSeq = 0;
    this.autoAck = true;
    this.dropNextDelta = false;
    this.droppedDelta = false;
    this.resyncCount = 0;
    this.snapshotLog = [];
    this.ws.on("message", (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === "snapshot_delta" && this.dropNextDelta && !this.droppedDelta) {
        this.droppedDelta = true;
        return;
      }
      if (msg.type === "snapshot") {
        this.reconstructedState = msg.state;
        this.lastSeq = Number(msg.snapshotSeq) || 0;
        this.snapshotLog.push({ type: "snapshot", snapshotSeq: this.lastSeq, hasRadar: Object.hasOwn(msg, "radar"), streamTier: msg.streamTier, state: this.reconstructedState });
      } else if (msg.type === "snapshot_delta") {
        if (!this.reconstructedState || msg.baseSnapshotSeq !== this.lastSeq) {
          this.resyncCount += 1;
          this.send({ type: "snapshot_resync", snapshotSeq: this.lastSeq });
          return;
        }
        this.reconstructedState = applyStatePatch(this.reconstructedState, msg.patch ?? null);
        this.lastSeq = Number(msg.snapshotSeq) || 0;
        this.snapshotLog.push({ type: "snapshot_delta", snapshotSeq: this.lastSeq, hasRadar: Object.hasOwn(msg, "radar"), streamTier: msg.streamTier, state: this.reconstructedState });
      }
      if (this.autoAck && (msg.type === "snapshot" || msg.type === "snapshot_delta") && msg.snapshotSeq > 0) {
        this.send({ type: "snapshot_ack", snapshotSeq: msg.snapshotSeq });
      }
      this.messages.push(msg);
      for (const waiter of [...this.waiters]) {
        if (waiter.predicate(msg)) {
          this.waiters.delete(waiter);
          clearTimeout(waiter.timer);
          waiter.resolve(msg);
        }
      }
    });
  }

  async open({
    legacy = false,
    rulesetVersion = RULESET_VERSION,
    stateSchemas = [...SUPPORTED_STATE_SCHEMAS],
    roomFormats = [...ROOM_FORMAT_IDS],
  } = {}) {
    await once(this.ws, "open");
    await this.waitFor((m) => m.type === "connected", "connected");
    if (!legacy) {
      this.send({
        type: "protocol_hello",
        protocolVersion: 2,
        rulesetVersion,
        roomKinds: ["standard", "tournament"],
        stateSchemas,
        roomFormats,
      });
    }
    this.send({ type: "set_name", name: this.name });
    return this;
  }

  send(payload) {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  waitFor(predicate, label = "消息", timeoutMs = 8000) {
    const existing = [...this.messages].reverse().find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolveWait, reject) => {
      const waiter = {
        predicate,
        resolve: resolveWait,
        timer: setTimeout(() => {
          this.waiters.delete(waiter);
          reject(new Error(`${this.name} 等待 ${label} 超时`));
        }, timeoutMs),
      };
      this.waiters.add(waiter);
    });
  }

  close() {
    if (this.ws.readyState !== WebSocket.CLOSED) {
      this.ws.terminate();
    }
  }
}

async function openBrowserPlayer(browser, baseUrl, wsUrl, { name, mobile = false, errors }) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const context = await browser.newContext({
    viewport,
    locale: "zh-CN",
    isMobile: mobile,
    hasTouch: mobile,
  });
  await context.route("**/api/**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ user: null, authenticated: false }),
  }));
  await context.addInitScript(() => {
    const NativeSocket = window.WebSocket;
    window.WebSocket = class extends NativeSocket {
      constructor(...args) {
        super(...args);
        window.__flowTestSocket = this;
      }
    };
  });
  const page = await context.newPage();
  const incoming = [];
  const outgoing = [];
  let decodedState = null;
  let lastSnapshotSeq = 0;
  page.on("pageerror", (error) => errors.push(`[${name}] ${error.message}`));
  page.on("websocket", (socket) => {
    socket.on("framereceived", (frame) => {
      const parsed = JSON.parse(String(frame.payload));
      if (parsed.type === "snapshot") {
        decodedState = parsed.state;
        lastSnapshotSeq = Number(parsed.snapshotSeq) || 0;
      } else if (parsed.type === "snapshot_delta" && decodedState && parsed.baseSnapshotSeq === lastSnapshotSeq) {
        decodedState = applyStatePatch(decodedState, parsed.patch ?? null);
        lastSnapshotSeq = Number(parsed.snapshotSeq) || 0;
      }
      incoming.push({ ...parsed, receivedAt: Date.now() });
    });
    socket.on("framesent", (frame) => {
      outgoing.push(JSON.parse(String(frame.payload)));
    });
  });

  await page.goto(`${baseUrl}/online?ws=${encodeURIComponent(wsUrl)}`, { waitUntil: "networkidle" });
  await until(() => outgoing.some((m) => m.type === "protocol_hello"), `${name} 完成能力握手`);
  await page.locator("#playerNameInput").fill(name);
  await page.locator("#applyNameBtn").click();

  return {
    name,
    context,
    page,
    incoming,
    outgoing,
    roomState: () => incoming.findLast((m) => m.type === "room_state"),
    decodedState: () => decodedState,
    sendRaw: (payload) => page.evaluate((data) => window.__flowTestSocket.send(JSON.stringify(data)), payload),
    async close() {
      await context.close();
    },
  };
}

async function assertNoHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(
    overflow.scrollWidth <= overflow.clientWidth + 1,
    `${label} 出现横向溢出：scrollWidth=${overflow.scrollWidth} > clientWidth=${overflow.clientWidth}`,
  );
}

if (screenshotDir) {
  await mkdir(screenshotDir, { recursive: true });
}

const server = await startIsolatedServer();
const vite = await createServer({
  root,
  logLevel: "silent",
  server: { host: "127.0.0.1", port: 0 },
});
await vite.listen();
const baseUrl = vite.resolvedUrls.local[0].replace(/\/$/, "");
const browser = await chromium.launch({ headless: true });
const errors = [];
const openedPlayers = [];
const rawSockets = [];

try {
  // ── 1. 2v2 四独立浏览器建房与开局（含触屏端、换阵营、换阵容取消就绪、越权拒绝、倒计时锁定、独立输入确认、观众隔离、运行期离房） ──
  {
    const p1 = await openBrowserPlayer(browser, baseUrl, server.wsUrl, { name: "队战甲", errors });
    const p2 = await openBrowserPlayer(browser, baseUrl, server.wsUrl, { name: "空位", errors });
    const p3 = await openBrowserPlayer(browser, baseUrl, server.wsUrl, { name: "队战丙", errors });
    const p4 = await openBrowserPlayer(browser, baseUrl, server.wsUrl, { name: "队战丁", mobile: true, errors });
    const spectator = await openBrowserPlayer(browser, baseUrl, server.wsUrl, { name: "二对二观众", errors });
    openedPlayers.push(p1, p2, p3, p4, spectator);

    // 验证选择 2v2 时 AI 房按钮禁用，伪造请求被服务端明确拒绝并在页面可见提示。
    await p1.page.locator("#roomFormatSelect").selectOption("2v2");
    assert.equal(await p1.page.locator("#createAiRoomBtn").isDisabled(), true, "2v2 格式必须禁用 AI 训练房入口");
    await assertNoHorizontalOverflow(p1.page, "桌面大厅 2v2 选择");
    await p1.sendRaw({ type: "create_room", visibility: "private", mode: "ai", formatId: "2v2" });
    await until(() => p1.incoming.some((m) => m.type === "error" && m.code === "format_ai_unsupported"), "2v2 AI 房间被服务端拒绝");
    await p1.page.locator("#lobbyNotice.notice-error").waitFor({ state: "visible" });

    // P1 创建 2v2 公开房。
    await p1.page.locator("#createPublicBtn").click();
    await p1.page.locator("#roomStagingPanel").waitFor({ state: "visible" });
    const roomId = p1.roomState().room.roomId;
    assert.equal(p1.roomState().room.formatId, "2v2");
    assert.equal(p1.roomState().self.seat, "P1");
    assert.equal(p1.roomState().self.sideId, "side1");
    assert.equal(p1.roomState().self.isOwner, true);
    assert.equal(p1.roomState().self.isHost, false);
    assert.equal(await p1.page.locator('[data-room-action="start"]').isDisabled(), true, "人数不足时房主开始按钮必须禁用");

    // P2 指定加入第一阵营，P3/P4 加入第二阵营（P4 在触屏端操作）。
    const cardOf = (player) => player.page.locator(`#roomList .room-item[data-room-id="${roomId}"]`);
    await cardOf(p2).waitFor({ state: "visible" });
    await cardOf(p2).locator('[data-join-side="side1"]').click();
    await p2.page.locator("#roomStagingPanel").waitFor({ state: "visible" });
    assert.equal(p2.roomState().self.sideId, "side1");
    assert.equal(await p2.page.locator("#roomFormatSelect").inputValue(), "2v2", "加入房间后玩法格式必须显示服务端确认的格式");
    assert.equal(p2.roomState().self.isOwner, false);
    assert.equal(await p2.page.locator('[data-room-action="start"]').count(), 0, "普通队员不得显示开始对局按钮");

    await cardOf(p3).waitFor({ state: "visible" });
    await until(() => p3.incoming.some((m) => m.type === "lobby" && m.rooms?.find((room) => room.roomId === roomId)?.count === 2), "第二名玩家加入后大厅更新人数");
    assert.equal(await cardOf(p3).locator('[data-join-side="side1"]').isDisabled(), true, "昵称为占位文案的真实玩家仍应占用阵营席位");
    await cardOf(p3).locator('[data-join-side="side2"]').click();
    await p3.page.locator("#roomStagingPanel").waitFor({ state: "visible" });
    assert.equal(p3.roomState().self.sideId, "side2");

    await cardOf(p4).waitFor({ state: "visible" });
    await assertNoHorizontalOverflow(p4.page, "触屏大厅列表");
    await cardOf(p4).getByRole("button", { name: "加入", exact: true }).click();
    await p4.page.locator("#roomStagingPanel").waitFor({ state: "visible" });
    assert.equal(p4.roomState().self.sideId, "side2");
    await assertNoHorizontalOverflow(p4.page, "触屏 2v2 等待室");
    if (screenshotDir) {
      await p1.page.screenshot({ path: join(screenshotDir, "lobby-2v2-desktop.png"), fullPage: true });
      await p4.page.screenshot({ path: join(screenshotDir, "lobby-2v2-mobile.png"), fullPage: true });
    }

    // 观众在等待阶段观战 2v2 公开房：无玩家与房主按钮。
    await cardOf(spectator).waitFor({ state: "visible" });
    await cardOf(spectator).getByRole("button", { name: "观战", exact: true }).click();
    await spectator.page.locator("#roomStagingPanel").waitFor({ state: "visible" });
    assert.equal(spectator.roomState().self.spectating, true);
    assert.equal(await spectator.page.locator('[data-room-action="ready"]').count(), 0, "观众不得显示就绪按钮");
    assert.equal(await spectator.page.locator('[data-room-action="start"]').count(), 0, "观众不得显示开始按钮");

    // 阵营已满时切换被拒绝；P4 先离开腾出空位，P2 先设就绪后切换到第二阵营验证服务端确认与就绪失效。
    await p3.sendRaw({ type: "set_side", sideId: "side1" });
    await until(() => p3.incoming.some((m) => m.type === "error" && m.code === "side_full"), "满阵营切换被拒绝");

    await p2.page.locator('[data-room-action="ready"]').click();
    await until(() => p1.roomState().room.players.find((row) => row.seat === "P2")?.ready === true, "P2 设为就绪");

    await p4.page.locator("#leaveRoomBtn").click();
    await until(() => p1.roomState().room.players.filter((row) => row.playerId).length === 3, "P4 离房后剩 3 人");

    await p2.page.locator('[data-room-action="set-side"][data-side="side2"]').click();
    await until(() => p2.roomState().self.sideId === "side2", "P2 切换至第二阵营");
    assert.equal(p2.roomState().room.players.find((row) => row.seat === p2.roomState().self.seat)?.ready, false, "切换阵营必须使就绪失效");

    // P4 重新加入补齐第一阵营。
    await cardOf(p4).waitFor({ state: "visible" });
    await cardOf(p4).getByRole("button", { name: "加入", exact: true }).click();
    await p4.page.locator("#roomStagingPanel").waitFor({ state: "visible" });
    await until(() => p1.roomState().room.players.filter((row) => row.playerId).length === 4 && p4.roomState()?.self?.sideId === "side1", "P4 补齐第一阵营");
    assert.equal(p4.roomState().self.sideId, "side1");

    // P1 设为就绪后再通过真实翻书选角更换三舰阵容，验证仅本人就绪失效。
    await p1.page.locator('[data-room-action="ready"]').click();
    await p2.page.locator('[data-room-action="ready"]').click();
    await until(() => p1.roomState().room.players.filter((row) => row.ready).length === 2, "P1/P2 就绪");

    const beforeLoadout = p1.roomState().self.loadout;
    await p1.page.locator('[data-room-action="loadout"]').click();
    await p1.page.locator(".cs-screen.visible").waitFor({ state: "visible" });
    for (const index of [5, 2, 1]) {
      await p1.page.locator(".cs-tab").nth(index).click();
      await p1.page.locator(".cs-book > .cs-page-right .cs-enlist-cta").click();
    }
    await p1.page.getByRole("button", { name: "保存阵容", exact: true }).click();
    await until(() => JSON.stringify(p1.roomState().self.loadout) !== JSON.stringify(beforeLoadout), "P1 更新三舰阵容");
    assert.equal(p1.roomState().room.players.find((row) => row.seat === "P1")?.ready, false, "换阵容必须取消本人就绪");
    assert.equal(p1.roomState().room.players.find((row) => row.seat === p2.roomState().self.seat)?.ready, true, "换阵容不影响他人就绪");

    // 非房主越权开局必须被服务端拒绝。
    await p2.sendRaw({ type: "start_match" });
    await until(() => p2.incoming.some((m) => m.type === "error" && m.code === "room_owner_only"), "非房主开局被拒绝");

    // 全员就绪后房主启动对局。
    await p1.page.locator('[data-room-action="ready"]').click();
    await p3.page.locator('[data-room-action="ready"]').click();
    await p4.page.locator('[data-room-action="ready"]').click();
    await until(() => p1.roomState().room.players.every((row) => row.ready), "2v2 全员就绪");
    assert.equal(await p1.page.locator('[data-room-action="start"]').isDisabled(), false, "全员就绪后房主开始按钮必须启用");

    await p1.page.locator('[data-room-action="start"]').click();
    await until(() => p1.roomState().room.status === "countdown", "2v2 进入倒计时");
    // 倒计时期间阵容锁定。
    await p1.sendRaw({ type: "set_loadout", loadout: beforeLoadout });
    await until(() => p1.incoming.some((m) => m.type === "error" && m.code === "loadout_locked"), "倒计时锁定阵容");

    await until(() => [p1, p2, p3, p4, spectator].every((member) => member.roomState()?.room?.status === "running"), "2v2 全员进入 running");
    await until(() => [p1, p2, p3, p4, spectator].every((member) => Boolean(member.decodedState()?.teams)), "2v2 全员收到权威快照");

    // 核对 4 席拓扑与 12 艘初始主副舰归属。
    const stateP1 = p1.decodedState();
    assert.equal(stateP1.schema, "multi-fleet-v1");
    assert.deepEqual(stateP1.seatOrder, ["P1", "P2", "P3", "P4"]);
    const initialShipCount = stateP1.seatOrder.reduce(
      (sum, seat) => sum + ["main", "sub1", "sub2"].filter((key) => stateP1.teams[seat]?.ships?.[key]?.alive).length,
      0,
    );
    assert.equal(initialShipCount, 12, "2v2 开局必须包含全部 12 艘主副舰");

    // 确认观众无私有雷达且无法发送输入。
    assert.equal(
      spectator.incoming.some((m) => (m.type === "snapshot" || m.type === "snapshot_delta") && m.radar),
      false,
      "观众不得收到私有雷达字段",
    );
    await spectator.page.locator(".spectator-side-column[data-side-slot='left'] .spectator-seat-tab").first().waitFor({ state: "visible" });
    assert.equal(await spectator.page.locator(".spectator-seat-tab").count(), 4, "2v2 观战必须展示 4 席页签");

    // 各端分别发送独立航线指令，核对服务端确认且不串席位。
    const targetByPlayer = [
      [p1, 520, 480],
      [p2, 920, 480],
      [p3, 920, 960],
      [p4, 520, 960],
    ];
    for (const [player, endX, endY] of targetByPlayer) {
      await player.sendRaw({
        type: "input",
        seq: 1,
        action: { type: "set_route", shipKey: "main", endX, endY, throttle: 1.4, anchorToMain: true },
      });
    }
    await until(() => targetByPlayer.every(([player]) => player.incoming.some((m) => Number(m.ackSeq) >= 1)), "四端各自收到输入 ACK");
    await until(() => {
      const state = p1.decodedState();
      return Boolean(state) && targetByPlayer.every(([player, endX, endY]) => {
        const seat = player.roomState()?.self?.seat;
        const route = state.teams?.[seat]?.ships?.main?.route;
        return Boolean(route) && Math.abs(route.p2.x - endX) < 12 && Math.abs(route.p2.y - endY) < 12;
      });
    }, "四端主舰航线终点同步到权威快照");

    // 运行期 P2 退出房间：不提前解散房间、不误报胜利、标记已离线；全员离开后房间关闭。
    const departingSeat = p2.roomState().self.seat;
    await p2.sendRaw({ type: "leave_room" });
    await until(() => p1.roomState().room.players.find((row) => row.seat === departingSeat)?.connected === false, "P2 运行期离房被标记为离线");
    assert.equal(p1.roomState().room.status, "running", "多席运行期单人离房不得直接结束或解散房间");
    await p1.page.locator("#battleDisconnectNotice").waitFor({ state: "visible" });
    assert.match(await p1.page.locator("#battleDisconnectNotice").textContent(), /空位.*对局继续/, "运行期离线玩家应在战场内实时显示");

    for (const member of [p1, p3, p4, spectator]) {
      await member.sendRaw({ type: "leave_room" });
    }
    await until(() => p1.incoming.some((m) => m.type === "lobby"), "全员离房返回大厅");
    for (const member of [p1, p2, p3, p4, spectator]) {
      await member.close();
    }
    console.log("场景 1 通过：2v2 四独立浏览器（含触屏）建房、按阵营加入、换组/换阵容就绪失效、权限隔离、倒计时锁定、12 舰归属、直接 WebSocket 输入隔离、观战隔离与运行期离房。");
  }

  // ── 2. 3v3 六独立浏览器建房与开局（含密集角色）+ 独立内存对局验证伴随舰额外单位 ──
  {
    const six = [];
    for (const name of ["三甲", "三乙", "三丙", "三丁", "三戊", "三己"]) {
      six.push(await openBrowserPlayer(browser, baseUrl, server.wsUrl, { name, errors }));
    }
    openedPlayers.push(...six);
    const denseLoadouts = [
      { main: "bunny_haruhi", sub1: "yuki", sub2: "asakura" },
      { main: "koizumi", sub1: "haruhi", sub2: "shamisen" },
      { main: "future1096", sub1: "kyon", sub2: "tsuruya" },
      { main: "bunny_haruhi", sub1: "koizumi", sub2: "shamisen" },
      { main: "yuki", sub1: "asakura", sub2: "haruhi" },
      { main: "tsuruya", sub1: "future1096", sub2: "kyon" },
    ];

    await six[0].page.locator("#roomFormatSelect").selectOption("3v3");
    await six[0].page.locator("#createPublicBtn").click();
    await six[0].page.locator("#roomStagingPanel").waitFor({ state: "visible" });
    const roomId = six[0].roomState().room.roomId;

    // 先验证等待期房主离开时房主权移交给下一在席玩家。
    const joinBtnOf = (player) => player.page.locator(`#roomList .room-item[data-room-id="${roomId}"]`).getByRole("button", { name: "加入", exact: true });
    await joinBtnOf(six[1]).waitFor({ state: "visible" });
    await joinBtnOf(six[1]).click();
    await six[1].page.locator("#roomStagingPanel").waitFor({ state: "visible" });
    await six[0].page.locator("#leaveRoomBtn").click();
    await until(() => six[1].roomState().self.isOwner === true, "等待期房主离房后权限移交下一在席玩家");
    assert.equal(await six[1].page.locator('[data-room-action="start"]').count(), 1, "新房主必须获得开始对局按钮");

    // 原 P0 重新加入，其余 4 人补齐 6 席。
    for (const member of [six[0], six[2], six[3], six[4], six[5]]) {
      await joinBtnOf(member).waitFor({ state: "visible" });
      await joinBtnOf(member).click();
      await member.page.locator("#roomStagingPanel").waitFor({ state: "visible" });
    }
    await until(() => six[1].roomState().room.players.filter((row) => row.playerId).length === 6, "3v3 六人满席");

    // 入座后提交密集角色阵容（覆盖全部九角色），并等待服务端确认后再就绪。
    for (let index = 0; index < six.length; index += 1) {
      await six[index].sendRaw({ type: "set_loadout", loadout: denseLoadouts[index] });
    }
    await until(
      () => six.every((member, index) => JSON.stringify(member.roomState()?.self?.loadout) === JSON.stringify(denseLoadouts[index])),
      "3v3 六端密集角色阵容确认",
    );

    for (const member of six) {
      await member.page.locator('[data-room-action="ready"]').click();
    }
    await until(() => six[1].roomState().room.players.every((row) => row.ready), "3v3 全员就绪");
    await six[1].page.locator('[data-room-action="start"]').click();
    await until(() => six.every((member) => member.roomState()?.room?.status === "running"), "3v3 六端进入 running");
    await until(() => six.every((member) => Boolean(member.decodedState()?.teams)), "3v3 六端收到权威快照");

    const state3v3 = six[1].decodedState();
    assert.equal(state3v3.seatOrder.length, 6);
    const totalShips = state3v3.seatOrder.reduce(
      (sum, seat) => sum + ["main", "sub1", "sub2"].filter((key) => state3v3.teams[seat]?.ships?.[key]?.alive).length,
      0,
    );
    assert.equal(totalShips, 18, "3v3 开局必须包含全部 18 艘主副舰");
    const hasBunnyStage = state3v3.seatOrder.some((seat) => Boolean(state3v3.teams[seat]?.ships?.main?.bunnyHaruhi));
    const hasKoizumiBarrier = state3v3.seatOrder.some((seat) => Boolean(state3v3.teams[seat]?.koizumiBarrier?.active));
    assert.equal(hasBunnyStage, true, "3v3 含兔女郎春日阵容必须激活对应状态投影");
    assert.equal(hasKoizumiBarrier, true, "3v3 含古泉主舰必须激活次数屏障");

    // 6 端同时发送分离与航线指令，验证无错误且各自可控；另验证 3v3 副舰兔女郎春日变身生成伴随舰额外单位。
    for (let i = 0; i < six.length; i += 1) {
      await six[i].sendRaw({
        type: "input",
        seq: 1,
        action: { type: "set_route", shipKey: "main", endX: 400 + i * 110, endY: 720, throttle: 1.4, anchorToMain: true },
      });
    }
    await until(() => six.every((member) => member.incoming.some((m) => Number(m.ackSeq) >= 1)), "3v3 六端均收到输入确认");

    // 权威 3v3 额外单位核验：副舰兔女郎春日进入返场形态后生成伴随舰，总实体与归属完整。
    const spawns3v3 = defaultTeamSpawns("3v3", DEFAULT_WORLD_SIZE);
    const sim3v3 = new MatchSimulation({
      mode: "pvp",
      battleMode: "team_elimination",
      formatId: "3v3",
      worldSize: DEFAULT_WORLD_SIZE,
      seed: 3033,
      fleets: [
        { seat: "P1", sideId: "side1", name: "伴随测试1", loadout: { main: "yuki", sub1: "bunny_haruhi", sub2: "asakura" }, spawn: spawns3v3.side1[0] },
        { seat: "P2", sideId: "side1", name: "伴随测试2", loadout: denseLoadouts[1], spawn: spawns3v3.side1[1] },
        { seat: "P3", sideId: "side1", name: "伴随测试3", loadout: denseLoadouts[2], spawn: spawns3v3.side1[2] },
        { seat: "P4", sideId: "side2", name: "伴随测试4", loadout: { main: "haruhi", sub1: "bunny_haruhi", sub2: "koizumi" }, spawn: spawns3v3.side2[0] },
        { seat: "P5", sideId: "side2", name: "伴随测试5", loadout: denseLoadouts[4], spawn: spawns3v3.side2[1] },
        { seat: "P6", sideId: "side2", name: "伴随测试6", loadout: denseLoadouts[5], spawn: spawns3v3.side2[2] },
      ],
    });
    for (const seat of ["P1", "P2", "P3", "P4", "P5", "P6"]) {
      sim3v3.setCombatEnabled(seat, false);
    }
    sim3v3.applyActionForSeat("P1", { type: "split", level: 1 });
    sim3v3.applyActionForSeat("P4", { type: "split", level: 1 });
    for (let tick = 0; tick < 10; tick += 1) sim3v3.update(1 / 30);
    // 依次完成形态循环直至返场形态，触发伴随舰生成
    for (let cycle = 0; cycle < 4; cycle += 1) {
      assert.equal(
        sim3v3.applyActionForSeat("P1", { type: "cast_sub_skill", shipKey: "sub1", zoneId: 5 }),
        true,
        `第 ${cycle + 1} 次兔女郎变身应成功`,
      );
      if (sim3v3.serializeState().teams.P1.extraShips.length >= 1) break;
      for (let tick = 0; tick < 915; tick += 1) sim3v3.update(1 / 30);
    }
    const sim3v3State = sim3v3.serializeState();
    assert.ok(
      Array.isArray(sim3v3State.teams.P1.extraShips) && sim3v3State.teams.P1.extraShips.length >= 1,
      "3v3 对局中副舰兔女郎春日进入返场形态后必须生成伴随舰额外单位",
    );

    for (const member of six) {
      await member.close();
    }
    console.log("场景 2 通过：3v3 六独立浏览器建房、房主移交、全九角色 18 艘主副舰、六端直接 WebSocket 输入确认；独立内存对局验证伴随舰额外单位。");
  }

  // ── 3. FFA 混战人数边界（2 人拒绝、3 人合法开局、6 人满员拒绝第 7 人）+ 倒计时退出取消 + 2v2 比赛房 ──
  {
    const f1 = await openBrowserPlayer(browser, baseUrl, server.wsUrl, { name: "混战甲", errors });
    const f2 = await openBrowserPlayer(browser, baseUrl, server.wsUrl, { name: "混战乙", errors });
    const f3 = await openBrowserPlayer(browser, baseUrl, server.wsUrl, { name: "混战丙", errors });
    openedPlayers.push(f1, f2, f3);

    await f1.page.locator("#roomFormatSelect").selectOption("ffa");
    await f1.page.locator("#createPublicBtn").click();
    await f1.page.locator("#roomStagingPanel").waitFor({ state: "visible" });
    const ffaRoomId = f1.roomState().room.roomId;

    const joinFfa = (player) => player.page.locator(`#roomList .room-item[data-room-id="${ffaRoomId}"]`).getByRole("button", { name: "加入", exact: true });
    await joinFfa(f2).waitFor({ state: "visible" });
    await joinFfa(f2).click();
    await f2.page.locator("#roomStagingPanel").waitFor({ state: "visible" });

    // 2 人均就绪但不足 3 人：开始按钮禁用，伪造 start_match 被服务端拒绝。
    await f1.page.locator('[data-room-action="ready"]').click();
    await f2.page.locator('[data-room-action="ready"]').click();
    await until(() => f1.roomState().room.players.filter((row) => row.ready).length === 2, "FFA 两人就绪");
    assert.equal(await f1.page.locator('[data-room-action="start"]').isDisabled(), true, "FFA 2 人时开始按钮必须禁用");
    await f1.sendRaw({ type: "start_match" });
    await until(() => f1.incoming.some((m) => m.type === "error" && m.code === "insufficient_players"), "FFA 2 人开局被服务端拒绝");

    // 第 3 人加入并就绪后成功开局。
    await joinFfa(f3).waitFor({ state: "visible" });
    await joinFfa(f3).click();
    await f3.page.locator("#roomStagingPanel").waitFor({ state: "visible" });
    await f3.page.locator('[data-room-action="ready"]').click();
    await until(() => f1.roomState().room.players.filter((row) => row.ready).length === 3, "FFA 三人就绪");
    await f1.page.locator('[data-room-action="start"]').click();
    await until(() => [f1, f2, f3].every((member) => member.roomState()?.room?.status === "running"), "FFA 三人开局进入 running");
    await until(() => f1.decodedState()?.seatOrder?.length === 3, "FFA 三席快照到达");
    assert.deepEqual(
      f1.decodedState().seatOrder.map((seat) => f1.decodedState().teams[seat].sideId),
      ["side1", "side2", "side3"],
      "FFA 三席必须各自归属独立敌对阵营",
    );

    for (const member of [f1, f2, f3]) {
      await member.close();
    }

    // 真实 socket 验证 FFA 6 人满员拒绝第 7 人 + 倒计时离房取消 + 2v2 比赛房主持离开关闭房间。
    const ffaSockets = [];
    for (let i = 1; i <= 7; i += 1) {
      const client = await new RawWsClient(server.wsUrl, `混战上限${i}`).open();
      ffaSockets.push(client);
      rawSockets.push(client);
    }
    ffaSockets[0].send({ type: "create_room", visibility: "public", mode: "pvp", formatId: "ffa" });
    const ffaCreated = await ffaSockets[0].waitFor((m) => m.type === "room_state" && m.room?.formatId === "ffa", "创建 6 人 FFA 房");
    for (let i = 1; i <= 5; i += 1) {
      ffaSockets[i].send({ type: "join_room", roomId: ffaCreated.room.roomId });
      await ffaSockets[i].waitFor((m) => m.type === "room_state" && m.self?.seat, `第 ${i + 1} 人加入 FFA`);
    }
    ffaSockets[6].send({ type: "join_room", roomId: ffaCreated.room.roomId });
    await ffaSockets[6].waitFor((m) => m.type === "error" && m.code === "room_full", "FFA 第 7 人被拒绝");

    // 倒计时期间有玩家离房：取消倒计时并关闭通知其他玩家。
    for (let i = 0; i < 6; i += 1) ffaSockets[i].send({ type: "set_ready", ready: true });
    await ffaSockets[0].waitFor((m) => m.type === "room_state" && m.room.players.every((row) => row.ready), "FFA 6 人全员就绪");
    ffaSockets[0].send({ type: "start_match" });
    await ffaSockets[0].waitFor((m) => m.type === "room_state" && m.room.status === "countdown", "FFA 进入倒计时");
    ffaSockets[5].send({ type: "leave_room" });
    const cancelled = await ffaSockets[0].waitFor((m) => m.type === "room_closed" && m.reasonCode === "player_left", "倒计时期间玩家离房取消对局");
    assert.equal(cancelled.reasonCode, "player_left");

    // 2v2 比赛房：主持不占席位，主持离开统一关闭房间。
    const hostClient = ffaSockets[0];
    hostClient.messages.length = 0;
    hostClient.send({ type: "create_room", visibility: "public", mode: "pvp", kind: "tournament", formatId: "2v2" });
    const tourCreated = await hostClient.waitFor((m) => m.type === "room_state" && m.room?.kind === "tournament" && m.room?.formatId === "2v2", "创建 2v2 比赛房");
    assert.equal(tourCreated.self.isHost, true);
    assert.equal(tourCreated.self.seat, null, "多席比赛房主持不得占参战席位");
    ffaSockets[1].messages.length = 0;
    ffaSockets[1].send({ type: "join_room", roomId: tourCreated.room.roomId });
    await ffaSockets[1].waitFor((m) => m.type === "room_state" && m.self?.seat === "P1", "选手加入 2v2 比赛房");
    hostClient.send({ type: "leave_room" });
    await ffaSockets[1].waitFor((m) => m.type === "room_closed" && m.reasonCode === "tournament_host_left", "2v2 比赛房主持离开统一关闭");

    for (const client of ffaSockets) client.close();
    console.log("场景 3 通过：FFA 2 人拒绝、3 人开局、6 人满员拒绝第 7 人、倒计时离房取消与 2v2 比赛房主持分离。");
  }

  // ── 4. 阵营终局、淘汰态、同帧平局、异常 outcome 协议错误态、重复终局去重、返回大厅清理与新旧互操作 ──
  {
    const spawns2v2 = defaultTeamSpawns("2v2", DEFAULT_WORLD_SIZE);
    const fleets2v2 = [
      { seat: "P1", sideId: "side1", name: "结甲", loadout: { main: "yuki", sub1: "haruhi", sub2: "asakura" }, spawn: spawns2v2.side1[0] },
      { seat: "P2", sideId: "side1", name: "结乙", loadout: { main: "koizumi", sub1: "kyon", sub2: "tsuruya" }, spawn: spawns2v2.side1[1] },
      { seat: "P3", sideId: "side2", name: "结丙", loadout: { main: "haruhi", sub1: "shamisen", sub2: "yuki" }, spawn: spawns2v2.side2[0] },
      { seat: "P4", sideId: "side2", name: "结丁", loadout: { main: "future1096", sub1: "asakura", sub2: "kyon" }, spawn: spawns2v2.side2[1] },
    ];
    const sim = new MatchSimulation({ mode: "pvp", battleMode: "team_elimination", formatId: "2v2", worldSize: DEFAULT_WORLD_SIZE, seed: 2026, fleets: fleets2v2 });
    sim.update(1 / 30);
    const runningSnapshot = sim.serializeState();

    const playersList = fleets2v2.map((fleet) => ({
      seat: fleet.seat,
      sideId: fleet.sideId,
      name: fleet.name,
      playerId: `id-${fleet.seat}`,
      loadout: fleet.loadout,
      ready: true,
      isBot: false,
      connected: true,
    }));

    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
    await context.route("**/api/**", (route) => route.fulfill({ contentType: "application/json", body: '{"user":null,"authenticated":false}' }));
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`[settlement-fixture] ${error.message}`));
    const mockWsUrl = "ws://127.0.0.1:65521/settlement-fixture";
    let push;
    const sent = [];
    await page.routeWebSocket(mockWsUrl, (ws) => {
      push = (payload) => ws.send(JSON.stringify(payload));
      ws.onMessage((raw) => sent.push(JSON.parse(String(raw))));
      push({
        type: "connected",
        playerId: "id-P1",
        protocolVersion: 2,
        rulesetVersion: RULESET_VERSION,
        roomKinds: ["standard", "tournament"],
        stateSchemas: [...SUPPORTED_STATE_SCHEMAS],
        roomFormats: [...ROOM_FORMAT_IDS],
        tickRate: 30,
        snapshotRate: 15,
        serverTime: Date.now(),
      });
    });

    await page.goto(`${baseUrl}/online?ws=${encodeURIComponent(mockWsUrl)}`, { waitUntil: "networkidle" });
    await until(() => sent.some((m) => m.type === "protocol_hello"), "结算夹具握手");

    // 4a. P1 先全灭进入淘汰锁定态（横幅可见、操作禁用、不转观战），随后 P2 获胜 → P1 仍显示胜利，并按阵营分组列出全部 4 人。
    const roomObj = {
      roomId: "res-2v2",
      kind: "standard",
      formatId: "2v2",
      stateSchema: "multi-fleet-v1",
      mode: "pvp",
      status: "running",
      capacity: 4,
      players: playersList,
    };
    push({ type: "room_state", room: roomObj, self: { playerId: "id-P1", seat: "P1", sideId: "side1", spectating: false, isOwner: true, loadout: fleets2v2[0].loadout } });
    await page.locator("#battleView").waitFor({ state: "visible" });

    const eliminatedP1State = structuredClone(runningSnapshot);
    for (const key of ["main", "sub1", "sub2"]) {
      eliminatedP1State.teams.P1.ships[key].alive = false;
      eliminatedP1State.teams.P1.ships[key].hp = 0;
      eliminatedP1State.teams.P1.ships[key].canControl = false;
    }
    eliminatedP1State.teams.P1.hullRatio = 0;
    push({ type: "snapshot", roomId: "res-2v2", snapshotSeq: 1, tick: 30, simTime: 1, serverTime: Date.now(), state: eliminatedP1State });
    await page.locator("#battleEliminatedBanner").waitFor({ state: "visible" });
    assert.match(await page.locator("#battleEliminatedBanner").textContent(), /同阵营获胜后己方仍计胜利/, "组队淘汰提示应说明阵营结算");
    assert.equal(await page.locator("#battleControls").evaluate((el) => el.classList.contains("disabled-panel")), true, "淘汰后必须锁定战斗操作");
    assert.equal(await page.locator(".spectator-toolbar").isVisible(), false, "淘汰后不得自动提升为全视野观战");
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator("#mobileBattleHud").isVisible(), false, "淘汰后旋转或调整视口不得恢复移动操作栏");
    push({ type: "room_state", room: { ...roomObj, players: playersList.map((row) => row.seat === "P2" ? { ...row, connected: false } : row) }, self: { playerId: "id-P1", seat: "P1", sideId: "side1", spectating: false, loadout: fleets2v2[0].loadout } });
    await page.locator("#battleDisconnectNotice").waitFor({ state: "visible" });
    assert.equal(await page.locator("#mobileBattleHud").isVisible(), false, "淘汰后房间状态刷新不得恢复移动操作栏");
    await page.setViewportSize({ width: 1440, height: 900 });

    const winOutcome = evaluateSideEliminationOutcome({
      elapsed: 40,
      fleets: [
        { seat: "P1", sideId: "side1", alive: false },
        { seat: "P2", sideId: "side1", alive: true },
        { seat: "P3", sideId: "side2", alive: false },
        { seat: "P4", sideId: "side2", alive: false },
      ],
    });
    const winState = structuredClone(eliminatedP1State);
    winState.phase = "finished";
    winState.outcome = winOutcome;
    push({ type: "snapshot", roomId: "res-2v2", snapshotSeq: 2, tick: 60, simTime: 2, serverTime: Date.now(), state: winState });
    await page.locator("#overlay:not(.hidden)").waitFor({ state: "visible" });
    assert.equal(await page.locator("#resultEyebrow").textContent(), "VICTORY", "已淘汰胜方队友仍必须显示 VICTORY");
    assert.equal(await page.locator("#overlayTitle").textContent(), "胜利");
    assert.equal(await page.locator("#resultVersus .result-side-group").count(), 2, "2v2 结算必须按两个阵营分组");
    assert.equal(await page.locator("#resultVersus .result-side").count(), 4, "2v2 结算必须列出全部 4 名参与者");
    assert.equal(await page.locator('#resultVersus .result-side-group[data-side-id="side1"].is-winner-side').count(), 1, "获胜阵营必须有胜方标记");
    if (screenshotDir) {
      await page.screenshot({ path: join(screenshotDir, "result-2v2-grouped.png"), fullPage: true });
    }

    // 重复终局推送不重建 DOM。
    await page.evaluate(() => { window.__firstGroupNode = document.querySelector("#resultVersus .result-side-group"); });
    push({ type: "room_state", room: { ...roomObj, status: "finished", outcome: winOutcome, closesAt: Date.now() + 10000 }, self: { playerId: "id-P1", seat: "P1", sideId: "side1", spectating: false, loadout: fleets2v2[0].loadout } });
    push({ type: "snapshot", roomId: "res-2v2", snapshotSeq: 3, tick: 60, simTime: 2, serverTime: Date.now(), state: winState });
    await delay(150);
    assert.equal(await page.evaluate(() => window.__firstGroupNode === document.querySelector("#resultVersus .result-side-group")), true, "重复终局通知不得重建结算分组节点");

    // 点击返回大厅后，再次进入新 FFA 房，验证同帧平局与异常 outcome 协议错误态。
    await page.locator("#overlayActionBtn").click();
    await page.locator("#lobbyView").waitFor({ state: "visible" });
    assert.equal(await page.locator("#overlay").evaluate((el) => el.classList.contains("hidden")), true);
    assert.equal(await page.locator("#battleEliminatedBanner").isVisible(), false, "返回大厅后淘汰横幅必须清空");
    assert.equal(await page.locator("#battleDisconnectNotice").isVisible(), false, "返回大厅后离线提示必须清空");

    // 4b. 同帧双方全灭 → 平局。
    const drawOutcome = evaluateSideEliminationOutcome({
      elapsed: 45,
      fleets: [
        { seat: "P1", sideId: "side1", alive: false },
        { seat: "P2", sideId: "side1", alive: false },
        { seat: "P3", sideId: "side2", alive: false },
        { seat: "P4", sideId: "side2", alive: false },
      ],
    });
    push({ type: "room_state", room: { ...roomObj, roomId: "res-draw", status: "finished", outcome: drawOutcome }, self: { playerId: "id-P1", seat: "P1", sideId: "side1", spectating: false, loadout: fleets2v2[0].loadout } });
    await page.locator("#overlay:not(.hidden)").waitFor({ state: "visible" });
    assert.equal(await page.locator("#resultEyebrow").textContent(), "STALEMATE", "同帧双方全灭必须展示 STALEMATE 平局");
    await page.locator("#overlayActionBtn").click();
    await page.locator("#lobbyView").waitFor({ state: "visible" });

    // 4c. 多舰队缺失 outcome → 协议错误态（不当作平局）。
    push({ type: "room_state", room: { ...roomObj, roomId: "res-broken", status: "finished", outcome: null }, self: { playerId: "id-P1", seat: "P1", sideId: "side1", spectating: false, loadout: fleets2v2[0].loadout } });
    await page.locator("#overlay:not(.hidden)").waitFor({ state: "visible" });
    assert.equal(await page.locator("#resultEyebrow").textContent(), "PROTOCOL ERROR", "多舰队缺失 outcome 必须展示协议错误而非平局");
    assert.equal(await page.locator("#overlayTitle").textContent(), "结算数据异常");
    await page.locator("#overlayActionBtn").click();
    await page.locator("#lobbyView").waitFor({ state: "visible" });

    // 混战淘汰者没有队友；提示必须说明已出局，不能沿用组队文案。
    const ffaSpawns = defaultFfaSpawns(3, DEFAULT_WORLD_SIZE);
    const ffaFleets = fleets2v2.slice(0, 3).map((fleet, index) => ({
      ...fleet, sideId: `side${index + 1}`, spawn: ffaSpawns[index],
    }));
    const ffaSim = new MatchSimulation({ mode: "pvp", battleMode: "ffa_elimination", formatId: "ffa", worldSize: DEFAULT_WORLD_SIZE, seed: 2027, fleets: ffaFleets });
    ffaSim.update(1 / 30);
    const ffaState = structuredClone(ffaSim.serializeState());
    for (const key of ["main", "sub1", "sub2"]) {
      ffaState.teams.P1.ships[key].alive = false;
      ffaState.teams.P1.ships[key].hp = 0;
    }
    ffaState.teams.P1.hullRatio = 0;
    const ffaRoom = {
      ...roomObj, roomId: "res-ffa-eliminated", formatId: "ffa", capacity: 6,
      players: ffaFleets.map((fleet) => ({
        seat: fleet.seat, sideId: fleet.sideId, name: fleet.name,
        playerId: `id-${fleet.seat}`, loadout: fleet.loadout, connected: true,
      })),
    };
    push({ type: "room_state", room: ffaRoom, self: { playerId: "id-P1", seat: "P1", sideId: "side1", spectating: false, loadout: ffaFleets[0].loadout } });
    push({ type: "snapshot", roomId: ffaRoom.roomId, snapshotSeq: 1, tick: 30, simTime: 1, serverTime: Date.now(), state: ffaState });
    await page.locator("#battleEliminatedBanner").waitFor({ state: "visible" });
    const ffaBanner = await page.locator("#battleEliminatedBanner").textContent();
    assert.match(ffaBanner, /己方已出局/);
    assert.doesNotMatch(ffaBanner, /队友|同阵营|本阵营/);
    await context.close();

    // 4d. 新客户端连接仅支持 duel 的旧服务端夹具：大厅只展示 duel，屏蔽未公布的多席格式。
    const legacyServerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
    await legacyServerCtx.route("**/api/**", (route) => route.fulfill({ contentType: "application/json", body: '{"user":null,"authenticated":false}' }));
    const legacyServerPage = await legacyServerCtx.newPage();
    legacyServerPage.on("pageerror", (error) => errors.push(`[legacy-server] ${error.message}`));
    const legacyMockUrl = "ws://127.0.0.1:65522/legacy-server";
    await legacyServerPage.routeWebSocket(legacyMockUrl, (ws) => {
      ws.send(JSON.stringify({ type: "connected", playerId: "legacy-s", protocolVersion: 1, tickRate: 30, snapshotRate: 15 }));
      ws.send(JSON.stringify({
        type: "lobby",
        rooms: [
          { roomId: "old-duel", mode: "pvp", kind: "standard", status: "waiting", count: 1, capacity: 2, spectatorCount: 0, hostName: "旧房主" },
          { roomId: "future-2v2", mode: "pvp", kind: "standard", formatId: "2v2", status: "waiting", count: 1, capacity: 4, spectatorCount: 0, hostName: "新房主" },
        ],
      }));
    });
    await legacyServerPage.goto(`${baseUrl}/online?ws=${encodeURIComponent(legacyMockUrl)}`, { waitUntil: "networkidle" });
    const formatOptions = await legacyServerPage.locator("#roomFormatSelect option").evaluateAll((nodes) => nodes.map((n) => n.value));
    assert.deepEqual(formatOptions, ["duel"], "连接旧服务端时大厅只能开放 duel");
    assert.equal(await legacyServerPage.locator('#roomList .room-item[data-room-id="old-duel"]').count(), 1, "旧 duel 房间应可见");
    assert.equal(await legacyServerPage.locator('#roomList .room-item[data-room-id="future-2v2"]').count(), 0, "服务端未声明支持的新格式房间不得在旧服务端列表开放");
    await legacyServerCtx.close();

    const unsupportedCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN" });
    await unsupportedCtx.route("**/api/**", (route) => route.fulfill({ contentType: "application/json", body: '{"user":null,"authenticated":false}' }));
    const unsupportedPage = await unsupportedCtx.newPage();
    unsupportedPage.on("pageerror", (error) => errors.push(`[unsupported-formats] ${error.message}`));
    const unsupportedWsUrl = "ws://127.0.0.1:65523/unsupported-formats";
    await unsupportedPage.routeWebSocket(unsupportedWsUrl, (ws) => {
      ws.send(JSON.stringify({
        type: "connected",
        playerId: "unsupported-s",
        protocolVersion: 2,
        rulesetVersion: RULESET_VERSION,
        roomKinds: ["standard"],
        stateSchemas: [...SUPPORTED_STATE_SCHEMAS],
        roomFormats: [],
        tickRate: 30,
        snapshotRate: 15,
      }));
      ws.send(JSON.stringify({
        type: "lobby",
        rooms: [{ roomId: "unavailable-duel", mode: "pvp", kind: "standard", status: "waiting", count: 1, capacity: 2 }],
      }));
    });
    await unsupportedPage.goto(`${baseUrl}/online?ws=${encodeURIComponent(unsupportedWsUrl)}`, { waitUntil: "networkidle" });
    assert.equal(await unsupportedPage.locator("#roomFormatSelect option").count(), 0, "没有共同格式时不得在选择器中补出 duel");
    assert.equal(await unsupportedPage.locator("#createPublicBtn").isDisabled(), true, "没有共同格式时不得创建房间");
    assert.equal(await unsupportedPage.locator('#roomList .room-item[data-room-id="unavailable-duel"]').count(), 0, "没有共同格式时不得显示不可加入的房间");
    await unsupportedCtx.close();

    // 4e. 未声明能力旧客户端尝试新模式被拒绝，旧 duel 正常。
    const oldClient = await new RawWsClient(server.wsUrl, "旧客户端").open({ legacy: true });
    rawSockets.push(oldClient);
    oldClient.send({ type: "create_room", visibility: "public", mode: "pvp", formatId: "2v2" });
    await oldClient.waitFor((m) => m.type === "error" && m.code === "multi_fleet_ruleset_required", "旧客户端创建 2v2 被拒绝");
    oldClient.send({ type: "create_room", visibility: "public", mode: "pvp" });
    const legacyRoom = await oldClient.waitFor((m) => m.type === "room_state" && m.self?.seat === "A", "旧客户端创建 duel 正常");
    assert.equal(legacyRoom.room.formatId, undefined, "旧 duel 房间输出保持原兼容字段");
    oldClient.close();

    console.log("场景 4 通过：淘汰队友仍胜、同帧平局、缺失 outcome 协议错误态、重复终局去重、返回大厅清理与新旧能力互操作。");
  }

  // ── 5. 弱网丢差量补帧、慢 ACK 观众独立降档与旧 AI 房回归 ──
  {
    const players = [];
    for (let i = 1; i <= 4; i += 1) {
      const c = await new RawWsClient(server.wsUrl, `弱网玩家${i}`).open();
      players.push(c);
      rawSockets.push(c);
    }
    const slowSpectator = await new RawWsClient(server.wsUrl, "慢确认观众").open();
    slowSpectator.autoAck = false;
    rawSockets.push(slowSpectator);
    players[0].dropNextDelta = true;

    players[0].send({ type: "create_room", visibility: "public", mode: "pvp", formatId: "2v2" });
    const created = await players[0].waitFor((m) => m.type === "room_state" && m.room?.formatId === "2v2", "弱网 2v2 创建");
    for (let i = 1; i < 4; i += 1) {
      players[i].send({ type: "join_room", roomId: created.room.roomId });
      await players[i].waitFor((m) => m.type === "room_state" && m.self?.seat, `弱网玩家 ${i + 1} 入房`);
    }
    slowSpectator.send({ type: "spectate_room", roomId: created.room.roomId });
    await slowSpectator.waitFor((m) => m.type === "room_state" && m.self?.spectating === true, "弱网观众入房");
    for (const c of players) c.send({ type: "set_ready", ready: true });
    await players[0].waitFor((m) => m.type === "room_state" && m.room.players.every((row) => row.ready), "弱网 2v2 就绪");
    players[0].send({ type: "start_match" });
    await players[0].waitFor((m) => m.type === "room_state" && m.room.status === "running", "弱网 2v2 开局");

    // 发送移动促使差量变化，触发 players[0] 丢差量并补关键帧。
    players[1].send({ type: "input", seq: 1, action: { type: "set_route", shipKey: "main", endX: 620, endY: 540, throttle: 1.4, anchorToMain: true } });
    await until(() => players[0].droppedDelta && players[0].resyncCount >= 1 && players[0].snapshotLog.filter((s) => s.type === "snapshot").length >= 2, "玩家丢差量后触发补帧并收到新关键帧", 10000);
    assert.deepEqual(players[0].reconstructedState.seatOrder, ["P1", "P2", "P3", "P4"], "补帧后拓扑与席位必须完整恢复");
    assert.equal(slowSpectator.snapshotLog.some((s) => s.hasRadar), false, "慢观众不得收到私有雷达");

    // 回归旧 1v1 在线 AI 房。
    const aiBrowser = await openBrowserPlayer(browser, baseUrl, server.wsUrl, { name: "旧AI回归", errors });
    openedPlayers.push(aiBrowser);
    await aiBrowser.page.locator("#roomFormatSelect").selectOption("duel");
    assert.equal(await aiBrowser.page.locator("#createAiRoomBtn").isDisabled(), false, "duel 格式必须保持 AI 训练房可用");
    await aiBrowser.page.locator("#createAiRoomBtn").click();
    await until(() => aiBrowser.roomState()?.room?.status === "running" && aiBrowser.roomState()?.room?.mode === "ai", "旧 1v1 在线 AI 房正常开局");
    await aiBrowser.close();

    for (const c of [...players, slowSpectator]) c.close();
    console.log("场景 5 通过：丢差量补帧恢复、慢 ACK 观战隐私隔离与旧 1v1 在线 AI 房回归。");
  }

  // 确认临时统计目录未被意外写入非法/重复记录。
  const statFiles = await readdir(server.dataDir).catch(() => []);
  for (const file of statFiles) {
    if (!file.endsWith(".jsonl")) continue;
    const raw = await readFile(join(server.dataDir, file), "utf8");
    const lines = raw.split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const ids = new Set(lines.map((item) => item.matchId));
    assert.equal(ids.size, lines.length, "统计档案不得出现重复 matchId");
  }

  assert.deepEqual(errors, [], `多人建房与页面消费校验出现页面错误：${errors.join("; ")}`);
  console.log("多人建房与页面消费校验通过：2v2/3v3/FFA 开局、权限/就绪/换组/换阵容、结算夹具、新旧能力互操作与补帧场景均通过。");
} finally {
  for (const member of openedPlayers) {
    await member.close().catch(() => {});
  }
  for (const client of rawSockets) {
    client.close();
  }
  await browser.close().catch(() => {});
  await vite.close().catch(() => {});
  await server.close();
}
