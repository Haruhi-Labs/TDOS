import { gameStorageKey } from "./deployment.js";
import type { CharacterField, SkillField } from "./i18n/character-text.js";
import { CHARACTER_TEXT, MESSAGES } from "./i18n/catalog.js";
import { BUNNY_VIEW_PARAMS } from "../shared/game/characters/bunny-haruhi/view-params.js";

const STORAGE_KEY = gameStorageKey("haruhi-locale-v1");

export const SUPPORTED_LOCALES = Object.freeze({
  zh: { code: "zh", label: "中文", nativeName: "中文", htmlLang: "zh-CN", timeLocale: "zh-CN" },
  ja: { code: "ja", label: "日本語", nativeName: "日本語", htmlLang: "ja-JP", timeLocale: "ja-JP" },
  en: { code: "en", label: "English", nativeName: "English", htmlLang: "en", timeLocale: "en-US" },
} as const);

export type Locale = keyof typeof SUPPORTED_LOCALES;
export type SkillMode = "flagship" | "sub";
type TranslationArgs = Readonly<Record<string, unknown>>;
type LabelStyle = "long" | "short" | "tiny";
type ShipLabel = {
  key?: string;
  slotKey?: string;
  characterId?: string | null;
  characterName?: string;
};
type FloatingLabel = {
  textKey?: string | null;
  textArgs?: TranslationArgs | null;
  text?: string;
};

let currentLocale: Locale | null = null;

function canUseStorage() {
  return typeof window !== "undefined" && Boolean(window.localStorage);
}

function normalizeLocale(locale: unknown): Locale | null {
  const raw = String(locale || "").toLowerCase();
  if (raw.startsWith("ja")) return "ja";
  if (raw.startsWith("en")) return "en";
  if (raw.startsWith("zh")) return "zh";
  return null;
}

function detectLocale(): Locale {
  if (typeof navigator !== "undefined") {
    const langs = Array.isArray(navigator.languages) && navigator.languages.length
      ? navigator.languages
      : [navigator.language];
    for (const lang of langs) {
      const normalized = normalizeLocale(lang);
      if (normalized) return normalized;
    }
  }
  return "zh";
}

function readStoredLocale() {
  if (!canUseStorage()) return null;
  try {
    return normalizeLocale(window.localStorage.getItem(STORAGE_KEY));
  } catch (_error) {
    return null;
  }
}

function writeStoredLocale(locale: Locale) {
  if (!canUseStorage()) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, locale);
  } catch (_error) {
    // 忽略存储失败。
  }
}

function interpolate(template: string, args: TranslationArgs = {}) {
  return String(template).replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) => {
    if (!(key in args)) return match;
    return String(args[key]);
  });
}

export function getLocale(): Locale {
  if (!currentLocale) {
    currentLocale = readStoredLocale() || detectLocale();
  }
  return currentLocale;
}

export function getLocaleInfo(locale = getLocale()) {
  return SUPPORTED_LOCALES[locale] || SUPPORTED_LOCALES.zh;
}

export function t(source: string, args: TranslationArgs = {}) {
  const locale = getLocale();
  if (locale === "zh") return interpolate(source, args);
  return interpolate((MESSAGES[locale] && MESSAGES[locale][source]) || source, args);
}

export function formatSeconds(value: number, digits = 1) {
  const num = Number(value) || 0;
  return t("{value}秒", { value: num.toFixed(digits) });
}

export function formatClockTime(date = new Date()) {
  return date.toLocaleTimeString(getLocaleInfo().timeLocale, { hour12: false });
}

export function characterText(characterId: string | null | undefined, field: CharacterField = "name") {
  const locale = getLocale();
  const localized = CHARACTER_TEXT[locale]?.[characterId!] || CHARACTER_TEXT.zh[characterId!];
  if (!localized) return "";
  return localized[field] || CHARACTER_TEXT.zh[characterId!]?.[field] || "";
}

export function skillText(characterId: string | null | undefined, mode: SkillMode = "flagship", field: SkillField = "name") {
  const locale = getLocale();
  const localized = CHARACTER_TEXT[locale]?.[characterId!] || CHARACTER_TEXT.zh[characterId!];
  const zh = CHARACTER_TEXT.zh[characterId!];
  const key = mode === "sub" ? "subSkill" : "flagshipSkill";
  const text = localized?.[key]?.[field] || zh?.[key]?.[field] || "";
  return characterId === "bunny_haruhi" ? interpolate(text, BUNNY_VIEW_PARAMS) : text;
}

