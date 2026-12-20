import { distance } from "../../../foundation/math.js";
import { isNonContactPrior } from "../algorithms/evaluation.js";
import { readVisibleHostiles } from "../observation-view.js";
import { visibleChannelingWizardYuki } from "../tactics/character-counterplay.js";

export default {
  id: "haruhi",
  flagship: {
    purgeableBuff: true,
    timerFollowsCooldown: true,
    energyFloors: (K) => ({
      emergencyFloor: K.haruhiEmergencyFloor,
      normalFloor: K.haruhiNormalFloor,
      conserveFloor: K.haruhiConserveFloor,
    }),
    // 常驻支援集齐后，16秒团队强化本身仍值得尽快使用；不再等待接敌或距离条件。
  },
  sub: {
    timerFollowsCooldown: true,
    shouldCast(facts, { K, ship, estimate, context, dist }) {
      const shockRadius = facts.obs.world.size / K.haruhiShockRadiusDivisor;
      const visibleHostiles = readVisibleHostiles(facts.obs);
      const visibleEnemyShips = visibleHostiles.filter((enemyShip) => (
        enemyShip.kind === "ship"
        && distance(ship.x, ship.y, enemyShip.x, enemyShip.y) <= shockRadius + (Number(enemyShip.radius) || 0)
      ));
      const visibleEnemyAircraft = visibleHostiles.filter((aircraft) => (
        aircraft.kind !== "ship"
        && distance(ship.x, ship.y, aircraft.x, aircraft.y) <= shockRadius + (Number(aircraft.radius) || 0)
      ));
      const ownAircraftAtRisk = [...facts.obs.self.scouts, ...facts.obs.self.wingmen].filter((aircraft) => (
        aircraft.alive
        && distance(ship.x, ship.y, aircraft.x, aircraft.y) <= shockRadius + aircraft.radius
      )).length;
      const focusWillStayInRange = Boolean(
        estimate
        && !isNonContactPrior(estimate)
        && (estimate.visible || estimate.age <= K.haruhiFocusAge)
        && dist <= shockRadius * K.haruhiFocusRange,
      );
      const worthwhileAircraftPurge = visibleEnemyAircraft.length >= Math.max(2, ownAircraftAtRisk + 1);
      const channelingTarget = visibleChannelingWizardYuki(ship, visibleHostiles, shockRadius);
      if (channelingTarget) {
        return true;
      }
      return Boolean(
        (focusWillStayInRange || visibleEnemyShips.length >= 2 || worthwhileAircraftPurge)
        && (((context?.skillAggression) || 0) > K.haruhiAggression || facts.energyHigh),
      );
    },
  },
};
