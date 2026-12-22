import { enhanceCustomSelect } from "../custom-select.js";
import { roomFormatLabel, sideLabel, t } from "../i18n.js";
import {
  AI_DIFFICULTY_OPTIONS,
  aiDifficultyMeta,
  evaluateRoomStartState,
  resolveBotFillCapabilities,
} from "./room-readiness.js";
import "./tournament.css";
import type { RoomActions, OnlineRoom } from "./room-readiness.js";

type TournamentActions = RoomActions & {
  onLoadout: () => void;
  onReady: (ready: boolean) => void;
  onStart: () => void;
};
type TournamentState = {
  room: OnlineRoom | null;
  seat: string | null;
  sideId?: string | null;
  isHost: boolean;
  connected: boolean;
  compatible: boolean;
  roomFeatures?: readonly string[];
};

// 比赛准备台只消费权威房间状态，不模拟战场，也不在客户端决定开赛。
export function createTournamentView(battleView: HTMLElement, {
  onLoadout,
  onReady,
  onSetSide = () => {},
  onSetSeatBot = () => {},
  onFillBots = () => {},
  onSetBotDifficulty = () => {},
  onStart,
}: TournamentActions) {
  const events = new AbortController();
  battleView.querySelector<HTMLElement>(".game-wrap")!.insertAdjacentHTML("beforeend", `<section class="tournament-preparation" aria-label="${t("比赛准备")}" hidden>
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
  const panel = battleView.querySelector<HTMLElement>(".tournament-preparation")!;
  const readyButton = panel.querySelector<HTMLButtonElement>('[data-tournament="ready"]')!;
  const loadoutButton = panel.querySelector<HTMLButtonElement>('[data-tournament="loadout"]')!;
  const startButton = panel.querySelector<HTMLButtonElement>('[data-tournament="start"]')!;
  const sideActions = panel.querySelector<HTMLElement>(".tournament-side-actions")!;
  const botMeta = panel.querySelector<HTMLElement>(".tournament-bot-meta")!;
  const botDesc = panel.querySelector<HTMLElement>(".tournament-bot-desc")!;
  const botControls = panel.querySelector<HTMLElement>(".tournament-bot-controls")!;
  const botDifficultyRow = panel.querySelector<HTMLElement>(".tournament-bot-difficulty")!;
  const botDifficultyLabel = botDifficultyRow.querySelector<HTMLElement>("span")!;
  const botDifficultyDropdownEl = panel.querySelector<HTMLElement>(".tournament-bot-difficulty-dropdown")!;
  const botDifficultySelect = panel.querySelector<HTMLSelectElement>('[data-tournament="bot-difficulty"]')!;
  const botDifficultyDropdown = enhanceCustomSelect(botDifficultyDropdownEl, {
    signal: events.signal,
    listId: "tournament-bot-difficulty-options",
    optionIdPrefix: "tournament-bot-difficulty-option",
  });
  const fillBotsButton = panel.querySelector<HTMLButtonElement>('[data-tournament="fill-bots"]')!;
  const botSeats = panel.querySelector<HTMLElement>(".tournament-bot-seats")!;
  const errorMessage = panel.querySelector<HTMLElement>(".tournament-error")!;
  let activeRoomId: string | null = null;
  let ready = false;
  let authoritativeDifficulty = "master";
  let lastDifficultyOptionsSignature = "";
  let lastSideActionsSignature = "";
  let lastBotSeatsSignature = "";
  function showError(message: string) {
    errorMessage.textContent = message;
  }
  function onAction(action: () => void) {
    return () => { showError(""); action(); };
  }
  loadoutButton.addEventListener("click", onAction(onLoadout), { signal: events.signal });
  readyButton.addEventListener("click", onAction(() => onReady(!ready)), { signal: events.signal });
  botDifficultySelect.addEventListener("change", () => {
    const requested = botDifficultySelect.value;
    if (requested === authoritativeDifficulty) return;
    showError("");
    // 仅提交意图，恢复当前权威显示值，避免被限流或拒绝时界面与服务端状态失步。
    botDifficultySelect.value = authoritativeDifficulty;
    botDifficultyDropdown?.sync();
    onSetBotDifficulty(requested);
  }, { signal: events.signal });
  fillBotsButton.addEventListener("click", onAction(onFillBots), { signal: events.signal });
  sideActions.addEventListener("click", (event) => {
    const button = event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>('button[data-tournament="switch-side"]')
      : null;
    if (!button || button.disabled || !sideActions.contains(button)) return;
    const side = button.dataset.side;
    if (!side) return;
    showError("");
    onSetSide(side);
  }, { signal: events.signal });
  botSeats.addEventListener("click", (event) => {
    const button = event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>('button[data-tournament="seat-bot"]')
      : null;
    if (!button || button.disabled || !botSeats.contains(button)) return;
    const seatKey = button.dataset.seat;
    const action = button.dataset.botAction;
    if (!seatKey || (action !== "add" && action !== "remove")) return;
    showError("");
    onSetSeatBot(seatKey, action === "add");
  }, { signal: events.signal });
  startButton.addEventListener("click", onAction(onStart), { signal: events.signal });

  function update({ room, seat, sideId = null, isHost, connected, compatible, roomFeatures = [] }: TournamentState) {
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
    panel.querySelector<HTMLElement>(".tournament-host")!.textContent = startState.isMultiFleet
      ? `${roomFormatLabel(startState.formatId)} · ${hostPrefix}`
      : hostPrefix;

    const statusNode = panel.querySelector<HTMLElement>(".tournament-status")!;
    if (statusNode.textContent !== startState.statusText) {
      statusNode.textContent = startState.statusText;
    }

    const canActAsPlayer = Boolean(seat && !isHost);
    panel.querySelector<HTMLElement>(".tournament-player-actions")!.hidden = !canActAsPlayer;
    readyButton.textContent = ready ? t("取消就绪") : t("设为就绪");
    readyButton.setAttribute("aria-pressed", String(ready));
    readyButton.disabled = !connected || !compatible;
    loadoutButton.disabled = !connected || !compatible;

    const showSideSwitch = Boolean(canActAsPlayer && startState.format?.allowSideSwitch);
    sideActions.hidden = !showSideSwitch;
    if (showSideSwitch) {
      const sideSpecs = [];
      for (let index = 0; index < startState.sides.length; index += 1) {
        const side = startState.sides[index];
        if (side.sideId === currentSideId) continue;
        const disabled = !connected || !compatible || !side.hasEmptySeat;
        const label = t("切换到{side}", { side: sideLabel(side.sideId, index) });
        const title = !side.hasEmptySeat ? t("目标阵营已满，请先移除 AI 或等待空位") : "";
        sideSpecs.push({ sideId: side.sideId, disabled, label, title });
      }
      const sideSig = sideSpecs.map((spec) => `${spec.sideId}|${spec.disabled ? 1 : 0}|${spec.label}|${spec.title}`).join("\u0001");
      if (sideSig !== lastSideActionsSignature) {
        lastSideActionsSignature = sideSig;
        sideActions.innerHTML = "";
        for (const spec of sideSpecs) {
          const button = document.createElement("button");
          button.type = "button";
          button.dataset.tournament = "switch-side";
          button.dataset.side = spec.sideId;
          button.textContent = spec.label;
          button.disabled = spec.disabled;
          if (spec.title) button.title = spec.title;
          sideActions.append(button);
        }
      }
    } else if (lastSideActionsSignature !== "") {
      lastSideActionsSignature = "";
      sideActions.innerHTML = "";
    }

    const botCaps = resolveBotFillCapabilities({
      room,
      isHost,
      roomFeatures,
      compatible,
    });
    authoritativeDifficulty = botCaps.aiDifficulty;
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

    const showBotControls = Boolean(botCaps.canManage);
    botControls.hidden = !showBotControls;
    const showBotDifficulty = Boolean(botCaps.canManageDifficulty);
    botDifficultyRow.hidden = !showBotDifficulty;
    if (showBotDifficulty) {
      botDifficultyLabel.textContent = t("AI 难度");
      botDifficultySelect.setAttribute("aria-label", t("AI 难度"));
      botDifficultySelect.title = diffMeta.sub;
      const optionSpecs = AI_DIFFICULTY_OPTIONS.map((option) => ({
        key: option.key,
        label: t(option.label),
      }));
      const optionsSig = optionSpecs.map((option) => `${option.key}:${option.label}`).join("\u0001");
      if (optionsSig !== lastDifficultyOptionsSignature) {
        lastDifficultyOptionsSignature = optionsSig;
        botDifficultySelect.innerHTML = "";
        for (const option of optionSpecs) {
          const optNode = document.createElement("option");
          optNode.value = option.key;
          optNode.textContent = option.label;
          botDifficultySelect.append(optNode);
        }
      }
      botDifficultySelect.value = botCaps.aiDifficulty;
      botDifficultySelect.disabled = !connected || !compatible;
      botDifficultyDropdown?.sync();
    } else {
      botDifficultyDropdown?.close();
    }
    if (showBotControls) {
      fillBotsButton.disabled = !connected || !compatible || !botCaps.hasEmptySeat;
      const seatSpecs = [];
      for (const side of startState.sides) {
        for (const entry of side.entries) {
          if (entry.playerId) {
            seatSpecs.push({
              seat: entry.seat,
              action: "human",
              disabled: true,
              label: `${entry.seat} · ${t("真人")}`,
            });
          } else {
            seatSpecs.push({
              seat: entry.seat,
              action: entry.isBot ? "remove" : "add",
              disabled: !connected || !compatible,
              label: entry.isBot
                ? `${entry.seat} · ${t("移除 AI")}`
                : `${entry.seat} · ${t("添加 AI")}`,
            });
          }
        }
      }
      const seatSig = seatSpecs.map((spec) => `${spec.seat}|${spec.action}|${spec.disabled ? 1 : 0}|${spec.label}`).join("\u0001");
      if (seatSig !== lastBotSeatsSignature) {
        lastBotSeatsSignature = seatSig;
        // 按席位复用已有按钮，避免心跳刷新或状态变更时打断主持人键盘焦点。
        const existingBySeat = new Map(
          Array.from(botSeats.querySelectorAll<HTMLButtonElement>('button[data-tournament="seat-bot"]'))
            .map((btn) => [btn.dataset.seat, btn]),
        );
        const keepSeats = new Set(seatSpecs.map((spec) => spec.seat));
        for (const [seatKey, btn] of existingBySeat.entries()) {
          if (!keepSeats.has(seatKey!)) btn.remove();
        }
        seatSpecs.forEach((spec, index) => {
          let btn = existingBySeat.get(spec.seat);
          if (!btn) {
            btn = document.createElement("button");
            btn.type = "button";
            btn.className = "tournament-bot-seat-btn";
            btn.dataset.tournament = "seat-bot";
            btn.dataset.seat = spec.seat;
          }
          btn.disabled = spec.disabled;
          btn.dataset.botAction = spec.action;
          if (btn.textContent !== spec.label) {
            btn.textContent = spec.label;
          }
          if (botSeats.children[index] !== btn) {
            botSeats.insertBefore(btn, botSeats.children[index] || null);
          }
        });
      }
    } else if (lastBotSeatsSignature !== "") {
      lastBotSeatsSignature = "";
      botSeats.innerHTML = "";
    }

    startButton.hidden = !isHost;
    startButton.disabled = !connected || !compatible || !startState.canStart;
  }

  return { update, showError, destroy() { events.abort(); panel.remove(); battleView.classList.remove("tournament-waiting"); } };
}
