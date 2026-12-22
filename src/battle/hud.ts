// 共享战斗 HUD 刷新:技能按钮/移动端HUD/全队舰况等纯展示逻辑,单人与在线共用。
// 约定:第一个参数是各模式 cacheDom 出的 ui 对象(id 已由 battle/template.js 统一),
// 战斗状态与选中信息全部显式传入,不读各模式的模块级变量。
import { AUTO_SCOUT_COOLDOWN_MULTIPLIER, MANUAL_SCOUT_COOLDOWN, SCOUT_LAUNCH_COST } from "../../shared/game/rules/combat-rules.js";
import { shipCharacterName, slotLabel as localizedSlotLabel, t } from "../i18n.js";
import {
  clearCooldownProgress,
  mirrorCooldownProgress,
  setCooldownButtonLabel,
  setCooldownProgress,
} from "./cooldown-progress.js";
import { mirrorCommandButton, renderCommandPanel, renderCommandShip } from "./command-panel.js";
import { syncThrottleGearControls, throttleLabelForValue } from "./throttle.js";
import { isShipControlLocked, isShipSelectable } from "./ship-selection.js";
import { renderStatusEffects } from "./status-effects.js";
import { battleSkillMeta as skillMetaForCharacter, bunnyBlockLabel, bunnyFormLabel } from "./bunny-haruhi-view.js";

import type { BattleShip, BattleTeam } from "../../shared/protocol/battle-state.types.js";
import type { ShipKey } from "../../shared/protocol/match-actions.js";
import type { BattleView } from "./battle-view.js";
import type { BattleSkillMeta } from "./bunny-haruhi-view.js";
import type { CommandOptions, PortraitColor } from "./command-panel.js";
import type { FleetRow, MobileMirror, SkillButtons } from "./template.js";
import type { ThrottleControls } from "./throttle.js";

type OwnTeam = BattleTeam | null | undefined;
type SkillControls = SkillButtons & Pick<ThrottleControls, "powerGearButtons" | "mobileThrottleButtons">;
type EnergyReading = Partial<Pick<BattleShip, "fleetMaxEnergy" | "maxEnergy" | "fleetEnergy" | "energy">>;
type SelectedShip = Pick<BattleShip<ShipKey>, "key" | "characterId">;

interface MobileOptions extends Omit<CommandOptions, "fallbackLoadout"> {
  readonly visible?: boolean;
  readonly selectedShipKey?: ShipKey;
}

interface RosterOptions {
  readonly selectedShipKey?: ShipKey;
  readonly portraitColor?: PortraitColor | null;
}

interface AllyRoster {
  readonly allyFleetSection?: HTMLElement | null;
  readonly allyFleetRoster?: HTMLElement | null;
  readonly allyInspectDetail?: HTMLElement | null;
}

interface AllyRow {
  readonly key: string;
  readonly slot: ShipKey | null;
  readonly extraShipId: string | null;
  readonly dead: boolean;
  readonly leftText: string;
  readonly rightText: string;
}

const DESKTOP_COOLDOWN_BUTTON_KEYS = ["flagshipBtn", "subSkillBtn", "scoutBtn", "autoScoutBtn"] as const satisfies readonly (keyof SkillButtons)[];
const throttleTitles = new WeakMap<HTMLButtonElement, string>();

function scoutCooldownDuration(remaining: number): number {
  return remaining > MANUAL_SCOUT_COOLDOWN + 0.05
    ? MANUAL_SCOUT_COOLDOWN * AUTO_SCOUT_COOLDOWN_MULTIPLIER
    : MANUAL_SCOUT_COOLDOWN;
}

export function fleetSlotLabel(slotKey: ShipKey): string {
  return localizedSlotLabel(slotKey, "short");
}

export function energyPercentForShip(ship: EnergyReading | null | undefined): number {
  const max = Math.max(1, Number(ship?.fleetMaxEnergy ?? ship?.maxEnergy) || 1);
  const value = Number(ship?.fleetEnergy ?? ship?.energy) || 0;
  return Math.round((value / max) * 100);
}

