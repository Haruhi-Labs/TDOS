import type { Loadout } from "./profile.js";
import type { MatchAction, ShipKey } from "../shared/protocol/match-actions.js";
import type { BattleState, BattleShip, BattleTeam, BattleOutcome } from "../shared/protocol/battle-state.types.js";
import type { OnlineRoom, LobbyRoom } from "./online/room-readiness.js";
import type { SnapshotMessage } from "./online/snapshot-transport.js";
import type { RoomFormatId } from "../shared/protocol/room-formats.js";
import { copyPlainData, freezePlainData } from "../shared/data/plain-data.js";
import { DEFAULT_TEAM_LOADOUT, cloneLoadout, normalizeLoadout } from "../shared/game/characters/catalog.js";
import { DEFAULT_WORLD_SIZE } from "../shared/game/foundation/constants.js";
import { SCOUT_LAUNCH_COST } from "../shared/game/rules/combat-rules.js";
import { clamp, distance } from "../shared/game/foundation/math.js";
import { MATCH_ACTION_TYPES, matchActions } from "../shared/protocol/match-actions.js";
import { getRoomFormat } from "../shared/protocol/room-formats.js";
import { createOnlineStateSync } from "./online/state-sync.js";
import { bindDirectorCameraInput } from "./battle/director-camera.js";
import { buildServerUrlCandidates, defaultServerUrl } from "./online/connection-target.js";
import { createOnlineLobbyView } from "./online/lobby-view.js";
import {
  CLIENT_ROOM_FORMATS,
  roomFormatDescription,
} from "./online/room-readiness.js";
import {
  createOnlineProfileController,
  readStoredLoadout,
  storeLoadout,
} from "./online/profile-controller.js";
import { createOnlineResultView } from "./online/result-view.js";
import {
  createOnlineSnapshotTransport,
} from "./online/snapshot-transport.js";
import { createThrottleCommandState } from "./online/throttle-command-state.js";
import { createTournamentView } from "./online/tournament-view.js";
import { createSpectatorView } from "./online/spectator-view.js";

import { getFaction } from "./profile.js";

// 联机选角与单机共用同一套「翻书选角」覆盖层;立绘绘制与单机同源
import { createCharacterSelect, drawInGamePortrait } from "./character-select.js";
import { startStarfield } from "./starfield.js";
import { showConfirm } from "./confirm-dialog.js";
import { enhanceCustomSelect } from "./custom-select.js";
import {
  createShipDestructionEffects,
  resetShipDestructionEffects,
} from "./ship-destruction-effects.js";
import {
  CAMERA_ZOOM_MIN,
  CAMERA_ZOOM_MAX,
  createBattleCamera,
  prefersMobileBattleMode,
} from "./battle/camera.js";
import { routeHandleAtPoint, zoneFromPoint } from "./battle/input.js";
import {
  isControlledShipKey,
  isShipControlLocked,
  isShipSelectable,
  resolveSelectedShipKey,
} from "./battle/ship-selection.js";
import {
  syncThrottleGearControls,
  throttleGearFromShortcut,
  throttleValueForGear,
} from "./battle/throttle.js";
import {
  currentFlagshipMeta,
  currentSubMeta,
  energyPercentForShip,
  renderAllyRoster,
  renderFleetRoster,
  syncMobileHud,
  updateSkillButtons,
} from "./battle/hud.js";
import { battleViewTemplate } from "./battle/template.js";
import { createRemoteBattleActionTransport } from "./battle/action-transport.js";
import { createMobileScoutJoystick } from "./battle/scout-joystick.js";
import {
  drawBackground,
  drawBattleCountdown,
  drawBattleWorld,
  drawMinimap,
  drawNoDataHint,
} from "./battle/render.js";
import {
  createBattleView,
  isTeamEliminated,
  teamBySeatStrict,
} from "./battle/battle-view.js";
import {
  formatClockTime,
  roomFormatLabel,
  shipCharacterName,
  shipDisplayName,
  sideLabel,
  splitLabel as localizedSplitLabel,
  t,
  translateServerText,
} from "./i18n.js";
import { createNativeBattleRenderer } from "./battle/native-webgl-renderer.js";
import { createStatusEffectTooltip } from "./battle/status-effects.js";
import { statisticsProfile } from "./statistics-client.js";
import {
  getGameIdentity,
  requestGameIdentityTicket,
} from "./identity.js";

type ShipButton = HTMLButtonElement & { dataset: DOMStringMap & { ship: ShipKey } };
type Point = { x: number; y: number };
type Route = NonNullable<BattleShip["route"]>;
type Stars = (Point & { r: number; p: number })[];
type DisplayState = BattleState & {
  selectedShips?: Readonly<Record<string, ShipKey>>;
  outcome?: BattleOutcome | null;
  winnerSeat?: string | null;
  formatId?: RoomFormatId;
};
type RouteOverride = { seq: number; route: Route; createdAtMs: number; ackedAtMs: number | null };
type RoomUpdate = {
  room?: OnlineRoom | null;
  self?: { seat: string | null; sideId?: string; spectating?: boolean; isHost?: boolean; isOwner?: boolean; loadout?: Loadout };
};
type OnlineApp = {
  ws: WebSocket | null;
  connected: boolean;
  playerId: string | null;
  room: (OnlineRoom & { countdownEndsAt?: number }) | null;
  seat: string | null;
  sideId: string | null;
  inspectedSeat: string | null;
  spectating: boolean;
  isRoomHost: boolean;
  isRoomOwner: boolean;
  selectedFormatId: RoomFormatId;
  cachedRooms: LobbyRoom[];
  supportsTournamentRooms: boolean;
  seq: number;
  ackSeq: number;
  throttle: number;
  routeOverrides: Map<string, RouteOverride>;
  suppressClick: boolean;
  lastRenderState: BattleState | null;
  lastMatchPhase: BattleState["phase"] | null;
  lastWinnerSeat: string | null;
  lastOutcome: OnlineRoom["outcome"] | Exclude<Parameters<NonNullable<Parameters<typeof createOnlineResultView>[0]["onWinner"]>>[0], string> | null;
  lastHudRefreshMs?: number;
  connectAttemptId: number;
  playerLoadout: Loadout;
  selectedShipKey: ShipKey;
  selectedZoneId: number;
  pointer: Point;
  drag: { handle: "control" | "end"; shipKey: ShipKey; lastSentAt: number } | null;
  pendingSubSkillAim: { shipKey: Exclude<ShipKey, "main"> } | null;
  destructionEffects: ReturnType<typeof createShipDestructionEffects>;
  mobileMode: boolean;
  stars: Stars;
};
type PageUi = Record<"mobileShipButtons" | "shipSwitchButtons", ShipButton[]> &
  Record<
    "serverTargetValue" | "connectionValue" | "pingValue" | "jitterValue" | "interpValue"
    | "roomFormatDropdown" | "roomFormatMeta" | "lobbyNotice" | "roomList" | "roomSummary"
    | "roomStagingPanel" | "battleControls" | "seatValue" | "hullValue" | "energyValue"
    | "splitValue" | "zoneValue" | "powerValue" | "zoomValue" | "onlineLoadoutPreview"
    | "onlineNicknameValue" | "onlineLog" | "allyFleetSection" | "allyFleetRoster" | "allyInspectDetail"
    | "overlay" | "overlayTitle" | "lobbyView" | "battleView" | "mobileBattleHud"
    | "mobileBattleSummary" | "mobileBattleHint", HTMLElement> &
  Record<
    "connectBtn" | "disconnectBtn" | "applyNameBtn" | "createPublicBtn" | "createPrivateBtn"
    | "createAiRoomBtn" | "createTournamentBtn" | "joinCodeBtn" | "refreshRoomsBtn" | "leaveRoomBtn"
    | "zoomOutBtn" | "zoomInBtn" | "splitOneBtn" | "splitTwoBtn" | "scoutBtn"
    | "autoScoutBtn" | "flagshipBtn" | "subSkillBtn" | "applyLoadoutOnlineBtn" | "openFleetSelectBtn"
    | "overlayActionBtn" | "mobileCenterBtn" | "mobileZoomOutBtn" | "mobileZoomInBtn" | "mobileSplitOneBtn"
    | "mobileSplitTwoBtn" | "mobileScoutBtn" | "mobileAutoScoutBtn" | "mobileFlagshipBtn" | "mobileSubSkillBtn", HTMLButtonElement> &
  Record<"playerNameInput" | "joinCodeInput", HTMLInputElement> &
  Record<
    "roomFormatSelect" | "shipSelect" | "onlineMainRole" | "onlineSub1Role" | "onlineSub2Role", HTMLSelectElement> &
  { selectedValue: { textContent?: string | null } } &
  Record<"powerGearButtons" | "mobileThrottleButtons", HTMLButtonElement[]> &
  { fleetRows: NonNullable<Parameters<typeof renderFleetRoster>[0]["fleetRows"]> } &
  { battleEliminatedBanner?: HTMLElement | null; battleDisconnectNotice?: HTMLElement | null };

// 可挂载模块状态：每次 mount 重新初始化（同一时刻只挂载一个模式）
let canvas: HTMLCanvasElement;
let ctx: ReturnType<typeof createNativeBattleRenderer>["ctx"];
let ui: PageUi;
let app: OnlineApp;
let battleRenderer: ReturnType<typeof createNativeBattleRenderer> | null = null;
let ac: AbortController | null = null; // AbortController：统一移除 window 级监听
let rafId = 0; // 渲染循环句柄
let running = false; // 渲染循环开关
let charSelect: ReturnType<typeof createCharacterSelect> | null = null; // 选角覆盖层（与单机一致），卸载时移除
let camera: ReturnType<typeof createBattleCamera> | null = null; // 共享战场相机（src/battle/camera.js），mount 时创建
let stateSync: ReturnType<typeof createOnlineStateSync> | null = null; // 快照插值、外推和显示态平滑
let profileController: ReturnType<typeof createOnlineProfileController> | null = null; // 昵称、档案编队与对应 DOM 同步
let resultView: ReturnType<typeof createOnlineResultView> | null = null; // 联机结算卡片
let lobbyView: ReturnType<typeof createOnlineLobbyView> | null = null; // 大厅房间列表与摘要
let snapshotTransport: ReturnType<typeof createOnlineSnapshotTransport> | null = null; // 延迟测量、差量解码与快照队列
let actionTransport: ReturnType<typeof createRemoteBattleActionTransport> | null = null; // 统一动作协议的远程传输适配器
let throttleCommandState: ReturnType<typeof createThrottleCommandState> | null = null; // 每艘舰待权威快照确认的换挡意图
let spectatorView: ReturnType<typeof createSpectatorView> | null = null; // 独立观战展板，只读取房间资料和权威快照
let spectatorCameraInput: ReturnType<typeof bindDirectorCameraInput> | null = null;
let tournamentView: ReturnType<typeof createTournamentView> | null = null;
let statusEffectTooltip: ReturnType<typeof createStatusEffectTooltip> | null = null;
let roomFormatDropdown: ReturnType<typeof enhanceCustomSelect> | null = null;

const SHIP_CONTROL_ACTIONS = new Set<string>([
  MATCH_ACTION_TYPES.SET_ROUTE, MATCH_ACTION_TYPES.ROUTE_CONTROL, MATCH_ACTION_TYPES.ROUTE_END,
  MATCH_ACTION_TYPES.SET_THROTTLE, MATCH_ACTION_TYPES.CLEAR_ROUTE,
  MATCH_ACTION_TYPES.CAST_SUB_SKILL,
]);

function addWin<Key extends keyof WindowEventMap>(type: Key, handler: (event: WindowEventMap[Key]) => void) {
  window.addEventListener(type, handler, ac ? { signal: ac.signal } : undefined);
}

