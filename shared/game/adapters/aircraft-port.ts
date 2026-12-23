import { Scout } from "../model/scout.js";
import { Wingman } from "../model/wingman.js";

import type { AircraftPort } from "../systems/aircraft-operations.js";
import type { Team } from "../model/team.js";
import type { Ship } from "../model/ship.js";

export function createAircraftPort(team: Team): AircraftPort<Scout, Wingman> {
  const source = (ship: Ship) => ship && Object.freeze({
    key: ship.key, x: ship.x, y: ship.y, angle: ship.angle, radius: ship.radius,
    alive: ship.alive, controlLocked: ship.isControlLocked(),
    launchAvailable: team.match.rules.scoutLaunchAvailable(ship),
  });
  return Object.freeze<AircraftPort<Scout, Wingman>>({
    sameMatch: (entity) => entity.team?.match === team.match,
    owns: (entity) => entity.team === team,
    source: (key) => source(team.ships[key as keyof typeof team.ships]), sources: () => team.getAllShips().map(source),
    orderAvailable: (key) => team.match.rules.scoutOrderAvailable(team.shipByKey(key!)),
    disabled: () => team.areScoutsDisabled(), launchCount: () => team.match.rules.scoutLaunchCount(team),
    get cooldowns() { return team.cooldowns; },
    startCooldown: (key, duration) => team.startCooldown(key, duration),
    spendEnergy: (key, cost) => team.spendEnergyForShip(key, cost),
    createScout: (x, y, options) => new Scout(team, x, y, options),
    createWingman: (x, y, zone) => new Wingman(team, x, y, zone),
    record: (action) => team.match.recordAction(team.seat, action),
    world: Object.freeze({
      zoneById: (id) => team.match.zoneById(id),
      clampX: (x, padding) => team.match.clampX(x, padding),
      clampY: (y, padding) => team.match.clampY(y, padding),
    }),
  });
}
