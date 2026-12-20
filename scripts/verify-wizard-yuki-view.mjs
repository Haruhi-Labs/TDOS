import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { createServer } from "vite";
import { createWizardYukiViewFixture } from "./fixtures/wizard-yuki-view.mjs";
import { interpolateBattleState } from "../src/battle/state-interpolation.js";
import { createStatePatch, applyStatePatch, quantizeNetworkState } from "../shared/network-patch.js";
import { RULESET_VERSION } from "../shared/protocol/ruleset-version.js";
import { STATUS_EFFECT_DEFS } from "../shared/game/projection/status-effect-definitions.js";
import { WIZARD_YUKI_VIEW_PARAMS } from "../shared/game/characters/wizard-yuki/view-params.js";
import { CHARACTER_TEXT, MESSAGES } from "../src/i18n/catalog.js";
import { isShipControlLocked, isShipSelectable } from "../src/battle/ship-selection.js";
import { isFlagshipAim, wizardFlagshipBlockReason, wizardInfernoBeatInfo } from "../src/battle/wizard-yuki-view.js";

const { states, sceneRadar } = createWizardYukiViewFixture();
const savedSnapshotJson = JSON.stringify(states);

// 差量补丁、插值隔离与离散状态不延迟校验
{
  const pairs = [
    [states.afterBeat1, states.afterBeat2],
    [states.afterBeat2, states.laserCharge],
    [states.laserCharge, states.laserFire],
    [states.koizumiAttached, states.koizumiSolo],
  ];
  for (const [prev, curr] of pairs) {
    const left = quantizeNetworkState(prev);
    const right = quantizeNetworkState(curr);
    assert.deepEqual(applyStatePatch(left, createStatePatch(left, right)), right);
    const interp = interpolateBattleState(prev, curr, 0.1);
    assert.equal(
      interp.teams.B.ships.sub1.wizardYuki?.nextBeat,
      curr.teams.B.ships.sub1.wizardYuki?.nextBeat,
      "节拍离散状态不得延迟到插值中点切换",
    );
    assert.equal(
      interp.teams.B.ships.sub1.wizardYuki?.channeling?.phase ?? null,
      curr.teams.B.ships.sub1.wizardYuki?.channeling?.phase ?? null,
      "激光引导阶段不得延迟切换",
    );
    assert.equal(
      interp.teams.A.ships.main.wizardYuki?.soloReady,
      curr.teams.A.ships.main.wizardYuki?.soloReady,
      "主舰单飞门禁不得延迟切换",
    );
  }
  assert.equal(JSON.stringify(states), savedSnapshotJson, "插值与补丁不得回写源快照");
}

// 状态卡、选舰门禁与视图辅助契约校验
{
  assert.equal(wizardInfernoBeatInfo(states.afterBeat2.teams.B.ships.sub1).beat, 3);
  assert.equal(
    states.afterBeat2.teams.B.ships.sub1.statusEffects.some((effect) => effect.id === "inferno_ready"),
    true,
    "第 3 拍就绪时应输出 inferno_ready 状态图标",
  );
  const chargeEffect = states.laserCharge.teams.B.ships.sub1.statusEffects.find((effect) => effect.id === "inferno_channel");
  assert.ok(chargeEffect, "激光蓄力期应输出 inferno_channel 状态图标");
  assert.equal(chargeEffect.phase, "charge");
  const fireEffect = states.laserFire.teams.B.ships.sub1.statusEffects.find((effect) => effect.id === "inferno_channel");
  assert.ok(fireEffect, "激光照射期应输出 inferno_channel 状态图标");
  assert.equal(fireEffect.phase, "fire");
  assert.equal(
    wizardFlagshipBlockReason(
      states.koizumiAttached.teams.A,
      states.koizumiAttached.teams.A.ships.main,
      { requiresSoloMain: true, cost: 40 },
    ),
    "solo_required",
  );
  assert.equal(
    wizardFlagshipBlockReason(
      states.koizumiSolo.teams.A,
      states.koizumiSolo.teams.A.ships.main,
      { requiresSoloMain: true, cost: 40 },
    ),
    null,
  );
  assert.equal(isFlagshipAim({ slot: "flagship", shipKey: "main" }), true);
  assert.equal(isFlagshipAim({ shipKey: "sub1" }), false);

  const shockLockedShip = { alive: true, canControl: false, attached: false, infernoShock: { active: true, controlLocked: true } };
  assert.equal(isShipControlLocked(shockLockedShip), true, "过载失速禁控应被识别为禁控态");
  assert.equal(isShipSelectable(shockLockedShip), true, "过载失速禁控期间仍应保留选舰");
  const channelingShip = { alive: true, canControl: false, attached: false, wizardYuki: { channeling: { phase: "fire", remaining: 1.5 } } };
  assert.equal(isShipSelectable(channelingShip), true, "激光引导期间仍应保留选舰");
}

