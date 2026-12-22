import {
  clearCooldownProgress,
  cooldownProgressRatio,
  mirrorCooldownProgress,
  resolveCooldownDuration,
  setCooldownButtonLabel,
  setCooldownProgress,
} from "../../src/battle/cooldown-progress.js";
import { TICK_DT } from "../../shared/game/foundation/constants.js";
import "./contracts.js";
import type { StatePatch } from "../../shared/network-patch.js";
import type { Timeline, SnapshotMessage } from "../../src/online/snapshot-transport.js";
import { createThrottleCommandState } from "../../src/online/throttle-command-state.js";
import { evaluateRoomStartState, type OnlineRoom } from "../../src/online/room-readiness.js";
import { matchActions } from "../../shared/protocol/match-actions.js";
import type { InputEnvelope } from "../../shared/protocol/match-actions.js";
import { createLocalBattleActionTransport, createRemoteBattleActionTransport } from "../../src/battle/action-transport.js";
import type { BattleState } from "../../shared/protocol/battle-state.types.js";
import { createBattleView, ensureBattleView, teamBySeatStrict, validateBattleStateSchema } from "../../src/battle/battle-view.js";
import { interpolateBattleState } from "../../src/battle/state-interpolation.js";
import { fleetSlotLabel } from "../../src/battle/hud.js";
import { routeHandleAtPoint, type RouteHandle } from "../../src/battle/input.js";
import { canvasBackingSize } from "../../src/battle/canvas-resolution.js";
import { identityMatrix, transformPoint } from "../../src/battle/webgl/matrix.js";
import { createNativeBattleRenderer } from "../../src/battle/native-webgl-renderer.js";
import { drawBattleWorld } from "../../src/battle/render.js";
import { createShipDestructionEffects } from "../../src/ship-destruction-effects.js";
import { skillDetailRows } from "../../src/character-select/skill-presentation.js";
import { getLocale } from "../../src/i18n.js";
import { getChangelogEntries } from "../../src/changelog/entries.js";
import { getProfile } from "../../src/profile.js";
import { showConfirm } from "../../src/confirm-dialog.js";
import { refreshGameIdentity, type IdentityState } from "../../src/identity.js";
import { requestWinrateStatistics, type WinrateStatistics } from "../../src/statistics-client.js";

const button = document.createElement("button");
const split = matchActions.split(1);
const local = createLocalBattleActionTransport({
  submitAction: (seat, action) => seat === "A" && action.type === "split",
  onAccepted: action => { button.dataset.action = action.type; },
});
const accepted: boolean = local.send(split);
const remote = createRemoteBattleActionTransport({
  canSend: () => accepted,
  nextSequence: () => 41,
  sendEnvelope: (envelope: InputEnvelope) => { button.dataset.seq = String(envelope.seq); },
});
const sequence: number | null = remote.send(split);
createRemoteBattleActionTransport().send(split);

declare const received: unknown;
const schema = validateBattleStateSchema(received, { allowedSchemas: new Set(["legacy-v1"]) });
if (schema.ok && schema.schema === "legacy-v1") {
  const order: readonly ["A", "B"] = schema.seatOrder;
}
declare const snapshot: BattleState;
const view = createBattleView({ state: snapshot, controlledSeat: "A" });
const hp: number | undefined = teamBySeatStrict(snapshot, "A")?.ships.main.hp;
const color: string | undefined = ensureBattleView(view).teamEntry("A")?.color;
const display: BattleState = interpolateBattleState(null, snapshot, 0.5);
const point = transformPoint(identityMatrix(), 12, 24);
const hit: RouteHandle | null = routeHandleAtPoint(teamBySeatStrict(display, "A")?.ships.main.route, point.x, point.y);
const canvas = document.createElement("canvas");
canvas.width = canvasBackingSize(720, 2);
const renderer = createNativeBattleRenderer(canvas);
drawBattleWorld(renderer.ctx, { state: display, stars: [], destructionEffects: createShipDestructionEffects() });
renderer.destroy();
const slot: string = fleetSlotLabel("sub2");
skillDetailRows(getProfile().loadout.main, "flagship");
const confirmed: Promise<boolean> = showConfirm({ title: getChangelogEntries(getLocale())[0].title });
const identity: Promise<IdentityState> = refreshGameIdentity();
const board: Promise<WinrateStatistics> = requestWinrateStatistics("v0.3-and-earlier");

const patch: StatePatch = [4, [1, "1"], { "n:1": [0, { removed: [3] }] }];
const delta: SnapshotMessage = { type: "snapshot_delta", baseSnapshotSeq: 1, snapshotSeq: 2, patch };
declare const timeline: Timeline;
const current: BattleState | undefined = timeline.latestSnapshot?.state;
const intent: boolean = createThrottleCommandState().record("main", 2, 1);
declare const waiting: OnlineRoom;
const ready: boolean = evaluateRoomStartState(waiting).canStart;

const base: string = import.meta.env.BASE_URL;
const progress: number = cooldownProgressRatio(TICK_DT, 1);
button.style.setProperty("--cooldown-progress", progress.toFixed(4));
button.dataset.base = base;

const minimalButton = {
  classList: { contains: () => false, add() {}, remove() {} },
  style: { getPropertyValue: () => "", setProperty() {}, removeProperty() {} },
};
const duration: number = resolveCooldownDuration({ remaining: 2 });
setCooldownProgress(button, 1, duration);
setCooldownProgress(minimalButton, 1, duration, "sub1");
mirrorCooldownProgress(button, minimalButton);
clearCooldownProgress(null);
setCooldownButtonLabel(button, "就绪");

export const browserOnly: "process" extends keyof typeof globalThis ? never : true = true;
