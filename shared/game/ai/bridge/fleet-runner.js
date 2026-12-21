import { controller } from "../policy/fleet/controller.js";
import { createDuelLine } from "../policy/fleet/duel-line.js";
import { selectedModel } from "../policy/fleet/selected.js";
import { createFleetPort } from "./fleet-port.js";

export function createFleetRunner(match, seat) {
  const format = match.formatId === "ffa" ? "ffa" + match.seatOrder.length : match.formatId;
  const port = createFleetPort(match, seat, {});
  const decide = controller({
    format, weights: selectedModel(),
    maneuver: format === "duel" ? createDuelLine() : undefined,
    formationRandom: match.rng.fork("formation:" + seat).next,
  });
  let lastTick = null;
  return {
    decide() {
      decide(port);
      lastTick = match.tick;
    },
    // 调试视图只记录受控席位与运行帧，不携带模型、视野或操作端口。
    policy: Object.freeze({
      difficulty: "master",
      serializeDebugState: () => ({ seat, policy: "fleet", lastTick }),
    }),
  };
}