export function slotLabel(slotKey: string | undefined, style: LabelStyle = "long") {
  const map: Record<string, Record<LabelStyle, string>> = {
    main: { long: t("主舰"), short: t("主舰"), tiny: t("主") },
    sub1: { long: t("副舰一"), short: t("副一"), tiny: t("一") },
    sub2: { long: t("副舰二"), short: t("副二"), tiny: t("二") },
    wingman: { long: t("僚机"), short: t("僚机"), tiny: t("僚机") },
    scout: { long: t("侦察机"), short: t("侦察机"), tiny: t("侦察机") },
  };
  return map[slotKey!]?.[style] || map[slotKey!]?.long || slotKey || t("舰船");
}

export function splitLabel(level: number) {
  if (level <= 0) return t("编队");
  return level === 1 ? t("一级分离") : t("二级分离");
}

export function seatLabel(seat: string | null | undefined) {
  if (seat === "A") return t("A队");
  if (seat === "B") return t("B队");
  return seat ? String(seat) : "";
}

export function fleetSideLabel(seat: string | null | undefined) {
  if (seat === "A") return t("左翼舰队");
  if (seat === "B") return t("右翼舰队");
  return seat ? String(seat) : "";
}

export function sideLabel(sideId: string | null | undefined, fallbackIndex: number | null = null) {
  if (sideId === "side1") return t("第一阵营");
  if (sideId === "side2") return t("第二阵营");
  if (typeof sideId === "string" && /^side\d+$/.test(sideId)) {
    return `${t("阵营")} ${sideId.slice(4)}`;
  }
  if (sideId) return String(sideId);
  return Number.isInteger(fallbackIndex) ? `${t("阵营")} ${fallbackIndex! + 1}` : "";
}

export function roomFormatLabel(formatId: string | null | undefined) {
  if (formatId === "2v2") return t("2v2 组队战");
  if (formatId === "3v3") return t("3v3 组队战");
  if (formatId === "ffa") return t("多人混战");
  return t("1v1 对决");
}

export function characterName(characterId: string | null | undefined, fallback = "") {
  return characterText(characterId, "name") || fallback || characterId || "";
}

export function characterShortName(characterId: string | null | undefined, fallback = "") {
  return characterText(characterId, "shortName") || fallback || characterId || "";
}

export function shipDisplayName(ship: ShipLabel | null | undefined, style: "short" | "long" = "long") {
  if (!ship) return t("无");
  const role = slotLabel(ship.slotKey || ship.key, style === "short" ? "short" : "long");
  const name = characterName(ship.characterId, ship.characterName);
  return name ? `${role}·${name}` : role;
}

export function shipCharacterName(ship: ShipLabel | null | undefined) {
  if (!ship) return t("无");
  return characterName(ship.characterId, ship.characterName);
}

export function localizeFloatingText(label: FloatingLabel | null | undefined) {
  if (!label) return "";
  if (label.textKey) {
    return t(label.textKey, label.textArgs || {});
  }
  return translateServerText(label.text || "");
}