function cacheDom() {
  canvas = document.getElementById("gameCanvas") as HTMLCanvasElement;
  battleRenderer = createNativeBattleRenderer(canvas);
  canvas = battleRenderer.canvas;
  ctx = battleRenderer.ctx;
  ui = {
  serverTargetValue: document.getElementById("serverTargetValue")!,
  connectBtn: document.getElementById("connectBtn") as HTMLButtonElement,
  disconnectBtn: document.getElementById("disconnectBtn") as HTMLButtonElement,
  connectionValue: document.getElementById("connectionValue")!,
  pingValue: document.getElementById("pingValue")!,
  jitterValue: document.getElementById("jitterValue")!,
  interpValue: document.getElementById("interpValue")!,
  playerNameInput: document.getElementById("playerNameInput") as HTMLInputElement,
  applyNameBtn: document.getElementById("applyNameBtn") as HTMLButtonElement,
  roomFormatDropdown: document.getElementById("roomFormatDropdown")!,
  roomFormatSelect: document.getElementById("roomFormatSelect") as HTMLSelectElement,
  roomFormatMeta: document.getElementById("roomFormatMeta")!,
  lobbyNotice: document.getElementById("lobbyNotice")!,
  createPublicBtn: document.getElementById("createPublicBtn") as HTMLButtonElement,
  createPrivateBtn: document.getElementById("createPrivateBtn") as HTMLButtonElement,
  createAiRoomBtn: document.getElementById("createAiRoomBtn") as HTMLButtonElement,
  createTournamentBtn: document.getElementById("createTournamentBtn") as HTMLButtonElement,
  joinCodeInput: document.getElementById("joinCodeInput") as HTMLInputElement,
  joinCodeBtn: document.getElementById("joinCodeBtn") as HTMLButtonElement,
  refreshRoomsBtn: document.getElementById("refreshRoomsBtn") as HTMLButtonElement,
  roomList: document.getElementById("roomList")!,
  roomSummary: document.getElementById("roomSummary")!,
  roomStagingPanel: document.getElementById("roomStagingPanel")!,
  leaveRoomBtn: document.getElementById("leaveRoomBtn") as HTMLButtonElement,
  battleControls: document.getElementById("battleControls")!,
  seatValue: document.getElementById("seatValue")!,
  hullValue: document.getElementById("hullValue")!,
  energyValue: document.getElementById("energyValue")!,
  splitValue: document.getElementById("splitValue")!,
  zoneValue: document.getElementById("zoneValue")!,
  selectedValue: document.getElementById("onlineSelectedValue")!,
  shipSelect: document.getElementById("onlineShipSelect") as HTMLSelectElement,
  shipSwitchButtons: Array.from(document.querySelectorAll<ShipButton>("#shipQuickSwitch .ship-switch-btn")),
  powerGearButtons: Array.from(document.querySelectorAll<HTMLButtonElement>("#powerGearControl .throttle-gear-btn")),
  powerValue: document.getElementById("powerValue")!,
  zoomOutBtn: document.getElementById("zoomOutBtn") as HTMLButtonElement,
  zoomInBtn: document.getElementById("zoomInBtn") as HTMLButtonElement,
  zoomValue: document.getElementById("zoomValue")!,
  splitOneBtn: document.getElementById("splitOneBtn") as HTMLButtonElement,
  splitTwoBtn: document.getElementById("splitTwoBtn") as HTMLButtonElement,
  scoutBtn: document.getElementById("scoutBtn") as HTMLButtonElement,
  autoScoutBtn: document.getElementById("autoScoutBtn") as HTMLButtonElement,
  flagshipBtn: document.getElementById("flagshipBtn") as HTMLButtonElement,
  subSkillBtn: document.getElementById("subSkillBtn") as HTMLButtonElement,
  onlineMainRole: document.getElementById("onlineMainRole") as HTMLSelectElement,
  onlineSub1Role: document.getElementById("onlineSub1Role") as HTMLSelectElement,
  onlineSub2Role: document.getElementById("onlineSub2Role") as HTMLSelectElement,
  onlineLoadoutPreview: document.getElementById("onlineLoadoutPreview")!,
  applyLoadoutOnlineBtn: document.getElementById("applyLoadoutOnlineBtn") as HTMLButtonElement,
  openFleetSelectBtn: document.getElementById("openFleetSelectBtn") as HTMLButtonElement,
  onlineNicknameValue: document.getElementById("onlineNicknameValue")!,
  onlineLog: document.getElementById("onlineLog")!,
  fleetRows: Array.from(document.querySelectorAll<HTMLButtonElement>("#fleetRoster .fleet-row")).map((row) => ({
    row,
    key: row.dataset.ship as ShipKey,
    name: row.querySelector<HTMLElement>(".fleet-name")!,
    state: row.querySelector<HTMLElement>(".fleet-state")!,
    hullFill: row.querySelector<HTMLElement>(".fleet-fill-hull")!,
    hullPct: row.querySelector<HTMLElement>(".fleet-pct-hull")!,
    enFill: row.querySelector<HTMLElement>(".fleet-fill-energy")!,
    enPct: row.querySelector<HTMLElement>(".fleet-pct-energy")!,
  })),
  allyFleetSection: document.getElementById("allyFleetSection")!,
  allyFleetRoster: document.getElementById("allyFleetRoster")!,
  allyInspectDetail: document.getElementById("allyInspectDetail")!,
  overlay: document.getElementById("overlay")!,
  overlayTitle: document.getElementById("overlayTitle")!,
  overlayActionBtn: document.getElementById("overlayActionBtn") as HTMLButtonElement,
  lobbyView: document.getElementById("lobbyView")!,
  battleView: document.getElementById("battleView")!,
  mobileBattleHud: document.getElementById("mobileBattleHud")!,
  mobileBattleSummary: document.getElementById("mobileBattleSummary")!,
  mobileBattleHint: document.getElementById("mobileBattleHint")!,
  mobileCenterBtn: document.getElementById("mobileCenterBtn") as HTMLButtonElement,
  mobileZoomOutBtn: document.getElementById("mobileZoomOutBtn") as HTMLButtonElement,
  mobileZoomInBtn: document.getElementById("mobileZoomInBtn") as HTMLButtonElement,
  mobileShipButtons: Array.from(document.querySelectorAll<ShipButton>("#mobileShipSwitch .mobile-ship-btn")),
  mobileSplitOneBtn: document.getElementById("mobileSplitOneBtn") as HTMLButtonElement,
  mobileSplitTwoBtn: document.getElementById("mobileSplitTwoBtn") as HTMLButtonElement,
  mobileScoutBtn: document.getElementById("mobileScoutBtn") as HTMLButtonElement,
  mobileAutoScoutBtn: document.getElementById("mobileAutoScoutBtn") as HTMLButtonElement,
  mobileFlagshipBtn: document.getElementById("mobileFlagshipBtn") as HTMLButtonElement,
  mobileSubSkillBtn: document.getElementById("mobileSubSkillBtn") as HTMLButtonElement,
  mobileThrottleButtons: Array.from(document.querySelectorAll<HTMLButtonElement>("#mobileBattleHud .mobile-throttle-btn")),
  };
  // 「选中」字段已从对战面板移除（信息与切舰按钮/滑块重复）；占位对象吞掉文本写入
  if (!ui.selectedValue) ui.selectedValue = {};
}

const TAU = Math.PI * 2;
// 逻辑世界尺寸:与单人/服务端共用 DEFAULT_WORLD_SIZE(权威=单人的 1440),三端不一致会导致
// 客户端视野只覆盖世界一角或地图被裁。坐标运算都在此空间,与画布物理像素解耦;
// backing store 按设备像素铺满显示区,渲染时整体放大保清晰。
const LOGICAL = DEFAULT_WORLD_SIZE;
const MAX_EXTRAPOLATE_MS = 180;
const DRAG_SEND_INTERVAL_MS = 75;
const ROUTE_OVERRIDE_MIN_HOLD_MS = 180;
const ROUTE_OVERRIDE_MAX_HOLD_MS = 1200;
const ROUTE_MATCH_P2_EPSILON = 30;
const ROUTE_MATCH_P1_EPSILON = 42;

function initApp() {
  app = {
  ws: null,
  connected: false,
  playerId: null,
  room: null,
  seat: null,
  sideId: null,
  inspectedSeat: null,
  spectating: false,
  isRoomHost: false,
  isRoomOwner: false,
  selectedFormatId: "duel",
  cachedRooms: [],
  supportsTournamentRooms: false,
  seq: 0,
  ackSeq: 0,
  selectedShipKey: "main",
  selectedZoneId: 5,
  throttle: 1,
  routeOverrides: new Map(),
  drag: null,
  suppressClick: false,
  lastRenderState: null,
  lastMatchPhase: null,
  pendingSubSkillAim: null,
  destructionEffects: createShipDestructionEffects(),
  lastWinnerSeat: null,
  lastOutcome: null,
  connectAttemptId: 0,
  playerLoadout: readStoredLoadout(),
  pointer: { x: LOGICAL * 0.5, y: LOGICAL * 0.5 },
  mobileMode: false,
  stars: Array.from({ length: 260 }, () => ({
    x: Math.random() * LOGICAL,
    y: Math.random() * LOGICAL,
    r: Math.random() * 1.6 + 0.4,
    p: Math.random() * TAU,
  })),
  };
  profileController = createOnlineProfileController({
    ui,
    getPlayerLoadout: () => app.playerLoadout,
  });
  resultView = createOnlineResultView({
    getContext: resultContext,
    onWinner: (winner) => {
      if (winner && typeof winner === "object") {
        app.lastOutcome = winner;
      } else {
        app.lastWinnerSeat = winner;
      }
    },
    ui,
    log,
    now: () => stateSync?.estimateServerNowMs?.() ?? Date.now(),
  });
  lobbyView = createOnlineLobbyView({
    getContext: lobbyContext,
    ui,
    socketSend,
    syncLoadoutToServer,
    isRulesetCompatible: () => snapshotTransport!.state.rulesetCompatible,
    onOpenLoadout: openOnlineCharSelect,
    onSetSide: (sideId) => socketSend({ type: "set_side", sideId }),
    onSetReady: (ready) => socketSend({ type: "set_ready", ready }),
    onSetSeatBot: (seat, enabled) => socketSend({ type: "set_seat_bot", seat, enabled }),
    onFillBots: () => socketSend({ type: "fill_bots" }),
    onSetBotDifficulty: (difficulty) => socketSend({ type: "set_bot_difficulty", difficulty }),
    onStartMatch: () => socketSend({ type: "start_match" }),
  });
  snapshotTransport = createOnlineSnapshotTransport({
    nowMs,
    socketSend,
    updateConnectionUi,
    updateNetworkReadout,
    log,
    isConnected: () => app.connected,
    onPlayerId: (id) => { app.playerId = id; },
    onStateSchemaError: () => {
      app.drag = null;
      app.routeOverrides.clear();
      app.pendingSubSkillAim = null;
      app.lastRenderState = null;
      app.inspectedSeat = null;
      setBattleControlsEnabled(false);
      updateConnectionUi();
    },
  });
  throttleCommandState = createThrottleCommandState();
  stateSync = createOnlineStateSync({
    timeline: snapshotTransport.state,
    pruneBefore: snapshotTransport.pruneBefore,
    getSeat: () => (app.spectating ? null : app.seat),
    getRouteOverride: (key) => app.routeOverrides.get(key),
    nowMs,
    worldSize: LOGICAL,
    maxExtrapolateMs: MAX_EXTRAPOLATE_MS,
  });
  actionTransport = createRemoteBattleActionTransport({
    canSend: () => canControlBattle(),
    nextSequence: () => {
      app.seq += 1;
      return app.seq;
    },
    sendEnvelope: socketSend,
    now: Date.now,
  });
}

function clampToMapX(x: number, padding = 0) {
  return clamp(x, padding, LOGICAL - padding);
}

function clampToMapY(y: number, padding = 0) {
  return clamp(y, padding, LOGICAL - padding);
}

function nowSecond() {
  return performance.now() / 1000;
}

function nowMs() {
  return Date.now();
}

function log(message: string) {
  // 日志面板已被「全队舰况」取代；保留函数让各处事件调用安全空转
  if (!ui.onlineLog) {
    return;
  }
  const row = document.createElement("div");
  const time = formatClockTime();
  row.textContent = `[${time}] ${message}`;
  ui.onlineLog.prepend(row);
  while (ui.onlineLog.children.length > 40) {
    ui.onlineLog.removeChild(ui.onlineLog.lastChild!);
  }
}

function showLobbyNotice(message: string, tone = "info") {
  if (!ui?.lobbyNotice) return;
  const text = String(message || "").trim();
  if (!text) {
    ui.lobbyNotice.hidden = true;
    ui.lobbyNotice.textContent = "";
    ui.lobbyNotice.classList.remove("notice-error", "notice-info");
    return;
  }
  ui.lobbyNotice.hidden = false;
  ui.lobbyNotice.textContent = text;
  ui.lobbyNotice.classList.remove("notice-error", "notice-info");
  ui.lobbyNotice.classList.add(tone === "error" ? "notice-error" : "notice-info");
}

function showRoomError(message: string) {
  if (isTournamentPreparing()) tournamentView!.showError(message);
  else showLobbyNotice(message, "error");
}

function syncFormatControls() {
  const available = Array.isArray(snapshotTransport?.state?.negotiatedRoomFormats)
    ? [...snapshotTransport.state.negotiatedRoomFormats]
    : [...CLIENT_ROOM_FORMATS];
  if (!available.includes(app.selectedFormatId)) {
    app.selectedFormatId = available[0] || "";
  }
  const displayFormatId = app.room?.formatId || app.selectedFormatId;
  if (ui.roomFormatSelect) {
    const existing = Array.from(ui.roomFormatSelect.options).map((option) => option.value);
    const sameOptions = existing.length === available.length
      && existing.every((value, index) => value === available[index]);
    if (!sameOptions) {
      ui.roomFormatSelect.innerHTML = "";
      for (const formatId of available) {
        const option = document.createElement("option");
        option.value = formatId;
        option.textContent = roomFormatLabel(formatId);
        ui.roomFormatSelect.append(option);
      }
    }
    ui.roomFormatSelect.value = displayFormatId;
  }
  const format = getRoomFormat(displayFormatId);
  if (ui.roomFormatMeta) {
    if (!format) {
      ui.roomFormatMeta.textContent = t("不支持的房间玩法格式");
    } else {
      const desc = roomFormatDescription(format.formatId);
      ui.roomFormatMeta.textContent = format.supportsAi
        ? desc
        : `${desc} · ${t("当前玩法暂不支持 AI 对战")}`;
    }
  }
  return format;
}

function setReadoutText(element: HTMLElement | null, next: string) {
  if (element && element.textContent !== next) {
    element.textContent = next;
  }
}

let lastNetworkReadoutAt = 0;
let lastBattleControlsEnabled: boolean | null = null;
let lastBattleControlsMobileHidden: boolean | null = null;

