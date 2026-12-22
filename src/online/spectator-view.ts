import { clamp } from "../../shared/game/foundation/math.js";
import { createBattleView, teamBySeatStrict } from "../battle/battle-view.js";
import { battleSkillMeta as skillMetaForCharacter, bunnyBlockLabel, bunnyFormLabel, renderBunnyReadout } from "../battle/bunny-haruhi-view.js";
import { characterName, sideLabel, skillText, slotLabel, splitLabel, t, translateServerText } from "../i18n.js";
import { getPortraitAssetUrl } from "../character-select/portraits.js";
import { renderStatusEffects } from "../battle/status-effects.js";
import "./spectator.css";
import type { BattleShip, BattleState, BattleTeam } from "../../shared/protocol/battle-state.types.js";
import type { ShipKey } from "../../shared/protocol/match-actions.js";
import type { OnlineRoom, RoomPlayer } from "./room-readiness.js";
import type { Faction } from "../profile.js";

type SpectatorState = BattleState & { readonly selectedShips?: Readonly<Record<string, ShipKey>> };
type Team = BattleTeam | null;
type Column = "left" | "right";
type Entry = { seat: string; sideId: string; color: string; portraitColor: string; team: Team };
type PreparingRoster = {
  schema: "multi-fleet-v1";
  seatOrder: string[];
  teams: Record<string, Pick<RoomPlayer, "seat" | "name" | "loadout"> & { sideId: string; ships: null }>;
};
type RosterView = (options: Parameters<typeof createBattleView>[0] | {
  state: PreparingRoster;
  spectating: true;
}) => ReturnType<typeof createBattleView>;
type PanelRefs = ReturnType<typeof collectPanelRefs>;
type SpectatorUpdate = {
  active: boolean;
  room?: OnlineRoom | null;
  state?: SpectatorState | null;
  zoom?: number;
  targetZoom?: number;
};
type PanelState = Pick<SpectatorUpdate, "room" | "state"> & { preparing: boolean; multi: boolean };

const SLOTS: ShipKey[] = ["main", "sub1", "sub2"];
let nextTooltipId = 0;

function gaugeHTML(kind: string, label: string) {
  return `<div class="spectator-gauge" data-gauge="${kind}"><span>${label}</span><span class="spectator-track"><i></i></span><strong>—</strong></div>`;
}

function teamHTML(seat: string, { multi = false, sideId = "" } = {}) {
  const safeSeat = String(seat);
  const safeSide = String(sideId || "");
  return `<aside class="spectator-team" data-seat="${safeSeat}"${safeSide ? ` data-side="${safeSide}"` : ""} aria-labelledby="spectator-player-${safeSeat}" hidden>
    <header class="spectator-team-head"><span class="spectator-seat">${safeSeat}</span>${multi ? `<span class="spectator-side-badge" hidden></span>` : ""}<h2 id="spectator-player-${safeSeat}"></h2><span class="spectator-bot" hidden>AI</span></header>
    <div class="spectator-team-summary"><span class="spectator-survivors">—</span><span class="spectator-formation">—</span></div>
    <div class="spectator-ships">${SLOTS.map((slot) => `<article class="spectator-ship" data-slot="${slot}">
      <div class="spectator-ship-head"><span class="spectator-portrait"><img alt="" draggable="false"></span>
        <div class="spectator-identity"><span class="spectator-role">${slotLabel(slot, "short")}</span><h3>—</h3><span class="spectator-ship-state">—</span></div></div>
      <div class="spectator-gauges">${gaugeHTML("hull", t("舰体"))}${gaugeHTML("energy", t("能量"))}</div>
      <div class="status-effects"></div>
      <details class="bunny-details" name="bunny-spectator-readout" hidden><summary></summary><div class="bunny-readout-panel"><button type="button" class="bunny-readout-close">${t("关闭舰况")}</button><p class="bunny-readout"></p></div></details>
      <div class="spectator-skill"><button type="button" class="spectator-skill-name" disabled>—</button><span class="spectator-skill-readout"><span class="spectator-mobile-state" hidden></span><strong class="spectator-skill-state">—</strong><span class="spectator-cooldown" hidden></span></span><span class="spectator-skill-track"><i></i></span></div>
    </article>`).join("")}</div>
    <div class="spectator-extras" hidden></div>
  </aside>`;
}

