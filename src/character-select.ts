import type { Faction, Loadout } from "./profile.js";
import { characterPresentation } from "./character-presentation.js";
import { createSkillDetails, skillPreviewHTML } from "./character-select/skill-details.js";
import { CHARACTER_ORDER, CHARACTER_DEFS, cloneLoadout, DEFAULT_TEAM_LOADOUT } from "../shared/game/characters/catalog.js";
import { isMobile } from "./mobile.js";
import { t } from "./i18n.js";
import {
  CHARACTER_THEMES,
  TEAM_COLORS,
  getLoadedPortraitImage,
  getPortrait,
  getPortraitAssetUrl,
  invalidatePortrait,
  loadPortraitImage,
} from "./character-select/portraits.js";

export {
  CHARACTER_THEMES,
  TEAM_COLORS,
  getLoadedPortraitImage,
  getPortrait,
  invalidatePortrait,
  loadPortraitImage,
};

// ═══════════════════════════════════════════════════
// 角色主题色 — 取自立绘的复古太空军装
// 共用骨架：深海军蓝底 + 金穗描边；primary 是该角色的标志色
// ═══════════════════════════════════════════════════
type Slot = keyof Loadout;
type Draft = Record<Slot, string | null>;
type Selection = { loadout: Draft; color: Faction };
type DesktopSelection = Selection & {
  currentChar: string;
  flipping: boolean;
  flipTimer: ReturnType<typeof setTimeout> | null;
  flipComplete: (() => void) | null;
};
type Launch = (loadout: Loadout, color: Faction) => void;
type SelectOptions = { launchLabel?: string; backLabel?: string; onBack?: () => void };
type FleetSlot = { el: HTMLElement; icon: HTMLElement };
type Star = { x: number; y: number; r: number; base: number; tw: number; phase: number; spike: boolean; hue: number };
type Motion = { x: number; y: number; vx: number; vy: number };

const SLOT_INFO = [
  { key: "main", label: "主舰", short: "主" },
  { key: "sub1", label: "副舰一", short: "副一" },
  { key: "sub2", label: "副舰二", short: "副二" },
] as const;

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

// 罗马数字 1..10
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];

// 立绘是否真实存在（CHARACTER_THEMES 里 tsuruya/asakura 暂无图）
const HAS_PORTRAIT = new Set([
  "haruhi", "koizumi", "yuki", "future1096", "kyon", "tsuruya", "asakura", "shamisen", "bunny_haruhi",
]);

// 把单页内容渲染为 HTML 字符串（base 与 flipper 共享同一份模板）
function renderLeftPageHTML(charId: string, loadout: Draft) {
  const def = characterPresentation(charId)!;
  const idx = CHARACTER_ORDER.indexOf(charId);

  return `
    <div class="cs-page-num">
      <span>${t("第 {chapter} 卷", { chapter: ROMAN[idx + 1] })}</span>
      <span class="cs-page-num-folio">${t("Folio № {current} / {total}", { current: pad2(idx + 1), total: pad2(CHARACTER_ORDER.length) })}</span>
    </div>
    <div class="cs-portrait-frame">
      <div class="cs-portrait-glow"></div>
      <div class="cs-portrait"></div>
      <span class="cs-photo-corner tl"></span>
      <span class="cs-photo-corner tr"></span>
      <span class="cs-photo-corner bl"></span>
      <span class="cs-photo-corner br"></span>
    </div>
    <div class="cs-page-name-block">
      <div class="cs-page-fullname">${def.name}</div>
      <div class="cs-page-roman">${def.title}</div>
    </div>
    ${renderSealHTML(charId, loadout)}
    <div class="cs-flip-shade"></div>
  `;
}

// 火漆封印：编入时盖在立绘插画板上
function renderSealHTML(charId: string, loadout: Draft) {
  const assignedSlot = SLOT_INFO.find((s) => loadout[s.key] === charId);
  const sealClass = assignedSlot ? "cs-page-seal shown" : "cs-page-seal";
  const sealHTML = assignedSlot
    ? `${t("已编入")}<br>${t(assignedSlot.label)}<small>${t("ASSIGNED")}</small>`
    : `${t("候补")}<small>${t("RESERVE")}</small>`;
  return `<div class="${sealClass}">${sealHTML}</div>`;
}

function renderRightPageHTML(charId: string, loadout: Draft) {
  const def = characterPresentation(charId)!;
  const idx = CHARACTER_ORDER.indexOf(charId);
  const stats = def.stats;

  const statRows = [
    ["HP", stats.hp],
    ["EN", stats.energy],
    ["SPD", stats.speed],
    ["TRN", stats.turnRate.toFixed(2)],
    ["VIS", stats.vision],
    ["RNG", stats.range],
    ["DMG", stats.damage],
    ["ROF", stats.fireRate.toFixed(2)],
  ];
  const statsHTML = statRows
    .map(
      ([label, val]) => `
      <div class="cs-page-stat">
        <span class="cs-page-stat-label">${label}</span>
        <span class="cs-page-stat-val">${val}</span>
      </div>`,
    )
    .join("");

  // 顺序编入向导：第一个空位即当前步；本舰可能已被编入某舰位
  const step = SLOT_INFO.findIndex((s) => !loadout[s.key]); // -1 表示已满
  const done = step === -1;
  const mySlot = SLOT_INFO.find((s) => loadout[s.key] === charId) || null;
  const target = done ? null : SLOT_INFO[step];
  const filledCount = done ? SLOT_INFO.length : step;

  let promptHTML, ctaLabel, ctaState;
  if (mySlot) {
    promptHTML = t("本舰已编入 {slot}", { slot: `<strong>${t(mySlot.label)}</strong>` });
    ctaLabel = t("已选为 {slot}", { slot: t(mySlot.label) });
    ctaState = "chosen";
  } else if (target) {
    promptHTML = t("请选择第 {step} 位 · {slot}", { step: `<strong>${step + 1}</strong>`, slot: `<strong>${t(target.label)}</strong>` });
    ctaLabel = t("选为 {slot}", { slot: t(target.label) });
    ctaState = "select";
  } else {
    promptHTML = t("舰队已就绪 · 可出击或退回修改");
    ctaLabel = t("舰队已就绪");
    ctaState = "ready";
  }
  const canBack = filledCount > 0;
  const backLabel = canBack ? t("‹ 退回 · 重选 {slot}", { slot: t(SLOT_INFO[filledCount - 1].label) }) : t("‹ 退回");

  return `
    <div class="cs-page-fit">
    <div class="cs-page-chapter">
      <span>${t("Chapter {chapter} · Service Record", { chapter: ROMAN[idx + 1] })}</span>
      <span class="cs-page-chapter-zh">${t("履历 № {num}", { num: pad2(idx + 1) })}</span>
    </div>
    <p class="cs-page-flavor">${def.flavor}</p>
    <div class="cs-page-section-title">
      <span>${t("Ship Particulars")}</span>
      <span class="cs-page-section-title-zh">${t("舰艇参数")}</span>
    </div>
    <div class="cs-page-stats">${statsHTML}</div>
    <div class="cs-page-section-title">
      <span>${t("Special Faculties")}</span>
      <span class="cs-page-section-title-zh">${t("特殊技能")}</span>
    </div>
    <div class="cs-page-skills">
      ${skillPreviewHTML(charId, "flagship")}
      ${skillPreviewHTML(charId, "sub")}
    </div>
    <div class="cs-page-enlist">
      <div class="cs-enlist-prompt">${promptHTML}</div>
      <div class="cs-enlist-actions">
        <button type="button" class="cs-enlist-back" data-action="back"${canBack ? "" : " disabled"}>${backLabel}</button>
        <button type="button" class="cs-enlist-cta cs-enlist-${ctaState}" data-action="select"${ctaState === "select" ? "" : " disabled"}>${ctaLabel}</button>
      </div>
    </div>
    <div class="cs-page-foot">${t("SOS 团战术档案 ·")} <span>${t("仅供出击参考")}</span></div>
    </div>
    <div class="cs-flip-shade"></div>
  `;
}