// 三语词典与参数插值完备性校验
{
  const wizardStatusIds = ["guitar_encore", "inferno_ready", "inferno_channel", "inferno_shock"];
  for (const locale of ["zh", "en", "ja"]) {
    const entry = CHARACTER_TEXT[locale]?.wizard_yuki;
    assert.ok(entry, `缺少 ${locale} wizard_yuki 角色文案`);
    for (const field of ["name", "shortName", "title", "flavor"]) {
      assert.ok(entry[field], `缺少 ${locale} wizard_yuki.${field}`);
    }
    for (const mode of ["flagshipSkill", "subSkill"]) {
      for (const field of ["name", "overview", "description"]) {
        const raw = entry[mode]?.[field] || "";
        assert.ok(raw, `缺少 ${locale} wizard_yuki.${mode}.${field}`);
        const rendered = raw.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) =>
          key in WIZARD_YUKI_VIEW_PARAMS ? String(WIZARD_YUKI_VIEW_PARAMS[key]) : match,
        );
        assert.equal(/\{[a-zA-Z0-9_]+\}/.test(rendered), false, `${locale} wizard_yuki.${mode}.${field} 存在未替换占位符: ${rendered}`);
      }
    }
    if (locale !== "zh") {
      for (const id of wizardStatusIds) {
        const def = STATUS_EFFECT_DEFS[id];
        assert.ok(def, `缺少状态定义 ${id}`);
        assert.ok(MESSAGES[locale][def.name], `${locale} 缺少状态名翻译: ${def.name}`);
        assert.ok(MESSAGES[locale][def.description], `${locale} 缺少状态描述翻译: ${def.description}`);
      }
    }
  }
}

// 启动仅回环监听的 Vite 开发服务执行 Playwright 浏览器验收
const vite = await createServer({
  root: resolve(import.meta.dirname, ".."),
  logLevel: "silent",
  server: { host: "127.0.0.1", port: 0 },
  plugins: [{
    name: "wizard-yuki-view-fixture",
    transform(code, id) {
      if (id.endsWith("/src/solo/session.js")) {
        return code.replace(
          "simulation = createSimulation(options);",
          "simulation = createSimulation(options); globalThis.testSoloSimulation = simulation; globalThis.invalidateSoloSnapshot = () => { dirty = true; };",
        );
      }
      if (id.endsWith("/src/solo.js")) {
        return `${code}\nglobalThis.wizardFixture = { get app() { return app; }, get simulation() { return globalThis.testSoloSimulation; }, applyAction, publish(state, radar = null) { globalThis.invalidateSoloSnapshot(); app.paused = true; app.state = state; app.renderState = state; app.playerLoadout = state.teams.A.loadout; globalThis.testSoloSimulation.serializeState = () => state; globalThis.testSoloSimulation.serializeRadar = () => radar; updateUi(); } };`;
      }
      if (id.endsWith("/src/online.js")) {
        return `${code}\nglobalThis.wizardFixture = { get app() { return app; }, get timeline() { return snapshotTransport.state; } };`;
      }
      return null;
    },
  }],
});
await vite.listen();
const baseUrl = vite.resolvedUrls.local[0];
const browser = await chromium.launch({ headless: true });
const errors = [];

