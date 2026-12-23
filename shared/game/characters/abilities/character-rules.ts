import type { Ship } from "../../model/ship.js";
import type { Team } from "../../model/team.js";
import type { Rules, RamProfile } from "../assembly/types.js";
import { sampleAttributeFacts, sampleControlFacts, sampleImmunityFacts, sampleDamageFacts } from "./attribute-facts.js";
import { evaluateAttribute, evaluateControl, evaluateDamageImmunity, evaluateDamageTaken, evaluateFlightSpeed, evaluateMinimumSpeed } from "./attribute-evaluation.js";
import { CHARACTER_EXTENSIONS } from "../assembly/registry.js";
import { composeCapabilities, compileHooks, compileTimedAttributes } from "../assembly/extension-contract.js";

const timedAttributes = compileTimedAttributes(CHARACTER_EXTENSIONS);

const queries = compileHooks(CHARACTER_EXTENSIONS.map((extension) => ({ hooks: extension.queries })), ["barrierRamProfile", "fireRate", "hullCollision", "broadcast"]);

const sharedRules = Object.freeze({
  barrierRamProfile: (...args: [Ship, Team, Ship]) => queries.first<RamProfile | null>("barrierRamProfile", null, ...args),
  effectiveFireRate: (ship: Ship) => queries.reduce("fireRate", ship.statWithBuffs("fireRate", ship.base.fireRate), ship),
  participatesInHullCollision: (ship: Ship) => !ship.forcedKnockback && queries.all("hullCollision", ship).every(Boolean),
  broadcastShips: (team: Team) => queries.all("broadcast", team).flat() as Ship[],
  controlStopsFlight(ship: Ship) {
    return evaluateControl(sampleControlFacts(ship), ship.isControlImmune()).stopsFlight;
  },
  controlLocked(ship: Ship) {
    return evaluateControl(sampleControlFacts(ship), ship.isControlImmune()).locked;
  },
  silenced(ship: Ship) {
    return evaluateControl(sampleControlFacts(ship), ship.isControlImmune()).silenced;
  },
  controlImmune(ship: Ship) {
    return ship.isKoizumiOrbActive();
  },
  damageImmune(ship: Ship) {
    return evaluateDamageImmunity(sampleImmunityFacts(ship), ship.isKoizumiOrbActive());
  },
  statWithBuffs(ship: Ship, statKey: string, baseValue: number) {
    return evaluateAttribute(sampleAttributeFacts(ship), statKey, baseValue, timedAttributes);
  },
  effectiveSpeed(ship: Ship) {
    const speeds = ship.team.fleetMembersForShip(ship).map((member) =>
      evaluateAttribute(sampleAttributeFacts(member), "speed", member.base.speed, timedAttributes));
    return evaluateFlightSpeed(sampleControlFacts(ship), speeds, ship.isControlImmune());
  },
  minimumFlightSpeed(ship: Ship) {
    return evaluateMinimumSpeed(sampleAttributeFacts(ship), timedAttributes);
  },
  damageTakenMultiplier(ship: Ship) {
    return evaluateDamageTaken(sampleDamageFacts(ship));
  },
});

export const CHARACTER_RULES = Object.freeze({ ...composeCapabilities<typeof sharedRules & Rules>([{ capabilities: sharedRules }, ...CHARACTER_EXTENSIONS.map((extension) => ({ capabilities: extension.rules }))]) });