// ═══════════════════════════════════════════════════
// 创建角色选择屏（皮装名鉴 + 3D 翻页）
// ═══════════════════════════════════════════════════
// 桌面版：皮装对开书 + 3D 翻页（保持原样，仅在非移动端使用）
function createDesktopCharacterSelect(onLaunch: Launch, opts: SelectOptions = {}) {
  const FLIP_MS = 840;

  const state: DesktopSelection = {
    currentChar: CHARACTER_ORDER[0],
    loadout: { main: null, sub1: null, sub2: null },
    flipping: false,
    flipTimer: null, // 翻页收尾定时器
    flipComplete: null, // 翻页收尾函数（可被提前调用 —— 翻页途中点击即生效）
    color: "blue", // 阵营立绘：左蓝右红，默认蓝队
  };

  // ── DOM 顶层 ──
  const screen = document.createElement("div");
  const skillDetails = createSkillDetails(screen);
  screen.className = "cs-screen";

  const bgCanvas = document.createElement("canvas");
  bgCanvas.className = "cs-bg-canvas";
  bgCanvas.width = 1920;
  bgCanvas.height = 1080;
  screen.appendChild(bgCanvas);

  const content = document.createElement("div");
  content.className = "cs-content";
  screen.appendChild(content);

  // ── 顶栏 ──
  const header = document.createElement("header");
  header.className = "cs-header";
  header.innerHTML = `
    <div class="cs-folio left">${t("SOS团 舰员档案")}</div>
    <div class="cs-header-center">
      <div class="cs-sos-badge" role="img" aria-label="${t("SOS团")}"></div>
      <h1 class="cs-title">${t("射手座之日")}</h1>
      <p class="cs-subtitle">The Day of Sagittarius</p>
      <div class="cs-faction" role="group" aria-label="${t("选择阵营")}">
        <span class="cs-faction-label">${t("阵营")}</span>
        <button type="button" class="cs-faction-btn blue active" data-color="blue">${t("蓝队")}</button>
        <button type="button" class="cs-faction-btn red" data-color="red">${t("红队")}</button>
      </div>
    </div>
    <div class="cs-folio right"></div>
  `;
  content.appendChild(header);
  const factionBtns = {
    blue: header.querySelector<HTMLElement>('.cs-faction-btn.blue')!,
    red: header.querySelector<HTMLElement>('.cs-faction-btn.red')!,
  };
  factionBtns.blue.addEventListener("click", () => setColor("blue"));
  factionBtns.red.addEventListener("click", () => setColor("red"));

  // ── 书本主体 ──
  const stage = document.createElement("section");
  stage.className = "cs-book-stage";
  content.appendChild(stage);

  const book = document.createElement("div");
  book.className = "cs-book";
  stage.appendChild(book);

  // 左/右半页（base）
  const pageLeft = document.createElement("div");
  pageLeft.className = "cs-page-half cs-page-left";
  book.appendChild(pageLeft);

  const pageRight = document.createElement("div");
  pageRight.className = "cs-page-half cs-page-right";
  book.appendChild(pageRight);

  // 装订线（独立平面图层，覆盖在书本之上；翻页书页从其下穿过）
  const gutter = document.createElement("div");
  gutter.className = "cs-gutter";
  gutter.innerHTML = `<span class="cs-gutter-deco top"></span><span class="cs-gutter-deco bot"></span>`;
  stage.appendChild(gutter);

  // 翻页箭头
  const navPrev = document.createElement("button");
  navPrev.type = "button";
  navPrev.className = "cs-nav-btn cs-nav-prev";
  navPrev.setAttribute("aria-label", t("上一位成员"));
  navPrev.textContent = "‹";
  stage.appendChild(navPrev);

  const navNext = document.createElement("button");
  navNext.type = "button";
  navNext.className = "cs-nav-btn cs-nav-next";
  navNext.setAttribute("aria-label", t("下一位成员"));
  navNext.textContent = "›";
  stage.appendChild(navNext);

  navPrev.addEventListener("click", () => stepArrow(-1)); // ‹ 上一位（翻页方向按目标相对位置）
  navNext.addEventListener("click", () => stepArrow(1)); // › 下一位（翻页方向按目标相对位置）

  // ── 底栏 ──
  const footer = document.createElement("footer");
  footer.className = "cs-footer";
  content.appendChild(footer);

  const tabsEl = document.createElement("div");
  tabsEl.className = "cs-tabs";
  footer.appendChild(tabsEl);

  const tabBtns: Record<string, HTMLButtonElement> = {};
  CHARACTER_ORDER.forEach((charId, idx) => {
    const def = characterPresentation(charId)!;
    const tab = document.createElement("button");
    tab.type = "button";
    tab.className = "cs-tab";
    tab.dataset.char = charId;
    tab.innerHTML = `
      <span class="cs-tab-surface">
        <span class="cs-tab-no">No.${pad2(idx + 1)}</span>
        <span class="cs-tab-name">${def.shortName}</span>
      </span>
    `;
    tab.addEventListener("click", () => switchTo(charId));
    tabsEl.appendChild(tab);
    tabBtns[charId] = tab;
  });

  const fleetBar = document.createElement("div");
  fleetBar.className = "cs-fleet-bar";
  footer.appendChild(fleetBar);

  const fleetSlots = {} as Record<Slot, FleetSlot & { name: HTMLElement }>;
  for (const slot of SLOT_INFO) {
    const slotEl = document.createElement("div");
    slotEl.className = "cs-fleet-slot";
    slotEl.dataset.slot = slot.key;
    slotEl.innerHTML = `
      <span class="cs-fleet-slot-icon"></span>
      <span class="cs-fleet-slot-meta">
        <span class="cs-fleet-slot-label">${t(slot.label)}</span>
        <span class="cs-fleet-slot-name">— —</span>
      </span>
    `;
    fleetBar.appendChild(slotEl);
    fleetSlots[slot.key] = {
      el: slotEl,
      icon: slotEl.querySelector<HTMLElement>(".cs-fleet-slot-icon")!,
      name: slotEl.querySelector<HTMLElement>(".cs-fleet-slot-name")!,
    };
  }

  const launchBtn = document.createElement("button");
  launchBtn.type = "button";
  launchBtn.className = "cs-launch";
  launchBtn.disabled = true;
  launchBtn.innerHTML = `<span class="cs-launch-text">${t(opts.launchLabel || "出 击")}</span><span class="cs-launch-glow"></span>`;
  launchBtn.addEventListener("click", launch);
  fleetBar.appendChild(launchBtn);

  const modeLinks = document.createElement("div");
  modeLinks.className = "cs-mode-links";
  modeLinks.innerHTML = `
    <button type="button" class="cs-mode-link" data-action="random">${t("随机编队")}</button>
    ${opts.onBack
      ? `<button type="button" class="cs-mode-link" data-action="flow-back">${t(opts.backLabel || "返回上一步")}</button>`
      : `<a href="/" class="cs-mode-link">${t("主菜单")}</a>`}
  `;
  modeLinks.querySelector('[data-action="random"]')!.addEventListener("click", randomFill);
  modeLinks.querySelector('[data-action="flow-back"]')?.addEventListener("click", () => {
    hide(() => opts.onBack!());
  });
  content.appendChild(modeLinks);

  // ── 预加载某阵营的全部立绘 ──
  function preloadColor(color: Faction) {
    for (const charId of CHARACTER_ORDER) {
      loadPortraitImage(charId, color).then(() => {
        if (state.color !== color) return; // 加载完成时已切换阵营，忽略
        buildSmallUrl(charId, color); // 预生成降采样图，翻页时直接用，避免翻页途中才 toDataURL 卡顿
        if (state.currentChar === charId && !state.flipping) {
          applyPortrait(pageLeft, charId);
        }
        const slot = findAssignedSlot(charId);
        if (slot) updateFleetSlot(slot);
      });
    }
  }

  // ── 切换阵营（整体红/蓝立绘） ──
  function setColor(color: Faction) {
    if (color === state.color || !TEAM_COLORS.includes(color)) return;
    state.color = color;
    factionBtns.blue.classList.toggle("active", color === "blue");
    factionBtns.red.classList.toggle("active", color === "red");
    screen.classList.toggle("faction-red", color === "red");
    preloadColor(color);
    if (!state.flipping) renderBase();
    for (const slot of SLOT_INFO) updateFleetSlot(slot.key);
  }

  // ── 立绘填充（真实图片优先，否则用生成占位 canvas） ──
  // 页面立绘降采样缓存：原图 3000×4000，页面只显示约 380px。
  // 直接拿原图当背景，翻页 3D 旋转时浏览器要逐帧把超大纹理重采样 → 掉帧（尤其翻到中段背面首绘）。
  // 预先把它降到 ~760 宽缓存起来，翻页时纹理小一个量级，旋转顺滑很多。
  const pagePortraitCache: Record<string, string> = {};
  function buildSmallUrl(charId: string, color: Faction) {
    const key = `${color}/${charId}`;
    if (pagePortraitCache[key]) return pagePortraitCache[key];
    const img = HAS_PORTRAIT.has(charId) ? getLoadedPortraitImage(charId, color) : null;
    if (!img || !img.naturalWidth) return null;
    const w = 860; // 页面立绘框约 413px，dpr2 需 ~826px；860 足够清晰且比原图 3000 轻 ~12×
    const h = Math.round((w * img.naturalHeight) / img.naturalWidth);
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    const cx = cv.getContext("2d")!;
    cx.imageSmoothingEnabled = true;
    cx.imageSmoothingQuality = "high";
    cx.drawImage(img, 0, 0, w, h);
    const url = `url(${cv.toDataURL("image/png")})`;
    pagePortraitCache[key] = url;
    return url;
  }

  function portraitUrl(charId: string) {
    const small = buildSmallUrl(charId, state.color);
    if (small) return small;
    // 真图未就绪：先用生成占位，加载完成后 preloadColor 会替换为降采样图
    const canvas = getPortrait(charId, 520, 760, state.color);
    return `url(${canvas.toDataURL()})`;
  }

  function applyPortrait(pageEl: HTMLElement, charId: string) {
    const portraitEl = pageEl.querySelector<HTMLElement>(".cs-portrait");
    if (portraitEl) portraitEl.style.backgroundImage = portraitUrl(charId);
  }

  // ── 渲染 ──
  // 矮视口自适应:把右页档案(.cs-page-fit)整体等比缩放到正好铺满书页,内容免滚完整显示;
  // 内容本就放得下(正常/高视口)时不缩放(transform 清空),显示与原来完全一致。
  let _fitRaf = 0;
  function fitRight(el: HTMLElement | null) {
    const fit = el && el.querySelector<HTMLElement>(".cs-page-fit");
    if (!fit) return;
    fit.style.transform = "";
    const cs = getComputedStyle(el);
    const avail = el.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
    const natural = fit.scrollHeight;
    if (avail > 40 && natural > avail + 1) {
      fit.style.transform = `scale(${Math.max(0.5, avail / natural)})`;
    }
  }
  function scheduleFit() {
    if (_fitRaf) cancelAnimationFrame(_fitRaf);
    _fitRaf = requestAnimationFrame(() => {
      fitRight(pageRight);
      fitRight(book.querySelector<HTMLElement>(".cs-page-flipper .cs-page-right"));
    });
  }

  function renderLeftInto(el: HTMLElement, charId: string) {
    el.innerHTML = renderLeftPageHTML(charId, state.loadout);
    applyPortrait(el, charId);
  }

  function renderRightInto(el: HTMLElement, charId: string) {
    el.innerHTML = renderRightPageHTML(charId, state.loadout);
    fitRight(el);
    const selectBtn = el.querySelector(".cs-enlist-cta[data-action='select']");
    if (selectBtn) {
      selectBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        selectCurrent();
      });
    }
    const backBtn = el.querySelector(".cs-enlist-back[data-action='back']");
    if (backBtn) {
      backBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        stepBack();
      });
    }
  }

  function renderBase() {
    renderLeftInto(pageLeft, state.currentChar);
    renderRightInto(pageRight, state.currentChar);
    refreshTabs();
  }

  function refreshTabs() {
    for (const c of CHARACTER_ORDER) {
      const t = tabBtns[c];
      t.classList.toggle("current", c === state.currentChar);
      t.classList.toggle("assigned", Boolean(findAssignedSlot(c)));
    }
  }

  function findAssignedSlot(charId: string) {
    return SLOT_INFO.find((s) => state.loadout[s.key] === charId)?.key || null;
  }

  function getCharIndex(charId: string) {
    return CHARACTER_ORDER.indexOf(charId);
  }

  function isNarrow() {
    return window.matchMedia("(max-width: 980px)").matches;
  }

  // ── 标签切换：按「书页」逻辑——翻到右边(后面)的角色，页从右往左翻(= "next"/往左)；
  //    翻到左边(前面)的角色，页从左往右翻(= "prev"/往右)。 ──
  // 视觉：往右翻 = "prev" 动画；往左翻 = "next" 动画
  function switchTo(charId: string) {
    finishFlip(); // 翻页途中点别的角色：先把当前页收尾，再从落定的当前角色翻过去
    if (!CHARACTER_DEFS[charId as keyof typeof CHARACTER_DEFS]) return;
    if (charId === state.currentChar) return;
    const fromIdx = getCharIndex(state.currentChar);
    const toIdx = getCharIndex(charId);
    const direction = toIdx > fromIdx ? "next" : "prev";
    flipTo(charId, direction);
  }

  // ── 箭头翻页：书页逻辑，但方向按「移动方向」而非目标位置，使连续翻动方向一致。
  //    前进(›,delta>0)恒从右往左翻(next)；后退(‹,delta<0)恒从左往右翻(prev)。
  //    首/末页循环回绕时，会刻意保持同向（与目标相对位置相反一次），避免动画方向突变。
  function stepArrow(delta: number) {
    finishFlip(); // 连续翻页更跟手：先收尾再从落定角色继续翻
    const fromIdx = getCharIndex(state.currentChar);
    const toIdx = (fromIdx + delta + CHARACTER_ORDER.length) % CHARACTER_ORDER.length;
    if (toIdx === fromIdx) return;
    const nextChar = CHARACTER_ORDER[toIdx];
    const direction = delta > 0 ? "next" : "prev";
    flipTo(nextChar, direction);
  }

  // 立即收尾当前翻页：把逻辑状态与底页落到目标、移除动画层。
  // 用于「翻页途中点击即生效」—— 任何交互先收尾再执行，结果落在目标角色上。
  function finishFlip() {
    if (state.flipComplete) state.flipComplete();
  }

  function flipTo(nextChar: string, direction: "next" | "prev") {
    finishFlip(); // 上一次翻页若未结束，先瞬间收尾，避免叠加
    // 窄屏（上下堆叠）：跳过 3D 翻页，直接换页
    if (isNarrow()) {
      state.currentChar = nextChar;
      renderBase();
      return;
    }

    state.flipping = true;
    const oldChar = state.currentChar;

    const flipper = document.createElement("div");
    flipper.className = `cs-page-flipper ${direction}`;

    const front = document.createElement("div");
    front.className = "cs-flip-side cs-flip-front cs-page-half";
    const back = document.createElement("div");
    back.className = "cs-flip-side cs-flip-back cs-page-half";

    if (direction === "next") {
      // 翻起的是「当前右页」，向左翻
      front.classList.add("cs-page-right");
      back.classList.add("cs-page-left");
      renderRightInto(front, oldChar);
      renderLeftInto(back, nextChar);
    } else {
      // 翻起的是「当前左页」，向右翻
      front.classList.add("cs-page-left");
      back.classList.add("cs-page-right");
      renderLeftInto(front, oldChar);
      renderRightInto(back, nextChar);
    }

    flipper.appendChild(front);
    flipper.appendChild(back);
    book.appendChild(flipper);
    // 翻页右面此前在离屏状态渲染，clientHeight 为 0，无法得到与底页一致的自适应比例。
    // 挂载后、浏览器绘制前重新测量，避免高内容页面在翻页首尾突然缩放。
    fitRight(flipper.querySelector<HTMLElement>(".cs-page-right"));

    // 立刻更新被遮挡的另一半（翻页过程中露出新内容）
    if (direction === "next") {
      renderRightInto(pageRight, nextChar);
    } else {
      renderLeftInto(pageLeft, nextChar);
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => flipper.classList.add("flipping"));
    });

    // 收尾抽成可提前调用的函数：到点自动收尾，或被 finishFlip() 立即收尾
    const complete = () => {
      if (state.flipComplete !== complete) return; // 已收尾，避免重复
      state.flipComplete = null;
      if (state.flipTimer) {
        clearTimeout(state.flipTimer);
        state.flipTimer = null;
      }
      state.currentChar = nextChar;
      if (direction === "next") {
        renderLeftInto(pageLeft, nextChar);
      } else {
        renderRightInto(pageRight, nextChar);
      }
      flipper.remove();
      refreshTabs();
      state.flipping = false;
    };
    state.flipComplete = complete;
    // 收尾绑在真实的 transitionend 上：动画若因主线程忙而延后起步，也能完整转完再收尾，
    // 不会被固定定时器提前掐断（之前那种「翻一半就跳完」的卡顿主因之一）。
    flipper.addEventListener("transitionend", (e) => {
      if (e.propertyName === "transform") complete();
    });
    state.flipTimer = setTimeout(complete, FLIP_MS + 1200); // 兜底：transitionend 没来时（极少数情况）
  }

  // ── 顺序编入向导 ──
  // 当前步 = 第一个空舰位的序号（0=主舰,1=副一,2=副二）；返回 3 表示编队已满
  function getStep() {
    const i = SLOT_INFO.findIndex((s) => !state.loadout[s.key]);
    return i === -1 ? SLOT_INFO.length : i;
  }

  // 把当前查看的角色选入当前这一步对应的舰位
  function selectCurrent() {
    finishFlip(); // 翻页途中点「出战/编入」即生效：先把页落定到目标角色，再编入
    const curStep = getStep();
    if (curStep >= SLOT_INFO.length) return;   // 编队已满
    const charId = state.currentChar;
    if (findAssignedSlot(charId)) return;      // 已编入，不能重复选
    state.loadout[SLOT_INFO[curStep].key] = charId;
    afterLoadoutChange();
  }

  // 退回上一步：清掉最近编入的舰位，重新选它
  function stepBack() {
    finishFlip();
    const curStep = getStep();
    if (curStep <= 0) {
      if (opts.onBack) hide(() => opts.onBack!());
      return;
    }
    state.loadout[SLOT_INFO[curStep - 1].key] = null;
    afterLoadoutChange();
  }

  function afterLoadoutChange() {
    if (!state.flipping) renderBase();
    for (const slot of SLOT_INFO) updateFleetSlot(slot.key);
    refreshFleetTarget();
    updateLaunch();
  }

  // 随机编队：从角色池抽 3 名不重复，填满 主/副一/副二，书页翻到主舰；可反复点重抽
  function randomFill() {
    finishFlip();
    const pool = CHARACTER_ORDER.slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    state.loadout.main = pool[0];
    state.loadout.sub1 = pool[1];
    state.loadout.sub2 = pool[2];
    state.currentChar = pool[0];
    afterLoadoutChange();
  }

  // 高亮底部舰队栏中“当前正在选择”的舰位
  function refreshFleetTarget() {
    const curStep = getStep();
    SLOT_INFO.forEach((s, i) => {
      const targeting = i === curStep;
      fleetSlots[s.key].el.classList.toggle("targeting", targeting);
      if (targeting && !state.loadout[s.key]) {
        fleetSlots[s.key].name.textContent = t("选择中");
      }
    });
  }

  function updateFleetSlot(slotKey: Slot) {
    const charId = state.loadout[slotKey];
    const els = fleetSlots[slotKey];
    if (charId) {
      const def = characterPresentation(charId)!;
      els.el.classList.add("filled");
      els.name.textContent = def.shortName;
      els.icon.style.backgroundSize = "cover";
      els.icon.style.backgroundPosition = "center 20%";
      if (HAS_PORTRAIT.has(charId) && getLoadedPortraitImage(charId, state.color)) {
        els.icon.style.backgroundImage = `url(${getPortraitAssetUrl(charId, state.color)})`;
      } else {
        const mini = getPortrait(charId, 120, 120, state.color);
        els.icon.style.backgroundImage = `url(${mini.toDataURL()})`;
      }
    } else {
      els.el.classList.remove("filled");
      els.name.textContent = "— —";
      // 未选：用 SOS团 徽记占位
      els.icon.style.backgroundImage = `url(${import.meta.env.BASE_URL}assets/brand/sos-gold.png)`;
      els.icon.style.backgroundSize = "76%";
      els.icon.style.backgroundPosition = "center";
    }
  }

  function updateLaunch() {
    const ready = state.loadout.main && state.loadout.sub1 && state.loadout.sub2;
    launchBtn.disabled = !ready;
    launchBtn.classList.toggle("ready", Boolean(ready));
  }

  function launch() {
    finishFlip();
    if (state.loadout.main && state.loadout.sub1 && state.loadout.sub2) {
      const color = state.color;
      hide(() => onLaunch((cloneLoadout as (loadout: Draft) => Loadout)(state.loadout), color));
    }
  }

  function onKey(e: KeyboardEvent) {
    if (!screen.isConnected || skillDetails.isOpen()) return;
    if ((e.target as Element).closest?.(".cs-skill-trigger") && ["Enter", " "].includes(e.key)) return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      stepArrow(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      stepArrow(1);
    } else if (e.key === "Backspace" || e.key === "Escape") {
      e.preventDefault();
      stepBack();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (!launchBtn.disabled) launch();
      else selectCurrent();
    }
  }

  // ── 背景动画（烛光书桌浮于星历之海：星空 + 星云 + 流星 + 烛火金尘） ──
  const STAR_CX = 0.5, STAR_CY = 0.46;
  // 星点：外围更亮，让空旷处布满星光；书本所在的中心偏暗不抢戏
  const stars: Star[] = [];
  for (let i = 0; i < 240; i++) {
    const x = Math.random();
    const y = Math.random();
    const dist = Math.min(1, Math.hypot(x - STAR_CX, y - STAR_CY) / 0.62); // 0=中心 1=边缘
    const big = Math.random() < 0.14;
    stars.push({
      x, y,
      r: big ? Math.random() * 1.5 + 1.4 : Math.random() * 1.2 + 0.4,
      base: (0.32 + Math.random() * 0.55) * (0.42 + 0.58 * dist),
      tw: 0.6 + Math.random() * 1.8,
      phase: Math.random() * Math.PI * 2,
      spike: big && Math.random() < 0.55,
      hue: Math.random(),
    });
  }

  // 静态星云团：给黑处补冷色
  const nebulae = [
    { x: 0.15, y: 0.24, r: 0.44, c: "#3a2e8a" }, // 紫
    { x: 0.87, y: 0.70, r: 0.46, c: "#1f5a7a" }, // 青蓝
    { x: 0.80, y: 0.16, r: 0.34, c: "#5a2a6a" }, // 品红
    { x: 0.10, y: 0.82, r: 0.40, c: "#234a9a" }, // 靛蓝
  ];

  // 流星
  const shooting: (Motion & { life: number; max: number })[] = [];
  let nextShoot = 1.4;

  // 烛火金尘
  const particles: (Motion & { r: number; alpha: number; phase: number })[] = [];
  for (let i = 0; i < 56; i++) {
    particles.push({
      x: Math.random() * 1920,
      y: Math.random() * 1080,
      vx: (Math.random() - 0.5) * 0.3,
      vy: -Math.random() * 0.4 - 0.1,
      r: Math.random() * 1.6 + 0.4,
      alpha: Math.random() * 0.4 + 0.15,
      phase: Math.random() * Math.PI * 2,
    });
  }

  function starColor(hue: number) {
    if (hue < 0.55) return "207,224,255"; // 冷白
    if (hue < 0.85) return "255,247,214"; // 暖白/淡金
    return "170,196,255";                  // 蓝
  }

  let bgAnimId: number | null = null;
  function animateBg(time: number) {
    const bCtx = bgCanvas.getContext("2d")!;
    const w = bgCanvas.width;
    const h = bgCanvas.height;
    const t = time * 0.001;

    // 深空底：暖光中心 → 深蓝星夜边缘
    const grad = bCtx.createRadialGradient(w * STAR_CX, h * STAR_CY, 0, w * 0.5, h * 0.5, w * 0.9);
    grad.addColorStop(0, "#2a1d12");
    grad.addColorStop(0.44, "#13142c");
    grad.addColorStop(1, "#070c20");
    bCtx.fillStyle = grad;
    bCtx.fillRect(0, 0, w, h);

    // 星云
    bCtx.save();
    bCtx.globalCompositeOperation = "lighter";
    for (const n of nebulae) {
      const drift = Math.sin(t * 0.12 + n.x * 6) * 0.01;
      const g = bCtx.createRadialGradient(w * n.x, h * (n.y + drift), 0, w * n.x, h * (n.y + drift), w * n.r);
      g.addColorStop(0, n.c + "2e");
      g.addColorStop(0.5, n.c + "12");
      g.addColorStop(1, "transparent");
      bCtx.fillStyle = g;
      bCtx.fillRect(0, 0, w, h);
    }
    bCtx.restore();

    // 星点（闪烁）
    bCtx.save();
    for (const s of stars) {
      const tw = 0.45 + 0.55 * Math.sin(t * s.tw + s.phase);
      const a = s.base * tw;
      if (a <= 0.012) continue;
      const col = starColor(s.hue);
      const px = s.x * w, py = s.y * h;
      bCtx.globalAlpha = a;
      bCtx.fillStyle = `rgb(${col})`;
      bCtx.beginPath();
      bCtx.arc(px, py, s.r, 0, Math.PI * 2);
      bCtx.fill();
      if (s.spike) {
        bCtx.globalAlpha = a * 0.5;
        bCtx.strokeStyle = `rgb(${col})`;
        bCtx.lineWidth = 0.7;
        const L = s.r * 4.6;
        bCtx.beginPath();
        bCtx.moveTo(px - L, py); bCtx.lineTo(px + L, py);
        bCtx.moveTo(px, py - L); bCtx.lineTo(px, py + L);
        bCtx.stroke();
      }
    }
    bCtx.restore();

    // 流星
    if (t > nextShoot) {
      const fromLeft = Math.random() < 0.5;
      shooting.push({
        x: (fromLeft ? Math.random() * 0.3 : 0.7 + Math.random() * 0.3) * w,
        y: Math.random() * 0.42 * h,
        vx: (fromLeft ? 1 : -1) * (5 + Math.random() * 3),
        vy: 2.3 + Math.random() * 1.6,
        life: 0,
        max: 58 + Math.random() * 34,
      });
      nextShoot = t + 2.8 + Math.random() * 3.6;
    }
    bCtx.save();
    bCtx.globalCompositeOperation = "lighter";
    for (let i = shooting.length - 1; i >= 0; i--) {
      const m = shooting[i];
      m.life++;
      m.x += m.vx;
      m.y += m.vy;
      if (m.life > m.max) { shooting.splice(i, 1); continue; }
      const fade = Math.sin((m.life / m.max) * Math.PI); // 0→1→0
      const tailX = m.x - m.vx * 7, tailY = m.y - m.vy * 7;
      const lg = bCtx.createLinearGradient(tailX, tailY, m.x, m.y);
      lg.addColorStop(0, "transparent");
      lg.addColorStop(1, `rgba(240,228,200,${0.7 * fade})`);
      bCtx.strokeStyle = lg;
      bCtx.lineWidth = 1.6;
      bCtx.beginPath();
      bCtx.moveTo(tailX, tailY); bCtx.lineTo(m.x, m.y);
      bCtx.stroke();
      bCtx.globalAlpha = 0.9 * fade;
      bCtx.fillStyle = "#fff6dc";
      bCtx.beginPath(); bCtx.arc(m.x, m.y, 1.5, 0, Math.PI * 2); bCtx.fill();
      bCtx.globalAlpha = 1;
    }
    bCtx.restore();

    // 烛光呼吸（暖光落在书上）
    bCtx.save();
    const breathe = 0.07 + Math.sin(t * 1.3) * 0.018;
    bCtx.globalAlpha = breathe;
    const candle = bCtx.createRadialGradient(w * 0.5, h * 0.46, 0, w * 0.5, h * 0.5, w * 0.5);
    candle.addColorStop(0, "#e0a64e");
    candle.addColorStop(0.5, "#6b452040");
    candle.addColorStop(1, "transparent");
    bCtx.fillStyle = candle;
    bCtx.fillRect(0, 0, w, h);
    bCtx.restore();

    // 金尘（烛火余烬）
    for (const p of particles) {
      p.x += p.vx;
      p.y += p.vy;
      if (p.y < -10) {
        p.y = h + 10;
        p.x = Math.random() * w;
      }
      if (p.x < -10) p.x = w + 10;
      if (p.x > w + 10) p.x = -10;
      const flicker = 0.6 + Math.sin(t * 1.5 + p.phase) * 0.3;
      bCtx.globalAlpha = p.alpha * flicker * 0.7;
      bCtx.fillStyle = p.r > 1.2 ? "#e8c878" : "#c8a96a";
      bCtx.beginPath();
      bCtx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      bCtx.fill();
    }
    bCtx.globalAlpha = 1;

    bgAnimId = requestAnimationFrame(animateBg);
  }

  // ── 显示 / 隐藏 ──
  function show() {
    document.body.appendChild(screen);
    // 不预填默认编队：每次都从第一步（选主舰）开始，由玩家自己选
    state.loadout.main = null;
    state.loadout.sub1 = null;
    state.loadout.sub2 = null;
    state.currentChar = CHARACTER_ORDER[0];
    preloadColor(state.color);
    renderBase();
    for (const slot of SLOT_INFO) updateFleetSlot(slot.key);
    refreshFleetTarget();
    updateLaunch();
    bgAnimId = requestAnimationFrame(animateBg);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", scheduleFit);
    // 字体加载完成后行高变化会改变内容高度,需重新测量缩放
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(scheduleFit);
    scheduleFit();
    // 等当前角色立绘解码就绪再淡入，避免直接进入时闪现占位图（最多等 300ms 兜底）
    let shown = false;
    const reveal = () => {
      if (shown) return;
      shown = true;
      applyPortrait(pageLeft, state.currentChar);
      requestAnimationFrame(() => screen.classList.add("visible"));
    };
    loadPortraitImage(state.currentChar, state.color).then((img) => {
      // 真图就绪：即便已被 300ms 兜底先行展示占位，也在此刻重绘为真图
      if (img && shown) applyPortrait(pageLeft, state.currentChar);
      reveal();
    });
    setTimeout(reveal, 300);
  }

  function hide(callback?: () => void) {
    skillDetails.close();
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", scheduleFit);
    if (state.flipTimer) {
      clearTimeout(state.flipTimer);
      state.flipTimer = null;
    }
    state.flipComplete = null;
    screen.classList.add("leaving");
    screen.classList.remove("visible");
    if (bgAnimId) {
      cancelAnimationFrame(bgAnimId);
      bgAnimId = null;
    }
    setTimeout(() => {
      screen.remove();
      screen.classList.remove("leaving");
      if (callback) callback();
    }, 640);
  }

  return { show, hide, screen };
}

