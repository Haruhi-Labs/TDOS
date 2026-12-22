import { characterPresentation } from "../character-presentation.js";
import { CHARACTER_ORDER, DEFAULT_TEAM_LOADOUT, normalizeLoadout } from "../../shared/game/characters/catalog.js";
import {
  getLoadout,
  getNickname as getProfileNickname,
  setLoadout,
  setNickname as setProfileNickname,
} from "../profile.js";
import { slotLabel as localizedSlotLabel, t } from "../i18n.js";
import { getGameIdentity } from "../identity.js";
import type { Loadout } from "../profile.js";

type ProfileUi = {
  onlineLoadoutPreview?: HTMLElement | null;
  onlineMainRole?: HTMLSelectElement | null;
  onlineSub1Role?: HTMLSelectElement | null;
  onlineSub2Role?: HTMLSelectElement | null;
  shipSwitchButtons: Iterable<HTMLElement>;
  onlineNicknameValue?: HTMLElement | null;
  playerNameInput?: HTMLInputElement | null;
  applyNameBtn?: HTMLButtonElement | null;
};

const NICKNAME_COOKIE_KEY = "haruhi_online_nickname";
const NICKNAME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

function sanitizeNickname(name: unknown) {
  return Array.from(String(name || "")
    .replace(/\s+/g, " ")
    .trim())
    .slice(0, 32)
    .join("");
}

function readCookie(key: string) {
  const target = `${key}=`;
  const list = document.cookie ? document.cookie.split(";") : [];
  for (const item of list) {
    const token = item.trim();
    if (token.startsWith(target)) {
      return decodeURIComponent(token.slice(target.length));
    }
  }
  return "";
}

function writeCookie(key: string, value: string, maxAgeSeconds: number) {
  const secureFlag = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${key}=${encodeURIComponent(value)}; Max-Age=${maxAgeSeconds}; Path=/; SameSite=Lax${secureFlag}`;
}

export function readStoredLoadout() {
  return getLoadout();
}

export function storeLoadout(loadout: Loadout) {
  setLoadout(loadout);
}

export function createOnlineProfileController({ ui, getPlayerLoadout }: { ui: ProfileUi; getPlayerLoadout: () => Loadout }) {
  function roleSummaryLine(slotKey: keyof Loadout, characterId: string) {
    const def = characterPresentation(characterId)!;
    const stat = def.stats;
    return `${localizedSlotLabel(slotKey)} ${def.shortName} | ${t("舰体")}${stat.hp} | ${t("能量")}${stat.energy} | ${t("航速")}${stat.speed} | ${t("机动")}${stat.turnRate.toFixed(2)}`;
  }

  function renderLoadoutPreview(loadout: Loadout) {
    if (!ui.onlineLoadoutPreview) return;
    ui.onlineLoadoutPreview.innerHTML = "";
    for (const slotKey of ["main", "sub1", "sub2"] as const) {
      const row = document.createElement("div");
      row.textContent = roleSummaryLine(slotKey, loadout[slotKey]);
      ui.onlineLoadoutPreview.append(row);
    }
  }

  function updateShipSwitchLabels(loadout: Loadout) {
    const labelMap = {
      main: `${localizedSlotLabel("main", "short")} ${characterPresentation(loadout.main)!.shortName}`,
      sub1: `${localizedSlotLabel("sub1", "short")} ${characterPresentation(loadout.sub1)!.shortName}`,
      sub2: `${localizedSlotLabel("sub2", "short")} ${characterPresentation(loadout.sub2)!.shortName}`,
    };
    for (const button of ui.shipSwitchButtons) {
      button.textContent = labelMap[button.dataset.ship as keyof Loadout] || button.textContent;
    }
  }

  function syncLoadoutControls(loadout: Loadout) {
    if (ui.onlineMainRole) ui.onlineMainRole.value = loadout.main;
    if (ui.onlineSub1Role) ui.onlineSub1Role.value = loadout.sub1;
    if (ui.onlineSub2Role) ui.onlineSub2Role.value = loadout.sub2;
    renderLoadoutPreview(loadout);
    updateShipSwitchLabels(loadout);
  }

  function populateLoadoutControls() {
    for (const select of [ui.onlineMainRole, ui.onlineSub1Role, ui.onlineSub2Role]) {
      if (!select) continue;
      select.innerHTML = "";
      for (const characterId of CHARACTER_ORDER) {
        const def = characterPresentation(characterId)!;
        const option = document.createElement("option");
        option.value = characterId;
        option.textContent = `${def.shortName} · ${def.title}`;
        select.append(option);
      }
    }
    syncLoadoutControls(getPlayerLoadout());
  }

  function readLoadoutFromControls() {
    const current = getPlayerLoadout();
    return normalizeLoadout(
      {
        main: ui.onlineMainRole ? ui.onlineMainRole.value : current.main,
        sub1: ui.onlineSub1Role ? ui.onlineSub1Role.value : current.sub1,
        sub2: ui.onlineSub2Role ? ui.onlineSub2Role.value : current.sub2,
      },
      DEFAULT_TEAM_LOADOUT,
    );
  }

  function updateNicknameDisplay(name: string) {
    if (ui.onlineNicknameValue) {
      ui.onlineNicknameValue.textContent = t("昵称：{name}", { name: name || "-" });
    }
  }

  function setNickname(name: string, options: { persist?: boolean } = {}) {
    const { persist = true } = options;
    const accountNickname = getGameIdentity().user?.nickname;
    const safeName = sanitizeNickname(accountNickname || name);
    if (ui.playerNameInput) ui.playerNameInput.value = safeName;
    if (ui.playerNameInput) ui.playerNameInput.disabled = Boolean(accountNickname);
    if (ui.applyNameBtn) ui.applyNameBtn.disabled = Boolean(accountNickname);
    updateNicknameDisplay(safeName);
    if (persist && safeName && !accountNickname) {
      setProfileNickname(safeName);
      writeCookie(NICKNAME_COOKIE_KEY, safeName, NICKNAME_COOKIE_MAX_AGE);
    }
    return safeName;
  }

  function initializeNickname() {
    const savedName = sanitizeNickname(
      getGameIdentity().user?.nickname || getProfileNickname() || readCookie(NICKNAME_COOKIE_KEY),
    );
    const fallbackName = t("玩家{num}", { num: Math.floor(Math.random() * 900 + 100) });
    return setNickname(savedName || fallbackName, { persist: true });
  }

  return {
    initializeNickname,
    populateLoadoutControls,
    readLoadoutFromControls,
    setNickname,
    syncLoadoutControls,
    updateShipSwitchLabels,
  };
}