export function translateServerText(text: unknown, code = "") {
  if (code === "match_ended_left_win") {
    return t("对局结束，{seat}获胜，已返回大厅", { seat: fleetSideLabel("A") });
  }
  if (code === "match_ended_right_win") {
    return t("对局结束，{seat}获胜，已返回大厅", { seat: fleetSideLabel("B") });
  }
  const codeText: Record<string, string> = {
    room_closed: "房间已关闭",
    opponent_left: "对手离开房间",
    opponent_disconnected: "对手断开连接，房间已解散",
    already_in_room: "你已经在房间中",
    room_not_found: "房间不存在",
    room_not_joinable: "该房间不接受玩家加入",
    room_not_spectatable: "该房间不接受观战",
    room_not_waiting: "房间不在等待状态",
    room_not_running: "房间不在对战状态",
    room_full: "房间已满或不可加入",
    tournament_client_unsupported: "客户端不支持比赛房间，请刷新页面",
    bunny_ruleset_required: "兔女郎春日阵容需要所有玩家及观众刷新到当前规则版本",
    unsupported_room_format: "不支持的房间玩法格式",
    format_ai_unsupported: "该玩法格式暂不支持AI对战",
    multi_fleet_client_unsupported: "客户端不支持该多人玩法格式，请刷新页面",
    multi_fleet_ruleset_required: "多人玩法格式需要声明当前规则版本",
    invalid_side: "无效的阵营选择",
    side_full: "目标阵营已满",
    side_switch_unsupported: "当前玩法格式不支持切换阵营",
    side_switch_player_only: "只有已入座玩家可以切换阵营",
    side_switch_locked: "对局开始后不能切换阵营",
    tournament_host_left: "主持人离开，比赛房间已关闭",
    tournament_loadout_locked: "比赛开始后不能更换阵容",
    loadout_locked: "对局开始后不能更换阵容",
    tournament_player_only: "只有比赛选手可以设置就绪",
    ready_player_only: "只有已入座玩家可以设置就绪",
    invalid_ready_state: "就绪状态无效",
    tournament_host_only: "只有主持人可以开始比赛",
    room_owner_only: "只有房主可以开始对局",
    tournament_not_ready: "双方选手就绪后才能开始比赛",
    insufficient_players: "参战人数不足，无法开始对局",
    unbalanced_sides: "双方阵营人数不满足开局要求",
    players_not_ready: "所有参战玩家就绪后才能开始对局",
    player_left: "有玩家离开房间，倒计时已取消",
    player_disconnected: "有玩家断开连接，倒计时已取消",
    all_players_left: "所有参战玩家已离线，房间已关闭",
    no_controllable_fleet: "已无玩家可继续操作，房间已关闭",
    seat_reclaim_unsupported: "无法恢复或接管已离线的席位",
    invalid_message_format: "消息格式错误",
    unknown_message_type: "未知消息类型",
    server_connection_limit: "服务器连接数已满",
    server_room_limit: "服务器房间数已满",
    server_active_room_limit: "服务器活跃对局已满",
    server_stream_capacity_limit: "服务器实时流容量已满",
    server_ai_seat_limit: "服务器AI席位容量已满",
    room_spectator_limit: "该房间观战人数已满",
    bot_fill_unsupported: "当前房间不支持AI填充",
    bot_manage_owner_only: "只有房主可以管理AI席位",
    bot_manage_host_only: "只有主持人可以管理AI席位",
    bot_manage_locked: "对局开始后不能修改AI席位",
    invalid_seat: "无效的席位选择",
    seat_occupied_by_player: "该席位已有玩家入座",
    invalid_bot_payload: "AI席位参数无效",
    invalid_bot_difficulty: "无效的AI难度",
    match_ended_draw: "对局结束，已返回大厅",
  };
  if (codeText[code]) {
    return t(codeText[code]);
  }
  const raw = String(text || "");
  if (!raw) return raw;
  const simple: Record<string, string> = {
    "房间已关闭": t("房间已关闭"),
    "对手离开房间": t("对手离开房间"),
    "对手断开连接，房间已解散": t("对手断开连接，房间已解散"),
    "你已经在房间中": t("你已经在房间中"),
    "房间不存在": t("房间不存在"),
    "该房间不接受玩家加入": t("该房间不接受玩家加入"),
    "该房间不接受观战": t("该房间不接受观战"),
    "房间不在等待状态": t("房间不在等待状态"),
    "房间不在对战状态": t("房间不在对战状态"),
    "房间已满或不可加入": t("房间已满或不可加入"),
    "不支持的房间玩法格式": t("不支持的房间玩法格式"),
    "该玩法格式暂不支持AI对战": t("该玩法格式暂不支持AI对战"),
    "客户端不支持该多人玩法格式，请刷新页面": t("客户端不支持该多人玩法格式，请刷新页面"),
    "多人玩法格式需要声明当前规则版本": t("多人玩法格式需要声明当前规则版本"),
    "无效的阵营选择": t("无效的阵营选择"),
    "目标阵营已满": t("目标阵营已满"),
    "当前玩法格式不支持切换阵营": t("当前玩法格式不支持切换阵营"),
    "只有已入座玩家可以切换阵营": t("只有已入座玩家可以切换阵营"),
    "对局开始后不能切换阵营": t("对局开始后不能切换阵营"),
    "对局开始后不能更换阵容": t("对局开始后不能更换阵容"),
    "只有已入座玩家可以设置就绪": t("只有已入座玩家可以设置就绪"),
    "只有房主可以开始对局": t("只有房主可以开始对局"),
    "参战人数不足，无法开始对局": t("参战人数不足，无法开始对局"),
    "双方阵营人数不满足开局要求": t("双方阵营人数不满足开局要求"),
    "所有参战玩家就绪后才能开始对局": t("所有参战玩家就绪后才能开始对局"),
    "有玩家离开房间，倒计时已取消": t("有玩家离开房间，倒计时已取消"),
    "有玩家断开连接，倒计时已取消": t("有玩家断开连接，倒计时已取消"),
    "所有参战玩家已离线，房间已关闭": t("所有参战玩家已离线，房间已关闭"),
    "已无玩家可继续操作，房间已关闭": t("已无玩家可继续操作，房间已关闭"),
    "无法恢复或接管已离线的席位": t("无法恢复或接管已离线的席位"),
    "服务器连接数已满": t("服务器连接数已满"),
    "服务器房间数已满": t("服务器房间数已满"),
    "服务器活跃对局已满": t("服务器活跃对局已满"),
    "服务器实时流容量已满": t("服务器实时流容量已满"),
    "服务器AI席位容量已满": t("服务器AI席位容量已满"),
    "该房间观战人数已满": t("该房间观战人数已满"),
    "当前房间不支持AI填充": t("当前房间不支持AI填充"),
    "只有房主可以管理AI席位": t("只有房主可以管理AI席位"),
    "只有主持人可以管理AI席位": t("只有主持人可以管理AI席位"),
    "对局开始后不能修改AI席位": t("对局开始后不能修改AI席位"),
    "无效的席位选择": t("无效的席位选择"),
    "该席位已有玩家入座": t("该席位已有玩家入座"),
    "AI席位参数无效": t("AI席位参数无效"),
    "无效的AI难度": t("无效的AI难度"),
    "消息格式错误": t("消息格式错误"),
    "未知消息类型": t("未知消息类型"),
    "空位": t("空位"),
    "统合思念体AI": t("统合思念体AI"),
  };
  if (simple[raw]) return simple[raw];
  const botName = raw.match(/^统合思念体AI(?:\s+([A-Za-z0-9_-]+))?$/);
  if (botName) {
    return botName[1] ? `${t("统合思念体AI")} ${botName[1]}` : t("统合思念体AI");
  }
  const ended = raw.match(/^对局结束，(.+)获胜，已返回大厅$/);
  if (ended) {
    const seat = ended[1] === "左翼舰队" ? fleetSideLabel("A") : ended[1] === "右翼舰队" ? fleetSideLabel("B") : ended[1];
    return t("对局结束，{seat}获胜，已返回大厅", { seat });
  }
  if (raw === "对局结束，已返回大厅") {
    return t("对局结束，已返回大厅");
  }
  return raw;
}