// ═══════════════════════════════════════════════════
// 移动端专属选人（触摸优先）
// 抛弃「对开书 / 3D 翻页」桌面隐喻：整屏大立绘 + 左右滑动/点按切角色 +
// 数据 chip + 底部常驻「编队槽 + 单一主操作（编入/出击）」。与桌面版共享角色数据与编队语义。
// ═══════════════════════════════════════════════════
const MOBILE_STATS = [
  ["舰体", "hp"],
  ["能量", "energy"],
  ["航速", "speed"],
  ["机动", "turnRate"],
  ["射程", "range"],
  ["视野", "vision"],
  ["伤害", "damage"],
  ["射速", "fireRate"],
] as const;

function createMobileCharacterSelect(onLaunch: Launch, opts: SelectOptions = {}) {
  const state: Selection & { idx: number } = {
    idx: 0,
    loadout: { main: null, sub1: null, sub2: null },
    color: "blue",
  };

  const screen = document.createElement("div");
  const skillDetails = createSkillDetails(screen);
  screen.className = "cs-screen csm";
  screen.innerHTML = `
    <div class="csm-top">
      ${opts.onBack
        ? `<button type="button" class="csm-back" data-action="flow-back">‹ ${t(opts.backLabel || "返回上一步")}</button>`
        : `<a class="csm-back" href="/">${t("‹ 主菜单")}</a>`}
      <button type="button" class="csm-random" data-action="random">${t("随机编队")}</button>
      <div class="csm-faction" role="group" aria-label="${t("选择阵营")}">
        <button type="button" class="csm-faction-btn blue active" data-color="blue">${t("蓝队")}</button>
        <button type="button" class="csm-faction-btn red" data-color="red">${t("红队")}</button>
      </div>
    </div>
    <div class="csm-stage">
      <div class="csm-track"></div>
      <button type="button" class="csm-arrow csm-prev" aria-label="${t("上一位")}">‹</button>
      <button type="button" class="csm-arrow csm-next" aria-label="${t("下一位")}">›</button>
    </div>
    <div class="csm-info">
      <div class="csm-dots"></div>
      <div class="csm-flavor"></div>
      <div class="csm-stats"></div>
      <div class="csm-skills"></div>
    </div>
    <div class="csm-bar">
      <div class="csm-fleet"></div>
      <button type="button" class="csm-cta" disabled></button>
    </div>
  `;
  const els = {
    stage: screen.querySelector<HTMLElement>(".csm-stage")!,
    track: screen.querySelector<HTMLElement>(".csm-track")!,
    dots: screen.querySelector<HTMLElement>(".csm-dots")!,
    flavor: screen.querySelector<HTMLElement>(".csm-flavor"),
    stats: screen.querySelector<HTMLElement>(".csm-stats")!,
    skills: screen.querySelector<HTMLElement>(".csm-skills")!,
    fleet: screen.querySelector<HTMLElement>(".csm-fleet")!,
    cta: screen.querySelector<HTMLButtonElement>(".csm-cta")!,
    prev: screen.querySelector<HTMLElement>(".csm-prev")!,
    next: screen.querySelector<HTMLElement>(".csm-next")!,
    random: screen.querySelector<HTMLElement>(".csm-random"),
    factionBlue: screen.querySelector<HTMLElement>(".csm-faction-btn.blue")!,
    factionRed: screen.querySelector<HTMLElement>(".csm-faction-btn.red")!,
  };

  // 立绘轮播：每位一张幻灯（立绘 + 名牌）。首尾各放一张克隆实现无缝循环：
  // 轨道顺序 = [末位克隆, 0, 1, …, N-1, 首位克隆]，真实第 idx 张在 DOM 第 idx+1 位。
  const N = CHARACTER_ORDER.length;
  function makeSlide(charId: string, labelIdx: number) {
    const def = characterPresentation(charId)!;
    const slide = document.createElement("div");
    slide.className = "csm-slide";
    slide.innerHTML = `
      <div class="csm-portrait"></div>
      <div class="csm-caption">
        <div class="csm-idx">${pad2(labelIdx + 1)} / ${pad2(N)}</div>
        <div class="csm-name">${def.name}</div>
        <div class="csm-title">${def.title}</div>
      </div>`;
    return slide;
  }
  const cloneLast = makeSlide(CHARACTER_ORDER[N - 1], N - 1);
  els.track.appendChild(cloneLast);
  const slideEls: HTMLDivElement[] = [];
  const slidePortraits: HTMLElement[] = [];
  CHARACTER_ORDER.forEach((id, i) => {
    const slide = makeSlide(id, i);
    els.track.appendChild(slide);
    slideEls.push(slide);
    slidePortraits.push(slide.querySelector<HTMLElement>(".csm-portrait")!);
  });
  const cloneFirst = makeSlide(CHARACTER_ORDER[0], 0);
  els.track.appendChild(cloneFirst);
  const cloneFirstPortrait = cloneFirst.querySelector<HTMLElement>(".csm-portrait")!;
  const cloneLastPortrait = cloneLast.querySelector<HTMLElement>(".csm-portrait")!;

  // 索引点
  CHARACTER_ORDER.forEach((id, i) => {
    const d = document.createElement("button");
    d.type = "button";
    d.className = "csm-dot";
    d.dataset.idx = String(i);
    d.setAttribute("aria-label", characterPresentation(id)!.shortName);
    d.addEventListener("click", () => go(i));
    els.dots.appendChild(d);
  });

  // 编队槽
  const fleetSlots = {} as Record<Slot, FleetSlot>;
  for (const slot of SLOT_INFO) {
    const s = document.createElement("button");
    s.type = "button";
    s.className = "csm-slot";
    s.dataset.slot = slot.key;
    s.innerHTML = `<span class="csm-slot-icon"></span><span class="csm-slot-label">${t(slot.short)}</span>`;
    s.addEventListener("click", () => {
      if (state.loadout[slot.key]) {
        state.loadout[slot.key] = null; // 点已填舰位 = 移出，便于重选
        renderAll();
      }
    });
    els.fleet.appendChild(s);
    fleetSlots[slot.key] = { el: s, icon: s.querySelector<HTMLElement>(".csm-slot-icon")! };
  }

  const curId = () => CHARACTER_ORDER[state.idx];
  const assignedSlot = (charId: string) => SLOT_INFO.find((s) => state.loadout[s.key] === charId)?.key || null;
  const nextStep = () => {
    const i = SLOT_INFO.findIndex((s) => !state.loadout[s.key]);
    return i === -1 ? SLOT_INFO.length : i;
  };
  const isReady = () => Boolean(state.loadout.main && state.loadout.sub1 && state.loadout.sub2);
  const slideW = () => els.stage.clientWidth || window.innerWidth;

  // 轨道定位：移到 DOM 第 pos 位（含首尾克隆），pos = idx + 1
  function trackTo(pos: number, animate: boolean) {
    els.track.classList.remove("csm-dragging");
    if (!animate) {
      els.track.style.transition = "none";
      els.track.style.transform = `translateX(${-pos * slideW()}px)`;
      void els.track.offsetWidth; // 强制回流，使后续变化才有过渡
      els.track.style.transition = "";
    } else {
      els.track.style.transform = `translateX(${-pos * slideW()}px)`;
    }
  }
  function snapToIdx(animate = true) { trackTo(state.idx + 1, animate); }

  // 循环切换：越过末位→滑到尾部「首位克隆」，越过首位→滑到头部「末位克隆」；
  // 动画结束后瞬移到对应真实幻灯（克隆与真实外观一致，看不出跳变）。
  let wrapResetPos: number | null = null;
  function go(i: number) {
    if (i >= N) {
      state.idx = 0; renderInfo();
      wrapResetPos = 1; trackTo(N + 1, true);
    } else if (i < 0) {
      state.idx = N - 1; renderInfo();
      wrapResetPos = N; trackTo(0, true);
    } else {
      state.idx = i; renderInfo();
      wrapResetPos = null; // 普通移动：清掉可能挂起的循环归位，避免动画被打断时错位
      snapToIdx(true);
    }
  }
  els.track.addEventListener("transitionend", (e) => {
    if (e.propertyName === "transform" && wrapResetPos != null) {
      trackTo(wrapResetPos, false);
      wrapResetPos = null;
    }
  });

  function ctaAction() {
    if (isReady()) {
      launch();
      return;
    }
    const id = curId();
    const slot = assignedSlot(id);
    if (slot) {
      state.loadout[slot] = null; // 当前舰已编入 → 移出
      renderAll();
      return;
    }
    const step = nextStep();
    if (step < SLOT_INFO.length) {
      state.loadout[SLOT_INFO[step].key] = id;
      // 编入后自动跳到下一个未编入的角色，连选更顺
      const taken = new Set(SLOT_INFO.map((s) => state.loadout[s.key]).filter(Boolean));
      if (!isReady()) {
        for (let k = 1; k <= CHARACTER_ORDER.length; k++) {
          const ni = (state.idx + k) % CHARACTER_ORDER.length;
          if (!taken.has(CHARACTER_ORDER[ni])) { state.idx = ni; break; }
        }
      }
      renderAll();
      snapToIdx(true); // 滑到自动跳转后的新角色
    }
  }

  // 随机编队：抽 3 名不重复填满，滑到主舰；可反复点重抽
  function randomFill() {
    const pool = CHARACTER_ORDER.slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    state.loadout.main = pool[0];
    state.loadout.sub1 = pool[1];
    state.loadout.sub2 = pool[2];
    state.idx = CHARACTER_ORDER.indexOf(pool[0]);
    renderAll();
    snapToIdx(false);
  }

  function launch() {
    if (!isReady()) return;
    hide(() => onLaunch((cloneLoadout as (loadout: Draft) => Loadout)(state.loadout), state.color));
  }

  function setColor(color: Faction) {
    if (color === state.color || !TEAM_COLORS.includes(color)) return;
    state.color = color;
    els.factionBlue.classList.toggle("active", color === "blue");
    els.factionRed.classList.toggle("active", color === "red");
    screen.classList.toggle("faction-red", color === "red");
    applyAllSlides();
    preload(color);
    renderAll();
  }

  function preload(color: Faction) {
    for (let i = 0; i < CHARACTER_ORDER.length; i++) {
      const id = CHARACTER_ORDER[i];
      loadPortraitImage(id, color).then(() => {
        if (state.color !== color) return;
        applySlide(i);
        if (assignedSlot(id)) renderSlot(assignedSlot(id)!);
      });
    }
  }

  function portraitUrl(charId: string) {
    if (HAS_PORTRAIT.has(charId) && getLoadedPortraitImage(charId, state.color)) {
      return `url(${getPortraitAssetUrl(charId, state.color)})`;
    }
    return `url(${getPortrait(charId, 520, 760, state.color).toDataURL()})`;
  }
  function applySlide(i: number) {
    const url = portraitUrl(CHARACTER_ORDER[i]);
    slidePortraits[i].style.backgroundImage = url;
    if (i === 0) cloneFirstPortrait.style.backgroundImage = url; // 首位克隆同步
    if (i === N - 1) cloneLastPortrait.style.backgroundImage = url; // 末位克隆同步
  }
  function applyAllSlides() {
    for (let i = 0; i < CHARACTER_ORDER.length; i++) applySlide(i);
  }

  function renderSlot(key: Slot) {
    const charId = state.loadout[key];
    const s = fleetSlots[key];
    s.el.classList.toggle("filled", Boolean(charId));
    if (charId) {
      s.icon.style.backgroundSize = "cover";
      s.icon.style.backgroundPosition = "center 16%";
      if (HAS_PORTRAIT.has(charId) && getLoadedPortraitImage(charId, state.color)) {
        s.icon.style.backgroundImage = `url(${getPortraitAssetUrl(charId, state.color)})`;
      } else {
        s.icon.style.backgroundImage = `url(${getPortrait(charId, 120, 120, state.color).toDataURL()})`;
      }
    } else {
      // 未选：用 SOS团 徽记占位
      s.icon.style.backgroundImage = `url(${import.meta.env.BASE_URL}assets/brand/sos-gold.png)`;
      s.icon.style.backgroundSize = "72%";
      s.icon.style.backgroundPosition = "center";
    }
  }

  function renderCta() {
    const id = curId();
    if (isReady()) {
      els.cta.textContent = t(opts.launchLabel || "出 击");
      els.cta.className = "csm-cta ready";
      els.cta.disabled = false;
      return;
    }
    if (assignedSlot(id)) {
      els.cta.textContent = t("移出编队");
      els.cta.className = "csm-cta remove";
      els.cta.disabled = false;
      return;
    }
    els.cta.textContent = t("编入 · {slot}", { slot: t(SLOT_INFO[nextStep()].label) });
    els.cta.className = "csm-cta select";
    els.cta.disabled = false;
  }

  function renderInfo() {
    const def = characterPresentation(curId())!;
    if (els.flavor) els.flavor.textContent = def.flavor;
    els.stats.innerHTML = MOBILE_STATS.map(([label, key]) => {
      let v: string | number = def.stats[key];
      if (key === "turnRate" || key === "fireRate") v = Number(v).toFixed(2);
      return `<div class="csm-chip"><span>${t(label)}</span><strong>${v}</strong></div>`;
    }).join("");
    els.skills.innerHTML = skillPreviewHTML(curId(), "flagship", true) + skillPreviewHTML(curId(), "sub", true);
    for (const d of els.dots.children) d.classList.toggle("active", Number((d as HTMLButtonElement).dataset.idx) === state.idx);
    renderCta();
  }

  function renderAll() {
    const step = nextStep();
    for (const s of SLOT_INFO) {
      renderSlot(s.key);
      fleetSlots[s.key].el.classList.toggle("targeting", SLOT_INFO.indexOf(s) === step && !isReady());
    }
    slideEls.forEach((sl, i) => sl.classList.toggle("is-assigned", Boolean(assignedSlot(CHARACTER_ORDER[i]))));
    renderInfo();
  }

  // ── 交互 ──
  els.prev.addEventListener("click", () => go(state.idx - 1));
  els.next.addEventListener("click", () => go(state.idx + 1));
  els.cta.addEventListener("click", ctaAction);
  els.random?.addEventListener("click", randomFill);
  els.factionBlue.addEventListener("click", () => setColor("blue"));
  els.factionRed.addEventListener("click", () => setColor("red"));
  screen.querySelector('[data-action="flow-back"]')?.addEventListener("click", () => {
    hide(() => opts.onBack!());
  });

  // 立绘区：手指拖动跟手平滑滑动；松手按位移决定切换或回弹
  let dragX0: number | null = null, dragY0: number | null = null, dragging = false, dragBase = 0;
  els.stage.addEventListener("touchstart", (e) => {
    const t = e.changedTouches[0];
    dragX0 = t.clientX; dragY0 = t.clientY; dragging = false;
    dragBase = -(state.idx + 1) * slideW(); // 真实槽位偏移（首位克隆占 DOM 0）
  }, { passive: true });
  els.stage.addEventListener("touchmove", (e) => {
    if (dragX0 == null) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - dragX0, dy = t.clientY - dragY0!;
    if (!dragging) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        dragging = true;
        els.track.classList.add("csm-dragging");
      } else if (Math.abs(dy) > 12) {
        dragX0 = null; // 纵向意图，交给页面
        return;
      } else {
        return;
      }
    }
    const W = slideW();
    let x = dragBase + dx;
    // 允许拖进首尾克隆（DOM 0 / N+1）以便循环；再往外才阻尼回弹
    if (x > 0) x *= 0.35;
    else if (x < -(N + 1) * W) x = -(N + 1) * W + (x + (N + 1) * W) * 0.35;
    els.track.style.transform = `translateX(${x}px)`;
  }, { passive: true });
  els.stage.addEventListener("touchend", (e) => {
    if (dragX0 == null) { dragging = false; return; }
    const dx = e.changedTouches[0].clientX - dragX0;
    if (dragging) {
      if (Math.abs(dx) > slideW() * 0.16) go(state.idx + (dx < 0 ? 1 : -1));
      else snapToIdx(true);
    }
    dragX0 = dragY0 = null; dragging = false;
  }, { passive: true });

  function onResize() { snapToIdx(false); }

  function onKey(e: KeyboardEvent) {
    if (!screen.isConnected || skillDetails.isOpen()) return;
    if ((e.target as Element).closest?.(".cs-skill-trigger") && ["Enter", " "].includes(e.key)) return;
    if (e.key === "ArrowLeft") { e.preventDefault(); go(state.idx - 1); }
    else if (e.key === "ArrowRight") { e.preventDefault(); go(state.idx + 1); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); ctaAction(); }
    else if (e.key === "Escape" && opts.onBack) { e.preventDefault(); hide(() => opts.onBack!()); }
  }

  function show() {
    document.body.appendChild(screen);
    state.loadout = { main: null, sub1: null, sub2: null };
    state.idx = 0;
    screen.classList.toggle("faction-red", state.color === "red");
    els.factionBlue.classList.toggle("active", state.color === "blue");
    els.factionRed.classList.toggle("active", state.color === "red");
    applyAllSlides();
    preload(state.color);
    renderAll();
    snapToIdx(false);
    window.addEventListener("resize", onResize);
    document.addEventListener("keydown", onKey);
    // 等当前角色立绘解码就绪再淡入，避免直接进入时闪现占位图（最多等 300ms 兜底）
    let shown = false;
    const reveal = () => {
      if (shown) return;
      shown = true;
      applyAllSlides();
      requestAnimationFrame(() => {
        screen.classList.add("visible");
        snapToIdx(false);
      });
    };
    loadPortraitImage(CHARACTER_ORDER[state.idx], state.color).then((img) => {
      // 真图就绪：即便已被 300ms 兜底先行展示占位，也在此刻重绘为真图
      if (img && shown) applyAllSlides();
      reveal();
    });
    setTimeout(reveal, 300);
  }

  function hide(callback?: () => void) {
    skillDetails.close();
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", onResize);
    screen.classList.add("leaving");
    screen.classList.remove("visible");
    setTimeout(() => {
      screen.remove();
      screen.classList.remove("leaving");
      if (callback) callback();
    }, 480);
  }

  return { show, hide, screen };
}

