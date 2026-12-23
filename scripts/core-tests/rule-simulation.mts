import { MatchSimulation } from "../../shared/game/runtime/match-simulation.js";

// 规则策略专项测试要直接观察规则控制器。游戏的极限档走独立的强化学习回归。
export class RuleSimulation extends MatchSimulation {
  constructor(options: ConstructorParameters<typeof MatchSimulation>[0] = {}) {
    super({ ...options, aiPolicy: "rules" });
  }
}

// 仅用于重演旧赛制的对抗、黄金轨迹与重构基线。原来的倍率与集火不进入游戏。
export function restoreHistoricalHandicap(simulation: MatchSimulation) {
  for (const seat of simulation.aiSeats) {
    simulation.teamBySeat(seat)!.configureAiHandicap({ statMult: 1.2, focusLowHp: true });
    (simulation.aiRunners[seat] as ReturnType<typeof import("../../shared/game/ai/bridge/runner.js").createAiRunner>).port.invalidate();
  }
}

export class HistoricalRuleSimulation extends RuleSimulation {
  constructor(options: ConstructorParameters<typeof MatchSimulation>[0] = {}) {
    super(options);
    if ((options.aiDifficulty ?? "master") === "master") restoreHistoricalHandicap(this);
  }
}
