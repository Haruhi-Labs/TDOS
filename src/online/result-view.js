import { CHARACTER_DEFS, DEFAULT_TEAM_LOADOUT, normalizeLoadout } from "../../shared/game/characters/catalog.js";
import {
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

function isSideOutcome(value) {
  return Boolean(
    value
    && typeof value === "object"
    && !Array.isArray(value)
    && (value.type === SIDE_OUTCOME_TYPES.WIN || value.type === SIDE_OUTCOME_TYPES.DRAW),
  );
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]);
}

function localizedServerName(name, isBot = false) {
  const raw = String(name || "").trim();
  if (!raw || isBot || raw === "空位" || raw === "统合思念体AI") {
    return translateServerText(raw || "空位");
  }
  return raw;
}

function resultPlayerId(row) {
  if (!row) return "-";
  if (row.isBot) return "AI";
  const raw = String(row.playerId || "").trim();
  return raw ? raw.slice(0, 8) : "-";
}

function resultSideHtml(loadout, faction, sideLabel, sideClass, sideId = "") {
  const safe = normalizeLoadout(loadout, DEFAULT_TEAM_LOADOUT);
  const cards = ["main", "sub1", "sub2"]
    .map((slot, index) => {
      const characterId = safe[slot];
      const source = getPortraitAssetUrl(characterId, faction);
      const role = localizedSlotLabel(slot, "short");
      const name = characterShortName(
        characterId,
        CHARACTER_DEFS[characterId] ? CHARACTER_DEFS[characterId].shortName : characterId,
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
  return (
    `<div class="result-side ${sideClass}">` +
    `<div class="result-side-label">${escapeHtml(sideLabel)}</div>` +
    `<div class="result-side-id">${t("ID：{id}", { id: escapeHtml(sideId || "-") })}</div>` +
    `<div class="rl-cards">${cards}</div>` +
    `</div>`
  );
}

export function createOnlineResultView({ getContext, ui, log, onWinner = () => {}, now = Date.now }) {
  let closeCountdownTimer = null;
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

  function show(winnerOrOutcome) {
    const context = getContext();
    const outcome = isSideOutcome(winnerOrOutcome)
      ? winnerOrOutcome
      : (winnerOrOutcome == null && isSideOutcome(context.outcome) ? context.outcome : null);
    const winnerSeat = outcome ? null : (typeof winnerOrOutcome === "string" && winnerOrOutcome ? winnerOrOutcome : null);
    onWinner(outcome || winnerSeat || null);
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

    if (outcome) {
      const winnerSideLabel = outcome.type === SIDE_OUTCOME_TYPES.WIN
        ? sideLabel(outcome.winnerSideId)
        : "";
      winnerText = winnerSideLabel || t("平局");
      if (context.spectating) {
        className = "result-draw";
        eyebrow = "SPECTATE";
        title = winnerSideLabel ? t("{seat}获胜", { seat: winnerSideLabel }) : t("战斗结束");
        subtitle = t("观战结束");
        logLine = winnerSideLabel ? t("战斗结束：{seat}获胜", { seat: winnerSideLabel }) : t("战斗结束：平局");
      } else {
        const players = Array.isArray(context.room?.players) ? context.room.players : [];
        const selfRow = players.find((player) => player.seat === context.seat);
        const selfSideId = context.sideId || selfRow?.sideId || null;
        const personal = participantOutcomeForSeat(outcome, context.seat, selfSideId);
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

    if (!context.spectating && context.endReason) subtitle = t("已按本局规则完成结算");
    if (card) {
      card.classList.remove("result-win", "result-lose", "result-draw");
      card.classList.add(className);
    }
    if (eyebrowElement) eyebrowElement.textContent = eyebrow;
    ui.overlayTitle.textContent = title;
    resultSubtitle = subtitle;
    if (subElement) subElement.textContent = resultSubtitle;
    syncCloseCountdown();
    if (metaElement) {
      const roomId = context.room ? context.room.roomId : "-";
      const hasWinner = outcome ? outcome.type === SIDE_OUTCOME_TYPES.WIN : Boolean(winnerSeat);
      metaElement.innerHTML =
        `<span class="result-diff-label">${t("房间ID")}</span>` +
        `<span class="result-diff-val rd-normal">${escapeHtml(roomId)}</span>` +
        `<span class="result-diff-label">${t("胜利方")}</span>` +
        `<span class="result-diff-val ${hasWinner ? "rd-normal" : "rd-hard"}">${escapeHtml(winnerText)}</span>`;
    }

    if (versusElement) {
      const players = (context.room && context.room.players) || [];
      const isMultiFleet = Boolean(
        outcome
        || players.length > 2
        || players.some((player) => player.seat && player.seat !== "A" && player.seat !== "B"),
      );
      if (isMultiFleet && players.length > 0) {
        const selfRow = players.find((player) => player.seat === context.seat);
        const selfSideId = context.sideId || selfRow?.sideId || players[0]?.sideId || null;
        versusElement.innerHTML = players
          .map((row) => {
            const friendly = Boolean(selfSideId && row.sideId === selfSideId);
            const faction = friendly ? "blue" : "red";
            const sideClass = friendly ? "result-side-player" : "result-side-enemy";
            const playerName = localizedServerName(row.name, row.isBot);
            const sideTag = row.sideId ? `${row.seat} · ${sideLabel(row.sideId)}` : row.seat;
            return resultSideHtml(
              row.loadout || (row.seat === context.seat ? context.playerLoadout : DEFAULT_TEAM_LOADOUT),
              faction,
              `${sideTag} · ${playerName}`,
              sideClass,
              resultPlayerId(row),
            );
          })
          .join("");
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
