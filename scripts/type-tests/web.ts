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
import { matchActions } from "../../shared/protocol/match-actions.js";
import type { InputEnvelope } from "../../shared/protocol/match-actions.js";
import { createLocalBattleActionTransport, createRemoteBattleActionTransport } from "../../src/battle/action-transport.js";
import type { BattleState } from "../../shared/protocol/battle-state.types.js";
import { createBattleView, ensureBattleView, teamBySeatStrict, validateBattleStateSchema } from "../../src/battle/battle-view.js";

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
