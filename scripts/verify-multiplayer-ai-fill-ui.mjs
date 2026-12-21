import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";
import { WebSocketServer } from "ws";
import { DEFAULT_WORLD_SIZE, MatchSimulation } from "../shared/game-core.js";
import { evaluateSideEliminationOutcome } from "../shared/game/rules/side-outcome.js";
import { defaultTeamSpawns } from "../shared/game/runtime/match-topology.js";
import { RULESET_VERSION } from "../shared/protocol/ruleset-version.js";
import { SUPPORTED_STATE_SCHEMAS } from "../shared/protocol/room-formats.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function delay(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

async function until(predicate, label, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await delay(40);
  }
  throw new Error(`AI 填充前端验收超时：${label}`);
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
  const dataDir = await mkdtemp(join(tmpdir(), "haruhi-ai-fill-ui-"));
  let output = "";
  const service = spawn(process.execPath, ["server/server.js"], {
    cwd: root,
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      STATS_DATA_DIR: dataDir,
      PVP_COUNTDOWN_MS: "600",
      FINISHED_ROOM_CLOSE_DELAY_MS: "2500",
      NETWORK_METRICS_INTERVAL_MS: "60000",
      MAX_CONNECTIONS: "64",
      MAX_ROOMS: "24",
      MAX_ACTIVE_ROOMS: "12",
      MAX_STREAM_CAPACITY_UNITS: "96",
      MAX_ACTIVE_AI_SEATS: "24",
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
    async close() {
      if (service.exitCode === null) {
        service.kill("SIGTERM");
        await once(service, "exit").catch(() => {});
      }
      await rm(dataDir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

async function startLegacyWsMock() {
  const port = await allocatePort();
  const wss = new WebSocketServer({ host: "127.0.0.1", port });
  wss.on("connection", (ws) => {
    ws.send(JSON.stringify({
      type: "connected",
      playerId: "legacy-player-1",
      tickRate: 30,
      snapshotRate: 20,
      protocolVersion: 2,
      rulesetVersion: RULESET_VERSION,
      stateSchemas: SUPPORTED_STATE_SCHEMAS,
      roomFormats: ["duel", "2v2", "3v3", "ffa"],
      // 故意不返回 roomFeatures，模拟旧版服务端
      serverTime: Date.now(),
    }));
    ws.on("message", (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === "create_room") {
        ws.send(JSON.stringify({
          type: "room_state",
          room: {
            roomId: "legacy-2v2",
            formatId: "2v2",
            kind: "standard",
            mode: "pvp",
            visibility: "public",
            status: "waiting",
            ownerId: "legacy-player-1",
            hostName: "LegacyUser",
            players: [
              { seat: "P1", sideId: "side1", playerId: "legacy-player-1", name: "LegacyUser", isBot: false, ready: false, connected: true },
              { seat: "P2", sideId: "side1", playerId: null, name: "空位", isBot: false, ready: false, connected: false },
              { seat: "P3", sideId: "side2", playerId: null, name: "空位", isBot: false, ready: false, connected: false },
              { seat: "P4", sideId: "side2", playerId: null, name: "空位", isBot: false, ready: false, connected: false },
            ],
          },
          self: {
            playerId: "legacy-player-1",
            seat: "P1",
            sideId: "side1",
            spectating: false,
            isHost: false,
            isOwner: true,
          },
        }));
      }
    });
  });
  return {
    wsUrl: `ws://127.0.0.1:${port}`,
    async close() {
      await new Promise((done) => wss.close(done));
    },
  };
}

async function openClient(browser, baseUrl, wsUrl, { name, locale = "zh-CN", mobile = false, errors }) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 };
  const context = await browser.newContext({
    viewport,
    locale,
    isMobile: mobile,
    hasTouch: mobile,
  });
  await context.route("**/api/**", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ user: null, authenticated: false }),
  }));
  await context.addInitScript((loc) => {
    localStorage.setItem("haruhi-locale", loc);
    const NativeSocket = window.WebSocket;
    window.WebSocket = class extends NativeSocket {
      constructor(...args) {
        super(...args);
        const url = String(args[0] || "");
        if (!url.includes("?token=")) {
          window.__aiFillTestSocket = this;
        }
      }
    };
  }, locale);

  const page = await context.newPage();
  const incoming = [];
  const outgoing = [];
  const gameSocketUrls = [];
  const viteOrigin = new URL(baseUrl);
  page.on("pageerror", (error) => errors.push(`[${name}] ${error.message}`));
  page.on("websocket", (socket) => {
    const socketUrl = socket.url();
    let parsed = null;
    try {
      parsed = new URL(socketUrl);
    } catch {
      parsed = null;
    }
    const isViteInternal = Boolean(
      parsed
      && parsed.host === viteOrigin.host
      && parsed.pathname === "/"
      && parsed.searchParams.has("token"),
    );
    if (isViteInternal) {
      return;
    }
    gameSocketUrls.push(socketUrl);
    socket.on("framereceived", (frame) => {
      incoming.push(JSON.parse(String(frame.payload)));
    });
    socket.on("framesent", (frame) => {
      outgoing.push(JSON.parse(String(frame.payload)));
    });
  });

  await page.goto(`${baseUrl}/online?ws=${encodeURIComponent(wsUrl)}`, { waitUntil: "networkidle" });
  await until(() => outgoing.some((m) => m.type === "protocol_hello"), `${name} 完成能力握手`);
  assert.ok(gameSocketUrls.length > 0, `${name} 必须建立至少一条游戏 WebSocket 连接`);
  for (const actualUrl of gameSocketUrls) {
    assert.equal(
      actualUrl.replace(/\/$/, ""),
      wsUrl.replace(/\/$/, ""),
      `${name} 必须连接到本次隔离启动的测试服务（实际：${actualUrl}，期望：${wsUrl}）`,
    );
  }
  await page.locator("#playerNameInput").fill(name);
  await page.locator("#applyNameBtn").click();
  return {
    name,
    context,
    page,
    incoming,
    outgoing,
    roomState: () => incoming.findLast((m) => m.type === "room_state"),
    sendRaw: (payload) => page.evaluate((data) => window.__aiFillTestSocket.send(JSON.stringify(data)), payload),
    async close() {
      await context.close();
    },
  };
}