function updateNetworkReadout(force = false) {
  const now = nowMs();
  // 战斗期间网络指标仅需低频刷新，避免 15Hz 快照每次都触碰大厅 DOM 与赛前视图。
  if (!force && ui.lobbyView?.hidden && now - lastNetworkReadoutAt < 450) {
    return;
  }
  lastNetworkReadoutAt = now;
  setReadoutText(ui.pingValue, app.connected ? `${Math.round(snapshotTransport!.state.pingMs)}ms` : "-");
  setReadoutText(ui.jitterValue, app.connected ? `${Math.round(snapshotTransport!.state.jitterMs)}ms` : "-");
  setReadoutText(ui.interpValue, app.connected ? `${Math.round(snapshotTransport!.state.interpDelayMs)}ms` : "-");
}

function updateConnectionUi() {
  setReadoutText(
    ui.connectionValue,
    !app.connected
      ? t("未连接")
      : snapshotTransport!.state.rulesetStatus === "mismatch"
        ? t("规则版本不兼容")
        : t("已连接"),
  );
  updateNetworkReadout(true);

  const selectedFormat = syncFormatControls();
  tournamentView?.update({
    room: app.room,
    seat: app.seat,
    sideId: app.sideId,
    isHost: app.isRoomHost,
    connected: app.connected,
    compatible: snapshotTransport!.state.rulesetCompatible,
    roomFeatures: snapshotTransport?.state?.serverRoomFeatures
      ? [...snapshotTransport.state.serverRoomFeatures]
      : [],
  });
  ui.connectBtn.disabled = app.connected;
  ui.disconnectBtn.disabled = !app.connected;
  const lobbyActionsDisabled = !app.connected || !snapshotTransport!.state.rulesetCompatible || Boolean(app.room) || !selectedFormat;
  if (ui.roomFormatSelect) ui.roomFormatSelect.disabled = lobbyActionsDisabled;
  roomFormatDropdown?.sync();
  ui.createPublicBtn.disabled = lobbyActionsDisabled;
  ui.createPrivateBtn.disabled = lobbyActionsDisabled;
  ui.createAiRoomBtn.disabled = lobbyActionsDisabled || !selectedFormat?.supportsAi;
  ui.createTournamentBtn.disabled = lobbyActionsDisabled || !app.supportsTournamentRooms || !selectedFormat?.supportsTournament;
  ui.joinCodeBtn.disabled = lobbyActionsDisabled;
  ui.joinCodeInput.disabled = lobbyActionsDisabled;
}

function setBattleControlsEnabled(enabled: boolean) {
  const nextEnabled = Boolean(enabled);
  if (lastBattleControlsEnabled !== nextEnabled) {
    lastBattleControlsEnabled = nextEnabled;
    ui.battleControls.classList.toggle("disabled-panel", !nextEnabled);
    for (const element of ui.battleControls.querySelectorAll("button, select, input")) {
      (element as HTMLButtonElement).disabled = !nextEnabled;
    }
  }
  if (ui.mobileBattleHud) {
    const mobileHidden = !app.mobileMode || !nextEnabled;
    if (lastBattleControlsMobileHidden !== mobileHidden) {
      lastBattleControlsMobileHidden = mobileHidden;
      ui.mobileBattleHud.hidden = mobileHidden;
    }
  }
}

// 大厅页与战斗页二选一全屏切换（visible=true 显示独立大厅页，false 显示战斗页）
function isTournamentPreparing() {
  return app.room?.kind === "tournament" && app.room.status === "waiting";
}

function setRoomHudVisible(visible: boolean) {
  tournamentView?.update({
    room: app.room,
    seat: app.seat,
    sideId: app.sideId,
    isHost: app.isRoomHost,
    connected: app.connected,
    compatible: snapshotTransport!.state.rulesetCompatible,
    roomFeatures: snapshotTransport?.state?.serverRoomFeatures
      ? [...snapshotTransport.state.serverRoomFeatures]
      : [],
  });
  spectatorView?.update({ active: isSpectatorMode() || isTournamentPreparing(), room: app.room, state: snapshotTransport!.state.latestSnapshot?.state, zoom: camera?.zoom });
  if (ui.lobbyView) ui.lobbyView.hidden = !visible;
  if (ui.battleView) ui.battleView.hidden = visible;
}

function socketSend(payload: object) {
  if (!app.ws || app.ws.readyState !== WebSocket.OPEN) {
    return false;
  }
  app.ws.send(JSON.stringify(payload));
  return true;
}

function isSpectatorMode() {
  return Boolean(app && app.spectating);
}

function latestAuthorityState(): DisplayState | null {
  return snapshotTransport?.state?.latestSnapshot?.state || null;
}

function latestControlledTeam() {
  if (!app || app.spectating || !app.seat) {
    return null;
  }
  return teamBySeatStrict(latestAuthorityState(), app.seat);
}

function canControlBattle() {
  if (
    !app
    || !app.connected
    || !snapshotTransport!.state.rulesetCompatible
    || !snapshotTransport!.state.schemaCompatible
    || !app.room
    || app.room.status !== "running"
    || !app.seat
    || app.spectating
  ) {
    return false;
  }
  const authorityState = latestAuthorityState();
  if (!authorityState) {
    return true;
  }
  if (authorityState.phase === "finished") {
    return false;
  }
  const own = teamBySeatStrict(authorityState, app.seat);
  if (!own || isTeamEliminated(own)) {
    return false;
  }
  return true;
}

function validShipKey(shipKey: unknown): ShipKey {
  return isControlledShipKey(shipKey) ? shipKey : "main";
}

function selectedShipKeyForSeat(state: DisplayState | null, seat: string) {
  const selectedShips = state && state.selectedShips ? state.selectedShips : null;
  return validShipKey(selectedShips && selectedShips[seat] ? selectedShips[seat] : "main");
}

function sendSelectedShipUpdate() {
  if (!canControlBattle()) {
    return;
  }
  socketSend({
    type: "select_ship",
    shipKey: app.selectedShipKey,
  });
}

function bindPressButton(button: HTMLButtonElement, handler: () => void) {
  if (!button) {
    return;
  }
  // 指针按下即响应;紧随其后的合成 click 用「标志位」可靠吞掉——触摸设备上该 click 可能延迟到达
  // (尤其按住略久),不能只靠时间窗,否则 handler 会被触发两次。对「瞄准/原地释放」这类切换技尤其致命:
  // 一次点按不能既进入技能瞄准态又立刻确认，否则点选目标类技能会被误触发。
  let swallowClick = false;
  let swallowTimer = 0;
  button.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || button.disabled) {
      return;
    }
    swallowClick = true;
    clearTimeout(swallowTimer);
    swallowTimer = setTimeout(() => { swallowClick = false; }, 700); // 兜底:合成 click 始终没来也不永久吞
    event.preventDefault();
    handler();
  });
  button.addEventListener("click", (event) => {
    if (swallowClick) {
      swallowClick = false;
      clearTimeout(swallowTimer);
      event.preventDefault();
      return;
    }
    if (button.disabled) {
      return;
    }
    handler(); // 无前置 pointerdown 的原生 click(如键盘 Enter/Space 激活按钮)
  });
}

// 视图消费独立读模型，不能沿页面对象触达连接、输入或权威时间轴。
function lobbyContext() {
  return freezePlainData(copyPlainData({
    connected: app.connected,
    room: app.room,
    seat: app.seat,
    sideId: app.sideId,
    spectating: app.spectating,
    isHost: app.isRoomHost,
    isOwner: app.isRoomOwner,
    negotiatedRoomFormats: snapshotTransport?.state?.negotiatedRoomFormats
      ? [...snapshotTransport.state.negotiatedRoomFormats]
      : [...CLIENT_ROOM_FORMATS],
    roomFeatures: snapshotTransport?.state?.serverRoomFeatures
      ? [...snapshotTransport.state.serverRoomFeatures]
      : [],
  }));
}

function resultContext() {
  const authority = latestAuthorityState();
  const ownTeam = teamBySeat(authority, app.seat);
  const roomOutcome = app.room?.outcome || null;
  const stateOutcome = authority?.outcome || null;
  return freezePlainData(copyPlainData({
    room: app.room,
    seat: app.seat,
    sideId: app.sideId || ownTeam?.sideId || null,
    spectating: app.spectating,
    playerLoadout: app.playerLoadout,
    outcome: stateOutcome || roomOutcome || app.lastOutcome || null,
    endReason: authority?.endReason || app.room?.endReason,
    stateSchema: authority?.schema || app.room?.stateSchema || null,
    formatId: authority?.formatId || app.room?.formatId || null,
  }));
}

function updateEliminatedBanner(visible: boolean, own: BattleTeam | null = null) {
  if (!ui?.battleEliminatedBanner) return;
  ui.battleEliminatedBanner.hidden = !visible;
  if (!visible) return;
  const title = ui.battleEliminatedBanner.querySelector("strong");
  const detail = ui.battleEliminatedBanner.querySelector("span");
  title!.textContent = t("主副舰已击沉 · 无法继续操作");
  if (app.room?.formatId === "ffa") {
    const remaining = [own?.extraShips, own?.scouts, own?.wingmen]
      .some((units) => Array.isArray(units) && units.some((unit) => unit?.alive));
    detail!.textContent = remaining
      ? t("剩余舰机仍在交战，等待本局结果")
      : t("己方已出局，等待其他玩家决出胜负");
  } else {
    detail!.textContent = (app.room?.formatId || "duel") === "duel"
      ? t("等待本局结算")
      : t("同阵营获胜后己方仍计胜利");
  }
}

function updateBattleDisconnectNotice() {
  if (!ui?.battleDisconnectNotice) return;
  const disconnected = app.room?.status === "running"
    ? (app.room.players || []).filter((row) => row.connected === false && row.seat)
    : [];
  ui.battleDisconnectNotice.hidden = disconnected.length === 0;
  if (disconnected.length > 0) {
    ui.battleDisconnectNotice.textContent = t("参战玩家离线：{names} · 对局继续", {
      names: disconnected.map((row) => row.name).join("、"),
    });
  }
}

function clearMatchRuntime() {
  snapshotTransport!.resetMatchState();
  stateSync!.reset();
  app.routeOverrides.clear();
  throttleCommandState!.clear();
  app.drag = null;
  app.inspectedSeat = null;
  app.selectedShipKey = "main";
  app.selectedZoneId = 5;
  app.throttle = 1;
  app.lastRenderState = null;
  app.lastMatchPhase = null;
  spectatorCameraInput?.cancel();
  camera!.reset();
  app.ackSeq = 0;
  app.pendingSubSkillAim = null;
  resetShipDestructionEffects(app.destructionEffects);
  app.lastWinnerSeat = null;
  app.lastOutcome = null;
  updateEliminatedBanner(false);
  updateBattleDisconnectNotice();
  resultView?.reset();
}

function leaveRoomToLobby({ sendLeave = true, notice = null, noticeTone = "info" }: { sendLeave?: boolean; notice?: string | null; noticeTone?: string } = {}) {
  const hadRoom = Boolean(app.room);
  setBattleControlsEnabled(false);
  if (sendLeave && hadRoom) {
    socketSend({ type: "leave_room" });
  }
  if (charSelect) {
    charSelect.hide();
    charSelect = null;
  }
  resultView?.close();
  app.room = null;
  app.seat = null;
  app.sideId = null;
  app.spectating = false;
  app.isRoomHost = false;
  app.isRoomOwner = false;
  clearMatchRuntime();
  if (ui.zoneValue) ui.zoneValue.textContent = t("战区 -");
  if (ui.seatValue) ui.seatValue.textContent = "-";
  for (const element of [ui.onlineMainRole, ui.onlineSub1Role, ui.onlineSub2Role, ui.applyLoadoutOnlineBtn, ui.openFleetSelectBtn]) {
    if (element) element.disabled = false;
  }
  refreshSkillButtons(null);
  lobbyView!.updateRoomSummary();
  updateConnectionUi();
  updateBattleDisconnectNotice();
  setRoomHudVisible(true);
  if (notice !== null) {
    showLobbyNotice(notice, noticeTone);
  }
}

async function connectServer() {
  const candidates = buildServerUrlCandidates();
  if (candidates.length === 0) {
    log(t("服务器地址不能为空"));
    return;
  }
  ui.serverTargetValue.textContent = candidates[0];

  app.connectAttemptId += 1;
  const currentAttemptId = app.connectAttemptId;
  if (app.ws) {
    try {
      app.ws.close();
    } catch (_error) {
      // 忽略关闭错误
    }
  }

  snapshotTransport!.resetConnectionState();
  clearMatchRuntime();
  updateConnectionUi();

  // 在建连前获取 60 秒票据，使 authenticate 成为该 WebSocket 的第一条客户端消息。
  // 未登录、身份服务不可用或请求失败时返回 null，后续完全按游客协议继续。
  const identityTicket = await requestGameIdentityTicket();
  if (currentAttemptId !== app.connectAttemptId) return;

  const tryConnect = (index: number) => {
    if (currentAttemptId !== app.connectAttemptId) {
      return;
    }
    if (index >= candidates.length) {
      log(t("无法连接服务器：请确认本地 21246 或远程反向代理是否可用"));
      return;
    }

    const url = candidates[index];
    ui.serverTargetValue.textContent = url;

    let opened = false;
    const ws = new WebSocket(url);
    app.ws = ws;

    ws.addEventListener("open", () => {
      if (currentAttemptId !== app.connectAttemptId || app.ws !== ws) {
        return;
      }
      opened = true;
      app.connected = true;
      app.supportsTournamentRooms = false;
      updateConnectionUi();
      log(t("已连接服务器：{url}", { url }));

      if (identityTicket) {
        socketSend({ type: "authenticate", ticket: identityTicket });
      }
      const name = profileController!.setNickname(ui.playerNameInput ? ui.playerNameInput.value : "", { persist: true });
      if (name) {
        socketSend({ type: "set_name", name });
      }
      socketSend({ type: "set_loadout", loadout: app.playerLoadout });
      socketSend({ type: "set_statistics_profile", profile: statisticsProfile() });
      socketSend({ type: "list_rooms" });
      snapshotTransport!.startPingLoop();
    });

    ws.addEventListener("close", () => {
      if (currentAttemptId !== app.connectAttemptId || app.ws !== ws) {
        return;
      }
      if (!opened && index < candidates.length - 1) {
        log(t("连接失败，尝试备用地址：{url}", { url: candidates[index + 1] }));
        tryConnect(index + 1);
        return;
      }

      app.connected = false;
      app.playerId = null;
      app.supportsTournamentRooms = false;
      app.cachedRooms = [];
      snapshotTransport!.stopPingLoop();
      snapshotTransport!.resetConnectionState();
      leaveRoomToLobby({ sendLeave: false, notice: t("连接已断开"), noticeTone: "info" });
      log(t("连接已断开"));
    });

    ws.addEventListener("error", () => {
      if (currentAttemptId !== app.connectAttemptId || app.ws !== ws) {
        return;
      }
      if (opened) {
        log(t("连接异常，请检查服务器状态"));
      }
    });

    ws.addEventListener("message", (event) => {
      if (currentAttemptId !== app.connectAttemptId || app.ws !== ws) {
        return;
      }
      handleServerMessage(String(event.data || ""));
    });
  };

  tryConnect(0);
}