try {
  // 三语桌面与移动端选角页、技能详情浮窗与立绘复用验收
  for (const [label, viewport] of [["desktop", { width: 1440, height: 900 }], ["mobile", { width: 390, height: 844 }]]) {
    for (const locale of ["zh-CN", "en-US", "ja-JP"]) {
      const context = await browser.newContext({ viewport, locale, reducedMotion: "reduce" });
      await context.route("**/api/**", (route) => route.fulfill({ contentType: "application/json", body: '{"authenticated":false,"items":[]}' }));
      const page = await context.newPage();
      const badPortraitUrls = [];
      const yukiPortraitUrls = [];
      page.on("pageerror", (error) => errors.push(`选角三语/${label}/${locale}: ${error.message}`));
      page.on("request", (req) => {
        if (/wizard_yuki\.webp/i.test(req.url())) badPortraitUrls.push(req.url());
        if (/\/assets\/portraits\/(blue|red)\/yuki\.webp/.test(req.url())) yukiPortraitUrls.push(req.url());
      });
      await page.goto(`${baseUrl}play`, { waitUntil: "networkidle" });
      await page.locator('.solo-flow-item[data-action="standard"]').click();
      await page.locator('.solo-flow-item[data-action="difficulty:normal"]').click();

      if (label === "desktop") {
        await page.locator('.cs-tab[data-char="wizard_yuki"]').click();
        await page.waitForTimeout(160);
        // 切换红蓝阵营触发双色立绘复用检查
        const redBtn = page.locator('.cs-faction-btn.red');
        if (await redBtn.count()) {
          await redBtn.click();
          await page.waitForTimeout(120);
        }
      } else {
        const dots = page.locator(".csm-dot");
        const count = await dots.count();
        assert.ok(count >= 10, "移动端选角应包含全部角色索引点");
        await dots.nth(count - 1).click();
        await page.waitForTimeout(160);
      }

      // 打开技能详情浮窗校验长文本无占位符、无溢出
      const skillTrigger = page.locator(".cs-skill-trigger").first();
      if (await skillTrigger.count()) {
        await skillTrigger.click();
        await page.waitForTimeout(80);
        const modalText = await page.evaluate(() => document.body.innerText);
        assert.equal(/\{[a-zA-Z0-9_]+\}/.test(modalText), false, `技能详情/${label}/${locale} 存在未替换占位符`);
        await page.keyboard.press("Escape");
      }

      const bodyText = await page.evaluate(() => document.body.innerText);
      assert.equal(/\{[a-zA-Z0-9_]+\}/.test(bodyText), false, `选角页/${label}/${locale} 存在未替换占位符`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
      assert.equal(overflow, false, `选角页/${label}/${locale} 出现横向溢出`);
      assert.equal(badPortraitUrls.length, 0, `选角页/${label}/${locale} 不应请求 wizard_yuki.webp: ${badPortraitUrls.join(", ")}`);
      assert.ok(yukiPortraitUrls.some((url) => url.includes("/blue/yuki.webp")), `选角页/${label}/${locale} 应复用蓝队 yuki 立绘`);
      if (label === "desktop") {
        assert.ok(yukiPortraitUrls.some((url) => url.includes("/red/yuki.webp")), `选角页/${label}/${locale} 应复用红队 yuki 立绘`);
      }

      // 校验 /game/ 部署前缀下的立绘 URL 映射复用 yuki
      const prefixedUrl = await page.evaluate(async () => {
        const { getPortraitAssetUrl } = await import("/src/character-select/portraits.js");
        return getPortraitAssetUrl("wizard_yuki", "blue");
      });
      assert.ok(prefixedUrl.endsWith("assets/portraits/blue/yuki.webp"), `立绘地址应映射复用 yuki.webp，实际: ${prefixedUrl}`);
      await context.close();
    }
  }

  // 单人对局：旗舰 point 选点实证、单飞门禁、三拍节拍、状态图标浮层与移动端状态栏隐藏
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", reducedMotion: "reduce" });
    await context.route("**/api/**", (route) => route.fulfill({ contentType: "application/json", body: '{"authenticated":false,"items":[]}' }));
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`单人对局: ${error.message}`));
    await page.goto(`${baseUrl}play`, { waitUntil: "networkidle" });
    await page.locator('.solo-flow-item[data-action="standard"]').click();
    await page.locator('.solo-flow-item[data-action="difficulty:normal"]').click();

    for (const charId of ["wizard_yuki", "future1096", "koizumi"]) {
      await page.locator(`.cs-tab[data-char="${charId}"]`).click();
      await page.locator(".cs-page-flipper").waitFor({ state: "detached" });
      await page.locator('.cs-book > .cs-page-right .cs-enlist-cta[data-action="select"]').click();
    }
    await page.locator(".cs-launch").click();
    await page.locator("#battleView").waitFor({ state: "visible" });
    await page.waitForFunction(() => Boolean(globalThis.wizardFixture?.simulation));
    await page.waitForSelector("#flagshipBtn");

    await page.locator("#flagshipBtn").click();
    const flagBtnText = await page.locator("#flagshipBtn").innerText();
    assert.ok(flagBtnText.includes("瞄准") || (await page.locator("#commandContextHint").innerText()).includes("瞄准"), `应进入旗舰瞄准态: ${flagBtnText}`);
    const aimSlot = await page.evaluate(() => globalThis.wizardFixture.app.pendingSubSkillAim?.slot);
    assert.equal(aimSlot, "flagship", "待瞄准槽位应为 flagship");

    const box = await page.locator("#gameCanvas").boundingBox();
    await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.5);
    await page.waitForTimeout(160);
    const afterCast = await page.evaluate(() => ({
      pendingAim: globalThis.wizardFixture.app.pendingSubSkillAim,
      cooldown: globalThis.wizardFixture.app.state?.teams?.A?.cooldowns?.flagship || 0,
      beams: globalThis.wizardFixture.app.state?.teams?.A?.beams?.length || 0,
    }));
    assert.equal(afterCast.pendingAim, null, "点击战场确认后应清除旗舰瞄准态");
    assert.ok(afterCast.cooldown > 0 || afterCast.beams > 0, `主舰应实际发动复刻 1096 光线: ${JSON.stringify(afterCast)}`);

    // 古泉复刻单飞门禁
    await page.evaluate((s) => globalThis.wizardFixture.publish(s), states.koizumiAttached);
    assert.equal(await page.locator("#flagshipBtn").isDisabled(), true, "未全分离时 koizumi 复刻应禁用");
    assert.ok((await page.locator("#flagshipBtn").innerText()).includes("单飞后可用"), "应提示单飞后可用");
    await page.evaluate((s) => globalThis.wizardFixture.publish(s), states.koizumiSolo);
    assert.equal(await page.locator("#flagshipBtn").isDisabled(), false, "二级分离后 koizumi 复刻应解锁");

    // 副舰节拍 1/3 -> 2/3 -> 3/3 与状态图标浮层说明
    for (const [key, expected] of [["beforeBeat1", "1/3"], ["afterBeat1", "2/3"], ["afterBeat2", "3/3"]]) {
      const view = structuredClone(states[key]);
      view.teams.A = view.teams.B;
      view.teams.A.seat = "A";
      await page.evaluate((s) => {
        globalThis.wizardFixture.app.selectedShipKey = "sub1";
        globalThis.wizardFixture.publish(s);
      }, view);
      const subText = await page.locator("#subSkillBtn").innerText();
      assert.ok(subText.includes(expected), `${key} 按钮应显示 ${expected}: ${subText}`);
    }
    const readyIcon = page.locator('.status-effect[data-effect="inferno_ready"]').first();
    assert.equal(await readyIcon.count(), 1, "第 3 拍应展示 inferno_ready 状态图标");
    await readyIcon.click();
    await page.waitForTimeout(80);
    const readyTooltip = await page.locator(".status-effect-tooltip").innerText();
    assert.ok(readyTooltip.includes("终焉激光就绪"), `状态浮层应显示说明: ${readyTooltip}`);

    const chargeView = structuredClone(states.laserCharge);
    chargeView.teams.A = chargeView.teams.B;
    chargeView.teams.A.seat = "A";
    await page.evaluate((s) => globalThis.wizardFixture.publish(s), chargeView);
    const channelIcon = page.locator('.status-effect[data-effect="inferno_channel"]').first();
    assert.equal(await channelIcon.count(), 1, "蓄力期应展示 inferno_channel 状态图标");
    await context.close();
  }

  // 移动端战斗操作台隐藏状态栏检查
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "zh-CN", hasTouch: true, isMobile: true, reducedMotion: "reduce" });
    await context.route("**/api/**", (route) => route.fulfill({ contentType: "application/json", body: '{"authenticated":false,"items":[]}' }));
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`移动端状态栏: ${error.message}`));
    await page.goto(`${baseUrl}play`, { waitUntil: "networkidle" });
    await page.locator('.solo-flow-item[data-action="standard"]').click();
    await page.locator('.solo-flow-item[data-action="difficulty:normal"]').click();
    for (const index of [9, 3, 1]) {
      await page.locator(".csm-dot").nth(index).click();
      await page.locator(".csm-cta").click();
    }
    await page.locator(".csm-cta").click();
    await page.locator("#battleView").waitFor({ state: "visible" });
    await page.waitForFunction(() => Boolean(globalThis.wizardFixture?.simulation));
    const mobileState = structuredClone(states.afterBeat2);
    mobileState.teams.A = mobileState.teams.B;
    mobileState.teams.A.seat = "A";
    await page.evaluate((s) => {
      globalThis.wizardFixture.app.selectedShipKey = "sub1";
      globalThis.wizardFixture.publish(s);
    }, mobileState);
    const statusHidden = await page.evaluate(() => {
      const nodes = [...document.querySelectorAll(".status-effects")];
      return nodes.length === 0 || nodes.every((node) => node.getClientRects().length === 0 || getComputedStyle(node).display === "none" || getComputedStyle(node).visibility === "hidden");
    });
    assert.equal(statusHidden, true, "移动端应按规范隐藏状态栏");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    assert.equal(overflow, false, "移动端不应出现横向溢出");
    await context.close();
  }

  // 联机带坐标旗舰技与观战面板验收（按真实协议 connected / room_state / snapshot）
  for (const mode of ["online", "spectator"]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", reducedMotion: "reduce" });
    await context.route("**/api/**", (route) => route.fulfill({ contentType: "application/json", body: '{"authenticated":false,"items":[]}' }));
    const page = await context.newPage();
    const outgoing = [];
    let socket = null;
    let sequence = 0;
    page.on("pageerror", (error) => errors.push(`${mode}: ${error.message}`));
    const wsUrl = `ws://127.0.0.1:65530/wizard-yuki-fixture-${mode}`;
    await page.routeWebSocket(wsUrl, (ws) => {
      socket = ws;
      ws.onMessage((raw) => {
        outgoing.push(JSON.parse(String(raw)));
      });
    });
    await page.goto(`${baseUrl}online?ws=${encodeURIComponent(wsUrl)}`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => Boolean(globalThis.wizardFixture?.timeline));
    assert.ok(socket, `${mode} 夹具应接管 WebSocket`);

    const snapshotState = states.afterBeat2;
    socket.send(JSON.stringify({
      type: "connected",
      playerId: mode === "spectator" ? "wizard-spec" : "wizard-p1",
      rulesetVersion: RULESET_VERSION,
      tickRate: 30,
      snapshotRate: mode === "spectator" ? 7.5 : 15,
      protocolVersion: 2,
    }));
    socket.send(JSON.stringify({
      type: "room_state",
      room: {
        roomId: "wizard-view",
        status: "running",
        mode: "pvp",
        players: ["A", "B"].map((seat) => ({ seat, name: seat, loadout: snapshotState.teams[seat].loadout })),
      },
      self: {
        seat: mode === "spectator" ? null : "A",
        spectating: mode === "spectator",
        loadout: snapshotState.teams.A.loadout,
      },
    }));

    for (let i = 0; i < 2; i += 1) {
      sequence += 1;
      socket.send(JSON.stringify({
        type: "snapshot",
        roomId: "wizard-view",
        snapshotSeq: sequence,
        tick: sequence,
        state: snapshotState,
        ...(mode === "online" ? { radar: sceneRadar } : {}),
      }));
      await page.waitForFunction((seq) => globalThis.wizardFixture?.timeline?.latestSnapshot?.snapshotSeq === seq, sequence);
      if (i === 0) await page.waitForTimeout(120);
    }
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

    if (mode === "spectator") {
      await page.locator(".spectator-team").first().waitFor({ state: "visible" });
      const text = await page.evaluate(() => document.body.innerText);
      assert.ok(text.includes("吉他复刻") && text.includes("3/3"), `观战面板应展示动态旗舰名与副舰 3/3 节拍: ${text}`);
    } else {
      await page.locator("#flagshipBtn").waitFor({ state: "visible" });
      await page.locator("#flagshipBtn").click();
      const box = await page.locator("#gameCanvas").boundingBox();
      await page.mouse.click(box.x + box.width * 0.72, box.y + box.height * 0.5);
      await page.waitForTimeout(120);
      const castMsg = outgoing.find((msg) => msg.type === "input" && msg.action?.type === "cast_flagship_skill");
      assert.ok(castMsg, `联机应发送 cast_flagship_skill 动作，实际: ${JSON.stringify(outgoing.filter((m) => m.type === "input"))}`);
      assert.ok(Number.isFinite(castMsg.action.targetX) && Number.isFinite(castMsg.action.targetY), `旗舰技动作应携带数值坐标: ${JSON.stringify(castMsg.action)}`);
    }
    await context.close();
  }

  // 三渲染后端真实非空像素与三视角占卜可见性/隐私对比
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "zh-CN", reducedMotion: "reduce" });
    await context.route("**/api/**", (route) => route.fulfill({ contentType: "application/json", body: '{"authenticated":false,"items":[]}' }));
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`渲染与隐私: ${error.message}`));
    await page.goto(`${baseUrl}webgl-fixture.html?renderer=webgl2`, { waitUntil: "networkidle" });
    await page.waitForFunction(() => globalThis.__HARUHI_FIXTURE_READY__ === true);

    const report = await page.evaluate(async ({ renderScene, sceneRadar }) => {
      const [{ createNativeBattleRenderer }, { drawBattleWorld }, { drawYukiRadar }] = await Promise.all([
        import("/src/battle/native-webgl-renderer.js"),
        import("/src/battle/render.js"),
        import("/src/battle/render/radar.js"),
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
        return source;
      }

      function countDiff(left, right) {
        let changed = 0;
        for (let i = 0; i < left.length; i += 4) {
          if (Math.abs(left[i] - right[i]) + Math.abs(left[i + 1] - right[i + 1]) + Math.abs(left[i + 2] - right[i + 2]) > 8) {
            changed += 1;
          }
        }
        return changed;
      }

      const backends = [];
      for (const forceMode of ["webgl2", "webgl1", "canvas2d"]) {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const renderer = createNativeBattleRenderer(canvas, { forceMode });
        renderer.beginFrame();
        renderer.ctx.setTransform(width / 1440, 0, 0, height / 1440, 0, 0);
        const frame = {
          state: renderScene,
          ownTeam: renderScene.teams.A,
          visibleEnemyIds: new Set(renderScene.teams.A.visibleEnemyIds),
          radar: sceneRadar,
          stars: [],
        };
        drawBattleWorld(renderer.ctx, frame);
        renderer.present();
        const pixels = readPixels(canvas, renderer.mode);
        let nonZero = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] + pixels[i + 1] + pixels[i + 2] > 24) nonZero += 1;
        }
        backends.push({ forceMode, actualMode: renderer.mode, nonZero, ok: nonZero > 500 });
        renderer.destroy();
      }

      // 占卜三视角真实像素对比（仅绘制雷达层以精准隔离私有预测点与敌方不可见性）
      function renderRadarOnly(frame) {
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.setTransform(width / 1440, 0, 0, height / 1440, 0, 0);
        drawYukiRadar(ctx, frame);
        return ctx.getImageData(0, 0, width, height).data;
      }

      const ownPixels = renderRadarOnly({ state: renderScene, ownTeam: renderScene.teams.A, visibleEnemyIds: new Set(), radar: sceneRadar });
      const specPixels = renderRadarOnly({ state: renderScene, spectating: true, radar: null });
      const enemyPixels = renderRadarOnly({ state: renderScene, ownTeam: renderScene.teams.B, visibleEnemyIds: new Set(), radar: null });
      const litCount = (buf) => {
        let count = 0;
        for (let i = 3; i < buf.length; i += 4) if (buf[i] > 0) count += 1;
        return count;
      };

      return {
        backends,
        radar: {
          ownLit: litCount(ownPixels),
          specLit: litCount(specPixels),
          enemyLit: litCount(enemyPixels),
          ownVsSpecDiff: countDiff(ownPixels, specPixels),
        },
      };
    }, { renderScene: states.renderScene, sceneRadar });

    for (const item of report.backends) {
      assert.equal(item.ok, true, `渲染后端 ${item.forceMode} 绘制异常: ${JSON.stringify(item)}`);
    }
    assert.ok(report.radar.ownLit > 100, `受控席位应绘制占卜扫线与预测点: ${JSON.stringify(report.radar)}`);
    assert.ok(report.radar.specLit > 50, `观战席位应绘制公开占卜扫线: ${JSON.stringify(report.radar)}`);
    assert.ok(report.radar.ownVsSpecDiff > 20, `受控席位相比观战席位应多绘制私有预测轨迹与落点环: ${JSON.stringify(report.radar)}`);
    assert.equal(report.radar.enemyLit, 0, `敌对席位在迷雾外不得绘制外星长门占卜扫线: ${JSON.stringify(report.radar)}`);
    await context.close();
  }

  assert.equal(errors.length, 0, `页面运行时报错:\n${errors.join("\n")}`);
  console.log("外星魔法使·长门前端验收通过：三语无缺失与溢出、立绘零404且复用原皮、动态旗舰瞄准与单飞门禁、三拍节拍与状态浮层、三视角占卜像素隔离与三渲染后端全部通过。");
} finally {
  await browser.close();
  await vite.close();
}
