import { CHARACTER_DEFS, DEFAULT_TEAM_LOADOUT, normalizeLoadout } from "../../shared/game/characters/catalog.js";
import {
  MULTI_FLEET_STATE_SCHEMA,
  normalizeSideOutcomeForParticipants,
  participantOutcomeForSeat,
  SIDE_OUTCOME_TYPES,
} from "../../shared/game/rules/side-outcome.js";
import { getPortraitAssetUrl } from "../character-select/portraits.js";
import {
  characterShortName,
  fleetSideLabel,
  sideLabel,
  slotLabel as localizedSlotLabel,
  t,
  translateServerText,
} from "../i18n.js";
import type { OnlineRoom, RoomPlayer } from "./room-readiness.js";
import type { Loadout, Faction } from "../profile.js";

type ResultContext = {
  room: OnlineRoom | null;
  seat: string | null;
  sideId: string | null;
  spectating: boolean;
  playerLoadout: Loadout;
  outcome?: unknown;
  endReason?: string;
  stateSchema?: string | null;
  formatId?: string | null;
};
type SideOutcome = NonNullable<ReturnType<typeof resolveValidatedSideOutcome>>;
type ResultOptions = {
  getContext: () => ResultContext;
  ui: { overlay: HTMLElement; overlayTitle: HTMLElement };
  log: (text: string) => void;
  onWinner?: (winner: SideOutcome | string | null) => void;
  now?: () => number;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function isMultiFleetResultContext(context: ResultContext, winnerOrOutcome: unknown) {
  if (isPlainObject(winnerOrOutcome)) return true;
  if (isPlainObject(context.outcome)) return true;
  if (context.stateSchema === MULTI_FLEET_STATE_SCHEMA) return true;
  if (context.formatId && context.formatId !== "duel") return true;
  if (context.room?.stateSchema === MULTI_FLEET_STATE_SCHEMA) return true;
  if (context.room?.formatId && context.room.formatId !== "duel") return true;
  const players: readonly RoomPlayer[] = Array.isArray(context.room?.players) ? context.room.players : [];
  if (players.length > 2) return true;
  if (players.some((player) => player?.seat && player.seat !== "A" && player.seat !== "B")) return true;
  return false;
}

function resolveValidatedSideOutcome(rawOutcome: unknown, players: readonly RoomPlayer[]) {
  if (!isPlainObject(rawOutcome)) return null;
  const participants = Array.isArray(players)
    ? players.filter((row) => row && typeof row.seat === "string" && typeof row.sideId === "string")
    : [];
  if (participants.length > 0) {
    return normalizeSideOutcomeForParticipants(rawOutcome, participants);
  }
  const { type, winnerSideId, winnerSeats, reason } = rawOutcome;
  if (type === SIDE_OUTCOME_TYPES.DRAW) {
    if (winnerSideId !== null || !Array.isArray(winnerSeats) || winnerSeats.length !== 0) return null;
    return { type: SIDE_OUTCOME_TYPES.DRAW, winnerSideId: null, winnerSeats: [], ...(reason ? { reason } : {}) };
  }
  if (type === SIDE_OUTCOME_TYPES.WIN) {
    if (typeof winnerSideId !== "string" || !winnerSideId || !Array.isArray(winnerSeats) || winnerSeats.length === 0) {
      return null;
    }
    return { type: SIDE_OUTCOME_TYPES.WIN, winnerSideId, winnerSeats: [...winnerSeats], ...(reason ? { reason } : {}) };
  }
  return null;
}

function escapeHtml(value: unknown) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  } as Record<string, string>)[character]);
}

function localizedServerName(name: unknown, isBot = false) {
  const raw = String(name || "").trim();
  if (!raw || isBot || raw === "空位" || raw === "统合思念体AI" || raw.startsWith("统合思念体AI ")) {
    return translateServerText(raw || "空位");
  }
  return raw;
}

function resultPlayerId(row?: RoomPlayer) {
  if (!row) return "-";
  if (row.isBot) return "AI";
  const raw = String(row.playerId || "").trim();
  return raw ? raw.slice(0, 8) : "-";
}

