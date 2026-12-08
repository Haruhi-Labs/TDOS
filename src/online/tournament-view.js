import { enhanceCustomSelect } from "../custom-select.js";
import { roomFormatLabel, sideLabel, t } from "../i18n.js";
import {
  AI_DIFFICULTY_OPTIONS,
  aiDifficultyMeta,
  evaluateRoomStartState,
  resolveBotFillCapabilities,
} from "./room-readiness.js";
import "./tournament.css";

// 比赛准备台只消费权威房间状态，不模拟战场，也不在客户端决定开赛。
export function createTournamentView(battleView, {
  onLoadout,
  onReady,
  onSetSide = () => {},
  onSetSeatBot = () => {},
  onFillBots = () => {},
  onSetBotDifficulty = () => {},
  onStart,
}) {
  const events = new AbortController();
  battleView.querySelector(".game-wrap").insertAdjacentHTML("beforeend", `<section class="tournament-preparation" aria-label="${t("比赛准备")}" hidden>
    <p class="tournament-host"></p><h2 class="tournament-status" role="status" aria-live="polite"></h2>
    <p class="tournament-bot-meta" hidden></p>
    <p class="tournament-bot-desc" hidden></p>
    <div class="tournament-player-actions" hidden><button type="button" data-tournament="loadout">${t("更换阵容")}</button><button type="button" data-tournament="ready">${t("设为就绪")}</button></div>
    <div class="tournament-side-actions" hidden></div>
    <div class="tournament-bot-controls" hidden>
      <div class="tournament-bot-toolbar">
        <div class="tournament-bot-difficulty" hidden>
          <span id="tournamentBotDifficultyLabel">${t("AI 难度")}</span>
          <div class="ui-select-dropdown tournament-bot-difficulty-dropdown">
            <select data-tournament="bot-difficulty" aria-labelledby="tournamentBotDifficultyLabel" aria-label="${t("AI 难度")}"></select>
          </div>
        </div>
        <button type="button" data-tournament="fill-bots">${t("填满 AI")}</button>
      </div>
      <div class="tournament-bot-seats"></div>
    </div>
    <button type="button" data-tournament="start" hidden>${t("开始比赛")}</button>
    <p class="tournament-error" role="alert"></p>
    <p class="tournament-hint">${t("主持人开赛后，3秒倒计时进入战斗")}</p>
  </section>`);
  const panel = battleView.querySelector(".tournament-preparation");
  const readyButton = panel.querySelector('[data-tournament="ready"]');
  const loadoutButton = panel.querySelector('[data-tournament="loadout"]');
  const startButton = panel.querySelector('[data-tournament="start"]');
  const sideActions = panel.querySelector(".tournament-side-actions");
  const botMeta = panel.querySelector(".tournament-bot-meta");
  const botDesc = panel.querySelector(".tournament-bot-desc");
  const botControls = panel.querySelector(".tournament-bot-controls");
  const botDifficultyRow = panel.querySelector(".tournament-bot-difficulty");
  const botDifficultyLabel = botDifficultyRow.querySelector("span");
  const botDifficultyDropdownEl = panel.querySelector(".tournament-bot-difficulty-dropdown");
  const botDifficultySelect = panel.querySelector('[data-tournament="bot-difficulty"]');
  const botDifficultyDropdown = enhanceCustomSelect(botDifficultyDropdownEl, {
    signal: events.signal,
    listId: "tournament-bot-difficulty-options",
    optionIdPrefix: "tournament-bot-difficulty-option",
  });
  const fillBotsButton = panel.querySelector('[data-tournament="fill-bots"]');
  const botSeats = panel.querySelector(".tournament-bot-seats");
  const errorMessage = panel.querySelector(".tournament-error");
  let activeRoomId = null;
  let ready = false;
  function showError(message) {
    errorMessage.textContent = message;
  }
  function onAction(action) {
    return () => { showError(""); action(); };
  }
  loadoutButton.addEventListener("click", onAction(onLoadout), { signal: events.signal });
  readyButton.addEventListener("click", onAction(() => onReady(!ready)), { signal: events.signal });
  botDifficultySelect.addEventListener("change", onAction(() => onSetBotDifficulty(botDifficultySelect.value)), { signal: events.signal });
  fillBotsButton.addEventListener("click", onAction(onFillBots), { signal: events.signal });
  startButton.addEventListener("click", onAction(onStart), { signal: events.signal });

  function update({ room, seat, sideId = null, isHost, connected, compatible, roomFeatures = [] }) {
    const preparing = room?.kind === "tournament" && room.status === "waiting";
    const roomId = preparing ? room.roomId : null;
    if (roomId !== activeRoomId) {
      activeRoomId = roomId;
      showError("");
    }
    battleView.classList.toggle("tournament-waiting", preparing);
    panel.hidden = !preparing;
    if (!preparing) {
      botDifficultyDropdown?.close();
      return;
    }

    const startState = evaluateRoomStartState(room);
    const contestants = (room.players || []).filter((player) => player.playerId);
    const selfRow = contestants.find((player) => player.seat === seat) || null;
    const currentSideId = sideId || selfRow?.sideId || null;
    ready = Boolean(selfRow?.ready);

    const hostPrefix = t("主持：{name}", { name: room.hostName || "—" });
    panel.querySelector(".tournament-host").textContent = startState.isMultiFleet
      ? `${roomFormatLabel(startState.formatId)} · ${hostPrefix}`
      : hostPrefix;

    const statusNode = panel.querySelector(".tournament-status");
    if (statusNode.textContent !== startState.statusText) {
      statusNode.textContent = startState.statusText;
    }

    const canActAsPlayer = Boolean(seat && !isHost);
    panel.querySelector(".tournament-player-actions").hidden = !canActAsPlayer;
    readyButton.textContent = ready ? t("取消就绪") : t("设为就绪");
    readyButton.setAttribute("aria-pressed", String(ready));
    readyButton.disabled = !connected || !compatible;
    loadoutButton.disabled = !connected || !compatible;

    sideActions.innerHTML = "";
    const showSideSwitch = Boolean(canActAsPlayer && startState.format?.allowSideSwitch);
    sideActions.hidden = !showSideSwitch;
    if (showSideSwitch) {
      for (let index = 0; index < startState.sides.length; index += 1) {
        const side = startState.sides[index];
        if (side.sideId === currentSideId) continue;
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.tournament = "switch-side";
        button.dataset.side = side.sideId;
        button.textContent = t("切换到{side}", { side: sideLabel(side.sideId, index) });
        button.disabled = !connected || !compatible || !side.hasEmptySeat;
        if (!side.hasEmptySeat) {
          button.title = t("目标阵营已满，请先移除 AI 或等待空位");
        }
        button.addEventListener("click", onAction(() => onSetSide(side.sideId)), { signal: events.signal });
        sideActions.append(button);
      }
    }

    const botCaps = resolveBotFillCapabilities({
      room,
      isHost,
      roomFeatures,
      compatible,
    });
    const showBotMeta = Boolean(botCaps.supported || startState.botCount > 0);
    const diffMeta = aiDifficultyMeta(botCaps.aiDifficulty);
    botMeta.hidden = !showBotMeta;
    botDesc.hidden = !showBotMeta;
    if (showBotMeta) {
      const diffHeadline = botCaps.supportsDifficulty
        ? t("AI 难度：{difficulty}", { difficulty: diffMeta.label })
        : t("AI 难度：极限（固定）");
      botMeta.textContent = `${diffHeadline} · ${t("真人 {humans} · AI {bots}", {
        humans: startState.humanCount,
        bots: startState.botCount,
      })}`;
      botDesc.textContent = diffMeta.sub;
    } else {
      botMeta.textContent = "";
      botDesc.textContent = "";
    }

    botSeats.innerHTML = "";
    const showBotControls = Boolean(botCaps.canManage);
    botControls.hidden = !showBotControls;
    const showBotDifficulty = Boolean(botCaps.canManageDifficulty);
    botDifficultyRow.hidden = !showBotDifficulty;
    if (showBotDifficulty) {
      botDifficultyLabel.textContent = t("AI 难度");
      botDifficultySelect.setAttribute("aria-label", t("AI 难度"));
      botDifficultySelect.title = diffMeta.sub;
      botDifficultySelect.innerHTML = "";
      for (const option of AI_DIFFICULTY_OPTIONS) {
        const optNode = document.createElement("option");
        optNode.value = option.key;
        optNode.textContent = t(option.label);
        botDifficultySelect.append(optNode);
      }
      botDifficultySelect.value = botCaps.aiDifficulty;
      botDifficultySelect.disabled = !connected || !compatible;
      botDifficultyDropdown?.sync();
    } else {
      botDifficultyDropdown?.close();
    }
    if (showBotControls) {
      fillBotsButton.disabled = !connected || !compatible || !botCaps.hasEmptySeat;
      for (const side of startState.sides) {
        for (const entry of side.entries) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "tournament-bot-seat-btn";
          btn.dataset.tournament = "seat-bot";
          btn.dataset.seat = entry.seat;
          if (entry.playerId) {
            btn.disabled = true;
            btn.dataset.botAction = "human";
            btn.textContent = `${entry.seat} · ${t("真人")}`;
          } else {
            const enable = !entry.isBot;
            btn.disabled = !connected || !compatible;
            btn.dataset.botAction = entry.isBot ? "remove" : "add";
            btn.textContent = entry.isBot
              ? `${entry.seat} · ${t("移除 AI")}`
              : `${entry.seat} · ${t("添加 AI")}`;
            btn.addEventListener("click", onAction(() => onSetSeatBot(entry.seat, enable)), { signal: events.signal });
          }
          botSeats.append(btn);
        }
      }
    }

    startButton.hidden = !isHost;
    startButton.disabled = !connected || !compatible || !startState.canStart;
  }

  return { update, showError, destroy() { events.abort(); panel.remove(); battleView.classList.remove("tournament-waiting"); } };
}