// fallbackLoadout:快照/仿真尚未带 loadout 时用本地编队兜底
export function currentFlagshipMeta(
  own: Pick<BattleTeam, "loadout"> | null | undefined, fallbackLoadout?: CommandOptions["fallbackLoadout"],
): BattleSkillMeta | null {
  const loadout = own && own.loadout ? own.loadout : fallbackLoadout;
  if (!loadout) {
    return null;
  }
  return skillMetaForCharacter(loadout.main, "flagship");
}

export function currentSubMeta(ship: SelectedShip | null | undefined): BattleSkillMeta | null {
  if (!ship || ship.key === "main") {
    return null;
  }
  return skillMetaForCharacter(ship.characterId, "sub");
}

// 技能区按钮(侦察/自动侦察/旗舰技/分舰技)的可用态与文案。
// opts: { selected 当前选中舰, selectedZoneId, pendingSubSkillAim, fallbackLoadout }
export function updateSkillButtons(ui: SkillControls, own: OwnTeam, opts: CommandOptions = {}): void {
  updateSkillAvailability(ui, own, opts);
  renderCommandPanel(ui, own, opts);
}

function updateSkillAvailability(ui: SkillControls, own: OwnTeam, opts: CommandOptions = {}): void {
  const { selected = null, selectedZoneId, pendingSubSkillAim = null, fallbackLoadout = null } = opts;
  if (!own) {
    ui.scoutBtn.disabled = true;
    ui.autoScoutBtn.disabled = true;
    ui.autoScoutBtn.classList.remove("toggle-active");
    ui.flagshipBtn.disabled = true;
    ui.subSkillBtn.disabled = true;
    for (const key of DESKTOP_COOLDOWN_BUTTON_KEYS) {
      clearCooldownProgress(ui[key]);
    }
    return;
  }

  const cooldowns = own.cooldowns || {};
  const mainShip = own.ships ? own.ships.main : null;
  const mainEnergy = mainShip ? Number(mainShip.fleetEnergy) || 0 : 0;
  // 侦察机现从选中舰发出：按选中舰的可用能量判定是否可派
  const scoutEnergy = selected && selected.alive ? (Number(selected.fleetEnergy) || 0) : mainEnergy;

  const scoutLocked = own.skillsDisabled;
  ui.scoutBtn.disabled = scoutLocked || Boolean(selected?.bunnyHaruhi?.scoutsDisabled) || isShipControlLocked(selected || mainShip) || (cooldowns.scout || 0) > 0 || scoutEnergy < SCOUT_LAUNCH_COST;
  for (const button of [...(ui.powerGearButtons || []), ...(ui.mobileThrottleButtons || [])]) {
    const lockedGear = selected?.bunnyHaruhi?.lockedGear;
    button.disabled = !selected?.canControl || (lockedGear != null && Number(button.dataset.gear) !== lockedGear);
    if (lockedGear != null) {
      if (!throttleTitles.has(button)) throttleTitles.set(button, button.title);
      button.title = `${throttleTitles.get(button)} · ${t("{gear}档锁定", { gear: lockedGear })}`;
    } else if (throttleTitles.has(button)) {
      button.title = throttleTitles.get(button)!;
      throttleTitles.delete(button);
    }
  }
  setCooldownButtonLabel(ui.scoutBtn, scoutLocked
    ? t("派出侦查机（已被封印）")
    : (cooldowns.scout || 0) > 0
      ? t("派出侦查机（冷却{seconds}秒）", { seconds: (cooldowns.scout || 0).toFixed(1) })
      : t("派出侦查机"));
  const scoutCooldown = Number(cooldowns.scout) || 0;
  const scoutDuration = scoutCooldownDuration(scoutCooldown);
  setCooldownProgress(ui.scoutBtn, scoutCooldown, scoutDuration, "scout");

  const autoScoutEnabled = Boolean(own.autoScout?.enabled);
  const autoScoutZoneId = Number(own.autoScout?.zoneId) || selectedZoneId;
  const autoScoutDisabled = own.skillsDisabled && !autoScoutEnabled;
  let autoScoutSuffix = autoScoutEnabled ? t("开·战区{zone}", { zone: autoScoutZoneId }) : t("关");
  if (autoScoutEnabled) {
    if ((cooldowns.scout || 0) > 0) {
      autoScoutSuffix += `·${t("冷却{seconds}秒", { seconds: (cooldowns.scout || 0).toFixed(1) })}`;
    } else if (mainEnergy < SCOUT_LAUNCH_COST) {
      autoScoutSuffix += `·${t("等待能量")}`;
    }
  } else if (own.skillsDisabled) {
    autoScoutSuffix = t("关·已封印");
  }
  ui.autoScoutBtn.disabled = autoScoutDisabled;
  setCooldownButtonLabel(ui.autoScoutBtn, t("自动侦查：{state}", { state: autoScoutSuffix }));
  ui.autoScoutBtn.classList.toggle("toggle-active", autoScoutEnabled);
  setCooldownProgress(ui.autoScoutBtn, autoScoutEnabled ? scoutCooldown : 0, scoutDuration, "auto-scout");

  const flagMeta = currentFlagshipMeta(own, fallbackLoadout);
  if (!flagMeta) {
    ui.flagshipBtn.disabled = true;
    setCooldownButtonLabel(ui.flagshipBtn, t("旗舰技能"));
  } else if (flagMeta.type === "passive") {
    ui.flagshipBtn.disabled = true;
    const barrier = own.koizumiBarrier;
    const suffix = barrier && flagMeta.id === "closed_space_barrier"
      ? barrier.active
        ? `（${t("护盾 {count}/{max}", { count: barrier.remainingHits, max: barrier.maxHits })}）`
        : `（${t("修复{seconds}秒", { seconds: barrier.disabledRemaining.toFixed(1) })}）`
      : t("（被动）");
    setCooldownButtonLabel(ui.flagshipBtn, t("旗舰技能：{name}{suffix}", { name: flagMeta.name, suffix }));
  } else {
    const flagshipCooldown = cooldowns.flagship || 0;
    const flagshipSilenced = Boolean(mainShip?.silenced);
    const isFuture1096FormSkill = flagMeta.id === "past_future_me";
    const currentFuture1096Form = own.future1096Form ? t(`${own.future1096Form}形态`) : t("无形态");
    const nextFuture1096Form = t(own.future1096Form === "A" ? "B形态" : "A形态");
    const disabled =
      own.skillsDisabled ||
      flagshipSilenced ||
      isShipControlLocked(mainShip) ||
      flagshipCooldown > 0 ||
      mainEnergy < (flagMeta.cost || 0) ||
      !(mainShip && mainShip.alive);
    ui.flagshipBtn.disabled = disabled;
    const suffix = flagshipSilenced
      ? t("（沉默中）")
      : isFuture1096FormSkill
      ? flagshipCooldown > 0
        ? t("（{current}·冷却{seconds}秒）", { current: currentFuture1096Form, seconds: flagshipCooldown.toFixed(1) })
        : t("（{current}→{next}）", { current: currentFuture1096Form, next: nextFuture1096Form })
      : flagshipCooldown > 0
        ? t("（冷却{seconds}秒）", { seconds: flagshipCooldown.toFixed(1) })
        : "";
    setCooldownButtonLabel(ui.flagshipBtn, t("旗舰技能：{name}{suffix}", { name: flagMeta.name, suffix }));
  }
  setCooldownProgress(
    ui.flagshipBtn,
    cooldowns.flagship,
    flagMeta?.type === "active" ? flagMeta.cooldown : 0,
    flagMeta?.id || "flagship",
  );

  const subMeta = currentSubMeta(selected);
  if (!selected || !subMeta) {
    ui.subSkillBtn.disabled = true;
    setCooldownButtonLabel(ui.subSkillBtn, t("分舰技能：切换到副舰后使用"));
    clearCooldownProgress(ui.subSkillBtn);
    return;
  }

  const skillEnergy = Number(selected.fleetEnergy) || 0;
  const cooldown = Number(cooldowns[selected.key as Exclude<ShipKey, "main">] || 0);
  if (selected.bunnyHaruhi) {
    ui.subSkillBtn.disabled = !selected.bunnyHaruhi.canTransform;
    setCooldownButtonLabel(ui.subSkillBtn, `${bunnyFormLabel(selected.bunnyHaruhi.nextForm)} · ${bunnyBlockLabel(selected, own)}`);
    setCooldownProgress(ui.subSkillBtn, cooldown, subMeta.cooldown, `${selected.key}:${subMeta.id}`);
    return;
  }
  const detached = !selected.attached && selected.canControl;
  const disabled = own.skillsDisabled || selected.silenced || selected.koizumiOrb?.active || !detached || cooldown > 0 || skillEnergy < (subMeta.cost || 0);

  let suffix = "";
  if (own.skillsDisabled) {
    suffix = t("（已被封印）");
  } else if (selected.silenced) {
    suffix = t("（沉默中）");
  } else if (selected.koizumiOrb?.active) {
    suffix = selected.koizumiOrb.phase === "returning" ? t("（自动归航）") : t("（光球形态）");
  } else if (!detached) {
    suffix = t("（分离后可用）");
  } else if (cooldown > 0) {
    suffix = t("（冷却{seconds}秒）", { seconds: cooldown.toFixed(1) });
  } else if (pendingSubSkillAim && pendingSubSkillAim.shipKey === selected.key) {
    suffix = subMeta.target === "optional_point" ? t("（地图点击闪现，再点按钮原地释放）") : t("（地图点击瞄准）");
  }
  ui.subSkillBtn.disabled = disabled;
  setCooldownButtonLabel(ui.subSkillBtn, t("分舰技能：{name}{suffix}", { name: subMeta.name, suffix }));
  setCooldownProgress(ui.subSkillBtn, cooldown, subMeta.cooldown, `${selected.key}:${subMeta.id}`);
}