function resultSideHtml(loadout: Loadout | null | undefined, faction: Faction, sideText: string, sideClass: string, playerIdText = "", extraBadge = "") {
  const safe = normalizeLoadout(loadout!, DEFAULT_TEAM_LOADOUT);
  const cards = ["main", "sub1", "sub2"]
    .map((slot, index) => {
      const characterId = safe[slot as keyof Loadout];
      const source = getPortraitAssetUrl(characterId, faction);
      const role = localizedSlotLabel(slot, "short");
      const name = characterShortName(
        characterId,
        CHARACTER_DEFS[characterId as keyof typeof CHARACTER_DEFS] ? CHARACTER_DEFS[characterId as keyof typeof CHARACTER_DEFS].shortName : characterId,
      );
      return (
        `<div class="rl-card${slot === "main" ? " rl-main" : ""}" style="--i:${index}">` +
        `<span class="rl-portrait"><img src="${source}" alt="" loading="lazy" draggable="false"></span>` +
        `<span class="rl-role">${escapeHtml(role)}</span>` +
        `<span class="rl-name">${escapeHtml(name)}</span>` +
        `</div>`
      );
    })
    .join("");
  const badgeHtml = extraBadge ? `<span class="result-side-badge">${escapeHtml(extraBadge)}</span>` : "";
  return (
    `<div class="result-side ${sideClass}">` +
    `<div class="result-side-label">${escapeHtml(sideText)}${badgeHtml}</div>` +
    `<div class="result-side-id">${t("ID：{id}", { id: escapeHtml(playerIdText || "-") })}</div>` +
    `<div class="rl-cards">${cards}</div>` +
    `</div>`
  );
}

function renderGroupedMultiFleetResult(players: readonly RoomPlayer[], context: ResultContext, validatedOutcome: SideOutcome | null) {
  const sideOrder: string[] = [];
  const bySide = new Map<string, RoomPlayer[]>();
  for (const row of players) {
    const key = row.sideId || `seat_${row.seat}`;
    if (!bySide.has(key)) {
      sideOrder.push(key);
      bySide.set(key, []);
    }
    bySide.get(key)!.push(row);
  }

  const selfRow = players.find((player) => player.seat === context.seat);
  const selfSideId = context.sideId || selfRow?.sideId || null;

  return sideOrder
    .map((groupSideId, sideIndex) => {
      const members = bySide.get(groupSideId) || [];
      const isWinnerSide = Boolean(
        validatedOutcome?.type === SIDE_OUTCOME_TYPES.WIN
        && validatedOutcome.winnerSideId === groupSideId,
      );
      const friendly = Boolean(selfSideId && groupSideId === selfSideId);
      const faction = context.spectating
        ? (sideIndex % 2 === 0 ? "blue" : "red")
        : (friendly ? "blue" : "red");
      const sideClass = friendly ? "result-side-player" : "result-side-enemy";
      const winnerBadge = isWinnerSide ? `<span class="result-group-badge">${escapeHtml(t("获胜阵营"))}</span>` : "";
      const membersHtml = members
        .map((row) => {
          const playerName = localizedServerName(row.name, row.isBot);
          const offlineTag = row.connected === false ? t("已离线") : "";
          const selfTag = row.seat === context.seat && !context.spectating ? t("你") : "";
          const extraBadge = [selfTag, offlineTag].filter(Boolean).join(" · ");
          return resultSideHtml(
            row.loadout || (row.seat === context.seat ? context.playerLoadout : DEFAULT_TEAM_LOADOUT),
            faction,
            `${row.seat} · ${playerName}`,
            sideClass,
            resultPlayerId(row),
            extraBadge,
          );
        })
        .join("");

      return (
        `<section class="result-side-group${isWinnerSide ? " is-winner-side" : ""}" data-side-id="${escapeHtml(groupSideId)}">` +
        `<header class="result-group-head"><strong>${escapeHtml(sideLabel(groupSideId, sideIndex))}</strong>${winnerBadge}</header>` +
        `<div class="result-group-members">${membersHtml}</div>` +
        `</section>`
      );
    })
    .join("");
}

