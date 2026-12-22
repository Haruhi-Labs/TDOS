// 统一战斗视图模板:单人(solo.js)与在线(online.js)共用同一套 DOM 结构与 id。
// 战场界面改结构/加按钮只改这里,两种模式天然一致;id 一律无模式前缀。
// 模式差异经插槽注入:
//   shellClass         额外壳类(在线传 "online-shell")
//   hidden             初始隐藏(在线在大厅/战斗两视图间切换)
//   panelActionsHTML   面板顶部「← 主菜单」之后的额外按钮(单人:换阵容)
//   resultMetaClass    结算元信息行的附加类(在线:" result-match-meta")
//   overlayActionsHTML 结算卡操作区(单人:再来一局+返回主菜单;在线:返回大厅)
import { DEFAULT_THROTTLE_GEAR, THROTTLE_GEAR_VALUES } from "../../shared/game/rules/throttle.js";
import { DEFAULT_WORLD_SIZE } from "../../shared/game/foundation/constants.js";
import { t } from "../i18n.js";
import "./command-panel.css";

import type { ShipKey } from "../../shared/protocol/match-actions.js";

interface TemplateOptions {
  readonly shellClass?: string;
  readonly hidden?: boolean;
  readonly panelActionsHTML?: string;
  readonly resultMetaClass?: string;
  readonly overlayActionsHTML?: string;
}

export interface FleetRow {
  readonly key: ShipKey;
  readonly row: HTMLButtonElement;
  readonly name: HTMLElement;
  readonly state: HTMLElement;
  readonly hullFill: HTMLElement;
  readonly hullPct: HTMLElement;
  readonly enFill: HTMLElement;
  readonly enPct: HTMLElement;
}

export interface SkillButtons {
  readonly flagshipBtn: HTMLButtonElement;
  readonly subSkillBtn: HTMLButtonElement;
  readonly scoutBtn: HTMLButtonElement;
  readonly autoScoutBtn: HTMLButtonElement;
}

type ShipButton = HTMLButtonElement & { readonly dataset: DOMStringMap & { readonly ship: ShipKey } };

export interface MobileMirror extends SkillButtons {
  readonly mobileBattleHud?: HTMLElement | null;
  readonly mobileBattleSummary: HTMLElement;
  readonly mobileBattleHint: HTMLElement;
  readonly mobileShipButtons: Iterable<ShipButton>;
  readonly splitOneBtn: Pick<HTMLButtonElement, "disabled">;
  readonly splitTwoBtn: Pick<HTMLButtonElement, "disabled">;
  readonly mobileSplitOneBtn: HTMLButtonElement;
  readonly mobileSplitTwoBtn: HTMLButtonElement;
  readonly mobileFlagshipBtn: HTMLButtonElement;
  readonly mobileSubSkillBtn: HTMLButtonElement;
  readonly mobileScoutBtn: HTMLButtonElement;
  readonly mobileAutoScoutBtn: HTMLButtonElement;
}

const LOGICAL = DEFAULT_WORLD_SIZE;

function fleetRowHTML(slotKey: ShipKey, label: string): string {
  return `
            <div class="fleet-card"><button type="button" class="fleet-row" data-ship="${slotKey}">
              <span class="command-portrait"><img alt="" draggable="false"></span>
              <span class="command-fleet-content"><span class="fleet-row-head"><span class="fleet-name">${label}</span><span class="fleet-state"></span></span>
              <span class="fleet-gauges">
                <span class="fleet-gauge"><span class="fleet-glabel">${t("舰体")}</span><span class="fleet-bar"><i class="fleet-fill fleet-fill-hull"></i></span><span class="fleet-pct fleet-pct-hull">100%</span></span>
                <span class="fleet-gauge"><span class="fleet-glabel">${t("能量")}</span><span class="fleet-bar"><i class="fleet-fill fleet-fill-energy"></i></span><span class="fleet-pct fleet-pct-energy">100%</span></span>
              </span></span><kbd aria-hidden="true">${{ main: 1, sub1: 2, sub2: 3 }[slotKey]}</kbd>
            </button><div class="status-effects"></div></div>`;
}

function throttleGearButtonsHTML(buttonClass = "") {
  return THROTTLE_GEAR_VALUES.map((_, gear) => {
    const label = gear === 0 ? t("P档") : t("前进{gear}", { gear });
    const energyHint = [
      t("快速回能"),
      t("高效回能"),
      t("稳定回能"),
      t("巡航·小幅回能"),
      t("超速·持续耗能"),
    ][gear];
    const shortcut = gear === 0 ? "P" : `Shift+${gear}`;
    const text = gear === 0 ? "P" : String(gear);
    const active = gear === DEFAULT_THROTTLE_GEAR ? " active" : "";
    return `<button type="button" class="throttle-gear-btn${buttonClass ? ` ${buttonClass}` : ""}${active}" data-gear="${gear}" aria-label="${label} · ${energyHint}" aria-pressed="${gear === DEFAULT_THROTTLE_GEAR ? "true" : "false"}" title="${label} · ${energyHint} · ${shortcut}">${text}</button>`;
  }).join("");
}