function disconnectServer() {
  app.connectAttemptId += 1;
  const ws = app.ws;
  app.ws = null;
  app.connected = false;
  app.playerId = null;
  app.supportsTournamentRooms = false;
  app.cachedRooms = [];
  snapshotTransport!.stopPingLoop();
  snapshotTransport!.resetConnectionState();
  leaveRoomToLobby({ sendLeave: false, notice: t("连接已断开"), noticeTone: "info" });
  if (ws) {
    ws.close();
  }
}

function applyRoomState(message: RoomUpdate) {
  const previousRoomId = app.room ? app.room.roomId : null;
  const previousSpectating = app.spectating;
  app.room = message.room || null;
  app.spectating = Boolean(message.self && message.self.spectating);
  app.isRoomHost = Boolean(message.self?.isHost);
  app.isRoomOwner = Boolean(message.self?.isOwner);
  app.seat = app.spectating ? null : message.self ? message.self.seat : null;
  app.sideId = app.spectating ? null : (message.self?.sideId || null);
  if (app.room && (app.room.roomId !== previousRoomId || app.spectating !== previousSpectating)) {
    clearMatchRuntime();
    showLobbyNotice("");
  }
  if (message.self && message.self.loadout) {
    app.playerLoadout = normalizeLoadout(message.self.loadout, DEFAULT_TEAM_LOADOUT);
    profileController!.syncLoadoutControls(app.playerLoadout);
  }

  lobbyView!.updateRoomSummary();
  updateConnectionUi();
  updateBattleDisconnectNotice();

  const roomStatus = app.room ? app.room.status : null;
  const isCountdown = roomStatus === "countdown";
  const canBattle = roomStatus === "running";
  const isFinished = roomStatus === "finished";
  const showBattleView = isTournamentPreparing() || isCountdown || canBattle || isFinished;
  setBattleControlsEnabled(canControlBattle());
  setRoomHudVisible(!showBattleView);
  syncResponsiveMode();
  // 战斗页刚由 hidden 显示时,首次测量可能拿到 0 宽 → 下一帧布局就绪后再校准画布清晰度
  if (showBattleView) requestAnimationFrame(() => camera!.resizeCanvas());
  profileController!.updateShipSwitchLabels(app.playerLoadout);
  const loadoutLocked = Boolean(app.room && (app.room.status === "countdown" || app.room.status === "running"));
  if (loadoutLocked && charSelect) { charSelect.hide(); charSelect = null; }
  for (const element of [ui.onlineMainRole, ui.onlineSub1Role, ui.onlineSub2Role, ui.applyLoadoutOnlineBtn, ui.openFleetSelectBtn]) {
    if (element) {
      element.disabled = loadoutLocked;
    }
  }

  if (app.seat === "A") {
    ui.seatValue.textContent = t("A位（左翼舰队）");
  } else if (app.seat === "B") {
    ui.seatValue.textContent = t("B位（右翼舰队）");
  } else if (app.seat) {
    const selfSide = message.self?.sideId ? sideLabel(message.self.sideId) : "";
    ui.seatValue.textContent = selfSide ? `${app.seat} (${selfSide})` : app.seat;
  } else if (app.spectating) {
    ui.seatValue.textContent = t("观战");
  } else {
    ui.seatValue.textContent = "-";
  }

  if (isFinished) {
    const isMultiFleetRoom = Boolean(app.room?.formatId && app.room.formatId !== "duel");
    if (app.room && app.room.outcome) {
      app.lastOutcome = app.room.outcome;
    }
    if (app.room && app.room.winnerSeat) {
      app.lastWinnerSeat = app.room.winnerSeat;
    }
    const latestState = snapshotTransport!.state.latestSnapshot?.state || null;
    const finalOutcome = (latestState as DisplayState | null)?.outcome || app.room?.outcome || app.lastOutcome || null;
    if (isMultiFleetRoom) {
      resultView!.show(finalOutcome);
    } else {
      const latestWinner = latestState ? (latestState as DisplayState).winnerSeat : null;
      resultView!.show(finalOutcome || latestWinner || app.lastWinnerSeat || (app.room ? app.room.winnerSeat : null) || null);
    }
  } else if (!canBattle && !isCountdown) {
    clearMatchRuntime();
    resultView!.close();
    ui.hullValue.textContent = "-";
    ui.energyValue.textContent = "-";
    ui.splitValue.textContent = "-";
    ui.zoneValue.textContent = t("战区 -");
    ui.selectedValue.textContent = "-";
    app.pendingSubSkillAim = null;
    refreshSkillButtons(null);
  }

  if (app.room) {
    if (app.room.status === "waiting") {
      if (app.room.mode === "ai") {
        log(t("AI房准备中"));
      } else {
        log(t("已进入房间，等待对手加入"));
      }
    }
    if (app.room.status === "running") {
      log(app.spectating ? t("已进入观战") : t("对战开始"));
    }
    if (app.room.status === "countdown") {
      log(t("三秒后开战"));
    }
  }
}

function handleRoomClosed(message: { reason?: string; reasonCode?: string }) {
  const reason = translateServerText(message.reason || "房间关闭", message.reasonCode);
  log(reason);
  leaveRoomToLobby({ sendLeave: false, notice: reason, noticeTone: "info" });
}

function teamBySeat(state: BattleState | null, seat: string | null): (BattleTeam & { sideId?: string }) | null {
  return teamBySeatStrict(state, seat);
}

function inspectAllySeat(seat: string) {
  if (isSpectatorMode() || !app.seat) {
    app.inspectedSeat = null;
    return false;
  }
  const state = latestAuthorityState() || currentBattleState();
  if (!state) {
    app.inspectedSeat = null;
    return false;
  }
  const battleView = createBattleView({
    state,
    controlledSeat: app.seat,
    inspectedSeat: app.inspectedSeat,
    spectating: false,
  });
  if (!seat || seat === app.inspectedSeat || !battleView.alliedSeats.includes(seat)) {
    app.inspectedSeat = null;
  } else {
    app.inspectedSeat = seat;
    const allyTeam = battleView.teamBySeat(seat);
    const focusShip = allyTeam?.ships
      ? [allyTeam.ships.main, allyTeam.ships.sub1, allyTeam.ships.sub2].find((ship) => ship?.alive)
      : null;
    if (focusShip && (app.mobileMode || camera!.zoom > CAMERA_ZOOM_MIN + 1e-3)) {
      camera!.centerCameraOn(focusShip.x, focusShip.y, true);
    }
  }
  updateBattleStatus(state);
  return true;
}

function syncShipSelectOptions(team: BattleTeam | null) {
  if (!team || !team.ships) {
    return;
  }

  const selectedKey = resolveSelectedShipKey(team, app.selectedShipKey);
  if (selectedKey !== app.selectedShipKey) {
    app.selectedShipKey = selectedKey;
    sendSelectedShipUpdate();
  }

  if (ui.shipSelect) {
    for (const option of Array.from(ui.shipSelect.options)) {
      const ship = team.ships[option.value as ShipKey];
      option.disabled = !isShipSelectable(ship);
    }
    ui.shipSelect.value = app.selectedShipKey;
  }

  for (const button of ui.shipSwitchButtons) {
    const key = button.dataset.ship as ShipKey;
    const ship = key ? team.ships[key] : null;
    const enabled = isShipSelectable(ship);
    button.disabled = !enabled;
    button.classList.toggle("active", key === app.selectedShipKey);
  }
}

function syncPowerFromSelectedShip(team: BattleTeam | null) {
  if (!team || !team.ships) {
    return;
  }
  const ship = team.ships[app.selectedShipKey];
  if (!ship) {
    return;
  }
  const authority = getLatestOwnShip(app.selectedShipKey);
  const throttle = authority?.bunnyHaruhi?.lockedGear != null ? authority.throttle : throttleCommandState!.valueFor(app.selectedShipKey, ship.throttle);
  const gear = syncThrottleGearControls(ui, throttle);
  app.throttle = throttleValueForGear(gear);
}

function selectShip(shipKey: string, state = latestAuthorityState()) {
  if (!isControlledShipKey(shipKey) || isSpectatorMode() || !app.seat) {
    return false;
  }
  // 选舰资格只看最新权威快照中的自身三舰，防止旧插值帧或淘汰状态误切舰或发指令。
  const authorityState = latestAuthorityState() || state;
  const own = teamBySeat(authorityState, app.seat);
  if (!own || !own.ships || isTeamEliminated(own)) {
    return false;
  }
  const ship = own.ships[shipKey];
  if (!isShipSelectable(ship)) {
    return false;
  }
  app.selectedShipKey = shipKey;
  sendSelectedShipUpdate();
  syncShipSelectOptions(own);
  syncPowerFromSelectedShip(own);
  if (app.mobileMode || camera!.zoom > CAMERA_ZOOM_MIN + 1e-3) {
    camera!.centerCameraOn(ship.x, ship.y, false);
  }
  return true;
}

// 共享 updateSkillButtons 需要选中舰等上下文,这里统一补齐
function refreshSkillButtons(own: BattleTeam | null) {
  const selected = own && own.ships ? own.ships[app.selectedShipKey] : null;
  updateSkillButtons(ui, own, {
    selected,
    selectedZoneId: app.selectedZoneId,
    pendingSubSkillAim: app.pendingSubSkillAim,
    fallbackLoadout: app.playerLoadout,
  });
}

function updateSpectatorBattleStatus(state: BattleState | null) {
  spectatorView!.update({ active: true, room: app.room, state, zoom: camera!.zoom, targetZoom: camera!.targetZoom });
  syncMobileHud(ui, null, { visible: false });
}

function updateBattleStatus(state: BattleState | null) {
  if (isSpectatorMode()) {
    updateSpectatorBattleStatus(state);
    return;
  }
  const battleView = state
    ? createBattleView({
        state,
        controlledSeat: app.seat,
        inspectedSeat: app.inspectedSeat,
        spectating: false,
      })
    : null;
  if (app.inspectedSeat && (!battleView || !battleView.alliedSeats.includes(app.inspectedSeat))) {
    app.inspectedSeat = null;
  }
  const own = battleView?.controlledTeam || null;
  if (!own) {
    ui.hullValue.textContent = "-";
    ui.energyValue.textContent = "-";
    ui.splitValue.textContent = "-";
    ui.zoneValue.textContent = t("战区 -");
    ui.selectedValue.textContent = "-";
    ui.zoomValue.textContent = `${Math.round(camera!.zoom * 100)}%`;
    ui.zoomOutBtn.disabled = camera!.zoom <= CAMERA_ZOOM_MIN + 1e-3;
    ui.zoomInBtn.disabled = camera!.zoom >= CAMERA_ZOOM_MAX - 1e-3;
    refreshSkillButtons(null);
    renderFleetRoster(ui, null, {});
    renderAllyRoster(ui, null, {});
    return;
  }

  const eliminated = isTeamEliminated(own);
  setBattleControlsEnabled(Boolean(canControlBattle() && !eliminated));
  updateEliminatedBanner(Boolean(eliminated && !app.spectating && app.room?.status === "running" && state?.phase !== "finished"), own);
  ui.hullValue.textContent = `${Math.round((own.hullRatio || 0) * 100)}%`;
  ui.splitValue.textContent = localizedSplitLabel(own.splitLevel);
  ui.zoneValue.textContent = t("战区 {zone}", { zone: app.selectedZoneId });
  ui.zoomValue.textContent = `${Math.round(camera!.zoom * 100)}%`;
  ui.zoomOutBtn.disabled = camera!.zoom <= CAMERA_ZOOM_MIN + 1e-3;
  ui.zoomInBtn.disabled = camera!.zoom >= CAMERA_ZOOM_MAX - 1e-3;

  syncShipSelectOptions(own);
  const selectedShip = own.ships ? own.ships[app.selectedShipKey] : null;
  ui.energyValue.textContent = `${energyPercentForShip(selectedShip || own.ships.main)}%`;
  ui.selectedValue.textContent =
    selectedShip && selectedShip.alive
      ? `${shipCharacterName(selectedShip)} | ${t("能量")} ${Math.round(Number(selectedShip.fleetEnergy) || 0)}/${Math.round(
          Number(selectedShip.fleetMaxEnergy) || 1,
        )}`
      : t("无");
  ui.splitOneBtn.disabled = eliminated || own.splitLevel >= 1;
  ui.splitTwoBtn.disabled = eliminated || own.splitLevel < 1 || own.splitLevel >= 2;
  refreshSkillButtons(own);
  renderFleetRoster(ui, own, { selectedShipKey: app.selectedShipKey, portraitColor: getFaction() });
  renderAllyRoster(ui, battleView, { onInspectSeat: inspectAllySeat });
  syncMobileHud(ui, own, {
    visible: app.mobileMode && Boolean(app.room && app.room.status === "running") && !app.spectating && !eliminated,
    selected: selectedShip,
    selectedShipKey: app.selectedShipKey,
    selectedZoneId: app.selectedZoneId,
    pendingSubSkillAim: app.pendingSubSkillAim,
  });
  if (app.pendingSubSkillAim && ui.subSkillBtn.disabled) {
    app.pendingSubSkillAim = null;
  }
}

