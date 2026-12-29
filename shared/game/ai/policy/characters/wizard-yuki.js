// 外星魔法使·长门 AI 策略档案：旗舰动态复刻委托与分舰节拍闪电/激光决策。
import { WIZARD_YUKI_CONFIG } from "../../../characters/wizard-yuki/config.js";
import { distance } from "../../../foundation/math.js";
import { isNonContactPrior } from "../algorithms/evaluation.js";
import { readVisibleHostiles } from "../observation-view.js";
import { predictCharacterSkillAim } from "../tactics/character-counterplay.js";
import asakura from "./asakura.js";
import future1096 from "./future1096.js";
import haruhi from "./haruhi.js";
import koizumi from "./koizumi.js";
import kyon from "./kyon.js";
import shamisen from "./shamisen.js";
import tsuruya from "./tsuruya.js";
import yuki from "./yuki.js";

const DELEGATED_SUB_PROFILES = Object.freeze({
  asakura,
  future1096,
  haruhi,
  koizumi,
  kyon,
  shamisen,
  tsuruya,
  yuki,
});

const LIGHTNING_MAX_AIM_RANGE = WIZARD_YUKI_CONFIG.inferno.lightning.range - 10;
const HIJACK_PULSE_RADIUS = WIZARD_YUKI_CONFIG.inferno.hijack.pulseRadius;
const LASER_MIN_AIM_RANGE = 160;
const LASER_MAX_AIM_RANGE = WIZARD_YUKI_CONFIG.inferno.laser.range - 40;
const LASER_LOW_HP_THRESHOLD = 0.25;
const LASER_DANGER_CLOSE_RANGE = 180;
const ENCORE_HP_THRESHOLD = 0.88;
const ENCORE_ENERGY_THRESHOLD = 0.75;

function replicatedSourceId(facts, main) {
  return main?.wizardYuki?.replicatedSourceCharacterId || facts?.obs?.self?.loadout?.sub1 || null;
}

function hasHighConfidenceRecentContact(estimate, maxAge) {
  if (!estimate || isNonContactPrior(estimate)) return false;
  if (estimate.visible) return true;
  const age = Number(estimate.age);
  const confidence = Number(estimate.confidence);
  return Number.isFinite(age) && age <= maxAge && (!Number.isFinite(confidence) || confidence >= 0.4);
}

function hasNearbyHijackableDrone(obs, ship) {
  return readVisibleHostiles(obs).some((enemy) => (
    enemy
    && enemy.kind !== "ship"
    && distance(ship.x, ship.y, enemy.x, enemy.y) <= HIJACK_PULSE_RADIUS
  ));
}

function hasCloseHighRiskEnemy(obs, ship) {
  return readVisibleHostiles(obs).some((enemy) => {
    if (!enemy || enemy.kind !== "ship") return false;
    const d = distance(ship.x, ship.y, enemy.x, enemy.y);
    if (d < LASER_DANGER_CLOSE_RANGE) return true;
    return Number(enemy.tactics?.bladeQueenRemaining || 0) > 0 && d < LASER_DANGER_CLOSE_RANGE + 70;
  });
}

function isTargetControlLocked(estimate) {
  if (!estimate) return false;
  return Boolean(
    estimate.controlLocked
    || estimate.infernoShockLocked
    || estimate.bunnyStagePhase === "entranced"
    || estimate.infernoChanneling,
  );
}