// 移动端战斗 HUD:概要行/提示行/切舰按钮/动作按钮镜像/推进档位高亮。
// 桌面按钮的可用态先由 updateSkillButtons 算好,这里直接镜像,保证两处永远一致。
// opts: { visible, selected, selectedShipKey, selectedZoneId, pendingSubSkillAim }
export function syncMobileHud(ui: MobileMirror & ThrottleControls, own: OwnTeam, opts: MobileOptions = {}): void {
  const { visible = false, selected = null, selectedShipKey, selectedZoneId, pendingSubSkillAim = null } = opts;
  if (!ui.mobileBattleHud) {
    return;
  }
  ui.mobileBattleHud.hidden = !visible;
  if (!visible || !own) {
    return;
  }

  const shipName = selected ? shipCharacterName(selected) : t("无");
  const energyPercent = energyPercentForShip(selected);
  ui.mobileBattleSummary.textContent = `${shipName} · ${t("区")}${selectedZoneId} · ${t("能量")}${energyPercent}% · ${throttleLabelForValue(selected?.throttle)}`;
  const hintText = selected?.bunnyHaruhi ? bunnyBlockLabel(selected, own) : pendingSubSkillAim
    ? t("技能瞄准中：点战场确认，点右上小地图先挪镜头")
    : t("点舰船切换 · 点战场下航线 · 拖侦察选择战区");
  if (ui.mobileBattleHint.textContent !== hintText) ui.mobileBattleHint.textContent = hintText;

  const buttonStates = {
    main: own.ships.main,
    sub1: own.ships.sub1,
    sub2: own.ships.sub2,
  };
  for (const button of ui.mobileShipButtons) {
    const ship = buttonStates[button.dataset.ship];
    const enabled = isShipSelectable(ship);
    button.disabled = !enabled;
    button.classList.toggle("active", button.dataset.ship === selectedShipKey);
    button.setAttribute("aria-pressed", String(button.dataset.ship === selectedShipKey));
    const name = button.querySelector(".mobile-ship-name");
    const health = button.querySelector(".mobile-ship-health");
    if (name) name.textContent = `${fleetSlotLabel(button.dataset.ship)} ${ship ? shipCharacterName(ship) : "—"}`;
    if (health) health.textContent = !ship?.alive ? t("已击沉") : ship.attached ? t("待分离") : `${t("舰体")} ${Math.round(ship.hp / Math.max(1, ship.maxHp) * 100)}%`;
  }

  ui.mobileSplitOneBtn.disabled = ui.splitOneBtn.disabled;
  ui.mobileSplitTwoBtn.disabled = ui.splitTwoBtn.disabled;
  ui.mobileScoutBtn.disabled = ui.scoutBtn.disabled;
  ui.mobileAutoScoutBtn.disabled = ui.autoScoutBtn.disabled;
  ui.mobileFlagshipBtn.disabled = ui.flagshipBtn.disabled;
  ui.mobileSubSkillBtn.disabled = ui.subSkillBtn.disabled;

  const autoScoutEnabled = Boolean(own.autoScout?.enabled);
  setCooldownButtonLabel(ui.mobileAutoScoutBtn, autoScoutEnabled ? t("自侦开") : t("自侦关"));
  ui.mobileAutoScoutBtn.classList.toggle("toggle-active", autoScoutEnabled);
  setCooldownButtonLabel(ui.mobileFlagshipBtn, t("旗舰技"));
  setCooldownButtonLabel(ui.mobileSubSkillBtn, selected && currentSubMeta(selected) ? currentSubMeta(selected)!.name : t("分舰技"));

  mirrorCooldownProgress(ui.scoutBtn, ui.mobileScoutBtn);
  mirrorCooldownProgress(ui.autoScoutBtn, ui.mobileAutoScoutBtn);
  mirrorCooldownProgress(ui.flagshipBtn, ui.mobileFlagshipBtn);
  mirrorCooldownProgress(ui.subSkillBtn, ui.mobileSubSkillBtn);

  for (const [source, target] of [[ui.flagshipBtn, ui.mobileFlagshipBtn], [ui.subSkillBtn, ui.mobileSubSkillBtn], [ui.autoScoutBtn, ui.mobileAutoScoutBtn]]) {
    mirrorCommandButton(source, target);
  }
  syncThrottleGearControls(ui, selected?.throttle);
}

