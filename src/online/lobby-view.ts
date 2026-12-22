import { enhanceCustomSelect } from "../custom-select.js";
import { characterShortName, roomFormatLabel, sideLabel, t, translateServerText } from "../i18n.js";
import {
  AI_DIFFICULTY_OPTIONS,
  aiDifficultyMeta,
  canSpectateRoom,
  CLIENT_ROOM_FORMATS,
  evaluateRoomStartState,
  formatRoomTitle,
  isRoomFormatAvailable,
  resolveBotFillCapabilities,
} from "./room-readiness.js";
import type { OnlineRoom, LobbyRoom, RoomActions } from "./room-readiness.js";
import type { Loadout } from "../profile.js";
import type { RoomFormatId } from "../../shared/protocol/room-formats.js";

type LobbyContext = {
  room: OnlineRoom | null;
  connected: boolean;
  seat: string | null;
  sideId: string | null;
  spectating: boolean;
  isOwner: boolean;
  isHost: boolean;
  roomFeatures: readonly string[];
  negotiatedRoomFormats: readonly RoomFormatId[];
};
type LobbyCommand =
  | { type: "set_side"; sideId: string }
  | { type: "set_ready"; ready: boolean }
  | { type: "set_seat_bot"; seat: string; enabled: boolean }
  | { type: "fill_bots" | "start_match" }
  | { type: "set_bot_difficulty"; difficulty: string }
  | { type: "join_room"; roomId: string; sideId?: string }
  | { type: "spectate_room"; roomId: string };
type LobbyOptions = RoomActions & {
  getContext: () => LobbyContext;
  ui: { roomStagingPanel?: HTMLElement | null; roomSummary: HTMLElement; roomList: HTMLElement; leaveRoomBtn: HTMLButtonElement };
  socketSend: (message: LobbyCommand) => void;
  syncLoadoutToServer: (force: boolean) => void;
  isRulesetCompatible: () => boolean;
  onOpenLoadout?: () => void;
  onSetReady?: (ready: boolean) => void;
  onStartMatch?: () => void;
};

function localizedServerName(name: unknown, isBot = false) {
  const raw = String(name || "").trim();
  if (!raw || isBot || raw === "空位" || raw === "统合思念体AI" || raw.startsWith("统合思念体AI ")) {
    return translateServerText(raw || "空位");
  }
  return raw;
}

function roomStatusText(status: string) {
  if (status === "waiting") return t("等待玩家");
  if (status === "running") return t("对战中");
  if (status === "countdown") return t("即将开战");
  if (status === "finished") return t("已结束");
  return t("未知");
}

function loadoutSummary(loadout: Loadout | null) {
  if (!loadout) return "";
  return ["main", "sub1", "sub2"].map((key) => characterShortName(loadout[key as keyof Loadout])).join("/");
}

function renderMultiCombatantSummary(versus: HTMLElement, room: LobbyRoom) {
  const combatants: LobbyRoom["combatants"] = Array.isArray(room.combatants) ? room.combatants : [];
  if (combatants.length === 0) return;

  const formatId = room.formatId || "duel";
  if (formatId === "2v2" || formatId === "3v3") {
    const sides = Array.isArray(room.sides) && room.sides.length > 0 ? room.sides : ["side1", "side2"];
    for (let index = 0; index < sides.length; index += 1) {
      const sideId = sides[index];
      const members = combatants.filter((row) => row.sideId === sideId);
      const chip = document.createElement("span");
      chip.className = `room-combatant room-combatant-side-${index + 1}`;
      const names = members.map((row) => localizedServerName(row.name, row.isBot)).join(" / ");
      chip.textContent = `${sideLabel(sideId, index)}：${names || t("空位")}`;
      versus.append(chip);
    }
    return;
  }

  for (const row of combatants) {
    const chip = document.createElement("span");
    chip.className = "room-combatant room-combatant-ffa";
    chip.textContent = `${row.seat} ${localizedServerName(row.name, row.isBot)}`;
    versus.append(chip);
  }
}