function handleSnapshot(message: SnapshotMessage & { roomId: string; ackSeq: number }) {
  if (!app.room || message.roomId !== app.room.roomId) {
    return;
  }

  const snapshot = snapshotTransport!.receiveSnapshot(message);
  if (!snapshot) return;

  if (Number.isInteger(message.ackSeq)) {
    app.ackSeq = Math.max(app.ackSeq, message.ackSeq);
    pruneAckedOverrides(snapshot.state);
  }

  snapshotTransport!.updateInterpolationDelay();

  // HUD 全量 DOM 刷新压到 ~10Hz:20Hz 快照逐条刷文本/进度条会与 rAF 抢主线程(移动端尤甚)
  if (nowMs() - (app.lastHudRefreshMs || 0) >= 95) {
    app.lastHudRefreshMs = nowMs();
    updateBattleStatus(snapshot.state);
  }
  const ownTeam = teamBySeat(snapshot.state, app.seat);
  if (ownTeam) {
    syncPowerFromSelectedShip(ownTeam);
  }

  if (app.drag && !getLatestOwnShip(app.drag.shipKey)?.canControl) {
    app.drag = null;
  }

  const phase = snapshot.state ? snapshot.state.phase : null;
  const isMultiFleetState = Boolean(
    snapshot.state?.schema === "multi-fleet-v1"
    || (app.room?.formatId && app.room.formatId !== "duel"),
  );
  const outcome = (snapshot.state as DisplayState | null)?.outcome || app.room?.outcome || null;
  const winner = snapshot.state ? (snapshot.state as DisplayState).winnerSeat : null;
  if (outcome) {
    app.lastOutcome = outcome;
  }
  if (winner) {
    app.lastWinnerSeat = winner;
  }
  const resultPayload = isMultiFleetState
    ? (outcome || app.lastOutcome || null)
    : (outcome || app.lastOutcome || winner || app.lastWinnerSeat || null);
  if (phase !== app.lastMatchPhase) {
    app.lastMatchPhase = phase;
    if (phase === "finished") {
      updateEliminatedBanner(false);
      resultView!.show(resultPayload);
    } else {
      resultView!.close();
    }
  } else if (phase === "finished" && ui.overlay.classList.contains("hidden")) {
    updateEliminatedBanner(false);
    resultView!.show(resultPayload);
  }
}

function handleServerMessage(raw: string) {
  let message = null;
  try {
    message = JSON.parse(raw);
  } catch (_error) {
    return;
  }

  const type = String(message.type || "");

  if (type === "connected") {
    app.supportsTournamentRooms = Array.isArray(message.roomKinds) && message.roomKinds.includes("tournament");
    snapshotTransport!.handleConnected(message);
    updateConnectionUi();
    if (app.cachedRooms.length > 0) {
      lobbyView!.renderRooms(app.cachedRooms);
    }
    return;
  }

  if (type === "identity_authenticated") {
    const nickname = Array.from(
      String(message.user?.nickname || getGameIdentity().user?.nickname || ""),
    ).slice(0, 32).join("");
    if (nickname) profileController!.setNickname(nickname, { persist: false });
    log(t("统一身份已验证：{name}", { name: nickname || "-" }));
    return;
  }

  if (type === "identity_error") {
    log(t("统一身份验证未完成，已继续使用游客身份"));
    return;
  }

  if (type === "ruleset_mismatch") {
    snapshotTransport!.handleRulesetMismatch(message);
    setBattleControlsEnabled(false);
    updateConnectionUi();
    const mismatchMsg = t("规则版本不兼容：客户端与服务器无法进入同一场对战");
    showRoomError(mismatchMsg);
    log(mismatchMsg);
    return;
  }

  if (type === "lobby") {
    app.cachedRooms = Array.isArray(message.rooms) ? message.rooms : [];
    lobbyView!.renderRooms(app.cachedRooms);
    return;
  }

  if (type === "room_state") {
    applyRoomState(message);
    return;
  }

  if (type === "room_closed") {
    handleRoomClosed(message);
    socketSend({ type: "list_rooms" });
    return;
  }

  if (type === "snapshot" || type === "snapshot_delta") {
    handleSnapshot(message);
    return;
  }

  if (type === "pong") {
    snapshotTransport!.handlePong(message);
    return;
  }

  if (type === "error") {
    const errorText = translateServerText(message.message || t("未知错误"), message.code);
    showRoomError(errorText);
    log(t("错误：{message}", { message: errorText }));
    return;
  }
}

function sendAction(action: MatchAction) {
  if (!canControlBattle()) return null;
  // 指令权限只看最新权威快照，插值中的旧状态不能放行禁控动作或本地航线预测。
  if (SHIP_CONTROL_ACTIONS.has(action.type)) {
    const key = (action as MatchAction & { shipKey?: ShipKey }).shipKey || "main";
    if (!isControlledShipKey(key) || !getLatestOwnShip(key)?.canControl) return null;
  }
  if (action.type === MATCH_ACTION_TYPES.CAST_FLAGSHIP_SKILL && !getLatestOwnShip("main")?.canControl) return null;
  if (action.type === MATCH_ACTION_TYPES.LAUNCH_SCOUT) {
    const key = action.shipKey || "main";
    if (!isControlledShipKey(key)) return null;
    const source = getLatestOwnShip(key);
    if (!source?.alive || isShipControlLocked(source) || source?.bunnyHaruhi?.scoutsDisabled) return null;
  }
  return actionTransport ? actionTransport.send(action) : null;
}

function setRouteOverride(shipKey: ShipKey, seq: number, route: Route | null) {
  if (!shipKey || !route) {
    return;
  }
  app.routeOverrides.set(shipKey, {
    seq,
    route,
    createdAtMs: nowMs(),
    ackedAtMs: null,
  });
}

function getLatestOwnShip(shipKey: ShipKey) {
  if (!snapshotTransport!.state.latestSnapshot || !snapshotTransport!.state.latestSnapshot.state) {
    return null;
  }
  const own = teamBySeat(snapshotTransport!.state.latestSnapshot.state, app.seat);
  if (!own || !own.ships) {
    return null;
  }
  return own.ships[shipKey] || null;
}

function createRouteGuessForSet(ship: BattleShip, endX: number, endY: number) {
  const p0 = { x: ship.x, y: ship.y };
  const p2 = {
    x: clampToMapX(endX, 20),
    y: clampToMapY(endY, 20),
  };
  const dist = Math.max(1, distance(p0.x, p0.y, p2.x, p2.y));
  const lead = clamp(dist * 0.36, 44, 220);
  const p1 = {
    x: p0.x + Math.cos(ship.angle) * lead,
    y: p0.y + Math.sin(ship.angle) * lead,
  };
  return {
    anchorToMain: ship.key === "main",
    p0,
    p1,
    p2,
    t: 0,
  };
}

function applySetRouteOverride(shipKey: ShipKey, seq: number, endX: number, endY: number) {
  const ship = getLatestOwnShip(shipKey);
  if (!ship) {
    return;
  }
  const route = createRouteGuessForSet(ship, endX, endY);
  setRouteOverride(shipKey, seq, route);
}

function applyRouteControlOverride(shipKey: ShipKey, seq: number, controlX: number, controlY: number) {
  let existing = app.routeOverrides.get(shipKey);
  if (!existing) {
    const ship = getLatestOwnShip(shipKey);
    if (!ship || !ship.route) {
      return;
    }
    existing = {
      seq: 0,
      route: stateSync!.cloneRoute(ship.route)!,
      createdAtMs: nowMs(),
      ackedAtMs: null,
    };
    app.routeOverrides.set(shipKey, existing);
  }
  if (!existing.route) {
    return;
  }
  const route = {
    ...existing.route,
    p1: {
      x: clampToMapX(controlX, 20),
      y: clampToMapY(controlY, 20),
    },
  };
  setRouteOverride(shipKey, seq, route);
}

function applyRouteEndOverride(shipKey: ShipKey, seq: number, endX: number, endY: number) {
  let existing = app.routeOverrides.get(shipKey);
  if (!existing) {
    const ship = getLatestOwnShip(shipKey);
    if (!ship || !ship.route) {
      return;
    }
    existing = {
      seq: 0,
      route: stateSync!.cloneRoute(ship.route)!,
      createdAtMs: nowMs(),
      ackedAtMs: null,
    };
    app.routeOverrides.set(shipKey, existing);
  }
  if (!existing.route) {
    return;
  }
  const route = {
    ...existing.route,
    p2: {
      x: clampToMapX(endX, 20),
      y: clampToMapY(endY, 20),
    },
  };
  setRouteOverride(shipKey, seq, route);
}

function clearRouteOverride(shipKey: ShipKey) {
  app.routeOverrides.delete(shipKey);
}

function routeMatchesOverride(serverRoute: Route | null, overrideRoute: Route | null) {
  if (!serverRoute || !overrideRoute) {
    return false;
  }
  const serverP2 = serverRoute.p2 || { x: 0, y: 0 };
  const overrideP2 = overrideRoute.p2 || { x: 0, y: 0 };
  if (distance(serverP2.x, serverP2.y, overrideP2.x, overrideP2.y) > ROUTE_MATCH_P2_EPSILON) {
    return false;
  }

  const serverP1 = serverRoute.p1 || serverP2;
  const overrideP1 = overrideRoute.p1 || overrideP2;
  return distance(serverP1.x, serverP1.y, overrideP1.x, overrideP1.y) <= ROUTE_MATCH_P1_EPSILON;
}

function pruneAckedOverrides(snapshotState: BattleState) {
  const now = nowMs();
  const own = teamBySeat(snapshotState, app.seat);
  const ownShips = own && own.ships ? own.ships : null;

  throttleCommandState!.reconcile({
    ackSeq: app.ackSeq,
    ships: ownShips,
    nowMs: now,
  });

  for (const [shipKey, override] of app.routeOverrides) {
    if (!override || !override.route) {
      app.routeOverrides.delete(shipKey);
      continue;
    }

    if (override.seq > app.ackSeq) {
      continue;
    }

    if (!override.ackedAtMs) {
      override.ackedAtMs = now;
      app.routeOverrides.set(shipKey, override);
    }

    if (app.drag && app.drag.shipKey === shipKey) {
      continue;
    }

    const ackAge = now - override.ackedAtMs;
    if (ackAge < ROUTE_OVERRIDE_MIN_HOLD_MS) {
      continue;
    }

    const ship = ownShips ? ownShips[shipKey as ShipKey] : null;
    if (ship && routeMatchesOverride(ship.route, override.route)) {
      app.routeOverrides.delete(shipKey);
      continue;
    }

    if (ackAge >= ROUTE_OVERRIDE_MAX_HOLD_MS) {
      app.routeOverrides.delete(shipKey);
    }
  }
}

function setThrottleGear(gear: string | number | undefined, shouldSend = true) {
  if (shouldSend && !getLatestOwnShip(app.selectedShipKey)?.canControl) return false;
  const lockedGear = getLatestOwnShip(app.selectedShipKey)?.bunnyHaruhi?.lockedGear;
  if (shouldSend && lockedGear != null && Number(gear) !== lockedGear) return false;
  const throttle = throttleValueForGear(gear);
  app.throttle = throttle;
  syncThrottleGearControls(ui, throttle);

  if (!shouldSend) {
    return true;
  }

  const shipKey = app.selectedShipKey;
  const seq = sendAction(matchActions.setThrottle({ shipKey, throttle }));
  if (seq === null) {
    return false;
  }
  throttleCommandState!.record(shipKey, seq, throttle, nowMs());
  return true;
}

function throttleForShipCommand(ship: BattleShip<ShipKey>) {
  if (!ship) {
    return app.throttle;
  }
  if (getLatestOwnShip(ship.key)?.bunnyHaruhi?.lockedGear != null) return getLatestOwnShip(ship.key)!.throttle;
  return throttleCommandState!.valueFor(ship.key, ship.throttle);
}

function currentBattleState() {
  return app.lastRenderState || (snapshotTransport!.state.latestSnapshot ? snapshotTransport!.state.latestSnapshot.state : null);
}

function syncResponsiveMode() {
  app.mobileMode = prefersMobileBattleMode();
  if (!app.mobileMode) {
    camera!.releaseManual();
  }
  if (ui.mobileBattleHud) {
    ui.mobileBattleHud.hidden = !app.mobileMode || !canControlBattle();
  }
  camera!.resizeCanvas(); // 显示尺寸/方向变化时同步 backing store 到设备像素,保持清晰
}

