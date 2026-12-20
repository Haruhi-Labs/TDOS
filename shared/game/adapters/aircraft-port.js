import { Scout } from "../model/scout.js";
import { Wingman } from "../model/wingman.js";

export function createAircraftPort(team) {
  const source = (ship) => ship && Object.freeze({
    key: ship.key, x: ship.x, y: ship.y, angle: ship.angle, radius: ship.radius,
    alive: ship.alive, controlLocked: ship.isControlLocked(),
    launchAvailable: team.match.rules.scoutLaunchAvailable(ship),
  });
  return Object.freeze({
    sameMatch: (entity) => entity.team?.match === team.match,
    owns: (entity) => entity.team === team,
    source: (key) => source(team.ships[key]), sources: () => team.getAllShips().map(source),
    orderAvailable: (key) => {
      const ship = team.shipByKey(key);
      return team.match.rules.scoutOrderAvailable(ship) && team.match.rules.scoutOrderAllowed(ship);
    },
    disabled: () => team.areScoutsDisabled(), launchCount: (sourceKey) => team.match.rules.scoutLaunchCount(team, sourceKey),
    get cooldowns() { return team.cooldowns; },
    startCooldown: (key, duration) => team.startCooldown(key, duration),
    spendEnergy: (key, cost) => team.spendEnergyForShip(key, cost),
    createScout: (x, y, options = {}) => {
      const prepared = team.match.rules.prepareScoutOptions(team, options);
      const scout = new Scout(team, x, y, prepared);
      team.match.rules.onScoutCreated(team, scout, prepared);
      return scout;
    },
    createWingman: (x, y, zone) => new Wingman(team, x, y, zone),
    record: (action) => team.match.recordAction(team.seat, action),
    world: Object.freeze({
      zoneById: (id) => team.match.zoneById(id),
      clampX: (x, padding) => team.match.clampX(x, padding),
      clampY: (y, padding) => team.match.clampY(y, padding),
    }),
  });
}
