import { distance } from "../../../foundation/math.js";
import { isNonContactPrior } from "../algorithms/evaluation.js";
import { readHostileEffects, readVisibleHostiles } from "../observation-view.js";

export default {
  id: "asakura",
  splitBias: (SU) => SU.asakuraBias,
  intelLeadBias: (D) => D.asakuraBias,
  detachedDefaultRole: "flank",
  splitsEarlyAgainstBarrier: true,
  flagship: {
    purgeableBuff: true,
    // 视野波：能在敌方可见增益到期前净化它，或未接敌/已知接触失联时主动搜索施放。
    shouldCast(facts, { K, main, estimate, context, dist }) {
      const now = facts.obs.time;
      const visibleShips = readVisibleHostiles(facts.obs).filter((entity) => entity.kind === "ship");
      const teamBuffList = readHostileEffects(facts.obs).visibleTeamBuffs;

      if (facts.obs.privileged) {
        let visibleBuffRemaining = 0;
        if (visibleShips.length > 0) {
          for (const teamBuffs of teamBuffList) {
            visibleBuffRemaining = Math.max(
              visibleBuffRemaining,
              Number(teamBuffs.sponsorUntil || 0) - now,
              Number(teamBuffs.haruhiBoostUntil || 0) - now,
              Number(teamBuffs.visionWaveActiveUntil || 0) - now,
            );
          }
          for (const ship of visibleShips) {
            visibleBuffRemaining = Math.max(
              visibleBuffRemaining,
              Number(ship.effects?.reliableUntil || 0) - now,
              Number(ship.effects?.bladeQueenUntil || 0) - now,
              Number(ship.effects?.nextShotDamageMultiplier || 0) > 1 ? K.asakuraChargedShotSeconds : 0,
            );
          }
        }
        const waveArrivalSeconds = dist / K.asakuraWaveSpeed;
        const canPurgeBeforeExpiry = visibleBuffRemaining > waveArrivalSeconds + K.asakuraPurgeMargin;
        const hasHiddenEnemyShip = Boolean(facts.obs.privileged.hasHiddenEnemyShip);
        const usefulSearchPulse = hasHiddenEnemyShip && Boolean(
          estimate.source === "radar"
          || (!estimate.visible && !isNonContactPrior(estimate) && estimate.age <= K.asakuraSearchAge)
          || context?.trackableIntel
          || (facts.mode === "search" && (context?.searchRequired || context?.intelUrgency! > K.asakuraSearchUrgency)),
        );
        return canPurgeBeforeExpiry || usefulSearchPulse;
      }

      const teamBuffBySeat = new Map();
      let unattributedTeamBuff = 0;
      for (const teamBuffs of teamBuffList) {
        const remaining = Math.max(
          0,
          Number(teamBuffs.sponsorUntil || 0) - now,
          Number(teamBuffs.haruhiBoostUntil || 0) - now,
          Number(teamBuffs.visionWaveActiveUntil || 0) - now,
        );
        if (typeof teamBuffs.sourceSeat === "string" && teamBuffs.sourceSeat.length > 0) {
          teamBuffBySeat.set(teamBuffs.sourceSeat, Math.max(teamBuffBySeat.get(teamBuffs.sourceSeat) || 0, remaining));
        } else {
          unattributedTeamBuff = Math.max(unattributedTeamBuff, remaining);
        }
      }

      let canPurgeBeforeExpiry = false;
      for (const ship of visibleShips) {
        const shipBuffRemaining = Math.max(
          0,
          teamBuffBySeat.get(ship.sourceSeat) || 0,
          unattributedTeamBuff,
          Number(ship.effects?.reliableUntil || 0) - now,
          Number(ship.effects?.bladeQueenUntil || 0) - now,
          Number(ship.effects?.nextShotDamageMultiplier || 0) > 1 ? K.asakuraChargedShotSeconds : 0,
        );
        const shipDist = main && Number.isFinite(main.x) && Number.isFinite(ship.x)
          ? distance(main.x, main.y, ship.x, ship.y)
          : dist;
        if (shipBuffRemaining > shipDist / K.asakuraWaveSpeed + K.asakuraPurgeMargin) {
          canPurgeBeforeExpiry = true;
          break;
        }
      }

      // 多席非特权路径：不读取隐藏敌舰数量；未接敌（包括无首次接触）或焦点失联时允许主动搜索。
      const noVisibleEnemyShips = visibleShips.length === 0;
      const focusHiddenClue = Boolean(
        estimate
        && !estimate.visible
        && (
          estimate.source === "radar"
          || estimate.source === "hunt"
          || (!isNonContactPrior(estimate) && estimate.age <= K.asakuraSearchAge)
          || context?.trackableIntel
        ),
      );
      const usefulSearchPulse = noVisibleEnemyShips
        ? Boolean(
            isNonContactPrior(estimate)
            || focusHiddenClue
            || context?.searchRequired
            || facts.mode === "search",
          )
        : Boolean(
            focusHiddenClue
            || (visibleShips.length < 3 && facts.mode === "search" && context?.intelUrgency! > K.asakuraSearchUrgency),
          );
      return canPurgeBeforeExpiry || usefulSearchPulse;
    },
  },
  sub: {
    purgeableBuff: true,
    shouldCast(facts, { K, ship, estimate, context, dist, assignedToBreach, breachDistance }) {
      if (assignedToBreach) {
        return Boolean(
          estimate
          && (estimate.visible || estimate.age <= K.asakuraBreachAge)
          && breachDistance <= ship.stats.range * K.asakuraBreachRange,
        );
      }
      return Boolean(
        estimate
        && (estimate.visible || estimate.age <= K.asakuraAge)
        && dist <= ship.stats.range * K.asakuraRange
        && (((context?.skillAggression) || 0) > K.asakuraAggression || context?.killWindow || context?.combatUrgency! > K.asakuraUrgency),
      );
    },
  },
} satisfies import("./decision-view.js").Profile;