function getSelectedShipFromState(state: BattleState | null) {
  const own = teamBySeat(state, app.seat);
  if (!own || !own.ships) {
    return null;
  }
  return own.ships[app.selectedShipKey] || null;
}

function syncAutoScoutZoneOnline() {
  const own = latestControlledTeam();
  if (!own?.autoScout?.enabled) {
    return null;
  }
  return sendAction(matchActions.configureAutoScout({
    enabled: true,
    zoneId: app.selectedZoneId,
  }));
}

function setSelectedZoneId(zoneId: number, { allowLog = true } = {}) {
  const nextZoneId = clamp(Number(zoneId) || app.selectedZoneId, 1, 9);
  const changed = nextZoneId !== app.selectedZoneId;
  app.selectedZoneId = nextZoneId;
  ui.zoneValue.textContent = t("战区 {zone}", { zone: nextZoneId });
  if (changed && allowLog) {
    log(t("已选择战区 {zone}", { zone: nextZoneId }));
  }
  syncAutoScoutZoneOnline();
  updateBattleStatus(currentBattleState());
  return changed;
}

function toggleAutoScoutOnline() {
  const own = latestControlledTeam();
  if (!own || isTeamEliminated(own)) {
    return null;
  }
  const enabled = !own.autoScout?.enabled;
  const seq = sendAction(matchActions.configureAutoScout({
    enabled,
    zoneId: app.selectedZoneId,
  }));
  if (seq !== null) {
    log(enabled ? t("自动侦查已开启，目标战区 {zone}", { zone: app.selectedZoneId }) : t("自动侦查已关闭"));
  }
  return seq;
}

function handleMinimapTap(screenPos: Point, state: BattleState | null, { allowZoneLog = true } = {}) {
  if (!app.mobileMode || !state) {
    return false;
  }
  const world = camera!.minimapWorldPointFromScreenPoint(screenPos.x, screenPos.y);
  if (!world) {
    return false;
  }
  camera!.centerCameraOn(world.x, world.y, true);
  const zone = zoneFromPoint(state, world.x, world.y);
  if (zone) {
    setSelectedZoneId(zone.id, { allowLog: allowZoneLog });
  }
  return true;
}

function renderFrame() {
  if (!running) return;
  try {
    renderBattleFrame();
  } catch (error) {
    if (!battleRenderer?.recoverFromFailure(error)) throw error;
  }
}

function renderBattleFrame() {
  battleRenderer!.beginFrame();
  const state = stateSync!.getRenderState();
  app.lastRenderState = state;

  const elapsed = state ? state.elapsed : nowSecond();
  // backing store(设备像素)对逻辑世界(LOGICAL)的比例:整幅画面放大到物理像素 → 矢量线条像素级清晰。
  const scale = canvas.width / LOGICAL;
  camera!.updateCamera();
  if (isSpectatorMode()) spectatorView!.updateCamera({ zoom: camera!.zoom, targetZoom: camera!.targetZoom, maxZoom: camera!.maxZoom });
  const view = camera!.currentViewState();
  ctx.setTransform(scale, 0, 0, scale, 0, 0); // 基准变换:屏幕/UI 空间(逻辑坐标 → 物理像素)
  ctx.save();
  ctx.setTransform(
    view.zoom * scale,
    0,
    0,
    view.zoom * scale,
    -view.left * view.zoom * scale,
    -view.top * view.zoom * scale
  ); // 世界/相机空间

  if (!state) {
    drawBackground(ctx, app.stars, elapsed || 0);
    ctx.restore();
    if (snapshotTransport!.state.schemaError) {
      drawNoDataHint(ctx, snapshotTransport!.state.schemaError.message);
    } else if (!isTournamentPreparing()) {
      drawNoDataHint(ctx);
    }
    if (app.room?.status === "countdown") {
      drawBattleCountdown(ctx, Number(app.room.countdownEndsAt || 0) - stateSync!.estimateServerNowMs());
    }
    battleRenderer!.present();
    rafId = requestAnimationFrame(renderFrame);
    return;
  }

  // 战场本体全部交给共享渲染层(src/battle/render.js);
  // 在页面装配边界统一生成 BattleView，消除未知席位回退 A 与双席假设。
  const spectating = isSpectatorMode();
  const controlledSeat = spectating ? null : app.seat;
  const battleView = createBattleView({
    state,
    controlledSeat,
    inspectedSeat: spectating ? null : app.inspectedSeat,
    spectating,
    radar: spectating ? null : snapshotTransport!.state.latestSnapshot?.radar || null,
  });
  const ownTeam = battleView.controlledTeam;
  const frame = {
    battleView,
    state,
    spectating,
    // 观战:按快照内各座位的选中舰高亮;对战:仅自己受控舰队高亮，队友与敌方不高亮
    selectedKeyForTeam: (team: BattleTeam) =>
      spectating
        ? selectedShipKeyForSeat(state, team && team.seat)
        : team && team === ownTeam
          ? app.selectedShipKey
          : null,
    // 在此合并本地航线预测覆盖,渲染层拿到的即最终显示航线
    routeForShip: (team: BattleTeam, ship: BattleShip) => stateSync!.getDisplayRouteForShip(team, ship),
    mobileMode: app.mobileMode,
    stars: app.stars,
    destructionEffects: app.destructionEffects,
    selectedZoneId: app.selectedZoneId,
    pendingSubSkillAim: app.pendingSubSkillAim,
    pointer: app.pointer,
  };
  drawBattleWorld(ctx, frame);
  ctx.restore();

  // 观战立绘已移到双方展板，战场中央完整留给交战信息。
  if (!spectating && ownTeam) {
    const activeShip = ownTeam.ships ? ownTeam.ships[app.selectedShipKey] : null;
    if (activeShip && activeShip.alive) {
      drawInGamePortrait(ctx, activeShip.characterId, LOGICAL, LOGICAL, 0.14, getFaction());
    }
  }
  if (!spectating) drawMinimap(ctx, frame, camera!.minimapRect(), view);
  if (app.room?.status === "countdown") {
    drawBattleCountdown(ctx, Number(app.room.countdownEndsAt || 0) - stateSync!.estimateServerNowMs());
  }

  battleRenderer!.present();

  rafId = requestAnimationFrame(renderFrame);
}

function syncLoadoutToServer(logOnSuccess = true) {
  app.playerLoadout = profileController!.readLoadoutFromControls();
  profileController!.syncLoadoutControls(app.playerLoadout);
  storeLoadout(app.playerLoadout);
  const sent = socketSend({ type: "set_loadout", loadout: app.playerLoadout });
  if (logOnSuccess) {
    log(sent ? t("当前编队已同步到服务器") : t("当前编队已保存在本地，连接后会自动同步"));
  }
}

// 与单机一致的「翻书选角」：选完写回隐藏下拉并同步服务器
function openOnlineCharSelect() {
  if (app.room && ["countdown", "running"].includes(app.room.status)) return;
  if (charSelect && typeof charSelect.hide === "function") charSelect.hide();
  charSelect = createCharacterSelect((loadout) => {
    if (app.room && ["countdown", "running"].includes(app.room.status)) return;
    profileController!.syncLoadoutControls(loadout); // 写入下拉，复用既有同步机制
    syncLoadoutToServer(true); // 读取下拉 → app.playerLoadout → 本地档案 → 发服务器
  }, { onBack: () => {}, backLabel: "取消", launchLabel: "保存阵容" });
  charSelect.show();
}

function useFlagshipSkillOnline() {
  const own = teamBySeat(snapshotTransport!.state.latestSnapshot ? snapshotTransport!.state.latestSnapshot.state : null, app.seat);
  const meta = currentFlagshipMeta(own, app.playerLoadout);
  if (!meta || meta.type !== "active") {
    return;
  }
  const seq = sendAction(matchActions.castFlagshipSkill(app.selectedZoneId));
  if (seq !== null) {
    log(t("旗舰技能 {name} 已发动", { name: meta.name }));
  }
}

function useSubSkillOnline() {
  const state = snapshotTransport!.state.latestSnapshot ? snapshotTransport!.state.latestSnapshot.state : null;
  const own = teamBySeat(state, app.seat);
  const ship = own && own.ships ? own.ships[app.selectedShipKey] : null;
  const meta = currentSubMeta(ship);
  if (ship?.bunnyHaruhi && !ship.bunnyHaruhi.canTransform) return;
  if (!ship?.canControl || !meta) {
    return;
  }
  if (meta.target === "point" || meta.target === "optional_point") {
    if (app.pendingSubSkillAim && app.pendingSubSkillAim.shipKey === ship.key && meta.target === "optional_point") {
      const seq = sendAction(matchActions.castSubSkill({
        shipKey: ship.key as Exclude<ShipKey, "main">,
        zoneId: app.selectedZoneId,
      }));
      app.pendingSubSkillAim = null;
      if (seq !== null) {
        log(t("{ship} 使用 {name}", { ship: shipCharacterName(ship), name: meta.name }));
      }
      refreshSkillButtons(own);
      return;
    }
    app.pendingSubSkillAim = { shipKey: ship.key as Exclude<ShipKey, "main"> };
    log(
      meta.target === "optional_point"
        ? t("{name} 瞄准模式：点击地图选择闪现位置，再次点击技能按钮可原地释放", { name: meta.name })
        : t("{name} 瞄准模式：在地图上左键点击方向开火", { name: meta.name }),
    );
    refreshSkillButtons(own);
    return;
  }
  const seq = sendAction(matchActions.castSubSkill({
    shipKey: ship.key as Exclude<ShipKey, "main">,
    zoneId: app.selectedZoneId,
  }));
  if (seq !== null) {
    log(t("{ship} 使用 {name}", { ship: shipCharacterName(ship), name: meta.name }));
  }
}