export default {
  id: WIZARD_YUKI_CONFIG.characterId,
  splitBias: (SU) => (Number.isFinite(SU?.yukiBias) ? SU.yukiBias + 0.08 : 0.16),
  detachedDefaultRole: "flank",
  flagship: {
    timerFollowsCooldown: false,
    shouldCast(facts, input) {
      const { main, estimate, dist } = input;
      if (!main?.alive || !main.canControl || main.silenced || facts.obs.self.skillsDisabled || main.wizardYuki?.channeling) {
        return false;
      }
      if (Number(facts?.obs?.self?.cooldowns?.flagship || 0) > 0) {
        return false;
      }
      const state = main.wizardYuki;
      if (state?.requiresSoloMain && !state.soloReady) {
        return false;
      }
      const energyAvailable = Number(main.fleet?.energy ?? main.energy ?? 0);
      if (Number.isFinite(state?.replicatedCost) && energyAvailable < state.replicatedCost) {
        return false;
      }
      const sourceId = replicatedSourceId(facts, main);
      if (!sourceId) return false;

      if (sourceId === "bunny_haruhi") {
        const hpRatio = Number(main.hp || 0) / Math.max(1, Number(main.maxHp || 1));
        const energyRatio = Number(main.energy || 0) / Math.max(1, Number(main.maxEnergy || 1));
        const engaged = Boolean(
          estimate
          && !isNonContactPrior(estimate)
          && (estimate.visible || estimate.age <= 3.0)
          && dist <= Math.max(520, Number(main.stats?.range || 520) * 1.35),
        );
        return engaged && (hpRatio <= ENCORE_HP_THRESHOLD || energyRatio <= ENCORE_ENERGY_THRESHOLD);
      }

      const delegated = DELEGATED_SUB_PROFILES[sourceId]?.sub;
      if (!delegated?.shouldCast) return false;
      return Boolean(delegated.shouldCast(facts, { ...input, K: input.subK || input.K, ship: main }));
    },
    target(facts, { T, subT, estimate }) {
      const main = facts?.obs?.self?.ships?.main;
      const sourceId = replicatedSourceId(facts, main);
      if (sourceId === "future1096") {
        const aimed = future1096.sub.target(facts, { T: subT || T, estimate });
        if (aimed) return aimed;
        if (estimate && !isNonContactPrior(estimate)) {
          return { targetX: estimate.x, targetY: estimate.y };
        }
        return null;
      }
      if (sourceId === "tsuruya") {
        return tsuruya.sub.target(facts, { T: subT || T, estimate });
      }
      return null;
    },
  },
  sub: {
    timerFollowsCooldown: false,
    shouldCast(facts, { ship, estimate, dist, blockedByBarrier, assignedToBreach }) {
      if (!ship?.alive || ship.attached || !ship.canControl || ship.silenced || facts.obs.self.skillsDisabled || ship.wizardYuki?.channeling) {
        return false;
      }
      if (Number(facts?.obs?.self?.cooldowns?.[ship.key] || 0) > 0) {
        return false;
      }
      if (!estimate || isNonContactPrior(estimate)) {
        return false;
      }
      const nextMode = ship.wizardYuki?.nextMode || "lightning";
      if (nextMode === "laser") {
        if (!hasHighConfidenceRecentContact(estimate, 1.8)) {
          return false;
        }
        if (dist < LASER_MIN_AIM_RANGE || dist > LASER_MAX_AIM_RANGE) {
          return false;
        }
        const hpRatio = Number(ship.hp || 0) / Math.max(1, Number(ship.maxHp || 1));
        if (hpRatio < LASER_LOW_HP_THRESHOLD && hasCloseHighRiskEnemy(facts.obs, ship)) {
          return false;
        }
        if (isTargetControlLocked(estimate)) {
          return true;
        }
        if (blockedByBarrier && !assignedToBreach) {
          return false;
        }
        return true;
      }

      const droneInPulse = hasNearbyHijackableDrone(facts.obs, ship);
      if (dist > LIGHTNING_MAX_AIM_RANGE && !droneInPulse) {
        return false;
      }
      if (!hasHighConfidenceRecentContact(estimate, 2.4) && !droneInPulse) {
        return false;
      }
      if (blockedByBarrier && !assignedToBreach && !droneInPulse) {
        return false;
      }
      return true;
    },
    target(facts, { estimate, ship }) {
      if (!estimate || isNonContactPrior(estimate)) {
        return null;
      }
      const nextMode = ship?.wizardYuki?.nextMode || "lightning";
      const leadSeconds = nextMode === "laser"
        ? (facts.skillAimLead ? WIZARD_YUKI_CONFIG.inferno.laser.chargeSeconds : 0.4)
        : (facts.skillAimLead ? 0.12 : 0);
      const aim = predictCharacterSkillAim(
        estimate,
        leadSeconds,
        facts.obs.world.size,
        facts.aimPadding,
      );
      return {
        targetX: aim?.x ?? estimate.x,
        targetY: aim?.y ?? estimate.y,
      };
    },
  },
};
