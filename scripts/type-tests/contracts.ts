import { matchActions, validateMatchAction } from "../../shared/protocol/match-actions.js";
import type { MatchAction, MatchActionType } from "../../shared/protocol/match-actions.js";
import { evaluateRulesetCompatibility } from "../../shared/protocol/ruleset-version.js";
import { getRoomFormat, isSupportedRoomFormat, ROOM_FORMATS } from "../../shared/protocol/room-formats.js";
import type { RoomFormatId, RoomSeat, RoomSideId } from "../../shared/protocol/room-formats.js";

const actions: MatchAction[] = [
  matchActions.setRoute({ endX: 10, endY: 20 }),
  matchActions.routeControl({ shipKey: "main", controlX: 2, controlY: 3 }),
  matchActions.routeEnd({ endX: 3, endY: 4 }),
  matchActions.setThrottle({ shipKey: "sub1", throttle: 0.7 }),
  matchActions.clearRoute({ shipKey: "sub1" }),
  matchActions.split(2),
  matchActions.launchScout({ shipKey: "sub2", zoneId: 4 }),
  matchActions.configureAutoScout({ enabled: true, zoneId: 2 }),
  matchActions.castFlagshipSkill(),
  matchActions.castSubSkill({ shipKey: "sub2", targetX: 3, targetY: 7 }),
];
for (const action of actions) {
  if (action.type === "split") {
    const level: 1 | 2 = action.level;
    matchActions.split(level);
  }
}
declare const input: unknown;
const validation = validateMatchAction(input);
if (validation.ok) {
  const actionType: MatchActionType = validation.type;
  const noError: "" = validation.reason;
}

const rules = evaluateRulesetCompatibility(input);
if (rules.status === "legacy") {
  const empty: "" = rules.remoteVersion;
  const allowed: true = rules.compatible;
}
if (rules.status === "mismatch") {
  const blocked: false = rules.compatible;
}
if (isSupportedRoomFormat(input)) {
  const selected: RoomFormatId = input;
  const capacity: 2 | 4 | 6 = getRoomFormat(selected).capacity;
}
const firstSeat: RoomSeat<"duel"> = getRoomFormat().seats[0];
const team: RoomSideId<"2v2"> = ROOM_FORMATS["2v2"].seatSideMap.P3;
const explicit: true = getRoomFormat("ffa").requiresExplicitCapability;