function shipState(ship: BattleShip<ShipKey> | undefined, team: Team, slot: ShipKey) {
  if (!ship) return "—";
  if (!ship.alive) return t("已击沉");
  if (ship.bunnyStageExposure?.controlLocked) return t("舞台禁控");
  if (ship.bunnyHaruhi) return slot === "main" ? t("舞台·被动") : bunnyFormLabel(ship.bunnyHaruhi.form);
  if (ship.stunRemaining > 0) return t("眩晕");
  if (ship.silenced) return t("沉默");
  if (ship.koizumiOrb?.active) return ship.koizumiOrb.phase === "returning" ? t("自动归航") : t("光球形态");
  if (slot === "main" && team!.future1096Form) return t(`${team!.future1096Form}形态`);
  const inFormation = ship.attached || (slot === "main" && SLOTS.some((key) => team!.ships?.[key]?.alive && team!.ships[key].attached));
  return inFormation ? t("编队") : t("独立编队");
}

// 冷却与可释放状态分开判断，避免把未分离、低能量或沉默中的技能显示为就绪。
export function spectatorSkillState(team: Team, ship: BattleShip<ShipKey> | undefined, slot: ShipKey, characterId?: string) {
  const meta = characterId ? skillMetaForCharacter(characterId, slot === "main" ? "flagship" : "sub") : null;
  const remaining = Math.max(0, Number(team?.cooldowns?.[slot === "main" ? "flagship" : slot]) || 0);
  const progress = !ship?.alive ? 0 : meta?.cooldown ? clamp(1 - remaining / meta.cooldown, 0, 1) : 1;
  let status = "—";
  let tone = "waiting";
  if (ship?.bunnyHaruhi) return {
    status: !ship.alive ? t("已击沉") : team!.skillsDisabled ? t("已封印") : slot === "main" ? t("舞台·被动") : bunnyBlockLabel(ship, team),
    tone: slot === "main" ? "passive" : ship.bunnyHaruhi.canTransform ? "ready" : "waiting", remaining, progress,
  };
  if (ship) {
    if (!ship.alive) status = t("已击沉");
    else if (team!.skillsDisabled) status = t("已封印");
    else if (meta?.type === "passive") {
      const barrier = characterId === "koizumi" ? team!.koizumiBarrier : null;
      status = barrier?.active
        ? t("护盾 {count}/{max}", { count: barrier.remainingHits, max: barrier.maxHits })
        : barrier && !barrier.active
          ? t("修复{seconds}秒", { seconds: barrier.disabledRemaining.toFixed(1) }) : t("被动");
      tone = "passive";
    } else if (ship.silenced) status = t("沉默");
    else if (ship.stunRemaining > 0) status = t("眩晕");
    else if (remaining > 0) { status = `${remaining.toFixed(1)}s`; tone = "cooldown"; }
    else if (ship.koizumiOrb?.active) status = t("光球形态");
    else if (slot !== "main" && ship.attached) status = t("待分离");
    else if (!ship.canControl) status = "—";
    else if ((ship.fleetEnergy ?? ship.energy ?? 0) < (meta?.cost || 0)) status = t("能量不足");
    else if (meta) { status = t("就绪"); tone = "ready"; }
  }
  return { status, tone, remaining, progress };
}

function updateGauge(element: HTMLElement, value: number, max: number | undefined, available: boolean) {
  const safeMax = Math.max(1, Number(max) || 1);
  const safeValue = Math.max(0, Number(value) || 0);
  const ratio = available ? clamp(safeValue / safeMax, 0, 1) : 0;
  element.querySelector<HTMLElement>("i")!.style.width = `${ratio * 100}%`;
  element.querySelector<HTMLElement>("strong")!.textContent = available ? `${Math.round(ratio * 100)}%` : "—";
  element.title = available ? `${Math.round(safeValue)} / ${Math.round(safeMax)}` : "";
}