export function createOnlineLobbyView({
  getContext,
  ui,
  socketSend,
  syncLoadoutToServer,
  isRulesetCompatible,
  onOpenLoadout = () => {},
  onSetSide = (sideId) => socketSend({ type: "set_side", sideId }),
  onSetReady = (ready) => socketSend({ type: "set_ready", ready }),
  onSetSeatBot = (seat, enabled) => socketSend({ type: "set_seat_bot", seat, enabled }),
  onFillBots = () => socketSend({ type: "fill_bots" }),
  onSetBotDifficulty = (difficulty) => socketSend({ type: "set_bot_difficulty", difficulty }),
  onStartMatch = () => socketSend({ type: "start_match" }),
}: LobbyOptions) {
  let stagingDropdownAbort: AbortController | null = null;

  function clearStagingDropdown() {
    if (stagingDropdownAbort) {
      stagingDropdownAbort.abort();
      stagingDropdownAbort = null;
    }
  }

  function renderMultiFleetStaging(context: LobbyContext, startState: ReturnType<typeof evaluateRoomStartState>) {
    clearStagingDropdown();
    const panel = ui.roomStagingPanel;
    if (!panel) return;
    const room = context.room;
    const shouldShow = Boolean(
      room
      && startState.isMultiFleet
      && room.kind !== "tournament"
      && room.status === "waiting",
    );
    panel.hidden = !shouldShow;
    panel.innerHTML = "";
    if (!shouldShow) return;

    const head = document.createElement("div");
    head.className = "staging-head";

    const statusLine = document.createElement("div");
    statusLine.className = "staging-status";
    statusLine.setAttribute("role", "status");
    statusLine.setAttribute("aria-live", "polite");
    statusLine.textContent = startState.statusText;

    const countBadge = document.createElement("span");
    countBadge.className = "staging-count";
    countBadge.textContent = startState.formatId === "ffa"
      ? t("人数：{count}/{capacity}（至少{min}人）", {
          count: startState.occupiedCount,
          capacity: startState.capacity,
          min: startState.minPlayers,
        })
      : t("人数：{count}/{capacity}", {
          count: startState.occupiedCount,
          capacity: startState.capacity,
        });
    head.append(statusLine, countBadge);
    panel.append(head);

    const sidesGrid = document.createElement("div");
    sidesGrid.className = `staging-sides ${startState.formatId === "ffa" ? "staging-sides-ffa" : "staging-sides-teams"}`;

    const actionsDisabled = !context.connected || !isRulesetCompatible();
    const isSeatedPlayer = Boolean(context.seat && !context.spectating);
    const botCaps = resolveBotFillCapabilities({
      room,
      isOwner: context.isOwner,
      isHost: context.isHost,
      roomFeatures: context.roomFeatures,
      compatible: isRulesetCompatible(),
    });

    if (botCaps.supported || startState.botCount > 0) {
      const botBar = document.createElement("div");
      botBar.className = "staging-bot-bar";

      const diffMeta = aiDifficultyMeta(botCaps.aiDifficulty);
      const botInfo = document.createElement("div");
      botInfo.className = "staging-bot-info";

      const botMeta = document.createElement("span");
      botMeta.className = "staging-bot-meta";
      const diffHeadline = botCaps.supportsDifficulty
        ? t("AI 难度：{difficulty}", { difficulty: diffMeta.label })
        : t("AI 难度：极限（固定）");
      botMeta.textContent = `${diffHeadline} · ${t("真人 {humans} · AI {bots}", {
        humans: startState.humanCount,
        bots: startState.botCount,
      })}`;

      const botDesc = document.createElement("span");
      botDesc.className = "staging-bot-desc";
      botDesc.textContent = diffMeta.sub;
      botInfo.append(botMeta, botDesc);
      botBar.append(botInfo);

      if (botCaps.canManage) {
        const botActions = document.createElement("div");
        botActions.className = "staging-bot-actions";

        if (botCaps.canManageDifficulty) {
          const diffField = document.createElement("div");
          diffField.className = "staging-bot-difficulty";

          const diffText = document.createElement("span");
          diffText.id = "stagingBotDifficultyLabel";
          diffText.textContent = t("AI 难度");

          const diffDropdown = document.createElement("div");
          diffDropdown.className = "ui-select-dropdown staging-bot-difficulty-dropdown";

          const diffSelect = document.createElement("select");
          diffSelect.className = "staging-bot-difficulty-select";
          diffSelect.dataset.roomAction = "set-bot-difficulty";
          diffSelect.setAttribute("aria-labelledby", diffText.id);
          diffSelect.setAttribute("aria-label", t("AI 难度"));
          diffSelect.title = diffMeta.sub;
          diffSelect.disabled = actionsDisabled || botCaps.locked;
          for (const option of AI_DIFFICULTY_OPTIONS) {
            const optNode = document.createElement("option");
            optNode.value = option.key;
            optNode.textContent = t(option.label);
            diffSelect.append(optNode);
          }
          const authoritativeDifficulty = botCaps.aiDifficulty;
          diffSelect.value = authoritativeDifficulty;
          diffDropdown.append(diffSelect);
          stagingDropdownAbort = new AbortController();
          const diffDropdownApi = enhanceCustomSelect(diffDropdown, {
            signal: stagingDropdownAbort.signal,
            listId: "staging-bot-difficulty-options",
            optionIdPrefix: "staging-bot-difficulty-option",
          });
          diffSelect.addEventListener("change", () => {
            const requested = diffSelect.value;
            if (requested === authoritativeDifficulty) return;
            // 仅提交意图，恢复当前权威显示值，避免被限流或拒绝时界面与服务端状态失步。
            diffSelect.value = authoritativeDifficulty;
            diffDropdownApi?.sync();
            onSetBotDifficulty(requested);
          });
          diffField.append(diffText, diffDropdown);
          botActions.append(diffField);
        }

        const fillBtn = document.createElement("button");
        fillBtn.type = "button";
        fillBtn.className = "staging-bot-fill-btn";
        fillBtn.dataset.roomAction = "fill-bots";
        fillBtn.textContent = t("填满 AI");
        fillBtn.disabled = actionsDisabled || botCaps.locked || !botCaps.hasEmptySeat;
        fillBtn.addEventListener("click", () => {
          onFillBots();
        });
        botActions.append(fillBtn);
        botBar.append(botActions);
      }
      panel.append(botBar);
    }

    for (let sideIndex = 0; sideIndex < startState.sides.length; sideIndex += 1) {
      const side = startState.sides[sideIndex];
      const sideBox = document.createElement("div");
      sideBox.className = "staging-side";
      sideBox.dataset.side = side.sideId;

      const sideHead = document.createElement("div");
      sideHead.className = "staging-side-head";

      const sideTitle = document.createElement("strong");
      sideTitle.textContent = startState.formatId === "ffa"
        ? sideLabel(side.sideId, sideIndex)
        : `${sideLabel(side.sideId, sideIndex)} (${side.occupiedCount}/${side.capacity})`;
      sideHead.append(sideTitle);

      if (
        isSeatedPlayer
        && startState.format?.allowSideSwitch
        && context.sideId !== side.sideId
      ) {
        const switchBtn = document.createElement("button");
        switchBtn.type = "button";
        switchBtn.className = "staging-switch-btn";
        switchBtn.dataset.roomAction = "set-side";
        switchBtn.dataset.side = side.sideId;
        switchBtn.textContent = t("切换到{side}", { side: sideLabel(side.sideId, sideIndex) });
        switchBtn.disabled = actionsDisabled || !side.hasEmptySeat;
        if (!side.hasEmptySeat) {
          switchBtn.title = t("目标阵营已满，请先移除 AI 或等待空位");
        }
        switchBtn.addEventListener("click", () => {
          onSetSide(side.sideId);
        });
        sideHead.append(switchBtn);
      }

      sideBox.append(sideHead);

      const seatList = document.createElement("div");
      seatList.className = "staging-seat-list";
      for (const entry of side.entries) {
        const isOccupied = Boolean(entry.playerId || entry.isBot);
        const isReady = Boolean(entry.isBot || entry.ready);
        const seatRow = document.createElement("div");
        seatRow.className = "staging-seat-row";
        seatRow.dataset.seat = entry.seat;
        seatRow.dataset.occupied = String(isOccupied);
        seatRow.dataset.ready = String(isReady);
        seatRow.dataset.bot = String(Boolean(entry.isBot));
        if (entry.seat === context.seat) {
          seatRow.classList.add("is-self");
        }

        const seatMain = document.createElement("div");
        seatMain.className = "staging-seat-main";

        const seatTag = document.createElement("span");
        seatTag.className = "staging-seat-code";
        seatTag.textContent = entry.seat;

        const nameNode = document.createElement("span");
        nameNode.className = "staging-seat-name";
        nameNode.textContent = localizedServerName(entry.name, entry.isBot);

        seatMain.append(seatTag, nameNode);

        const badges = document.createElement("span");
        badges.className = "staging-seat-badges";
        if (entry.seat === context.seat && !context.spectating) {
          const selfBadge = document.createElement("span");
          selfBadge.className = "staging-badge staging-badge-self";
          selfBadge.textContent = t("你");
          badges.append(selfBadge);
        }
        if (entry.isBot) {
          const botBadge = document.createElement("span");
          botBadge.className = "staging-badge staging-badge-bot";
          botBadge.textContent = t("AI");
          badges.append(botBadge);
        }
        if (entry.playerId && room!.ownerId && entry.playerId === room!.ownerId) {
          const ownerBadge = document.createElement("span");
          ownerBadge.className = "staging-badge staging-badge-owner";
          ownerBadge.textContent = t("房主");
          badges.append(ownerBadge);
        }
        if (isOccupied) {
          const readyBadge = document.createElement("span");
          readyBadge.className = `staging-badge ${isReady ? "staging-badge-ready" : "staging-badge-pending"}`;
          readyBadge.textContent = isReady ? t("已就绪") : t("未就绪");
          badges.append(readyBadge);
        }

        if (botCaps.canManage && (!isOccupied || entry.isBot)) {
          const botBtn = document.createElement("button");
          botBtn.type = "button";
          botBtn.className = "staging-seat-bot-btn";
          botBtn.dataset.roomAction = entry.isBot ? "remove-bot" : "add-bot";
          botBtn.dataset.seat = entry.seat;
          botBtn.textContent = entry.isBot ? t("移除 AI") : t("添加 AI");
          botBtn.disabled = actionsDisabled || botCaps.locked;
          botBtn.addEventListener("click", () => {
            onSetSeatBot(entry.seat, !entry.isBot);
          });
          badges.append(botBtn);
        }

        seatMain.append(badges);
        seatRow.append(seatMain);

        if (entry.loadout) {
          const loadoutNode = document.createElement("div");
          loadoutNode.className = "staging-seat-loadout";
          loadoutNode.textContent = loadoutSummary(entry.loadout);
          seatRow.append(loadoutNode);
        }

        seatList.append(seatRow);
      }

      sideBox.append(seatList);
      sidesGrid.append(sideBox);
    }
    panel.append(sidesGrid);

    const actionBar = document.createElement("div");
    actionBar.className = "staging-actions";

    if (context.spectating) {
      const spectateHint = document.createElement("div");
      spectateHint.className = "staging-role-note";
      spectateHint.textContent = t("正在观战准备阶段，开局后将自动进入观战画面");
      actionBar.append(spectateHint);
    } else if (isSeatedPlayer) {
      const selfRow = (room!.players || []).find((player) => player.seat === context.seat);
      const selfReady = Boolean(selfRow?.ready);

      const loadoutBtn = document.createElement("button");
      loadoutBtn.type = "button";
      loadoutBtn.dataset.roomAction = "loadout";
      loadoutBtn.textContent = t("更换阵容");
      loadoutBtn.disabled = actionsDisabled;
      loadoutBtn.addEventListener("click", () => {
        onOpenLoadout();
      });

      const readyBtn = document.createElement("button");
      readyBtn.type = "button";
      readyBtn.dataset.roomAction = "ready";
      readyBtn.textContent = selfReady ? t("取消就绪") : t("设为就绪");
      readyBtn.setAttribute("aria-pressed", String(selfReady));
      readyBtn.disabled = actionsDisabled;
      readyBtn.addEventListener("click", () => {
        onSetReady(!selfReady);
      });

      actionBar.append(loadoutBtn, readyBtn);

      if (context.isOwner && !context.isHost) {
        const startBtn = document.createElement("button");
        startBtn.type = "button";
        startBtn.className = "staging-start-btn";
        startBtn.dataset.roomAction = "start";
        startBtn.textContent = t("开始对局");
        startBtn.disabled = actionsDisabled || !startState.canStart;
        startBtn.title = startState.canStart ? t("所有参战玩家已就绪，可以开始对局") : startState.statusText;
        startBtn.addEventListener("click", () => {
          onStartMatch();
        });
        actionBar.append(startBtn);
      } else {
        const waitOwner = document.createElement("span");
        waitOwner.className = "staging-role-note";
        waitOwner.textContent = t("等待房主开始对局");
        actionBar.append(waitOwner);
      }
    }

    panel.append(actionBar);

    const ruleNote = document.createElement("div");
    ruleNote.className = "staging-rule-note";
    ruleNote.textContent = t("换阵营或更换阵容后会取消已就绪状态，对局中掉线席位不提供重连或 AI 接管。");
    panel.append(ruleNote);
  }

  function updateRoomSummary() {
    const context = getContext();
    if (!context.room) {
      clearStagingDropdown();
      ui.roomSummary.textContent = t("未进入房间");
      ui.leaveRoomBtn.disabled = true;
      if (ui.roomStagingPanel) {
        ui.roomStagingPanel.hidden = true;
        ui.roomStagingPanel.innerHTML = "";
      }
      return;
    }

    const room = context.room;
    const startState = evaluateRoomStartState(room);
    const rows = [];
    rows.push(t("房间ID：{id}", { id: room.roomId }));
    rows.push(t("玩法：{format}", { format: roomFormatLabel(startState.formatId) }));
    rows.push(t("类型：{type}", { type: room.kind === "tournament" ? t("比赛房间") : room.mode === "ai" ? t("AI 训练") : t("玩家对战") }));
    rows.push(t("可见性：{visibility}", { visibility: room.visibility === "private" ? t("私人") : t("公开") }));
    if (room.visibility === "private" && room.code) {
      rows.push(t("房间号：{code}", { code: room.code }));
    }
    if (room.hostName && (room.kind === "tournament" || startState.isMultiFleet)) {
      rows.push(room.kind === "tournament"
        ? t("主持：{name}", { name: room.hostName })
        : t("房主：{name}", { name: room.hostName }));
    }
    rows.push(t("状态：{status}", { status: roomStatusText(room.status) }));
    if (Number(room.spectatorCount) > 0 || context.spectating) {
      rows.push(t("观战：{count}", { count: Number(room.spectatorCount) || 0 }));
    }

    if (!startState.isMultiFleet || room.status !== "waiting" || room.kind === "tournament") {
      for (const playerRow of room.players || []) {
        const seatText = playerRow.seat === "A"
          ? t("A位")
          : playerRow.seat === "B"
            ? t("B位")
            : (playerRow.sideId ? `${playerRow.seat}·${sideLabel(playerRow.sideId)}` : playerRow.seat);
        const suffixParts = [];
        if (playerRow.isBot) suffixParts.push(t("（AI）"));
        if (playerRow.connected === false && room.status === "running") suffixParts.push(`（${t("已离线")}）`);
        const suffix = suffixParts.join("");
        const displayName = localizedServerName(playerRow.name, playerRow.isBot);
        const loadoutText = playerRow.loadout ? ` | ${loadoutSummary(playerRow.loadout)}` : "";
        rows.push(t("{seat}：{name}{suffix}{loadout}", {
          seat: seatText,
          name: displayName,
          suffix,
          loadout: loadoutText,
        }));
      }
    }

    ui.roomSummary.textContent = rows.join("\n");
    ui.leaveRoomBtn.disabled = false;
    renderMultiFleetStaging(context, startState);
  }

  function renderRooms(rooms: readonly LobbyRoom[]) {
    const context = getContext();
    const negotiatedFormats = Array.isArray(context.negotiatedRoomFormats)
      ? context.negotiatedRoomFormats
      : CLIENT_ROOM_FORMATS;
    const visibleRooms: readonly LobbyRoom[] = Array.isArray(rooms)
      ? rooms.filter((room) => isRoomFormatAvailable(room?.formatId || "duel", negotiatedFormats))
      : [];

    ui.roomList.innerHTML = "";
    if (visibleRooms.length === 0) {
      const empty = document.createElement("div");
      empty.className = "room-item room-item-empty";
      empty.textContent = t("当前没有公开房，可先创建一个。");
      ui.roomList.append(empty);
      return;
    }

    const compatible = isRulesetCompatible();
    for (const room of visibleRooms) {
      const formatId = room.formatId || "duel";
      const isMultiFleet = formatId !== "duel";
      const item = document.createElement("div");
      item.className = "room-item";
      item.dataset.roomId = String(room.roomId || "");
      item.dataset.formatId = formatId;

      const title = document.createElement("div");
      title.className = "room-item-title";
      title.textContent = formatRoomTitle(room);

      const versus = document.createElement("div");
      versus.className = "room-item-versus";
      if (room.combatants?.length) {
        if (!isMultiFleet) {
          for (const seat of ["A", "B"]) {
            const player = room.combatants.find((row) => row.seat === seat);
            const name = document.createElement("span");
            name.className = `room-combatant room-combatant-${seat.toLowerCase()}`;
            name.textContent = `${seat}  ${localizedServerName(player?.name, player?.isBot)}`;
            versus.append(name);
          }
        } else {
          renderMultiCombatantSummary(versus, room);
        }
      }

      const meta = document.createElement("div");
      meta.className = "room-item-meta";
      const countText = formatId === "ffa" && Number(room.minPlayers) > 0
        ? t("人数：{count}/{capacity}（至少{min}人）", {
            count: room.count,
            capacity: room.capacity,
            min: room.minPlayers,
          })
        : t("人数：{count}/{capacity}", {
            count: room.count,
            capacity: room.capacity,
          });
      const hostPrefix = !room.combatants?.length
        ? `${t("房主：{name}", { name: room.hostName === "未知" ? t("未知") : room.hostName })} | `
        : "";
      meta.textContent = `${hostPrefix}${countText} | ${t("状态：{status}", { status: roomStatusText(room.status) })} | ${t("观战：{count}", { count: Number(room.spectatorCount) || 0 })}`;

      const joinDisabled = !context.connected || !compatible || Boolean(context.room) || room.status !== "waiting" || room.count >= room.capacity;
      const joinButton = document.createElement("button");
      joinButton.type = "button";
      joinButton.textContent = t("加入");
      joinButton.disabled = joinDisabled;
      joinButton.addEventListener("click", () => {
        syncLoadoutToServer(false);
        socketSend({ type: "join_room", roomId: room.roomId });
      });

      const spectateButton = document.createElement("button");
      spectateButton.type = "button";
      spectateButton.textContent = t("观战");
      spectateButton.disabled = !context.connected || !compatible || Boolean(context.room) || !canSpectateRoom(room);
      spectateButton.addEventListener("click", () => {
        socketSend({ type: "spectate_room", roomId: room.roomId });
      });

      const actions = document.createElement("div");
      actions.className = "room-item-actions";
      actions.append(joinButton, spectateButton);

      item.append(title, versus, meta, actions);

      // 2v2 / 3v3 等待房额外提供按阵营快捷加入入口，最终席位与阵营归属仍由服务端确认。
      if ((formatId === "2v2" || formatId === "3v3") && room.status === "waiting") {
        const sideRow = document.createElement("div");
        sideRow.className = "room-item-side-actions";
        const sides = Array.isArray(room.sides) && room.sides.length > 0 ? room.sides : ["side1", "side2"];
        const sideCap = formatId === "3v3" ? 3 : 2;
        for (let index = 0; index < sides.length; index += 1) {
          const sideId = sides[index];
          const occupied = (room.combatants || []).filter(
            (row) => row.sideId === sideId && row.occupied,
          ).length;
          const sideBtn = document.createElement("button");
          sideBtn.type = "button";
          sideBtn.className = "room-side-join-btn";
          sideBtn.dataset.joinSide = sideId;
          const sideTitle = sideLabel(sideId, index);
          sideBtn.textContent = sideTitle;
          sideBtn.setAttribute("aria-label", t("加入{side}", { side: sideTitle }));
          sideBtn.disabled = joinDisabled || occupied >= sideCap;
          sideBtn.addEventListener("click", () => {
            syncLoadoutToServer(false);
            socketSend({ type: "join_room", roomId: room.roomId, sideId });
          });
          sideRow.append(sideBtn);
        }
        item.append(sideRow);
      }

      ui.roomList.append(item);
    }
  }

  return { renderRooms, updateRoomSummary, destroy: clearStagingDropdown };
}