function setTextIfChanged(element: Element | null | undefined, next: string): void {
  if (element && element.textContent !== next) {
    element.textContent = next;
  }
}

// 全队舰况：逐舰刷新血/能量条 + 状态，并高亮当前选中舰
export function renderFleetRoster(
  ui: { readonly fleetRows?: readonly FleetRow[] }, own: OwnTeam, opts: RosterOptions = {},
): void {
  const { selectedShipKey } = opts;
  if (!ui.fleetRows) {
    return;
  }
  for (const cell of ui.fleetRows) {
    const ship = own && own.ships ? own.ships[cell.key] : null;
    renderStatusEffects(cell.row.closest(".fleet-card")?.querySelector<HTMLElement>(".status-effects"), ship);
    cell.row.disabled = !isShipSelectable(ship);
    cell.row.classList.toggle("active", cell.key === selectedShipKey);
    renderCommandShip(cell.row, ship, cell.key, own, opts.portraitColor);
    if (!ship) {
      cell.row.classList.add("gone");
      setTextIfChanged(cell.name, fleetSlotLabel(cell.key));
      setTextIfChanged(cell.state, "—");
      cell.state.classList.remove("danger");
      if (cell.hullFill.style.width !== "0%") cell.hullFill.style.width = "0%";
      if (cell.enFill.style.width !== "0%") cell.enFill.style.width = "0%";
      setTextIfChanged(cell.hullPct, "—");
      setTextIfChanged(cell.enPct, "—");
      continue;
    }
    const dead = !ship.alive;
    const hull = dead ? 0 : Math.max(0, Math.round((Number(ship.hp) / Math.max(1, Number(ship.maxHp))) * 100));
    const energy = energyPercentForShip(ship);
    cell.row.classList.toggle("gone", dead);
    setTextIfChanged(cell.name, `${fleetSlotLabel(cell.key)} ${shipCharacterName(ship)}`);
    let state = "";
    if (dead) {
      state = `✖ ${t("阵亡")}`;
    } else if (isShipControlLocked(ship)) {
      state = t(ship.stunRemaining > 0 ? "眩晕" : "不可操控");
    } else if (ship.attached) {
      state = t("待分离");
    } else if (cell.key === selectedShipKey) {
      state = t("操控中");
    } else if (cell.key !== "main" && ship.attached === false) {
      state = t("分离中");
    }
    setTextIfChanged(cell.state, state);
    cell.state.classList.toggle("danger", dead);
    const hullWidth = `${hull}%`;
    const energyWidth = `${energy}%`;
    if (cell.hullFill.style.width !== hullWidth) cell.hullFill.style.width = hullWidth;
    cell.hullFill.classList.toggle("low", !dead && hull <= 30);
    if (cell.enFill.style.width !== energyWidth) cell.enFill.style.width = energyWidth;
    setTextIfChanged(cell.hullPct, hullWidth);
    setTextIfChanged(cell.enPct, energyWidth);
  }
}

