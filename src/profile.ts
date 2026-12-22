import { gameStorageKey, IS_TEST_BUILD } from "./deployment.js";
import { AI_DIFFICULTY_IDS, type AI_HANDICAPS } from "../shared/game/ai/params/difficulty.js";
// ═══════════════════════════════════════════════════════════════
// 统一玩家档案（Player Profile）
// 单一事实来源：昵称 + 出战编队 + 阵营，全部模式共享。
// 取代此前割裂的三套存储：
//   - 单机   haruhi-player-loadout-v2
//   - 在线   haruhi-online-loadout-v2（+ 昵称 cookie）
//   - 调试   按 A/B 座位各存一份
// 首次读取时会自动从旧存储迁移，保证老玩家数据不丢。
// 本模块不操作具体 DOM，只负责读写与归一化，可被任意前端模块复用。
// ═══════════════════════════════════════════════════════════════

import { DEFAULT_TEAM_LOADOUT, cloneLoadout, normalizeLoadout } from "../shared/game/characters/catalog.js";

const PROFILE_KEY = gameStorageKey("haruhi-profile-v1");

// 旧版存储键，仅用于一次性迁移
const LEGACY_SOLO_LOADOUT_KEY = "haruhi-player-loadout-v2";
const LEGACY_ONLINE_LOADOUT_KEY = "haruhi-online-loadout-v2";
const LEGACY_NICKNAME_COOKIE = "haruhi_online_nickname";

export const FACTIONS = ["blue", "red"] as const;

export type Faction = typeof FACTIONS[number];
export type Difficulty = keyof typeof AI_HANDICAPS;
export type Loadout = Record<keyof typeof DEFAULT_TEAM_LOADOUT, string>;
export interface PlayerProfile {
  clientId: string;
  nickname: string;
  loadout: Loadout;
  faction: Faction;
}

type CloneLoadout = (loadout: Loadout) => Loadout;
type StoredProfile = Partial<Record<keyof PlayerProfile, unknown>>;

const NICKNAME_MAX = 32;