export function createOnlineResultView({ getContext, ui, log, onWinner = () => {}, now = Date.now }: ResultOptions) {
  let closeCountdownTimer: ReturnType<typeof setInterval> | null = null;
  let resultSubtitle = "";
  let shown = false;

  function stopCloseCountdown() {
    if (closeCountdownTimer !== null) {
      clearInterval(closeCountdownTimer);
      closeCountdownTimer = null;
    }
  }

  function updateCloseCountdown() {
    const subElement = document.getElementById("resultSub");
    const closesAt = Number(getContext().room?.closesAt) || 0;
    if (!subElement || !resultSubtitle || closesAt <= 0) {
      if (subElement && resultSubtitle) subElement.textContent = resultSubtitle;
      stopCloseCountdown();
      return;
    }
    const seconds = Math.max(0, Math.ceil((closesAt - now()) / 1000));
    subElement.textContent = `${resultSubtitle} · ${t("房间将在{seconds}秒后关闭", { seconds })}`;
  }

  function syncCloseCountdown() {
    updateCloseCountdown();
    if (Number(getContext().room?.closesAt) > 0 && closeCountdownTimer === null) {
      closeCountdownTimer = setInterval(updateCloseCountdown, 200);
    }
  }

  function close() {
    stopCloseCountdown();
    resultSubtitle = "";
    ui.overlay.classList.add("hidden");
    ui.overlayTitle.textContent = "";
    reset();
  }

  function show(winnerOrOutcome: unknown) {
    const context = getContext();
    const players: readonly RoomPlayer[] = Array.isArray(context.room?.players) ? context.room.players : [];
    const isMultiFleet = isMultiFleetResultContext(context, winnerOrOutcome);

    const rawOutcome = isPlainObject(winnerOrOutcome)
      ? winnerOrOutcome
      : (winnerOrOutcome == null && isPlainObject(context.outcome) ? context.outcome : null);
    const validatedOutcome = isMultiFleet ? resolveValidatedSideOutcome(rawOutcome, players) : null;
    const protocolError = isMultiFleet && !validatedOutcome;
    const winnerSeat = !isMultiFleet && typeof winnerOrOutcome === "string" && winnerOrOutcome
      ? winnerOrOutcome
      : null;

    onWinner(validatedOutcome || winnerSeat || null);
    ui.overlay.classList.remove("hidden");
    if (shown) {
      syncCloseCountdown();
      return;
    }
    shown = true;

    const card = document.getElementById("resultCard");
    const eyebrowElement = document.getElementById("resultEyebrow");
    const subElement = document.getElementById("resultSub");
    const metaElement = document.getElementById("resultDiff");
    const versusElement = document.getElementById("resultVersus");

    let className;
    let eyebrow;
    let title;
    let subtitle;
    let logLine;
    let winnerText;

    if (protocolError) {
      className = "result-error";
      eyebrow = "PROTOCOL ERROR";
      title = t("结算数据异常");
      subtitle = t("收到异常的终局结果，请返回大厅");
      winnerText = t("异常");
      logLine = t("结算数据异常");
    } else if (validatedOutcome) {
      const winnerSideLabel = validatedOutcome.type === SIDE_OUTCOME_TYPES.WIN
        ? sideLabel(validatedOutcome.winnerSideId)
        : "";
      winnerText = winnerSideLabel || t("平局");
      if (context.spectating) {
        className = "result-draw";
        eyebrow = "SPECTATE";
        title = winnerSideLabel ? t("{seat}获胜", { seat: winnerSideLabel }) : t("战斗结束");
        subtitle = winnerSideLabel ? t("观战结束") : t("平局（无获胜阵营）");
        logLine = winnerSideLabel ? t("战斗结束：{seat}获胜", { seat: winnerSideLabel }) : t("战斗结束：平局");
      } else {
        const selfRow = players.find((player) => player.seat === context.seat);
        const selfSideId = context.sideId || selfRow?.sideId || null;
        const personal = participantOutcomeForSeat(validatedOutcome, context.seat, selfSideId);
        if (personal === "win") {
          className = "result-win";
          eyebrow = "VICTORY";
          title = t("胜利");
          subtitle = t("敌方舰队已被击溃");
          logLine = t("战斗结束：我方舰队获胜");
        } else if (personal === "loss") {
          className = "result-lose";
          eyebrow = "DEFEAT";
          title = t("失败");
          subtitle = t("我方舰队被歼灭");
          logLine = t("战斗结束：我方舰队战败");
        } else {
          className = "result-draw";
          eyebrow = "STALEMATE";
          title = t("战斗结束");
          subtitle = t("双方同归于尽");
          logLine = t("战斗结束：平局");
        }
      }
    } else if (context.spectating) {
      const winnerName = winnerSeat ? fleetSideLabel(winnerSeat) : "";
      winnerText = winnerName || t("平局");
      className = "result-draw";
      eyebrow = "SPECTATE";
      title = winnerName ? t("{seat}获胜", { seat: winnerName }) : t("战斗结束");
      subtitle = t("观战结束");
      logLine = winnerName ? t("战斗结束：{seat}获胜", { seat: winnerName }) : t("战斗结束：平局");
    } else if (winnerSeat && winnerSeat === context.seat) {
      winnerText = fleetSideLabel(winnerSeat);
      className = "result-win";
      eyebrow = "VICTORY";
      title = t("胜利");
      subtitle = t("敌方舰队已被击溃");
      logLine = t("战斗结束：我方舰队获胜");
    } else if (winnerSeat) {
      winnerText = fleetSideLabel(winnerSeat);
      className = "result-lose";
      eyebrow = "DEFEAT";
      title = t("失败");
      subtitle = t("我方舰队被歼灭");
      logLine = t("战斗结束：我方舰队战败");
    } else {
      winnerText = t("平局");
      className = "result-draw";
      eyebrow = "STALEMATE";
      title = t("战斗结束");
      subtitle = t("双方同归于尽");
      logLine = t("战斗结束：平局");
    }

    if (!protocolError && !context.spectating && context.endReason) {
      subtitle = t("已按本局规则完成结算");
    }
    if (card) {
      card.classList.remove("result-win", "result-lose", "result-draw", "result-error");
      card.classList.add(className);
    }
    if (eyebrowElement) eyebrowElement.textContent = eyebrow;
    ui.overlayTitle.textContent = title;
    resultSubtitle = subtitle;
    if (subElement) subElement.textContent = resultSubtitle;
    syncCloseCountdown();
    if (metaElement) {
      const roomId = context.room ? context.room.roomId : "-";
      const hasWinner = validatedOutcome
        ? validatedOutcome.type === SIDE_OUTCOME_TYPES.WIN
        : (!protocolError && Boolean(winnerSeat));
      metaElement.innerHTML =
        `<span class="result-diff-label">${t("房间ID")}</span>` +
        `<span class="result-diff-val rd-normal">${escapeHtml(roomId)}</span>` +
        `<span class="result-diff-label">${t("胜利方")}</span>` +
        `<span class="result-diff-val ${protocolError ? "rd-master" : hasWinner ? "rd-normal" : "rd-hard"}">${escapeHtml(winnerText)}</span>`;
    }

    if (versusElement) {
      versusElement.classList.toggle("result-versus-multi", isMultiFleet && players.length > 0);
      if (isMultiFleet && players.length > 0) {
        versusElement.innerHTML = renderGroupedMultiFleetResult(players, context, validatedOutcome);
      } else {
        const rowA = players.find((player) => player.seat === "A");
        const rowB = players.find((player) => player.seat === "B");
        const loadoutA = (rowA && rowA.loadout) || context.playerLoadout;
        const loadoutB = rowB && rowB.loadout;
        const nameA = (rowA && localizedServerName(rowA.name, rowA.isBot)) || fleetSideLabel("A");
        const nameB = (rowB && localizedServerName(rowB.name, rowB.isBot)) || fleetSideLabel("B");
        versusElement.innerHTML =
          resultSideHtml(loadoutA, "blue", nameA, "result-side-player", resultPlayerId(rowA)) +
          `<div class="result-vs"><span>VS</span></div>` +
          resultSideHtml(loadoutB, "red", nameB, "result-side-enemy", resultPlayerId(rowB));
      }
    }

    if (card) {
      card.classList.remove("result-in");
      void card.offsetWidth;
      card.classList.add("result-in");
    }
    log(logLine);
  }

  function reset() {
    shown = false;
  }

  return { close, show, reset };
}
