import type { Team } from "../model/team.js";
import type { MatchAction, ShipKey } from "../../protocol/match-actions.js";

import {
  MATCH_ACTION_TYPES,
  validateMatchAction,
} from "../../protocol/match-actions.js";

type ActionOf<Kind extends MatchAction["type"]> = Extract<MatchAction, { type: Kind }>;

function controllableShip(team: Team, shipKey: unknown, { requireRoute = false } = {}) {
  const ship = team.ships[String(shipKey || "main") as ShipKey];
  if (!ship || !ship.alive || !ship.canControl() || (requireRoute && !ship.route)) return null;
  return ship;
}

export function applyMatchAction(team: Team, action: MatchAction) {
  const validation = validateMatchAction(action);
  if (!validation.ok) return false;
  const type = validation.type;

  if (type === MATCH_ACTION_TYPES.SET_ROUTE) {
    const ship = controllableShip(team, (action as ActionOf<typeof type>).shipKey);
    if (!ship) return false;
    const endX = Number((action as ActionOf<typeof type>).endX);
    const endY = Number((action as ActionOf<typeof type>).endY);
    const controlX = Number((action as ActionOf<typeof type>).controlX);
    const controlY = Number((action as ActionOf<typeof type>).controlY);
    const throttle = Number((action as ActionOf<typeof type>).throttle);
    ship.setBezierRoute(
      Number.isFinite(controlX) ? controlX : undefined,
      Number.isFinite(controlY) ? controlY : undefined,
      endX,
      endY,
      Number.isFinite(throttle) ? throttle : ship.throttle,
      (action as ActionOf<typeof type>).anchorToMain !== false,
    );
    return true;
  }

  if (type === MATCH_ACTION_TYPES.ROUTE_CONTROL) {
    const ship = controllableShip(team, (action as ActionOf<typeof type>).shipKey, { requireRoute: true });
    if (!ship) return false;
    const controlX = Number((action as ActionOf<typeof type>).controlX);
    const controlY = Number((action as ActionOf<typeof type>).controlY);
    ship.setRouteControl(controlX, controlY, false);
    return true;
  }

  if (type === MATCH_ACTION_TYPES.ROUTE_END) {
    const ship = controllableShip(team, (action as ActionOf<typeof type>).shipKey, { requireRoute: true });
    if (!ship) return false;
    const endX = Number((action as ActionOf<typeof type>).endX);
    const endY = Number((action as ActionOf<typeof type>).endY);
    ship.setRouteEndpoint(endX, endY, false);
    return true;
  }

  if (type === MATCH_ACTION_TYPES.SET_THROTTLE) {
    const ship = controllableShip(team, (action as ActionOf<typeof type>).shipKey);
    if (!ship) return false;
    const throttle = Number((action as ActionOf<typeof type>).throttle);
    ship.setThrottle(throttle);
    return true;
  }

  if (type === MATCH_ACTION_TYPES.CLEAR_ROUTE) {
    const ship = controllableShip(team, (action as ActionOf<typeof type>).shipKey);
    if (!ship) return false;
    ship.clearRoute();
    return true;
  }

  if (type === MATCH_ACTION_TYPES.SPLIT) {
    const level = Number((action as ActionOf<typeof type>).level);
    return level === 1 || level === 2 ? team.split(level) : false;
  }
  if (type === MATCH_ACTION_TYPES.LAUNCH_SCOUT) {
    return team.launchScout(Number((action as ActionOf<typeof type>).zoneId) || 5, { fromShipKey: (action as ActionOf<typeof type>).shipKey });
  }
  if (type === MATCH_ACTION_TYPES.CONFIGURE_AUTO_SCOUT) {
    return team.configureAutoScout((action as ActionOf<typeof type>).enabled, (action as ActionOf<typeof type>).zoneId);
  }
  if (type === MATCH_ACTION_TYPES.CAST_FLAGSHIP_SKILL) {
    return team.castFlagshipSkill(Number((action as ActionOf<typeof type>).zoneId) || 5);
  }
  if (type === MATCH_ACTION_TYPES.CAST_SUB_SKILL) {
    return team.castSubSkill(String((action as ActionOf<typeof type>).shipKey || "sub1") as "sub1" | "sub2", {
      zoneId: Number((action as ActionOf<typeof type>).zoneId) || 5,
      targetX: Number((action as ActionOf<typeof type>).targetX),
      targetY: Number((action as ActionOf<typeof type>).targetY),
    });
  }
  return false;
}