function createClientId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `client-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

function sanitizeClientId(value: unknown) {
  return String(value || "").trim().slice(0, 160);
}

function hasStorage() {
  return typeof window !== "undefined" && !!window.localStorage;
}

function safeParse(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (_error) {
    return null;
  }
}

function readLegacyCookie(key: string) {
  if (typeof document === "undefined" || !document.cookie) return "";
  const target = `${key}=`;
  for (const item of document.cookie.split(";")) {
    const token = item.trim();
    if (token.startsWith(target)) {
      try {
        return decodeURIComponent(token.slice(target.length));
      } catch (_error) {
        return "";
      }
    }
  }
  return "";
}

export function sanitizeNickname(name: unknown) {
  return Array.from(String(name || "")
    .replace(/\s+/g, " ")
    .trim())
    .slice(0, NICKNAME_MAX)
    .join("");
}

export function sanitizeFaction(faction: unknown): Faction {
  return (FACTIONS as readonly unknown[]).includes(faction) ? faction as Faction : "blue";
}

function defaultProfile(): PlayerProfile {
  return {
    clientId: createClientId(),
    nickname: "",
    loadout: cloneLoadout(DEFAULT_TEAM_LOADOUT),
    faction: "blue",
  };
}

// 把任意输入归一化为合法 profile
function normalizeProfile(raw: unknown): PlayerProfile {
  const base = defaultProfile();
  if (!raw || typeof raw !== "object") return base;
  return {
    clientId: sanitizeClientId((raw as StoredProfile).clientId) || base.clientId,
    nickname: sanitizeNickname((raw as StoredProfile).nickname),
    loadout: normalizeLoadout((raw as StoredProfile).loadout || {}, DEFAULT_TEAM_LOADOUT),
    faction: sanitizeFaction((raw as StoredProfile).faction),
  };
}

// 从旧版割裂存储拼出一份初始 profile（仅在没有新键时调用一次）
function migrateFromLegacy() {
  const profile = defaultProfile();
  if (!hasStorage() || IS_TEST_BUILD) return profile;

  // 编队：优先单机存档，其次在线存档
  const soloRaw = safeParse(window.localStorage.getItem(LEGACY_SOLO_LOADOUT_KEY));
  const onlineRaw = safeParse(window.localStorage.getItem(LEGACY_ONLINE_LOADOUT_KEY));
  if (soloRaw) {
    profile.loadout = normalizeLoadout(soloRaw, DEFAULT_TEAM_LOADOUT);
  } else if (onlineRaw) {
    profile.loadout = normalizeLoadout(onlineRaw, DEFAULT_TEAM_LOADOUT);
  }

  // 昵称：来自在线 cookie
  profile.nickname = sanitizeNickname(readLegacyCookie(LEGACY_NICKNAME_COOKIE));

  return profile;
}

let cache: PlayerProfile | null = null;

function persist() {
  if (!hasStorage() || !cache) return;
  try {
    window.localStorage.setItem(PROFILE_KEY, JSON.stringify(cache));
  } catch (_error) {
    // 忽略存储失败（隐私模式等）
  }
}

function ensureLoaded() {
  if (cache) return cache;
  if (!hasStorage()) {
    cache = defaultProfile();
    return cache;
  }
  const existing = safeParse(window.localStorage.getItem(PROFILE_KEY));
  if (existing) {
    cache = normalizeProfile(existing);
    persist(); // 老档案首次读取时补齐匿名统计标识。
  } else {
    cache = migrateFromLegacy();
    persist(); // 落盘新键，之后不再触发迁移
  }
  return cache;
}

// ── 公开 API ──

export function getProfile(): PlayerProfile {
  const p = ensureLoaded();
  return {
    clientId: p.clientId,
    nickname: p.nickname,
    loadout: (cloneLoadout as CloneLoadout)(p.loadout),
    faction: p.faction,
  };
}

export function saveProfile(patch: Partial<PlayerProfile> = {}) {
  const p = ensureLoaded();
  if ("nickname" in patch) p.nickname = sanitizeNickname(patch.nickname);
  if ("clientId" in patch) p.clientId = sanitizeClientId(patch.clientId) || p.clientId;
  if ("loadout" in patch) p.loadout = normalizeLoadout(patch.loadout || {}, DEFAULT_TEAM_LOADOUT);
  if ("faction" in patch) p.faction = sanitizeFaction(patch.faction);
  persist();
  return getProfile();
}

export function getLoadout(): Loadout {
  return (cloneLoadout as CloneLoadout)(ensureLoaded().loadout);
}

export function setLoadout(loadout: Loadout) {
  saveProfile({ loadout });
  return getLoadout();
}

export function getNickname() {
  return ensureLoaded().nickname;
}

export function getClientId() {
  return ensureLoaded().clientId;
}

export function setNickname(name: string) {
  saveProfile({ nickname: name });
  return getNickname();
}

export function getFaction() {
  return ensureLoaded().faction;
}

export function setFaction(faction: Faction) {
  saveProfile({ faction });
  return getFaction();
}

// ── 单人 AI 难度(独立存储,默认普通)──
const DIFFICULTY_KEY = gameStorageKey("haruhi-ai-difficulty-v1");
export const AI_DIFFICULTIES = AI_DIFFICULTY_IDS as readonly Difficulty[];
const DEFAULT_DIFFICULTY = "normal";

export function getDifficulty(): Difficulty {
  if (!hasStorage()) return DEFAULT_DIFFICULTY;
  const v = window.localStorage.getItem(DIFFICULTY_KEY);
  // 上一版单独的强化学习档合并到极限，下一次主动选择时保存正式标识。
  if (v === "fleet") return "master";
  return (AI_DIFFICULTIES as readonly (string | null)[]).includes(v) ? v as Difficulty : DEFAULT_DIFFICULTY;
}

export function setDifficulty(level: Difficulty) {
  if (!hasStorage() || !AI_DIFFICULTIES.includes(level)) return getDifficulty();
  window.localStorage.setItem(DIFFICULTY_KEY, level);
  return level;
}