// 对外入口：按视口在「桌面对开书」与「移动专属布局」之间选择（show 时判定，跨档自动重建）
export function createCharacterSelect(onLaunch: Launch, opts: SelectOptions = {}) {
  let impl: ReturnType<typeof createDesktopCharacterSelect> | null = null;
  let builtMobile: boolean | null = null;
  function ensure() {
    const m = isMobile();
    if (impl && builtMobile === m) return impl;
    impl = m ? createMobileCharacterSelect(onLaunch, opts) : createDesktopCharacterSelect(onLaunch, opts);
    builtMobile = m;
    return impl;
  }
  return {
    show() { ensure().show(); },
    hide(cb?: () => void) { if (impl) impl.hide(cb); else if (cb) cb(); },
    get screen() { return impl ? impl.screen : null; },
  };
}

// ═══════════════════════════════════════════════════
// In-game Portrait Drawing Utility
// ═══════════════════════════════════════════════════
export function drawInGamePortrait(ctx: Pick<CanvasRenderingContext2D, "save" | "restore" | "globalAlpha" | "drawImage">, charId: string | null | undefined, canvasWidth: number, canvasHeight: number, alpha = 0.18, color: Faction = "blue", side: "left" | "right" = "right") {
  if (!charId || !CHARACTER_THEMES[charId]) return;

  // 只画原始立绘（带真实透明通道），不再合成底图、也不画边缘羽化矩形，
  // 保证透明区完全透明、不会给背景蒙上一层。
  const img = getLoadedPortraitImage(charId, color);
  if (!img) {
    loadPortraitImage(charId, color); // 触发异步加载，加载完成后续帧自然画出
    return;
  }

  const drawH = canvasHeight * 0.55;
  const drawW = drawH * (img.width / img.height);
  const x = side === "left" ? 10 : canvasWidth - drawW - 10;
  const y = canvasHeight - drawH + 20;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(img, x, y, drawW, drawH);
  ctx.restore();
}
