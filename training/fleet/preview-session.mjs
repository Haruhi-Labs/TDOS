import { createSoloSession as original } from "../../src/solo/session.js";
import { MatchSimulation } from "../../shared/game/runtime/match-simulation.js";
import { createExperiment } from "./runtime.mjs";
import model from "virtual:fleet-actor";

export function createSoloSession() {
  return original({
    createSimulation(options) {
      if (options.tutorialMode || options.aiDifficulty !== "master") return new MatchSimulation(options);
      const game = model ? createExperiment({
        ...options, teamNames:{...options.teamNames,B:"强化学习舰队"}, aiDifficulty:"normal",
      },["B"],model) : new MatchSimulation(options);
      console.info("已载入强化学习舰队，双方数值倍率为 1");
      return game;
    },
  });
}
