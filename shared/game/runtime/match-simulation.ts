export type { MatchOptions } from "./battle-runtime.js";
import { BattleRuntime } from "./battle-runtime.js";
import { SimulationTime } from "./simulation-time.js";
import { TICK_DT } from "../foundation/constants.js";
import { normalizeAiDifficulty } from "../ai/params/difficulty.js";

// 对外的权威模拟独占时钟；角色世界只获得读取样本的能力。
export class MatchSimulation extends BattleRuntime {
  #time;
  #fleetRunners;

  constructor(options: import("./battle-runtime.js").MatchOptions = {}) {
    const time = new SimulationTime();
    // 调试器和旧规则回放显式要求规则控制器。游戏入口只传入难度。
    const fleet = normalizeAiDifficulty(options.aiDifficulty) === "master" && options.aiPolicy !== "rules";
    super(options, () => time.frame, fleet);
    this.#time = time;
    if (fleet && !this.tutorialMode && this.aiSeats.length) {
      this.#fleetRunners = this.seatOrder.filter(seat => this.aiSeats.includes(seat))
        .map(seat => ({ seat, decide: this.aiRunners[seat].decide! }));
    }
  }

  update(dt = TICK_DT) {
    if (this.phase !== "running") return;
    if (this.#fleetRunners && this.tick % 10 === 0) {
      for (const { seat, decide } of this.#fleetRunners) {
        if (this.aiEnabled[seat]) decide();
      }
    }
    const delta = this.#time.advance(dt);
    super.update(delta);
  }
}
