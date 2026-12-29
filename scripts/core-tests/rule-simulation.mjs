import { MatchSimulation } from "../../shared/game/runtime/match-simulation.js";

// 规则策略专项测试要直接观察规则控制器。游戏的四档难度走独立的强化学习回归。
export class RuleSimulation extends MatchSimulation {
  constructor(options = {}) {
    super({ ...options, aiPolicy: "rules" });
  }
}

// 仅用于重演旧赛制的对抗、黄金轨迹与重构基线。原来的倍率与集火不进入游戏。
export function restoreHistoricalHandicap(simulation, level = "master") {
  const statMult = { easy: 0.8, normal: 1, hard: 1.2, master: 1.2 }[level];
  for (const seat of simulation.aiSeats) {
    simulation.teamBySeat(seat).configureAiHandicap({ statMult, focusLowHp: level === "master" });
    simulation.aiRunners[seat].port.invalidate();
  }
}

export class HistoricalRuleSimulation extends RuleSimulation {
  constructor(options = {}) {
    super(options);
    restoreHistoricalHandicap(this, options.aiDifficulty);
  }
}
