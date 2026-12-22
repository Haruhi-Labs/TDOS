import { matchActions, validateMatchAction } from "../../shared/protocol/match-actions.js";
import type { MatchAction, MatchActionType } from "../../shared/protocol/match-actions.js";
import { evaluateRulesetCompatibility } from "../../shared/protocol/ruleset-version.js";
import { getRoomFormat, isSupportedRoomFormat, ROOM_FORMATS } from "../../shared/protocol/room-formats.js";
import type { RoomFormatId, RoomSeat, RoomSideId } from "../../shared/protocol/room-formats.js";
import { GAME_VERSION, PUBLISHED_GAME_VERSIONS, normalizeGameVersion, UNVERSIONED_GAME_VERSION } from "../../shared/game-version.js";
import type { GameVersion } from "../../shared/game-version.js";
import { LEGACY_STATISTICS_VERSION, statisticsVersionGroup } from "../../shared/statistics-version.js";
import type { BattleState, LegacySeat } from "../../shared/protocol/battle-state.types.js";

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

const published: readonly GameVersion[] = PUBLISHED_GAME_VERSIONS;
const normalized: GameVersion | typeof UNVERSIONED_GAME_VERSION = normalizeGameVersion(input);
const group: GameVersion | typeof LEGACY_STATISTICS_VERSION = statisticsVersionGroup(GAME_VERSION);

declare const projection: BattleState;
if (projection.schema === "multi-fleet-v1") {
  const seats: readonly string[] = projection.seatOrder;
  const format: Exclude<RoomFormatId, "duel"> = projection.formatId;
  if (projection.phase === "finished") {
    if (projection.outcome.type === "draw") {
      const nobody: readonly [] = projection.outcome.winnerSeats;
      const side: null = projection.outcome.winnerSideId;
    } else {
      const firstWinner: string = projection.outcome.winnerSeats[0];
    }
  }
} else {
  const winner: LegacySeat | null = projection.winnerSeat;
  const hp: number = projection.teams.A.ships.main.hp;
}