function resolveSpectatorRoster(room?: OnlineRoom | null, state?: SpectatorState | null): { isLegacy: boolean; entries: Entry[] } {
  const battleView = state?.teams ? createBattleView({ state, spectating: true }) : null;
  if (battleView && battleView.seatOrder.length > 0) {
    const legacyCompatible = battleView.isLegacy || (
      state?.schema !== "multi-fleet-v1"
      && battleView.seatOrder.every((seat) => seat === "A" || seat === "B")
    );
    const entries = battleView.teams.map((entry) => ({
      seat: entry.seat,
      sideId: entry.sideId || "",
      color: entry.color,
      portraitColor: entry.portraitColor,
      team: entry.team,
    }));
    return {
      isLegacy: legacyCompatible,
      entries,
    };
  }

  const players: readonly RoomPlayer[] = Array.isArray(room?.players) ? room.players.filter((row) => typeof row?.seat === "string" && row.seat.length > 0) : [];
  if (players.length > 0) {
    const seats = players.map((row) => row.seat);
    const isDuelFormat = !room?.formatId || room.formatId === "duel";
    const isLegacy = isDuelFormat && seats.every((seat) => seat === "A" || seat === "B");
    if (!isLegacy) {
      const syntheticTeams = Object.fromEntries(players.map((row) => [row.seat, {
        seat: row.seat,
        sideId: row.sideId || `side_${row.seat}`,
        name: row.name || row.seat,
        loadout: row.loadout || null,
        ships: null,
      }]));
      const syntheticView = (createBattleView as RosterView)({
        state: { schema: "multi-fleet-v1", seatOrder: seats, teams: syntheticTeams },
        spectating: true,
      });
      return {
        isLegacy: false,
        entries: syntheticView.teams.map((entry) => ({
          seat: entry.seat,
          sideId: entry.sideId || "",
          color: entry.color,
          portraitColor: entry.portraitColor,
          team: null,
        })),
      };
    }
  }

  return {
    isLegacy: true,
    entries: [
      { seat: "A", sideId: "side1", color: "#8baeea", portraitColor: "blue", team: teamBySeatStrict(state, "A") },
      { seat: "B", sideId: "side2", color: "#eea19b", portraitColor: "red", team: teamBySeatStrict(state, "B") },
    ],
  };
}

function partitionMultiFleetEntries(entries: Entry[]) {
  const sideOrder: string[] = [];
  for (const entry of entries) {
    if (entry.sideId && !sideOrder.includes(entry.sideId)) {
      sideOrder.push(entry.sideId);
    }
  }
  if (sideOrder.length === 2) {
    const left = entries.filter((entry) => entry.sideId === sideOrder[0]);
    const right = entries.filter((entry) => entry.sideId === sideOrder[1]);
    return {
      left: { title: sideLabel(sideOrder[0], 0), entries: left, multiSide: false },
      right: { title: sideLabel(sideOrder[1], 1), entries: right, multiSide: false },
    };
  }
  const splitIndex = Math.ceil(entries.length / 2);
  return {
    left: { title: `${t("阵营组")} 1`, entries: entries.slice(0, splitIndex), multiSide: true },
    right: { title: `${t("阵营组")} 2`, entries: entries.slice(splitIndex), multiSide: true },
  };
}

function collectPanelRefs(panel: HTMLElement, seat: string) {
  return {
    panel,
    seat,
    sideBadge: panel.querySelector<HTMLElement>(".spectator-side-badge")!,
    extras: panel.querySelector<HTMLElement>(".spectator-extras")!,
    ships: Array.from(panel.querySelectorAll<HTMLElement>(".spectator-ship")).map((row) => ({
      row, slot: row.dataset.slot as ShipKey, img: row.querySelector<HTMLImageElement>("img")!, name: row.querySelector<HTMLElement>("h3")!,
      state: row.querySelector<HTMLElement>(".spectator-ship-state")!, hull: row.querySelector<HTMLElement>('[data-gauge="hull"]')!,
      energy: row.querySelector<HTMLElement>('[data-gauge="energy"]')!, skill: row.querySelector<HTMLElement>(".spectator-skill")!,
    })),
  };
}

function renderExtraShips(container: HTMLElement, team: Team) {
  if (!container) return;
  const extras = Array.isArray(team?.extraShips)
    ? team.extraShips.filter((ship) => ship && ship.alive)
    : [];
  if (extras.length === 0) {
    container.hidden = true;
    if (container.childElementCount > 0) container.innerHTML = "";
    return;
  }
  container.hidden = false;
  container.innerHTML = "";
  const label = document.createElement("div");
  label.className = "spectator-extras-head";
  label.textContent = `${t("额外单位")} (${extras.length})`;
  container.append(label);
  for (const extra of extras) {
    const item = document.createElement("div");
    item.className = "spectator-extra-ship";
    item.dataset.extraShipId = String(extra.id ?? "");
    const title = document.createElement("span");
    const baseName = extra.characterId ? characterName(extra.characterId) : (extra.name || t("额外舰"));
    const tag = extra.bunnyCompanion
      ? (Number(extra.bunnyCompanion.convertedRemaining) > 0 ? t("临时策反") : t("伴随舰"))
      : t("额外舰");
    title.textContent = `${baseName} · ${tag}`;
    const hp = document.createElement("strong");
    const hpPct = Math.round((Number(extra.hp) / Math.max(1, Number(extra.maxHp))) * 100);
    hp.textContent = `${hpPct}%`;
    item.append(title, hp);
    container.append(item);
  }
}

