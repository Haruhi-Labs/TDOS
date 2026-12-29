import { isNonContactPrior } from "../algorithms/evaluation.js";
import { readVisibleHostiles } from "../observation-view.js";
import { visibleChannelingWizardYuki } from "../tactics/character-counterplay.js";

export default {
  id: "koizumi",
  splitsEarlyAgainstBarrier: true,
  sub: {
    purgeableBuff: true,
    shouldCast(facts, { K, ship, estimate, context, dist, assignedToBreach, breachDistance }) {
      if (!ship.koizumiOrbActive) {
        const channeling = visibleChannelingWizardYuki(
          ship,
          readVisibleHostiles(facts.obs),
          ship.stats.range * K.koizumiRange,
        );
        if (channeling) {
          return true;
        }
      }
      if (assignedToBreach) {
        return Boolean(
          estimate
          && !ship.koizumiOrbActive
          && !isNonContactPrior(estimate)
          && (estimate.visible || estimate.age <= K.koizumiBreachAge)
          && breachDistance <= ship.stats.range * K.koizumiBreachRange,
        );
      }
      return Boolean(
        estimate
        && !ship.koizumiOrbActive
        && !isNonContactPrior(estimate)
        && (estimate.visible || estimate.age <= K.koizumiAge || context?.trackableIntel)
        && dist <= ship.stats.range * K.koizumiRange
        && (((context?.skillAggression) || 0) > K.koizumiAggression || facts.energyHigh),
      );
    },
  },
};