function bindUiEvents() {
  spectatorCameraInput = bindDirectorCameraInput(canvas, camera!, { enabled: isSpectatorMode, signal: ac!.signal });
  ui.serverTargetValue.textContent = defaultServerUrl();
  profileController!.initializeNickname();
  ui.zoneValue.textContent = t("战区 {zone}", { zone: app.selectedZoneId });
  ui.selectedValue.textContent = t("主舰");
  profileController!.populateLoadoutControls();

  for (const select of [ui.onlineMainRole, ui.onlineSub1Role, ui.onlineSub2Role]) {
    if (!select) {
      continue;
    }
    select.addEventListener("change", () => {
      const normalized = profileController!.readLoadoutFromControls();
      profileController!.syncLoadoutControls(normalized);
    });
  }

  if (ui.applyLoadoutOnlineBtn) {
    ui.applyLoadoutOnlineBtn.addEventListener("click", () => {
      syncLoadoutToServer(true);
    });
  }

  if (ui.openFleetSelectBtn) {
    ui.openFleetSelectBtn.addEventListener("click", openOnlineCharSelect);
  }

  ui.connectBtn.addEventListener("click", () => {
    connectServer();
  });

  ui.disconnectBtn.addEventListener("click", () => {
    disconnectServer();
  });

  ui.applyNameBtn.addEventListener("click", () => {
    const name = profileController!.setNickname(ui.playerNameInput ? ui.playerNameInput.value : "", { persist: true });
    if (!name) {
      log(t("昵称不能为空"));
      return;
    }
    const sent = socketSend({ type: "set_name", name });
    if (sent) {
      log(t("昵称已设置为 {name}", { name }));
    } else {
      log(t("昵称已保存为 {name}（连接后将自动同步）", { name }));
    }
  });

  ui.refreshRoomsBtn.addEventListener("click", () => {
    socketSend({ type: "list_rooms" });
  });

  if (ui.roomFormatSelect) {
    ui.roomFormatSelect.addEventListener("change", () => {
      app.selectedFormatId = ui.roomFormatSelect.value as RoomFormatId || "duel";
      showLobbyNotice("");
      updateConnectionUi();
    });
  }

  ui.createPublicBtn.addEventListener("click", () => {
    syncLoadoutToServer(false);
    const payload: { type: "create_room"; visibility: string; mode: string; kind?: string; formatId?: RoomFormatId } = { type: "create_room", visibility: "public", mode: "pvp" };
    if (app.selectedFormatId && app.selectedFormatId !== "duel") {
      payload.formatId = app.selectedFormatId;
    }
    socketSend(payload);
  });

  ui.createPrivateBtn.addEventListener("click", () => {
    syncLoadoutToServer(false);
    const payload: { type: "create_room"; visibility: string; mode: string; kind?: string; formatId?: RoomFormatId } = { type: "create_room", visibility: "private", mode: "pvp" };
    if (app.selectedFormatId && app.selectedFormatId !== "duel") {
      payload.formatId = app.selectedFormatId;
    }
    socketSend(payload);
  });

  ui.createTournamentBtn.addEventListener("click", () => {
    const payload: { type: "create_room"; visibility: string; mode: string; kind?: string; formatId?: RoomFormatId } = { type: "create_room", visibility: "public", mode: "pvp", kind: "tournament" };
    if (app.selectedFormatId && app.selectedFormatId !== "duel") {
      payload.formatId = app.selectedFormatId;
    }
    socketSend(payload);
  });

  ui.createAiRoomBtn.addEventListener("click", () => {
    const selectedFormat = getRoomFormat(app.selectedFormatId) || getRoomFormat("duel");
    if (!selectedFormat.supportsAi) {
      showLobbyNotice(t("该玩法格式暂不支持AI对战"), "error");
      return;
    }
    syncLoadoutToServer(false);
    socketSend({ type: "create_room", visibility: "private", mode: "ai" });
  });

  ui.joinCodeBtn.addEventListener("click", () => {
    const code = ui.joinCodeInput.value.replace(/\D/g, "").slice(0, 6);
    if (code.length !== 6) {
      showLobbyNotice(t("请输入 6 位房间号"), "error");
      log(t("请输入 6 位房间号"));
      return;
    }
    syncLoadoutToServer(false);
    socketSend({ type: "join_private", code });
  });

  ui.leaveRoomBtn.addEventListener("click", () => {
    leaveRoomToLobby({ sendLeave: true, notice: "" });
  });

  ui.battleView.querySelector(".spectator-exit")!.addEventListener("click", () => ui.leaveRoomBtn.click());
  for (const button of ui.battleView.querySelectorAll<HTMLElement>("[data-camera]")) {
    button.addEventListener("click", () => {
      if (button.dataset.camera === "reset") camera!.setCameraZoom(CAMERA_ZOOM_MIN);
      else camera!.adjustCameraZoom(button.dataset.camera === "in" ? 1 : -1);
    });
  }

  if (ui.overlayActionBtn) {
    ui.overlayActionBtn.addEventListener("click", () => {
      leaveRoomToLobby({ sendLeave: true, notice: "" });
    });
  }

  if (ui.shipSelect) {
    ui.shipSelect.addEventListener("change", () => {
      selectShip(ui.shipSelect.value);
    });
  }

  for (const button of ui.shipSwitchButtons) {
    button.addEventListener("click", () => {
      selectShip(button.dataset.ship || "");
    });
  }
  for (const cell of ui.fleetRows) {
    cell.row.addEventListener("click", () => {
      selectShip(cell.key || "");
    });
  }
  for (const button of ui.mobileShipButtons) {
    button.addEventListener("click", () => {
      selectShip(button.dataset.ship || "", currentBattleState());
    });
  }

  for (const button of ui.powerGearButtons) {
    button.addEventListener("click", () => {
      setThrottleGear(button.dataset.gear, true);
    });
  }
  ui.zoomOutBtn.addEventListener("click", () => {
    camera!.adjustCameraZoom(-1);
  });
  ui.zoomInBtn.addEventListener("click", () => {
    camera!.adjustCameraZoom(1);
  });
  for (const button of ui.mobileThrottleButtons) {
    button.addEventListener("click", () => {
      setThrottleGear(button.dataset.gear, true);
    });
  }
  if (ui.mobileCenterBtn) {
    ui.mobileCenterBtn.addEventListener("click", () => {
      const ship = getLatestOwnShip(app.selectedShipKey);
      if (ship) {
        camera!.centerCameraOn(ship.x, ship.y, false);
      }
    });
  }
  if (ui.mobileZoomOutBtn) {
    ui.mobileZoomOutBtn.addEventListener("click", () => {
      camera!.adjustCameraZoom(-1);
    });
  }
  if (ui.mobileZoomInBtn) {
    ui.mobileZoomInBtn.addEventListener("click", () => {
      camera!.adjustCameraZoom(1);
    });
  }

  bindPressButton(ui.splitOneBtn, () => {
    sendAction(matchActions.split(1));
  });
  bindPressButton(ui.mobileSplitOneBtn, () => {
    sendAction(matchActions.split(1));
  });

  bindPressButton(ui.splitTwoBtn, () => {
    sendAction(matchActions.split(2));
  });
  bindPressButton(ui.mobileSplitTwoBtn, () => {
    sendAction(matchActions.split(2));
  });

  bindPressButton(ui.scoutBtn, () => {
    const seq = sendAction(matchActions.launchScout({
      zoneId: app.selectedZoneId,
      shipKey: app.selectedShipKey,
    }));
    if (seq !== null) {
      log(t("侦查机已派往战区 {zone}", { zone: app.selectedZoneId }));
    }
  });
  createMobileScoutJoystick({
    button: ui.mobileScoutBtn,
    signal: ac?.signal,
    formatZone: (zoneId) => zoneId === 5 ? t("中央") : t("{zone}区", { zone: zoneId }),
    formatReadout: (zoneId) => t("松手释放 · {zone}", {
      zone: zoneId === 5 ? t("中央战区") : t("战区{zone}", { zone: zoneId }),
    }),
    onCommit: (zoneId) => {
      setSelectedZoneId(zoneId, { allowLog: false });
      const seq = sendAction(matchActions.launchScout({
        zoneId: app.selectedZoneId,
        shipKey: app.selectedShipKey,
      }));
      if (seq !== null) {
        log(t("侦查机已派往战区 {zone}", { zone: app.selectedZoneId }));
      }
      return seq !== null;
    },
  });
  bindPressButton(ui.autoScoutBtn, toggleAutoScoutOnline);
  bindPressButton(ui.mobileAutoScoutBtn, toggleAutoScoutOnline);

  bindPressButton(ui.flagshipBtn, useFlagshipSkillOnline);
  bindPressButton(ui.mobileFlagshipBtn, useFlagshipSkillOnline);
  bindPressButton(ui.subSkillBtn, useSubSkillOnline);
  bindPressButton(ui.mobileSubSkillBtn, useSubSkillOnline);

  bindBattleExitGuard();

  // 桌面右键用于设航线:窗口级屏蔽右键菜单——含「右键拖动后在画布外松开」的情况,
  // 避免 Windows 右键拖动触发浏览器手势/右键菜单。随 ac 在卸载时自动移除。
  addWin("contextmenu", (event) => {
    if (!app.mobileMode) {
      event.preventDefault();
    }
  });

  canvas.addEventListener("mousedown", (event) => {
    if (app.mobileMode) {
      return;
    }
    if (!canControlBattle()) {
      return;
    }
    if (app.pendingSubSkillAim) {
      return; // 技能瞄准中不处理航线
    }

    const state = app.lastRenderState;
    if (!state) {
      return;
    }
    const authorityShip = getLatestOwnShip(app.selectedShipKey);
    const displayShip = getSelectedShipFromState(state);

    // 左键:抓取航线手柄拖拽 —— 控制资格必须读最新权威状态，避免旧插值帧放行禁控操作。
    if (event.button === 0) {
      if (!authorityShip || !authorityShip.alive || !authorityShip.canControl || !displayShip) {
        return;
      }
      const ownTeam = teamBySeat(state, app.seat);
      const route = stateSync!.getDisplayRouteForShip(ownTeam, displayShip);
      if (!route) {
        return;
      }
      const pos = camera!.pointerFromEvent(event);
      const handle = routeHandleAtPoint(route, pos.x, pos.y);
      if (handle) {
        app.drag = { handle, shipKey: authorityShip.key, lastSentAt: 0 };
      }
      return;
    }

    // 右键:在落点创建路径点(设目标,默认曲率;之后用左键拖控制点调曲率)
    if (event.button === 2) {
      event.preventDefault();
      if (!authorityShip || !authorityShip.alive || !authorityShip.canControl) {
        log(t("当前舰船不可操作"));
        return;
      }
      const pos = camera!.pointerFromEvent(event);
      app.pointer = pos;
      const seq = sendAction(matchActions.setRoute({
        shipKey: authorityShip.key,
        endX: pos.x,
        endY: pos.y,
        throttle: throttleForShipCommand(authorityShip),
        anchorToMain: authorityShip.key === "main",
      }));
      if (seq !== null) {
        applySetRouteOverride(authorityShip.key, seq, pos.x, pos.y);
        log(t("{ship} 已设定航线(左键拖控制点调曲率/端点调路径)", { ship: shipDisplayName(authorityShip) }));
      }
    }
  });

  canvas.addEventListener("mousemove", (event) => {
    if (app.mobileMode) {
      app.pointer = camera!.pointerFromEvent(event);
      return;
    }
    app.pointer = camera!.pointerFromEvent(event);
    if (!app.drag || !canControlBattle()) {
      return;
    }

    const elapsedMs = performance.now();
    if (elapsedMs - app.drag.lastSentAt < DRAG_SEND_INTERVAL_MS) {
      return;
    }

    const pos = camera!.pointerFromEvent(event);
    let seq = null;

    if (app.drag.handle === "control") {
      seq = sendAction(matchActions.routeControl({
        shipKey: app.drag.shipKey,
        controlX: pos.x,
        controlY: pos.y,
      }));
      if (seq !== null) {
        applyRouteControlOverride(app.drag.shipKey, seq, pos.x, pos.y);
      }
    } else if (app.drag.handle === "end") {
      seq = sendAction(matchActions.routeEnd({
        shipKey: app.drag.shipKey,
        endX: pos.x,
        endY: pos.y,
      }));
      if (seq !== null) {
        applyRouteEndOverride(app.drag.shipKey, seq, pos.x, pos.y);
      }
    }

    app.drag.lastSentAt = elapsedMs;
  });

  addWin("mouseup", () => {
    if (app.mobileMode) {
      return;
    }
    if (app.drag) {
      app.drag = null;
      app.suppressClick = true; // 拖拽手柄结束后,抑制这次 click 的战区切换
    }
  });

  canvas.addEventListener("wheel", (event) => {
    if (isSpectatorMode()) {
      event.preventDefault();
      camera!.zoomByWheel(event);
      return;
    }
    if (app.mobileMode || !app.room || app.room.status !== "running") {
      return;
    }
    event.preventDefault();
    const focus = camera!.screenPointFromEvent(event);
    camera!.adjustCameraZoom(event.deltaY < 0 ? 1 : -1, focus);
  }, { passive: false });

  canvas.addEventListener("click", (event) => {
    if (event.button !== 0 || isSpectatorMode()) {
      return;
    }
    if (app.suppressClick) {
      app.suppressClick = false;
      return;
    }

    const state = app.lastRenderState;
    if (!state) {
      return;
    }

    const screenPos = camera!.screenPointFromEvent(event);
    const pos = camera!.pointerFromEvent(event);
    if (app.mobileMode && app.pendingSubSkillAim && canControlBattle()) {
      if (handleMinimapTap(screenPos, state, { allowZoneLog: false })) {
        return;
      }
      const ship = getLatestOwnShip(app.pendingSubSkillAim.shipKey);
      const meta = currentSubMeta(ship);
      const seq = sendAction(matchActions.castSubSkill({
        shipKey: app.pendingSubSkillAim.shipKey,
        targetX: pos.x,
        targetY: pos.y,
      }));
      app.pendingSubSkillAim = null;
      if (seq !== null) {
        log(t("{name} 已发动", { name: meta ? meta.name : t("分舰技能") }));
      }
      return;
    }

    if (app.mobileMode && canControlBattle()) {
      if (handleMinimapTap(screenPos, state)) {
        return;
      }
      const ship = getLatestOwnShip(app.selectedShipKey);
      if (!ship || !ship.alive || !ship.canControl) {
        return;
      }
      const seq = sendAction(matchActions.setRoute({
        shipKey: ship.key as Exclude<ShipKey, "main">,
        endX: pos.x,
        endY: pos.y,
        throttle: throttleForShipCommand(ship),
        anchorToMain: ship.key === "main",
      }));
      if (seq !== null) {
        applySetRouteOverride(ship.key, seq, pos.x, pos.y);
      }
      return;
    }

    if (app.pendingSubSkillAim && canControlBattle()) {
      const ship = getLatestOwnShip(app.pendingSubSkillAim.shipKey);
      const meta = currentSubMeta(ship);
      const seq = sendAction(matchActions.castSubSkill({
        shipKey: app.pendingSubSkillAim.shipKey,
        targetX: pos.x,
        targetY: pos.y,
      }));
      app.pendingSubSkillAim = null;
      if (seq !== null) {
        log(t("{name} 已发动", { name: meta ? meta.name : t("分舰技能") }));
      }
      return;
    }

    const zone = zoneFromPoint(state, pos.x, pos.y);
    if (!zone) {
      return;
    }

    setSelectedZoneId(zone.id);
  });

  // 双击设目标点的旧逻辑已移除 → 改用右键单击(见上方 mousedown)。

  addWin("keydown", (event) => {
    if (event.defaultPrevented) {
      return;
    }
    const active = document.activeElement;
    // 聚焦操作控件时保留原生激活与焦点移动，避免 Enter 下航线或空格暂停抢走交互。
    if (active?.closest("button, a, summary") && ["Enter", "Space", "Tab"].includes(event.code)) return;
    if (
      active &&
      (active.tagName === "INPUT" ||
        active.tagName === "TEXTAREA" ||
        active.tagName === "SELECT" ||
        (active as HTMLElement).isContentEditable)
    ) {
      return;
    }

    if (event.code === "Equal" || event.code === "NumpadAdd") {
      event.preventDefault();
      camera!.adjustCameraZoom(1);
      return;
    }
    if (event.code === "Minus" || event.code === "NumpadSubtract") {
      event.preventDefault();
      camera!.adjustCameraZoom(-1);
      return;
    }
    if (event.code === "Digit0" || event.code === "Numpad0") {
      event.preventDefault();
      camera!.setCameraZoom(CAMERA_ZOOM_MIN);
      return;
    }
    // 观战与已淘汰玩家保留 Tab 原生焦点导航，不沿用切舰、战区与施放快捷键。
    if (isSpectatorMode() || !canControlBattle()) return;

    const throttleGear = throttleGearFromShortcut(event, app.throttle);
    if (throttleGear !== null) {
      if (canControlBattle()) {
        event.preventDefault();
        setThrottleGear(throttleGear, true);
      }
      return;
    }

    const shipByKey: Partial<Record<string, ShipKey>> = {
      Digit1: "main",
      Digit2: "sub1",
      Digit3: "sub2",
      Numpad1: "main",
      Numpad2: "sub1",
      Numpad3: "sub2",
    };
    const nextShip = shipByKey[event.code];
    if (nextShip) {
      if (selectShip(nextShip, app.lastRenderState || (snapshotTransport!.state.latestSnapshot ? snapshotTransport!.state.latestSnapshot.state : null))) {
        event.preventDefault();
      }
      return;
    }

    const state = app.lastRenderState || (snapshotTransport!.state.latestSnapshot ? snapshotTransport!.state.latestSnapshot.state : null);

    if (event.code === "Tab") {
      event.preventDefault();
      const own = teamBySeat(state, app.seat);
      if (!own?.ships) {
        return;
      }
      const keys: ShipKey[] = ["main", "sub1", "sub2"];
      const currentIdx = keys.indexOf(app.selectedShipKey);
      const dir = event.shiftKey ? -1 : 1;
      for (let i = 1; i <= 3; i += 1) {
        const candidate = keys[(currentIdx + i * dir + 3) % 3];
        if (selectShip(candidate, state)) {
          break;
        }
      }
      return;
    }

    const zoneId = app.selectedZoneId;
    const row = Math.floor((zoneId - 1) / 3);
    const col = (zoneId - 1) % 3;
    let newRow = row;
    let newCol = col;
    if (event.code === "KeyW") newRow = Math.max(0, row - 1);
    else if (event.code === "KeyS") newRow = Math.min(2, row + 1);
    else if (event.code === "KeyA") newCol = Math.max(0, col - 1);
    else if (event.code === "KeyD") newCol = Math.min(2, col + 1);

    if (newRow !== row || newCol !== col) {
      event.preventDefault();
      setSelectedZoneId(newRow * 3 + newCol + 1);
      return;
    }

    if (event.code === "Enter") {
      event.preventDefault();
      if (!canControlBattle() || !state?.zones) {
        return;
      }
      const zone = state.zones.find((item) => item.id === app.selectedZoneId);
      const ship = getLatestOwnShip(app.selectedShipKey);
      if (!zone || !ship || !ship.alive || !ship.canControl) {
        return;
      }
      const cx = zone.x + zone.width * 0.5;
      const cy = zone.y + zone.height * 0.5;
      const seq = sendAction(matchActions.setRoute({
        shipKey: ship.key as Exclude<ShipKey, "main">,
        endX: cx,
        endY: cy,
        throttle: throttleForShipCommand(ship),
        anchorToMain: ship.key === "main",
      }));
      if (seq !== null) {
        applySetRouteOverride(ship.key, seq, cx, cy);
        log(t("{ship} 向战区 {zone} 中心进发", { ship: shipCharacterName(ship), zone: app.selectedZoneId }));
      }
      return;
    }

    if (event.code === "KeyX") {
      event.preventDefault();
      if (!canControlBattle()) {
        return;
      }
      const seq = sendAction(matchActions.launchScout({
        zoneId: app.selectedZoneId,
        shipKey: app.selectedShipKey,
      }));
      if (seq !== null) {
        log(t("侦查机已派往战区 {zone}", { zone: app.selectedZoneId }));
      }
      return;
    }

    if (event.code === "KeyZ") {
      event.preventDefault();
      if (!canControlBattle()) {
        return;
      }
      toggleAutoScoutOnline();
      return;
    }

    if (event.code === "KeyC") {
      event.preventDefault();
      if (!canControlBattle()) {
        return;
      }
      useFlagshipSkillOnline();
      return;
    }

    if (event.code === "KeyV") {
      event.preventDefault();
      if (!canControlBattle()) {
        return;
      }
      useSubSkillOnline();
      return;
    }
  });
  addWin("resize", () => {
    syncResponsiveMode();
    updateBattleStatus(currentBattleState());
  });
}