export function languageSelectorHTML(className = "language-select") {
  const locale = getLocale();
  const options = Object.values(SUPPORTED_LOCALES)
    .map((info) => `<option value="${info.code}"${info.code === locale ? " selected" : ""}>${info.nativeName}</option>`)
    .join("");
  return `
    <label class="${className}">
      <span>${t("语言")}</span>
      <select data-language-select aria-label="${t("语言")}">${options}</select>
    </label>
  `;
}

export function bindLanguageSelector(root: ParentNode = document) {
  const selects = Array.from(root.querySelectorAll<HTMLSelectElement>("[data-language-select]"));
  for (const select of selects) {
    select.value = getLocale();
    select.addEventListener("change", () => {
      setLocale(select.value);
    });
  }
}

function applyDocumentLocale() {
  const info = getLocaleInfo();
  if (typeof document === "undefined") return;
  document.documentElement.lang = info.htmlLang;
  document.title = t("射手座之日");
  const boot = document.querySelector(".boot-splash");
  if (boot) boot.textContent = t("载入中…");
}

export function setLocale(locale: string, options: { force?: boolean; notify?: boolean } = {}) {
  const next = normalizeLocale(locale) || "zh";
  if (next === currentLocale && !options.force) return next;
  currentLocale = next;
  writeStoredLocale(next);
  applyDocumentLocale();
  if (typeof window !== "undefined" && options.notify !== false) {
    window.dispatchEvent(new CustomEvent("haruhi:locale-change", { detail: { locale: next } }));
  }
  return next;
}

export function initI18n() {
  currentLocale = readStoredLocale() || detectLocale();
  applyDocumentLocale();
  return currentLocale;
}