async function assertNoOverflow(page, label) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(
    overflow.scrollWidth <= overflow.clientWidth + 1,
    `${label} 出现横向溢出：${overflow.scrollWidth} > ${overflow.clientWidth}`,
  );
}

let server = null;
let legacyServer = null;
let vite = null;
let browser = null;
const errors = [];
let mixedRoom;

try {
  server = await startIsolatedServer();
  legacyServer = await startLegacyWsMock();
  // 显式关闭仓库默认 Vite 配置、代理与 HMR，分配独立端口并清除 staging 渠道环境变量，防止宿主机配置把流量路由到本机其他端口。
  delete process.env.VITE_DEPLOY_CHANNEL;
  delete process.env.VITE_BASE;
  const vitePort = await allocatePort();
  vite = await createServer({
    root,
    configFile: false,
    envFile: false,
    base: "/",
    appType: "spa",
    publicDir: "public",
    server: { host: "127.0.0.1", port: vitePort, strictPort: true, proxy: {}, hmr: false },
    logLevel: "silent",
  });
  await vite.listen();
  const viteAddress = vite.httpServer.address();
  const baseUrl = `http://127.0.0.1:${viteAddress.port}`;
  browser = await chromium.launch({ headless: true });

  // 场景 1：旧版服务端（无 roomFeatures）与断连重置校验
  {
    const legacyClient = await openClient(browser, baseUrl, legacyServer.wsUrl, {
      name: "旧端测试",
      errors,
    });
    await legacyClient.page.locator("#roomFormatSelect").selectOption("2v2");
    await legacyClient.page.locator("#createPublicBtn").click();
    await legacyClient.page.locator('.staging-seat-row[data-seat="P1"]').waitFor({ state: "visible" });
    await legacyClient.page.locator('[data-room-action="start"]').waitFor({ state: "visible" });
    assert.equal(
      await legacyClient.page.locator('[data-room-action="fill-bots"]').count(),
      0,
      "服务端缺少 roomFeatures 时即使已获房主权限也不得显示 AI 填充控件",
    );
    assert.equal(
      await legacyClient.page.locator('[data-room-action="add-bot"]').count(),
      0,
      "服务端缺少 roomFeatures 时不得显示逐席添加 AI 按钮",
    );
    assert.equal(
      await legacyClient.page.locator('[data-room-action="set-bot-difficulty"]').count(),
      0,
      "服务端缺少 roomFeatures 时不得显示 AI 难度选择器",
    );
    await legacyClient.close();
  }

  // 场景 2：普通 2v2 公开房验证填充、权限、倒计时和开赛；结算另用同一名单的隔离夹具验证。
  {
    const owner = await openClient(browser, baseUrl, server.wsUrl, { name: "房主甲", errors });
    const member = await openClient(browser, baseUrl, server.wsUrl, { name: "队友乙", errors });
    const spectator = await openClient(browser, baseUrl, server.wsUrl, { name: "观众丙", errors });

    // 验证断连后能力重置再重连仍可用
    await owner.page.locator("#disconnectBtn").click();
    await until(
      () => owner.page.locator("#connectionValue").textContent().then((t) => t.includes("未连接")),
      "断开连接",
    );
    await owner.page.locator("#connectBtn").click();
    await until(
      () => owner.page.locator("#connectionValue").textContent().then((t) => t.includes("已连接")),
      "重连成功",
    );

    // 建 2v2 公开房
    await owner.page.locator("#roomFormatSelect").selectOption("2v2");
    await owner.page.locator("#createPublicBtn").click();
    await owner.page.locator('.staging-seat-row[data-seat="P1"]').waitFor({ state: "visible" });

    // 添加 P3 AI，然后移除，再填满 AI
    await owner.page.locator('[data-room-action="add-bot"][data-seat="P3"]').click();
    await owner.page.locator('.staging-seat-row[data-seat="P3"][data-bot="true"]').waitFor({ state: "visible" });
    assert.equal(
      await owner.page.locator('.staging-seat-row[data-seat="P3"]').getAttribute("data-occupied"),
      "true",
    );
    assert.equal(
      await owner.page.locator('.staging-seat-row[data-seat="P3"]').getAttribute("data-ready"),
      "true",
    );
    // 确认 Bot 阵容已显示
    const p3Loadout = await owner.page.locator('.staging-seat-row[data-seat="P3"] .staging-seat-loadout').textContent();
    assert.ok(p3Loadout && p3Loadout.includes("/"), `Bot 席位应显示随机阵容：${p3Loadout}`);
    const badgeHeights = await owner.page.locator(".staging-badge").evaluateAll((badges) =>
      badges.map((badge) => badge.getBoundingClientRect().height));
    assert.ok(badgeHeights.length >= 4 && Math.max(...badgeHeights) - Math.min(...badgeHeights) <= 1,
      `AI、房主、本人和就绪徽章应等高：${badgeHeights.join(", ")}`);

    // 移除 P3 AI
    await owner.page.locator('[data-room-action="remove-bot"][data-seat="P3"]').click();
    await owner.page.locator('.staging-seat-row[data-seat="P3"][data-occupied="false"]').waitFor({ state: "visible" });

    // 队友乙从大厅加入（先看大厅列表再加入）
    await member.page.locator("#refreshRoomsBtn").click();
    const roomId = owner.roomState().room.roomId;
    const roomCard = member.page.locator(`.room-item[data-room-id="${roomId}"]`);
    await roomCard.waitFor({ state: "visible" });
    await roomCard.locator('button:has-text("加入")').click();
    await member.page.locator('.staging-seat-row[data-seat="P3"].is-self').waitFor({ state: "visible" });

    // 普通成员只读，不显示管理按钮与难度选择器
    assert.equal(await member.page.locator('[data-room-action="fill-bots"]').count(), 0, "普通成员不得看到填满 AI 按钮");
    assert.equal(await member.page.locator('[data-room-action="add-bot"]').count(), 0, "普通成员不得看到添加 AI 按钮");
    assert.equal(await member.page.locator('[data-room-action="set-bot-difficulty"]').count(), 0, "普通成员不得看到 AI 难度选择器");

    // 房主通过与“玩法格式”一致的自定义下拉框将房间统一 AI 难度从“极限”切换为“简单”，成员只读视图同步更新单人同款文案
    const ownerDiffDropdown = owner.page.locator(".staging-bot-difficulty-dropdown.ui-select-dropdown.is-enhanced");
    await ownerDiffDropdown.waitFor({ state: "visible" });
    const ownerDiffSelect = owner.page.locator('[data-room-action="set-bot-difficulty"]');
    assert.equal(await ownerDiffSelect.inputValue(), "master");
    assert.equal(await ownerDiffSelect.locator("option").count(), 4);
    assert.match(await owner.page.locator(".staging-bot-meta").textContent(), /AI 难度：极限/);
    await ownerDiffDropdown.locator(".ui-select-trigger").click();
    await ownerDiffDropdown.locator(".ui-select-options").waitFor({ state: "visible" });
    await ownerDiffDropdown.locator(".ui-select-option", { hasText: "简单" }).click();
    await until(
      () => member.page.locator(".staging-bot-meta").textContent().then((text) => text.includes("AI 难度：简单")),
      "成员等待室同步显示 AI 难度：简单",
    );
    assert.equal(await member.page.locator(".staging-bot-desc").textContent(), "AI 舰队数值 ×1.0 · 反应迟钝");
    await ownerDiffDropdown.locator(".ui-select-trigger").click();
    await ownerDiffDropdown.locator(".ui-select-option", { hasText: "极限" }).click();
    await until(
      () => member.page.locator(".staging-bot-meta").textContent().then(text => text.includes("AI 难度：极限")),
      "等待室同步强化学习难度",
    );
    assert.equal(await member.page.locator(".staging-bot-desc").textContent(), "AI 舰队数值 ×1.0 · 强化学习版AI");

    // 房主点击填满 AI（含重复点击幂等校验）
    const fillBtn = owner.page.locator('[data-room-action="fill-bots"]');
    await fillBtn.click();
    await owner.sendRaw({ type: "fill_bots" });
    await owner.page.locator('.staging-seat-row[data-seat="P4"][data-bot="true"]').waitFor({ state: "visible" });
    assert.equal(await fillBtn.isDisabled(), true, "满员后填满 AI 按钮应禁用");

    // 观众在大厅看该房间：加入和按阵营加入应全部禁用，观战可用
    await spectator.page.locator("#refreshRoomsBtn").click();
    const specCard = spectator.page.locator(`.room-item[data-room-id="${roomId}"]`);
    await until(
      () => specCard.locator('button:has-text("加入")').isDisabled(),
      "AI 占满后大厅加入按钮禁用",
    );
    assert.equal(await specCard.locator('.room-side-join-btn[data-join-side="side1"]').isDisabled(), true);
    assert.equal(await specCard.locator('.room-side-join-btn[data-join-side="side2"]').isDisabled(), true);
    await specCard.locator('button:has-text("观战")').click();
    await until(
      () => {
        const err = spectator.incoming.find((m) => m.type === "error");
        if (err) throw new Error(`观众加入观战被拒：${JSON.stringify(err)}`);
        return spectator.roomState()?.room?.roomId === roomId;
      },
      "观众进入观战房间",
    );
    await spectator.page.locator('.staging-seat-row[data-seat="P2"][data-bot="true"]').waitFor({ state: "visible" });
    await spectator.page.locator('.staging-seat-row[data-seat="P4"][data-bot="true"]').waitFor({ state: "visible" });
    assert.equal(await spectator.page.locator('[data-room-action="fill-bots"]').count(), 0, "观众不得看到 AI 管理控件");

    // 房主与队友就绪并开赛
    await owner.page.locator('[data-room-action="ready"]').click();
    await member.page.locator('[data-room-action="ready"]').click();
    await until(() => owner.page.locator('[data-room-action="start"]').isEnabled(), "全员就绪后可开局");
    await owner.page.locator('[data-room-action="start"]').click();

    // 倒计时期间等待室隐藏（锁定修改）且发送 set_seat_bot 被服务端拒绝
    await until(() => owner.roomState()?.room?.status === "countdown", "进入倒计时");
    await owner.sendRaw({ type: "set_seat_bot", seat: "P3", enabled: false });
    await until(
      () => owner.incoming.some((m) => m.type === "error" && m.code === "bot_manage_locked"),
      "倒计时拒绝修改 AI",
    );

    // 进入对局战斗并由真人主动切换或运行，确认共享战场运行
    await until(() => owner.roomState()?.room?.status === "running", "对局开始");
    mixedRoom = structuredClone(owner.roomState().room);
    await assertNoOverflow(owner.page, "2v2 战斗桌面端");

    // 通过房主断连或双方离开触发结束前，先关闭本局测试端
    await spectator.close();
    await member.close();
    await owner.close();
  }

  // 场景 3：2v2 比赛房全 AI 与英文触屏布局。
  {
    const hostEn = await openClient(browser, baseUrl, server.wsUrl, {
      name: "HostEn",
      locale: "en",
      mobile: true,
      errors,
    });
    await hostEn.page.locator("#roomFormatSelect").selectOption("2v2");
    await hostEn.page.locator("#createTournamentBtn").click();
    await hostEn.page.locator(".tournament-preparation").waitFor({ state: "visible" });

    // 英文与窄屏下确认 AI 控件与难度选择正常显示且不溢出
    await hostEn.page.locator('[data-tournament="fill-bots"]').waitFor({ state: "visible" });
    assert.equal(await hostEn.page.locator('[data-tournament="fill-bots"]').textContent(), "Fill AI");
    const hostDiffDropdown = hostEn.page.locator(".tournament-bot-difficulty-dropdown.ui-select-dropdown.is-enhanced");
    await hostDiffDropdown.waitFor({ state: "visible" });
    const hostDiffSelect = hostEn.page.locator('[data-tournament="bot-difficulty"]');
    assert.equal(await hostDiffSelect.inputValue(), "master");
    await hostDiffDropdown.locator(".ui-select-trigger").click();
    await hostDiffDropdown.locator(".ui-select-options").waitFor({ state: "visible" });
    await hostDiffDropdown.locator(".ui-select-option", { hasText: "Normal" }).click();
    await until(
      () => hostEn.page.locator(".tournament-bot-meta").textContent().then((text) => text.includes("AI Difficulty: Normal")),
      "英文比赛准备台同步显示 AI Difficulty: Normal",
    );
    assert.equal(await hostEn.page.locator(".tournament-bot-desc").textContent(), "AI fleet stats ×1.0 · Standard reactions");
    // 验证主持人键盘聚焦席位按钮跨过心跳（>1.2s）后焦点不会因 pong 刷新丢失
    const p1SeatBtn = hostEn.page.locator('button[data-tournament="seat-bot"][data-seat="P1"]');
    await p1SeatBtn.focus();
    const pongBefore = hostEn.incoming.filter((m) => m.type === "pong").length;
    await until(() => hostEn.incoming.filter((m) => m.type === "pong").length > pongBefore, "比赛准备台收到下一次心跳 pong");
    const focusedSeat = await hostEn.page.evaluate(() => document.activeElement?.getAttribute?.("data-seat") || "");
    assert.equal(focusedSeat, "P1", "心跳刷新不得销毁主持人当前聚焦的席位按钮");
    await hostEn.page.locator('[data-tournament="fill-bots"]').click();

    await until(
      () => hostEn.page.locator('[data-tournament="start"]').isEnabled(),
      "英文窄屏主持人全 AI 填满后可开赛",
    );
    await assertNoOverflow(hostEn.page, "比赛准备台窄屏端");

    // 观战展板准备期检查：P3 展示为 Data Overmind AI P3 且已就绪（非空位）
    const p3Heading = await hostEn.page.locator('.spectator-team[data-seat="P3"] h2').textContent();
    assert.equal(p3Heading, "Data Overmind AI P3");
    assert.equal(
      await hostEn.page.locator('.spectator-team[data-seat="P3"]').getAttribute("data-ready"),
      "true",
    );
    assert.equal(
      await hostEn.page.locator('.spectator-team[data-seat="P3"] .spectator-survivors').textContent(),
      "AI",
    );

    // 主持人开赛，验证全 AI 比赛进入运行
    await hostEn.page.locator('[data-tournament="start"]').click();
    await until(() => hostEn.roomState()?.room?.status === "running", "全 AI 比赛开战");
    await hostEn.close();
  }

  // 场景 3b：duel 比赛房主持人可填充双 AI 并开赛。
  {
    const host = await openClient(browser, baseUrl, server.wsUrl, { name: "决斗主持", errors });
    await host.page.locator("#createTournamentBtn").click();
    await host.page.locator(".tournament-preparation").waitFor({ state: "visible" });
    await host.page.locator('[data-tournament="fill-bots"]').click();
    await until(() => host.page.locator('[data-tournament="start"]').isEnabled(), "duel 比赛双 AI 可开赛");
    assert.equal(await host.page.locator('.spectator-team[data-seat="A"][data-ready="true"]').count(), 1);
    assert.equal(await host.page.locator('.spectator-team[data-seat="B"][data-ready="true"]').count(), 1);
    await host.page.locator('[data-tournament="start"]').click();
    await until(() => host.roomState()?.room?.status === "running", "duel 比赛进入战斗");
    await host.close();
  }

  // 场景 4：日文环境 FFA 私人房填满到六席并开赛。
  {
    const ffaHostJa = await openClient(browser, baseUrl, server.wsUrl, {
      name: "FFAHostJa",
      locale: "ja",
      errors,
    });
    await ffaHostJa.page.locator("#roomFormatSelect").selectOption("ffa");
    await ffaHostJa.page.locator("#createPrivateBtn").click();
    await ffaHostJa.page.locator('.staging-seat-row[data-seat="P1"]').waitFor({ state: "visible" });

    assert.equal(await ffaHostJa.page.locator('[data-room-action="fill-bots"]').textContent(), "AIで埋める");
    assert.match(await ffaHostJa.page.locator(".staging-bot-meta").textContent(), /AI難易度：極限/);
    await ffaHostJa.page.locator('[data-room-action="set-bot-difficulty"]').selectOption("hard");
    await until(
      () => ffaHostJa.page.locator(".staging-bot-meta").textContent().then((text) => text.includes("AI難易度：難しい")),
      "日文 FFA 等待室同步显示 AI難易度：難しい",
    );
    assert.equal(await ffaHostJa.page.locator(".staging-bot-desc").textContent(), "AI艦隊能力 ×1.0 ・ 俊敏な反応");
    await ffaHostJa.page.locator('[data-room-action="add-bot"][data-seat="P2"]').click();
    await ffaHostJa.page.locator('[data-room-action="add-bot"][data-seat="P3"]').click();
    await ffaHostJa.page.locator('.staging-seat-row[data-seat="P3"][data-bot="true"]').waitFor({ state: "visible" });
    assert.equal(
      await ffaHostJa.page.locator('.staging-seat-row[data-seat="P3"] .staging-seat-name').textContent(),
      "統合思念体AI P3",
    );
    await ffaHostJa.page.locator('[data-room-action="fill-bots"]').click();
    await until(() => ffaHostJa.page.locator('.staging-seat-row[data-bot="true"]').count().then((count) => count === 5), "FFA 填满到六席");
    await ffaHostJa.page.locator('[data-room-action="ready"]').click();
    await until(() => ffaHostJa.page.locator('[data-room-action="start"]').isEnabled(), "FFA 全员就绪后可开赛");
    await ffaHostJa.page.locator('[data-room-action="start"]').click();
    await until(() => ffaHostJa.roomState()?.room?.status === "running", "FFA 人机混合进入战斗");
    await ffaHostJa.close();
  }

  // 场景 4b：3v3 普通房填满五个 AI，真人就绪后开赛。
  {
    const owner = await openClient(browser, baseUrl, server.wsUrl, { name: "三对三房主", errors });
    await owner.page.locator("#roomFormatSelect").selectOption("3v3");
    await owner.page.locator("#createPublicBtn").click();
    await owner.page.locator('[data-room-action="fill-bots"]').click();
    await owner.page.locator('.staging-seat-row[data-bot="true"]').first().waitFor({ state: "visible" });
    assert.equal(await owner.page.locator('.staging-seat-row[data-bot="true"]').count(), 5);
    await owner.page.locator('[data-room-action="ready"]').click();
    await until(() => owner.page.locator('[data-room-action="start"]').isEnabled(), "3v3 真人就绪后可开赛");
    await owner.page.locator('[data-room-action="start"]').click();
    await until(() => owner.roomState()?.room?.status === "running", "3v3 人机混合进入战斗");
    await owner.close();
  }

  // 场景 5：沿用真实 2v2 开局名单，用独立权威消息夹具验证淘汰、Bot 结算身份和返回大厅。
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "zh-CN" });
    await context.route("**/api/**", (route) => route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ user: null, authenticated: false }),
    }));
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`[结算夹具] ${error.message}`));
    const wsUrl = "ws://127.0.0.1:65529/ai-fill-result-fixture";
    const sent = [];
    let push;
    await page.routeWebSocket(wsUrl, (ws) => {
      push = (message) => ws.send(JSON.stringify(message));
      ws.onMessage((raw) => sent.push(JSON.parse(String(raw))));
      push({
        type: "connected", playerId: mixedRoom.players.find((row) => row.seat === "P1").playerId,
        protocolVersion: 2, rulesetVersion: RULESET_VERSION,
        stateSchemas: SUPPORTED_STATE_SCHEMAS,
        roomFormats: ["duel", "2v2", "3v3", "ffa"],
        roomFeatures: ["bot_fill_v1"], tickRate: 30, snapshotRate: 15,
      });
    });
    await page.goto(`${baseUrl}/online?ws=${encodeURIComponent(wsUrl)}`, { waitUntil: "networkidle" });
    await until(() => sent.some((message) => message.type === "protocol_hello"), "结算夹具完成握手");
    const self = mixedRoom.players.find((row) => row.seat === "P1");
    push({ type: "room_state", room: mixedRoom, self: {
      playerId: self.playerId, seat: self.seat, sideId: self.sideId,
      spectating: false, isOwner: true, loadout: self.loadout,
    } });
    const spawns = defaultTeamSpawns("2v2", DEFAULT_WORLD_SIZE);
    const fleets = mixedRoom.players.map((row) => ({
      seat: row.seat, sideId: row.sideId, name: row.name, loadout: row.loadout,
      spawn: spawns[row.sideId][row.sideId === "side1" ? ["P1", "P2"].indexOf(row.seat) : ["P3", "P4"].indexOf(row.seat)],
    }));
    const sim = new MatchSimulation({ mode: "pvp", battleMode: "team_elimination", formatId: "2v2", worldSize: DEFAULT_WORLD_SIZE, seed: 2026, fleets });
    sim.update(1 / 30);
    const eliminated = structuredClone(sim.serializeState());
    for (const slot of ["main", "sub1", "sub2"]) {
      eliminated.teams.P1.ships[slot].alive = false;
      eliminated.teams.P1.ships[slot].hp = 0;
      eliminated.teams.P1.ships[slot].canControl = false;
    }
    eliminated.teams.P1.hullRatio = 0;
    push({ type: "snapshot", roomId: mixedRoom.roomId, snapshotSeq: 1, tick: 30, simTime: 1, serverTime: Date.now(), state: eliminated });
    await page.locator("#battleEliminatedBanner").waitFor({ state: "visible" });
    assert.equal(await page.locator(".spectator-toolbar").isVisible(), false, "淘汰真人不得自动获得观战权限");
    const outcome = evaluateSideEliminationOutcome({ elapsed: 40, fleets: mixedRoom.players.map((row) => ({
      seat: row.seat, sideId: row.sideId, alive: row.sideId === "side1" && row.seat !== "P1",
    })) });
    push({ type: "room_state", room: { ...mixedRoom, status: "finished", outcome, closesAt: Date.now() + 10000 }, self: {
      playerId: self.playerId, seat: self.seat, sideId: self.sideId,
      spectating: false, loadout: self.loadout,
    } });
    await page.locator("#overlay:not(.hidden)").waitFor({ state: "visible" });
    assert.equal(await page.locator("#resultEyebrow").textContent(), "VICTORY", "真人淘汰后队友 AI 获胜应显示胜利");
    assert.equal(await page.locator("#resultVersus .result-side").count(), 4);
    assert.match(await page.locator("#resultVersus").textContent(), /统合思念体AI P2/);
    assert.match(await page.locator("#resultVersus").textContent(), /统合思念体AI P4/);
    await page.locator("#overlayActionBtn").click();
    await page.locator("#lobbyView").waitFor({ state: "visible" });
    assert.ok(sent.some((message) => message.type === "leave_room"), "返回大厅应向服务端提交离房");
    assert.equal(await page.locator("#battleEliminatedBanner").isVisible(), false);
    await context.close();
  }

  assert.deepEqual(errors, [], `AI 填充 UI 测试出现页面异常：${errors.join(" | ")}`);
  console.log("AI 填充 UI 端到端验收通过：旧端兼容、四种格式、真人淘汰与 Bot 结算、三语和窄屏均正常。");
} finally {
  if (browser) await browser.close();
  if (vite) await vite.close();
  if (legacyServer) await legacyServer.close();
  if (server) await server.close();
}