function commandButtonHTML(id: keyof SkillButtons | "mobileAutoScoutBtn" | "mobileFlagshipBtn" | "mobileSubSkillBtn", label: string, key: string, extraClass = ""): string {
  const kind = id.toLowerCase().includes("flagship") ? t("主舰") : id.toLowerCase().includes("subskill") ? t("副舰") : "";
  return `<button id="${id}" type="button" class="command-action ${extraClass}">
    <span class="cooldown-button-label command-sr-only">${label}</span>
    <span class="command-action-heading" aria-hidden="true">${kind ? `<span class="command-action-kind">${kind}</span>` : ""}<span class="command-action-title">${label}</span><kbd>${key}</kbd></span>
    <span class="command-action-detail" aria-hidden="true"><span class="command-action-state">—</span><span class="command-action-cost"></span></span>
  </button>`;
}

export function battleViewTemplate({
  shellClass = "",
  hidden = false,
  panelActionsHTML = "",
  resultMetaClass = "",
  overlayActionsHTML = "",
}: TemplateOptions = {}): string {
  const shell = ["app-shell", shellClass, "battle-shell"].filter(Boolean).join(" ");
  return `
    <div id="battleView" class="${shell}"${hidden ? " hidden" : ""}>
      <aside class="panel compact-panel battle-panel">
        <div class="panel-actions">
          <a class="btn-link btn-link-home" href="/">${t("← 主菜单")}</a>
          ${panelActionsHTML}
        </div>
        <section class="controls slim-controls fleet-section">
          <div class="command-section-head"><h2>${t("舰队")}</h2><span>${t("点击选舰")}</span></div>
          <div id="fleetRoster" class="fleet-roster">
${fleetRowHTML("main", t("主舰"))}
${fleetRowHTML("sub1", t("副一"))}
${fleetRowHTML("sub2", t("副二"))}
          </div>
          <div class="command-formation"><strong id="splitValue">${t("编队")}</strong><div class="btn-row">
            <button id="splitOneBtn">${t("一级分离")}</button>
            <button id="splitTwoBtn">${t("二级分离")}</button>
          </div></div>
        </section>
        <section id="allyFleetSection" class="controls slim-controls ally-fleet-section" hidden>
          <div class="command-section-head"><h2>${t("队友舰况")}</h2><span>${t("只读查看")}</span></div>
          <div id="allyFleetRoster" class="ally-fleet-roster" role="list"></div>
          <div id="allyInspectDetail" class="ally-inspect-detail" hidden></div>
        </section>
        <div class="command-legacy" hidden aria-hidden="true">
          <strong id="hullValue">100%</strong><strong id="energyValue">100%</strong>
          <div id="shipQuickSwitch" class="ship-switch">
            <button type="button" class="ship-switch-btn" data-ship="main">${t("主舰")}</button>
            <button type="button" class="ship-switch-btn" data-ship="sub1">${t("副舰1")}</button>
            <button type="button" class="ship-switch-btn" data-ship="sub2">${t("副舰2")}</button>
          </div>
        </div>
        <div id="battleControls">
          <section class="controls slim-controls command-navigation">
            <div class="command-section-head"><h2>${t("航行")}</h2><strong id="commandSelectedShip">${t("主舰")}</strong></div>
            <div class="throttle-wrap">
              <div class="slider-head"><span>${t("速度档位")}</span><strong id="powerValue">${t("前进{gear}", { gear: DEFAULT_THROTTLE_GEAR })}</strong></div>
              <div id="powerGearControl" class="throttle-gear-row" role="group" aria-label="${t("速度档位")}">${throttleGearButtonsHTML()}</div>
              <div class="command-route-hint"><small class="throttle-energy-hint">${t("巡航·小幅回能")}</small><span>${t("右键下航线")}</span></div>
            </div>
          </section>
          <section class="controls slim-controls command-skills">
            <div class="command-section-head"><h2>${t("技能")}</h2><strong id="zoneValue">${t("战区{zone}", { zone: 5 })}</strong></div>
            <div class="btn-grid">
              ${commandButtonHTML("flagshipBtn", t("旗舰技能"), "C")}
              ${commandButtonHTML("subSkillBtn", t("分舰技能"), "V")}
              ${commandButtonHTML("scoutBtn", t("侦察"), "X")}
              ${commandButtonHTML("autoScoutBtn", t("自动侦察"), "Z")}
            </div>
            <p class="command-context-hint" id="commandContextHint"></p>
            <details class="bunny-details" hidden><summary>${t("兔女郎舰况")}</summary><p class="bunny-readout"></p></details>
          </section>
        </div>
        <footer class="command-footer">
          <details class="command-help"><summary>${t("操作帮助")}</summary>
            <dl><dt>${t("航线")}</dt><dd>${t("右键下航线，左键拖动端点或曲线手柄调整")}</dd>
              <dt>${t("切舰")}</dt><dd>1 / 2 / 3</dd>
              <dt>${t("档位")}</dt><dd>P · Shift+1–4 · Q / E</dd>
              <dt>${t("战区")}</dt><dd>${t("WASD 选战区，Enter 前往中心")}</dd>
              <dt>${t("视野")}</dt><dd>+ / − · 0</dd></dl>
          </details>
          <div class="zoom-control-row"><button id="zoomOutBtn" type="button" aria-label="${t("缩小")}" title="${t("缩小")}">−</button><strong id="zoomValue">100%</strong><button id="zoomInBtn" type="button" aria-label="${t("放大")}" title="${t("放大")}">+</button></div>
        </footer>
      </aside>

      <main class="game-wrap">
        <canvas id="gameCanvas" width="${LOGICAL}" height="${LOGICAL}"></canvas>
        <section id="mobileBattleHud" class="mobile-battle-hud">
          <div class="mobile-battle-head">
            <a class="mobile-menu-btn" href="/">${t("← 菜单")}</a>
            <div id="mobileBattleSummary" class="mobile-battle-summary">${t("主舰")} · ${t("区")}5 · ${t("前进{gear}", { gear: DEFAULT_THROTTLE_GEAR })}</div>
            <button id="mobileCenterBtn" type="button" class="mobile-chip-btn">${t("跟随")}</button>
          </div>
          <div id="mobileShipSwitch" class="mobile-ship-switch">
            <button type="button" class="mobile-ship-btn" data-ship="main"><span class="mobile-ship-name">${t("主舰")}</span><span class="mobile-ship-health">—</span></button>
            <button type="button" class="mobile-ship-btn" data-ship="sub1"><span class="mobile-ship-name">${t("副一")}</span><span class="mobile-ship-health">—</span></button>
            <button type="button" class="mobile-ship-btn" data-ship="sub2"><span class="mobile-ship-name">${t("副二")}</span><span class="mobile-ship-health">—</span></button>
          </div>
          <div class="mobile-action-grid">
            <button id="mobileSplitOneBtn" type="button">${t("分离1")}</button>
            <button id="mobileSplitTwoBtn" type="button">${t("分离2")}</button>
            ${commandButtonHTML("mobileAutoScoutBtn", t("自动侦察"), "Z")}
            ${commandButtonHTML("mobileFlagshipBtn", t("旗舰技"), "C")}
            <button id="mobileScoutBtn" type="button" class="mobile-scout-control" aria-pressed="false" aria-label="${t("侦察：点击释放到中央战区，拖向八个方向选择外围战区")}"><span class="mobile-scout-label cooldown-button-label">${t("侦察")}</span></button>
            ${commandButtonHTML("mobileSubSkillBtn", t("分舰技"), "V")}
            <button id="mobileZoomOutBtn" type="button" class="mobile-zoom-btn">${t("缩小")}</button>
            <button id="mobileZoomInBtn" type="button" class="mobile-zoom-btn">${t("放大")}</button>
          </div>
          <div class="mobile-throttle-wrap">
            <span class="mobile-throttle-label">${t("档位")}</span>
            ${throttleGearButtonsHTML("mobile-throttle-btn")}
          </div>
          <div id="mobileBattleHint" class="mobile-battle-hint" aria-live="polite">${t("点舰船切换 · 点战场下航线 · 拖侦察选择战区")}</div>
          <details class="bunny-details" hidden><summary>${t("兔女郎舰况")}</summary><p class="bunny-readout"></p></details>
        </section>
        <div id="overlay" class="overlay hidden" role="dialog" aria-modal="true">
          <div id="resultCard" class="result-card">
            <div class="result-glow" aria-hidden="true"></div>
            <div class="result-head">
              <span id="resultEyebrow" class="result-eyebrow"></span>
              <h2 id="overlayTitle" class="result-title"></h2>
              <p id="resultSub" class="result-sub"></p>
              <div id="resultDiff" class="result-diff${resultMetaClass}"></div>
            </div>
            <div id="resultVersus" class="result-versus"></div>
            <div class="overlay-actions">
              ${overlayActionsHTML}
            </div>
          </div>
        </div>
      </main>
    </div>
  `;
}