// 队友只读舰况：仅展示同阵营盟友状态并切换只读查看焦点 inspectedSeat，绝不改变操控席位或自身选舰。
export function renderAllyRoster(
  ui: AllyRoster, battleView: Pick<BattleView, "spectating" | "teams" | "inspectedSeat" | "controlledSeat"> | null | undefined,
  opts: { readonly onInspectSeat?: (seat: string) => void } = {},
): void {
  const section = ui.allyFleetSection;
  const roster = ui.allyFleetRoster;
  const detail = ui.allyInspectDetail;
  if (!section || !roster) {
    return;
  }
  const allyEntries = !battleView || battleView.spectating
    ? []
    : battleView.teams.filter((entry) => entry.isAlly);
  if (allyEntries.length === 0) {
    section.hidden = true;
    roster.innerHTML = "";
    if (detail) {
      detail.hidden = true;
      detail.innerHTML = "";
    }
    return;
  }

  section.hidden = false;
  const inspectedSeat = battleView!.inspectedSeat && battleView!.inspectedSeat !== battleView!.controlledSeat
    ? battleView!.inspectedSeat
    : null;
  const onInspectSeat = typeof opts.onInspectSeat === "function" ? opts.onInspectSeat : null;
  const existingKeys = Array.from(roster.children).map((node) => (node as HTMLElement).dataset.allySeat);
  const nextKeys = allyEntries.map((entry) => entry.seat);
  const structureChanged = existingKeys.length !== nextKeys.length
    || existingKeys.some((seat, index) => seat !== nextKeys[index]);

  if (structureChanged) {
    roster.innerHTML = "";
    for (const entry of allyEntries) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "ally-fleet-btn";
      button.dataset.allySeat = entry.seat;
      button.setAttribute("role", "listitem");
      const meta = document.createElement("span");
      meta.className = "ally-fleet-meta";
      const dot = document.createElement("span");
      dot.className = "ally-fleet-dot";
      const name = document.createElement("span");
      name.className = "ally-fleet-name";
      meta.append(dot, name);
      const summary = document.createElement("span");
      summary.className = "ally-fleet-summary";
      button.append(meta, summary);
      if (onInspectSeat) {
        button.addEventListener("click", () => onInspectSeat(entry.seat));
      }
      roster.append(button);
    }
  }

  for (let index = 0; index < allyEntries.length; index += 1) {
    const entry = allyEntries[index];
    const button = roster.children[index];
    if (!button) continue;
    const team = entry.team;
    const aliveCount = (["main", "sub1", "sub2"] as const).filter((key) => team?.ships?.[key]?.alive).length;
    const hullPct = Math.round((Number(team?.hullRatio) || 0) * 100);
    const active = inspectedSeat === entry.seat;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
    const dot = button.querySelector<HTMLElement>(".ally-fleet-dot");
    if (dot && dot.style.background !== entry.color) dot.style.background = entry.color;
    const nameEl = button.querySelector(".ally-fleet-name");
    setTextIfChanged(nameEl, `${entry.seat} · ${team?.name || entry.seat}`);
    const summaryEl = button.querySelector(".ally-fleet-summary");
    setTextIfChanged(summaryEl, `${aliveCount}/3 · ${hullPct}%`);
  }

  if (!detail) return;
  const inspectedEntry = inspectedSeat ? allyEntries.find((entry) => entry.seat === inspectedSeat) : null;
  if (!inspectedEntry) {
    detail.hidden = true;
    if (detail.childElementCount > 0) detail.innerHTML = "";
    return;
  }

  detail.hidden = false;
  const rowSpecs: AllyRow[] = [];
  for (const slotKey of ["main", "sub1", "sub2"] as const) {
    const ship = inspectedEntry.team?.ships?.[slotKey];
    const dead = !ship?.alive;
    let rightText = "—";
    if (ship) {
      if (dead) {
        rightText = t("已击沉");
      } else {
        const hpPct = Math.round((Number(ship.hp) / Math.max(1, Number(ship.maxHp))) * 100);
        rightText = `${t("舰体")}${hpPct}% · ${t("能量")}${energyPercentForShip(ship)}%`;
      }
    }
    rowSpecs.push({
      key: `slot:${slotKey}`,
      slot: slotKey,
      extraShipId: null,
      dead,
      leftText: `${fleetSlotLabel(slotKey)} ${ship ? shipCharacterName(ship) : "—"}`,
      rightText,
    });
  }
  for (const extra of inspectedEntry.team?.extraShips || []) {
    if (!extra?.alive) continue;
    const hpPct = Math.round((Number(extra.hp) / Math.max(1, Number(extra.maxHp))) * 100);
    rowSpecs.push({
      key: `extra:${String(extra.id ?? "")}`,
      slot: null,
      extraShipId: String(extra.id ?? ""),
      dead: false,
      leftText: `${t("额外")} ${shipCharacterName(extra)}`,
      rightText: `${t("舰体")}${hpPct}%`,
    });
  }

  // 复用既有详情节点，避免 10Hz 刷新时反复 innerHTML 清空重建 DOM。
  let head = detail.querySelector(":scope > .ally-inspect-head");
  let list = detail.querySelector(":scope > .ally-inspect-ships");
  if (!head || !list) {
    detail.innerHTML = "";
    head = document.createElement("div");
    head.className = "ally-inspect-head";
    const title = document.createElement("strong");
    const tag = document.createElement("span");
    head.append(title, tag);
    list = document.createElement("div");
    list.className = "ally-inspect-ships";
    detail.append(head, list);
  }
  setTextIfChanged(head.children[0], `${inspectedEntry.seat} · ${inspectedEntry.team?.name || inspectedEntry.seat}`);
  setTextIfChanged(head.children[1], t("只读"));

  const existingRowKeys = Array.from(list.children).map((node) => (node as HTMLElement).dataset.inspectKey);
  const rowsChanged = existingRowKeys.length !== rowSpecs.length
    || existingRowKeys.some((key, index) => key !== rowSpecs[index].key);
  if (rowsChanged) {
    list.innerHTML = "";
    for (const spec of rowSpecs) {
      const row = document.createElement("div");
      row.className = "ally-inspect-ship";
      row.dataset.inspectKey = spec.key;
      if (spec.slot) row.dataset.slot = spec.slot;
      if (spec.extraShipId !== null) row.dataset.extraShipId = spec.extraShipId;
      const left = document.createElement("span");
      const right = document.createElement("span");
      row.append(left, right);
      list.append(row);
    }
  }
  for (let index = 0; index < rowSpecs.length; index += 1) {
    const spec = rowSpecs[index];
    const row = list.children[index];
    if (!row) continue;
    row.classList.toggle("is-destroyed", spec.dead);
    setTextIfChanged(row.children[0], spec.leftText);
    setTextIfChanged(row.children[1], spec.rightText);
  }
}