// 倒计时与正式交战都属于本局进行中——大厅/等待/结算时返回主菜单不拦。
function isBattleInProgress() {
  return Boolean(
    app &&
    app.room &&
    (app.room.status === "countdown" || app.room.status === "running") &&
    !app.spectating,
  );
}

// 战斗中误触「返回主菜单」保护:进行中先弹二次确认,确认后才 SPA 跳转。
// 链接在冒泡阶段先于 router 的 document 级监听触发,preventDefault 即可拦住路由跳转。
function bindBattleExitGuard() {
  const links = document.querySelectorAll<HTMLButtonElement>("#battleView .btn-link-home, #battleView .mobile-menu-btn");
  for (const link of links) {
    link.addEventListener(
      "click",
      async (event) => {
        if (!isBattleInProgress()) {
          return; // 非战斗中:放行,交给 router 正常跳转
        }
        event.preventDefault();
        event.stopPropagation();
        const ok = await showConfirm({
          title: t("返回主菜单？"),
          body: t("当前对战尚未结束，返回后本局进度将丢失。"),
          confirmText: t("返回主菜单"),
          cancelText: t("继续战斗"),
          danger: true,
        });
        if (ok) {
          const href = link.getAttribute("href") || "/";
          if (typeof window.__navigate === "function") {
            window.__navigate(href);
          } else {
            window.location.assign(href);
          }
        }
      },
      ac ? { signal: ac.signal } : undefined,
    );
  }
}

// ── 可挂载入口 ──
export function mount(root: HTMLElement) {
  root.innerHTML = onlineTemplate();
  cacheDom();
  initApp();
  spectatorView = createSpectatorView(ui.battleView);
  tournamentView = createTournamentView(ui.battleView, {
    onLoadout: openOnlineCharSelect,
    onReady: (ready) => socketSend({ type: "set_ready", ready }),
    onSetSide: (sideId) => socketSend({ type: "set_side", sideId }),
    onSetSeatBot: (seat, enabled) => socketSend({ type: "set_seat_bot", seat, enabled }),
    onFillBots: () => socketSend({ type: "fill_bots" }),
    onSetBotDifficulty: (difficulty) => socketSend({ type: "set_bot_difficulty", difficulty }),
    onStart: () => socketSend({ type: "start_match" }),
  });
  const gameWrap = ui.battleView?.querySelector(".game-wrap");
  if (gameWrap) {
    gameWrap.insertAdjacentHTML(
      "beforeend",
      `<div id="battleEliminatedBanner" class="battle-eliminated-banner" role="status" aria-live="polite" hidden>` +
      `<strong></strong><span></span>` +
      `</div>`,
    );
    ui.battleEliminatedBanner = document.getElementById("battleEliminatedBanner");
    gameWrap.insertAdjacentHTML("beforeend", '<div id="battleDisconnectNotice" class="battle-disconnect-notice" role="status" aria-live="polite" hidden></div>');
    ui.battleDisconnectNotice = document.getElementById("battleDisconnectNotice");
  }
  statusEffectTooltip = createStatusEffectTooltip(ui.battleView);
  camera = createBattleCamera({
    canvas,
    maxCanvasDimension: battleRenderer!.maxCanvasDimension,
    isMobile: () => app.mobileMode,
    mobileZoomEnabled: () => !isSpectatorMode(), // 观战要纵览全场,不做移动端基础放大
    overviewWhenIdle: () => isSpectatorMode(), // 观战未手动放大时固定全图视角
    directorMode: isSpectatorMode,
    getTrackedShip: () => isSpectatorMode() ? null : getSelectedShipFromState(currentBattleState()),
    onZoomChanged: () => {
      if (isSpectatorMode()) spectatorView!.updateCamera({ zoom: camera!.zoom, targetZoom: camera!.targetZoom, maxZoom: camera!.maxZoom });
      else updateBattleStatus(currentBattleState());
    },
  });
  ac = new AbortController();
  roomFormatDropdown = enhanceCustomSelect(ui.roomFormatDropdown, {
    signal: ac.signal,
    listId: "room-format-options",
    optionIdPrefix: "room-format-option",
  });
  running = true;
  startStarfield(root.querySelector(".page-stars"), ac.signal);
  setBattleControlsEnabled(false);
  setRoomHudVisible(true);
  updateConnectionUi();
  syncResponsiveMode();
  bindUiEvents();
  connectServer();
  rafId = requestAnimationFrame(renderFrame);
  return unmount;
}

function unmount() {
  camera?.destroy();
  statusEffectTooltip?.destroy();
  statusEffectTooltip = null;
  spectatorCameraInput?.cancel();
  spectatorCameraInput = null;
  running = false;
  if (rafId) cancelAnimationFrame(rafId);
  rafId = 0;
  resultView?.close();
  resultView = null;
  snapshotTransport!.stopPingLoop();
  disconnectServer();
  if (ac) ac.abort();
  ac = null;
  roomFormatDropdown = null;
  if (charSelect && typeof charSelect.hide === "function") {
    charSelect.hide();
  }
  charSelect = null;
  battleRenderer?.destroy();
  battleRenderer = null;
  actionTransport = null;
  spectatorView?.destroy();
  spectatorView = null;
  tournamentView?.destroy();
  tournamentView = null;
  lobbyView?.destroy?.();
  lobbyView = null;
  lastNetworkReadoutAt = 0;
  lastBattleControlsEnabled = null;
  lastBattleControlsMobileHidden = null;
}


function onlineTemplate() {
  return `
    <div class="online-root">
      <!-- ── 独立大厅页 ── -->
      <section id="lobbyView" class="lobby-view">
        <canvas class="page-stars" aria-hidden="true"></canvas>
        <div class="page-bg" aria-hidden="true"></div>
        <div class="lobby-frame">
          <header class="lobby-head">
            <a class="page-back" href="/">${t("‹ 主菜单")}</a>
            <h1 class="lobby-title">${t("在线对战大厅")}</h1>
            <div class="lobby-conn">
              <strong id="connectionValue">${t("未连接")}</strong>
              <strong id="seatValue">-</strong>
            </div>
          </header>

          <div class="lobby-grid">
            <section class="lobby-card">
              <h2 class="lobby-card-title">${t("指挥官")}</h2>
              <div id="onlineNicknameValue" class="compact-meta">${t("昵称：-")}</div>
              <div class="zone-pick">
                <label for="playerNameInput">${t("昵称")}</label>
                <input id="playerNameInput" maxlength="32" type="text" placeholder="${t("输入昵称")}" />
              </div>
              <button id="applyNameBtn">${t("保存昵称")}</button>

              <h2 class="lobby-card-title">${t("出战编队")}</h2>
              <div class="loadout-grid online-hidden">
                <label class="loadout-field" for="onlineMainRole"><span>${t("主舰")}</span><select id="onlineMainRole"></select></label>
                <label class="loadout-field" for="onlineSub1Role"><span>${t("副舰一")}</span><select id="onlineSub1Role"></select></label>
                <label class="loadout-field" for="onlineSub2Role"><span>${t("副舰二")}</span><select id="onlineSub2Role"></select></label>
              </div>
              <div id="onlineLoadoutPreview" class="loadout-preview"></div>
              <button id="openFleetSelectBtn" type="button">${t("选择出战编队")}</button>
              <button id="applyLoadoutOnlineBtn" class="online-hidden" type="button">${t("同步当前编队")}</button>
            </section>

            <section class="lobby-card">
              <h2 class="lobby-card-title">${t("连接")}</h2>
              <div class="btn-row">
                <button id="connectBtn">${t("重新连接")}</button>
                <button id="disconnectBtn">${t("断开连接")}</button>
              </div>

              <h2 class="lobby-card-title">${t("开房 / 加入")}</h2>
              <div class="room-format-picker">
                <div class="room-format-field">
                  <span id="roomFormatLabel">${t("玩法格式")}</span>
                  <div id="roomFormatDropdown" class="ui-select-dropdown room-format-dropdown">
                    <select id="roomFormatSelect" aria-labelledby="roomFormatLabel" aria-label="${t("玩法格式")}"></select>
                  </div>
                </div>
                <div id="roomFormatMeta" class="room-format-meta"></div>
              </div>
              <div class="btn-row">
                <button id="createPublicBtn">${t("创建公开房")}</button>
                <button id="createPrivateBtn">${t("创建私人房")}</button>
              </div>
              <button id="createTournamentBtn">${t("创建比赛房间")}</button>
              <button id="createAiRoomBtn">${t("创建 AI 训练房")}</button>
              <div class="join-code-wrap">
                <input id="joinCodeInput" type="text" inputmode="numeric" maxlength="6" placeholder="${t("输入 6 位房间号")}" />
                <button id="joinCodeBtn">${t("加入私人房")}</button>
              </div>
              <button id="refreshRoomsBtn">${t("刷新公开房列表")}</button>

              <div id="lobbyNotice" class="lobby-notice" role="status" aria-live="polite" hidden></div>

              <h2 class="lobby-card-title">${t("公开房")}</h2>
              <div id="roomList" class="room-list room-list-compact"></div>

              <div id="roomSummary" class="room-summary">${t("未进入房间")}</div>
              <section id="roomStagingPanel" class="room-staging-panel" aria-label="${t("房间准备")}" hidden></section>
              <button id="leaveRoomBtn" disabled>${t("离开房间")}</button>
            </section>
          </div>

          <div class="net-debug-hidden" aria-hidden="true">
            <span id="serverTargetValue">-</span>
            <span id="pingValue">-</span>
            <span id="jitterValue">-</span>
            <span id="interpValue">-</span>
          </div>
        </div>
      </section>

      <!-- ── 战斗页:DOM 完全来自共享模板(src/battle/template.js) ── -->
      ${battleViewTemplate({
        shellClass: "online-shell",
        hidden: true,
        resultMetaClass: " result-match-meta",
        overlayActionsHTML: `<button id="overlayActionBtn" type="button">${t("返回大厅")}</button>`,
      })}
    </div>
  `;
}