export function createSpectatorView(battleView: HTMLElement, { onInspectSeat = null }: { onInspectSeat?: ((seat: string) => void) | null } = {}) {
  battleView.insertAdjacentHTML("afterbegin", `<header class="spectator-toolbar" hidden>
    <div class="spectator-match-meta"><span>${t("观战")}</span><span class="spectator-room-id"></span><time>—</time></div>
    <div class="spectator-camera-controls"><button type="button" data-camera="out" aria-label="${t("缩小")}">−</button><button type="button" data-camera="reset">${t("全图")}</button><button type="button" data-camera="in" aria-label="${t("放大")}">＋</button></div>
    <button type="button" class="spectator-exit">${t("退出观战")}</button>
  </header>${teamHTML("A")}`);
  battleView.insertAdjacentHTML("beforeend", teamHTML("B"));
  battleView.insertAdjacentHTML("beforeend", `
    <section class="spectator-side-column" data-side-slot="left" hidden>
      <div class="spectator-side-header"><strong class="spectator-side-title"></strong><span class="spectator-side-pager"></span></div>
      <div class="spectator-side-nav" role="tablist"></div>
      <div class="spectator-side-panels"></div>
    </section>
    <section class="spectator-side-column" data-side-slot="right" hidden>
      <div class="spectator-side-header"><strong class="spectator-side-title"></strong><span class="spectator-side-pager"></span></div>
      <div class="spectator-side-nav" role="tablist"></div>
      <div class="spectator-side-panels"></div>
    </section>
  `);
  const tooltipId = `spectator-skill-tooltip-${++nextTooltipId}`;
  battleView.insertAdjacentHTML("beforeend", `<aside id="${tooltipId}" class="spectator-skill-tooltip" role="tooltip" popover="manual" hidden><strong></strong><p></p></aside>`);
  const tooltip = battleView.querySelector<HTMLElement>(`#${tooltipId}`)!;
  const tooltipName = tooltip.querySelector<HTMLElement>("strong")!;
  const tooltipDescription = tooltip.querySelector<HTMLElement>("p")!;
  const tooltipEvents = new AbortController();
  const eventOptions = { signal: tooltipEvents.signal };
  battleView.addEventListener("click", (event) => {
    const close = (event.target as Element).closest(".bunny-readout-close");
    if (!close) return;
    const details = close.closest("details")!;
    details.open = false;
    details.querySelector<HTMLElement>("summary")!.focus();
  }, eventOptions);
  let tooltipTrigger: HTMLButtonElement | null = null;
  let tooltipPinned = false;
  let tooltipTimer = 0;
  function hideTooltip() {
    clearTimeout(tooltipTimer);
    tooltipTrigger = null;
    tooltipPinned = false;
    if (tooltip.hidePopover && tooltip.matches(":popover-open")) tooltip.hidePopover();
    tooltip.hidden = true;
  }
  function showTooltip(trigger: HTMLButtonElement) {
    clearTimeout(tooltipTimer);
    if (trigger.disabled || !trigger.dataset.description) return;
    if (tooltipTrigger !== trigger) tooltipPinned = false;
    tooltipTrigger = trigger;
    tooltipName.textContent = trigger.textContent;
    tooltipDescription.textContent = trigger.dataset.description;
    tooltip.hidden = false;
    if (tooltip.showPopover && !tooltip.matches(":popover-open")) tooltip.showPopover();
    positionTooltip();
  }
  function positionTooltip() {
    // 顶层浮层避开横屏展板的滚动裁剪，并始终留在当前视口内。
    if (!tooltipTrigger) return;
    const anchor = tooltipTrigger.getBoundingClientRect();
    const width = tooltip.offsetWidth;
    const height = tooltip.offsetHeight;
    const left = Math.max(10, Math.min(anchor.left, window.innerWidth - width - 10));
    const below = anchor.bottom + 8;
    const top = below + height <= window.innerHeight - 10 ? below : anchor.top - height - 8;
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${Math.max(10, Math.min(top, window.innerHeight - height - 10))}px`;
  }
  function delayHideTooltip() {
    clearTimeout(tooltipTimer);
    tooltipTimer = setTimeout(() => {
      // 浮层换边时旧位置会产生离开事件；指针仍在技能名或说明上时继续显示。
      if (!tooltipPinned && !tooltipTrigger?.matches(":hover, :focus-visible") && !tooltip.matches(":hover")) hideTooltip();
    }, 120);
  }
  function bindSkillTriggers(rootNode: HTMLElement) {
    for (const trigger of rootNode.querySelectorAll<HTMLButtonElement>(".spectator-skill-name")) {
      if (trigger.dataset.tooltipBound === "1") continue;
      trigger.dataset.tooltipBound = "1";
      trigger.setAttribute("aria-describedby", tooltipId);
      trigger.addEventListener("pointerenter", (event) => {
        if (event.pointerType === "touch") return;
        clearTimeout(tooltipTimer);
        if (tooltipTrigger) showTooltip(trigger);
        else tooltipTimer = setTimeout(() => showTooltip(trigger), 180);
      }, eventOptions);
      trigger.addEventListener("pointerleave", delayHideTooltip, eventOptions);
      trigger.addEventListener("focus", () => showTooltip(trigger), eventOptions);
      trigger.addEventListener("blur", () => {
        // 通用按压反馈会清理指针焦点；点击打开的说明仍由外部点按或Escape关闭。
        if (tooltipTrigger === trigger && tooltipPinned) return;
        if (trigger.matches(":hover")) delayHideTooltip();
        else hideTooltip();
      }, eventOptions);
      trigger.addEventListener("click", () => { showTooltip(trigger); tooltipPinned = true; }, eventOptions);
    }
  }
  bindSkillTriggers(battleView);
  tooltip.addEventListener("pointerenter", () => clearTimeout(tooltipTimer), eventOptions);
  tooltip.addEventListener("pointerleave", delayHideTooltip, eventOptions);
  document.addEventListener("pointerdown", (event) => {
    if (!(event.target as Element).closest(".spectator-skill-name") && !tooltip.contains(event.target as Node)) hideTooltip();
  }, eventOptions);
  document.addEventListener("focusin", (event) => {
    if (!(event.target as Element).closest(".spectator-skill-name") && !tooltip.contains(event.target as Node)) hideTooltip();
  }, eventOptions);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hideTooltip();
  }, eventOptions);
  document.addEventListener("scroll", (event) => {
    if (!tooltip.contains(event.target as Node)) positionTooltip();
  }, { ...eventOptions, capture: true });
  window.addEventListener("resize", hideTooltip, eventOptions);
  const toolbar = battleView.querySelector<HTMLElement>(".spectator-toolbar")!;
  const zoomOut = toolbar.querySelector<HTMLButtonElement>('[data-camera="out"]')!;
  const zoomIn = toolbar.querySelector<HTMLButtonElement>('[data-camera="in"]')!;
  const zoomReset = toolbar.querySelector<HTMLButtonElement>('[data-camera="reset"]')!;
  function updateCamera({ zoom = 1, targetZoom = zoom, maxZoom = 4 }: { zoom?: number; targetZoom?: number; maxZoom?: number } = {}) {
    battleView.classList.toggle("spectator-zoomed", zoom > 1.001);
    const outDisabled = targetZoom <= 1.001;
    const inDisabled = targetZoom >= maxZoom - 0.001;
    if (zoomOut.disabled !== outDisabled) zoomOut.disabled = outDisabled;
    if (zoomIn.disabled !== inDisabled) zoomIn.disabled = inDisabled;
    const label = zoom <= 1.001 ? t("全图") : `${Math.round(zoom * 100)}%`;
    if (zoomReset.textContent !== label) zoomReset.textContent = label;
  }

  const legacyPanels = Array.from(battleView.querySelectorAll<HTMLElement>(':scope > .spectator-team')).map((panel) => (
    collectPanelRefs(panel, panel.dataset.seat!)
  ));
  const sideColumns = {
    left: {
      column: battleView.querySelector<HTMLElement>('.spectator-side-column[data-side-slot="left"]')!,
      title: battleView.querySelector<HTMLElement>('.spectator-side-column[data-side-slot="left"] .spectator-side-title')!,
      pager: battleView.querySelector<HTMLElement>('.spectator-side-column[data-side-slot="left"] .spectator-side-pager')!,
      nav: battleView.querySelector<HTMLElement>('.spectator-side-column[data-side-slot="left"] .spectator-side-nav')!,
      panelsHost: battleView.querySelector<HTMLElement>('.spectator-side-column[data-side-slot="left"] .spectator-side-panels')!,
    },
    right: {
      column: battleView.querySelector<HTMLElement>('.spectator-side-column[data-side-slot="right"]')!,
      title: battleView.querySelector<HTMLElement>('.spectator-side-column[data-side-slot="right"] .spectator-side-title')!,
      pager: battleView.querySelector<HTMLElement>('.spectator-side-column[data-side-slot="right"] .spectator-side-pager')!,
      nav: battleView.querySelector<HTMLElement>('.spectator-side-column[data-side-slot="right"] .spectator-side-nav')!,
      panelsHost: battleView.querySelector<HTMLElement>('.spectator-side-column[data-side-slot="right"] .spectator-side-panels')!,
    },
  };

  let multiSignature = "";
  let multiPanelsBySeat = new Map<string, PanelRefs>();
  let multiTabsBySeat = new Map<string, HTMLButtonElement>();
  const activeSeatBySlot: Record<Column, string | null> = { left: null, right: null };
  let lastUpdateArgs: SpectatorUpdate | null = null;

  function syncMultiColumnVisibility(slot: Column, entries: Entry[]) {
    const seats = entries.map((entry) => entry.seat);
    if (!activeSeatBySlot[slot] || !seats.includes(activeSeatBySlot[slot])) {
      activeSeatBySlot[slot] = seats[0] || null;
    }
    const activeSeat = activeSeatBySlot[slot];
    const activeIndex = Math.max(0, seats.indexOf(activeSeat!));
    sideColumns[slot].pager.textContent = seats.length > 0 ? `${activeIndex + 1}/${seats.length}` : "";
    for (const seat of seats) {
      const ref = multiPanelsBySeat.get(seat);
      if (ref) ref.panel.hidden = seat !== activeSeat;
      const tab = multiTabsBySeat.get(seat);
      if (tab) {
        const selected = seat === activeSeat;
        tab.classList.toggle("active", selected);
        tab.setAttribute("aria-selected", String(selected));
      }
    }
  }

  function selectSeat(seat: string) {
    for (const slot of ["left", "right"] as const) {
      const host = sideColumns[slot].panelsHost;
      if (host.querySelector<HTMLElement>(`.spectator-team[data-seat="${seat}"]`)!) {
        activeSeatBySlot[slot] = seat;
        const tab = multiTabsBySeat.get(seat);
        if (tab) {
          for (const sibling of sideColumns[slot].nav.querySelectorAll<HTMLButtonElement>(".spectator-seat-tab")) {
            const selected = sibling.dataset.seat === seat;
            sibling.classList.toggle("active", selected);
            sibling.setAttribute("aria-selected", String(selected));
          }
          for (const panel of host.querySelectorAll<HTMLElement>(".spectator-team")) {
            panel.hidden = panel.dataset.seat !== seat;
          }
          const seats = Array.from(sideColumns[slot].nav.querySelectorAll<HTMLButtonElement>(".spectator-seat-tab")).map((node) => node.dataset.seat);
          const idx = Math.max(0, seats.indexOf(seat));
          sideColumns[slot].pager.textContent = `${idx + 1}/${seats.length}`;
        }
        if (typeof onInspectSeat === "function") onInspectSeat(seat);
        hideTooltip();
        return true;
      }
    }
    return false;
  }

  function rebuildMultiPanels(groups: ReturnType<typeof partitionMultiFleetEntries>) {
    multiPanelsBySeat = new Map();
    multiTabsBySeat = new Map();
    for (const slot of ["left", "right"] as const) {
      const group = groups[slot];
      const col = sideColumns[slot];
      col.title.textContent = group.title;
      col.nav.innerHTML = "";
      col.panelsHost.innerHTML = "";
      for (const entry of group.entries) {
        const tab = document.createElement("button");
        tab.type = "button";
        tab.className = "spectator-seat-tab";
        tab.dataset.seat = entry.seat;
        tab.dataset.side = entry.sideId;
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-selected", "false");
        tab.style.setProperty("--seat-color", entry.color);
        const dot = document.createElement("span");
        dot.className = "spectator-tab-dot";
        const seatLabelNode = document.createElement("span");
        seatLabelNode.className = "spectator-tab-seat";
        seatLabelNode.textContent = entry.seat;
        const nameNode = document.createElement("span");
        nameNode.className = "spectator-tab-name";
        nameNode.textContent = entry.seat;
        const countNode = document.createElement("span");
        countNode.className = "spectator-tab-count";
        countNode.textContent = "—";
        tab.append(dot, seatLabelNode, nameNode, countNode);
        tab.addEventListener("click", () => {
          selectSeat(entry.seat);
          if (lastUpdateArgs) update(lastUpdateArgs);
        }, eventOptions);
        col.nav.append(tab);
        multiTabsBySeat.set(entry.seat, tab);

        col.panelsHost.insertAdjacentHTML("beforeend", teamHTML(entry.seat, { multi: true, sideId: entry.sideId }));
        const panel = col.panelsHost.lastElementChild as HTMLElement;
        panel.style.setProperty("--seat-color", entry.color);
        panel.style.setProperty("--seat-line", entry.color);
        bindSkillTriggers(panel);
        multiPanelsBySeat.set(entry.seat, collectPanelRefs(panel, entry.seat));
      }
      syncMultiColumnVisibility(slot, group.entries);
    }
  }

  function updateTeamPanel(ref: PanelRefs, entry: Omit<Entry, "color">, { room, state, preparing, multi }: PanelState) {
    const { panel, seat, ships, sideBadge, extras } = ref;
    const player = room?.players?.find((row) => row.seat === seat);
    const team = entry.team || teamBySeatStrict(state, seat);
    const rawName = player?.name || team?.name;
    const displayName = player?.isBot ? translateServerText(rawName || "统合思念体AI") : rawName || "—";
    // 用户昵称只能写入文本节点，不能解释为 HTML。
    const heading = panel.querySelector<HTMLElement>("h2")!;
    heading.textContent = displayName;
    heading.title = displayName;
    if (sideBadge) {
      sideBadge.hidden = !multi || !entry.sideId;
      sideBadge.textContent = entry.sideId ? sideLabel(entry.sideId) : "";
    }
    const isOccupied = Boolean(player?.playerId || player?.isBot);
    const isReady = Boolean(player?.isBot || player?.ready);
    panel.querySelector<HTMLElement>(".spectator-bot")!.hidden = !player?.isBot;
    panel.dataset.ready = String(Boolean(preparing && isReady));
    const aliveCount = team ? SLOTS.filter((slot) => team!.ships?.[slot]?.alive).length : 0;
    panel.querySelector<HTMLElement>(".spectator-survivors")!.textContent = preparing
      ? (isOccupied ? (player?.isBot ? t("AI") : t("选手")) : t("空位"))
      : team
        ? t("存活 {count}/3", { count: aliveCount })
        : "—";
    panel.querySelector<HTMLElement>(".spectator-formation")!.textContent = preparing
      ? (isOccupied ? (isReady ? t("已就绪") : t("未就绪")) : t("等待加入"))
      : team
        ? splitLabel(team.splitLevel)
        : "—";

    const tab = multiTabsBySeat.get(seat);
    if (tab) {
      const tabName = tab.querySelector<HTMLElement>(".spectator-tab-name")!;
      if (tabName && tabName.textContent !== displayName) tabName.textContent = displayName;
      const tabCount = tab.querySelector<HTMLElement>(".spectator-tab-count")!;
      const countText = team ? `${aliveCount}/3` : (isOccupied ? (isReady ? "✓" : "…") : "—");
      if (tabCount && tabCount.textContent !== countText) tabCount.textContent = countText;
      tab.classList.toggle("is-eliminated", Boolean(team && aliveCount === 0));
    }

    for (const { row, slot, img, name, state: stateLabel, hull, energy, skill } of ships) {
      const ship = team?.ships?.[slot];
      const characterId = ship?.characterId || team?.loadout?.[slot] || player?.loadout?.[slot];
      name.textContent = characterId ? characterName(characterId) : "—";
      name.title = name.textContent;
      const portraitColor = entry.portraitColor || (seat === "A" ? "blue" : "red");
      const portraitKey = `${characterId || ""}:${portraitColor}`;
      if (img.dataset.portraitKey !== portraitKey) {
        img.dataset.portraitKey = portraitKey;
        img.dataset.character = characterId || "";
        img.hidden = !characterId;
        if (characterId) img.src = getPortraitAssetUrl(characterId, portraitColor as Faction);
        else img.removeAttribute("src");
      }
      row.classList.toggle("is-destroyed", Boolean(ship && !ship.alive));
      row.classList.toggle("is-selected", Boolean(ship?.alive && state?.selectedShips?.[seat] === slot));
      const specialState = Boolean(ship?.alive && (ship.stunRemaining > 0 || ship.silenced || ship.koizumiOrb?.active || (slot === "main" && team!.future1096Form)));
      const stateText = shipState(ship, team, slot);
      stateLabel.textContent = stateText;
      renderStatusEffects(row.querySelector<HTMLElement>(".status-effects")!, ship);
      renderBunnyReadout(row.querySelector<HTMLElement>(".bunny-readout")!, ship);
      updateGauge(hull, ship?.alive ? ship.hp : 0, ship?.maxHp, Boolean(ship));
      updateGauge(energy, ship?.alive ? ship.fleetEnergy ?? ship.energy : 0, ship?.fleetMaxEnergy ?? ship?.maxEnergy, Boolean(ship));
      const info = spectatorSkillState(team, ship, slot, characterId);
      const mobileState = skill.querySelector<HTMLElement>(".spectator-mobile-state")!;
      mobileState.textContent = stateText;
      mobileState.hidden = !specialState || stateText === info.status;
      skill.dataset.tone = info.tone;
      const skillName = skill.querySelector<HTMLButtonElement>(".spectator-skill-name")!;
      const mode = slot === "main" ? "flagship" : "sub";
      const label = characterId ? skillText(characterId, mode) : "—";
      const description = characterId ? skillText(characterId, mode, "description") : "";
      // 冷却每帧更新，静态说明不重写，避免悬浮阅读期间闪烁或重置。
      if (skillName.textContent !== label) skillName.textContent = label;
      if (skillName.dataset.description !== description) {
        skillName.dataset.description = description;
        if (tooltipTrigger === skillName) {
          if (description) showTooltip(skillName);
          else hideTooltip();
        }
      }
      skillName.disabled = !description;
      skill.querySelector<HTMLElement>("strong")!.textContent = info.status;
      const cooldown = skill.querySelector<HTMLElement>(".spectator-cooldown")!;
      cooldown.hidden = !ship?.alive || info.remaining <= 0 || info.tone === "cooldown";
      cooldown.textContent = `${info.remaining.toFixed(1)}s`;
      skill.querySelector<HTMLElement>("i")!.style.width = `${info.progress * 100}%`;
    }

    renderExtraShips(extras, team);
  }

  function update({ active, room, state, zoom = 1, targetZoom = zoom }: SpectatorUpdate) {
    lastUpdateArgs = { active, room, state, zoom, targetZoom };
    battleView.classList.toggle("spectator-shell", active);
    battleView.classList.toggle("spectator-zoomed", active && zoom > 1.001);
    const battlePanel = battleView.querySelector<HTMLElement>(".battle-panel");
    if (battlePanel) battlePanel.hidden = active;
    toolbar.hidden = !active;
    if (!active) {
      battleView.classList.remove("spectator-multi");
      for (const { panel } of legacyPanels) panel.hidden = true;
      sideColumns.left.column.hidden = true;
      sideColumns.right.column.hidden = true;
      hideTooltip();
      return;
    }

    const preparing = room?.kind === "tournament" && room.status === "waiting";
    toolbar.querySelector<HTMLElement>(".spectator-match-meta > span")!.textContent = room?.kind === "tournament" ? t("比赛房间") : t("观战");
    toolbar.querySelector<HTMLElement>(".spectator-exit")!.textContent = room?.kind === "tournament" ? t("离开房间") : t("退出观战");
    toolbar.querySelector<HTMLElement>(".spectator-room-id")!.textContent = room?.roomId ? `#${room.roomId}` : "";
    const elapsed = Math.max(0, Math.floor(state?.elapsed || 0));
    toolbar.querySelector<HTMLElement>("time")!.textContent = state ? `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}` : "—";
    updateCamera({ zoom, targetZoom });

    const roster = resolveSpectatorRoster(room, state);
    const useMulti = !roster.isLegacy;
    battleView.classList.toggle("spectator-multi", useMulti);

    if (!useMulti) {
      sideColumns.left.column.hidden = true;
      sideColumns.right.column.hidden = true;
      for (const ref of legacyPanels) {
        ref.panel.hidden = false;
        const entry = roster.entries.find((item) => item.seat === ref.seat)
          || { seat: ref.seat, sideId: ref.seat === "A" ? "side1" : "side2", portraitColor: ref.seat === "A" ? "blue" : "red", team: null };
        updateTeamPanel(ref, entry, { room, state, preparing, multi: false });
      }
      return;
    }

    for (const { panel } of legacyPanels) panel.hidden = true;
    sideColumns.left.column.hidden = false;
    sideColumns.right.column.hidden = false;

    const groups = partitionMultiFleetEntries(roster.entries);
    const nextSignature = [
      groups.left.entries.map((e) => `${e.seat}:${e.sideId}`).join(","),
      groups.right.entries.map((e) => `${e.seat}:${e.sideId}`).join(","),
    ].join("|");
    if (nextSignature !== multiSignature) {
      multiSignature = nextSignature;
      rebuildMultiPanels(groups);
    } else {
      syncMultiColumnVisibility("left", groups.left.entries);
      syncMultiColumnVisibility("right", groups.right.entries);
    }

    for (const entry of roster.entries) {
      const ref = multiPanelsBySeat.get(entry.seat);
      if (!ref) continue;
      updateTeamPanel(ref, entry, { room, state, preparing, multi: true });
    }
  }

  return {
    update,
    updateCamera,
    selectSeat,
    getInspectedSeats: () => ({ left: activeSeatBySlot.left, right: activeSeatBySlot.right }),
    destroy() {
      hideTooltip();
      tooltipEvents.abort();
      tooltip.remove();
      sideColumns.left.column.remove();
      sideColumns.right.column.remove();
    },
  };
}
