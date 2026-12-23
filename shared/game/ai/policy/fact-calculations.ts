import type { AiParams, Point, Ship, Contact, Estimate, Context } from "./observation.types.js";
import type { Read, Invoke } from "./policy-program.js";
import * as geometry from "./algorithms/geometry.js";
import * as evaluation from "./algorithms/evaluation.js";
import { scoreMode, planMode } from "./algorithms/mode.js";

// 唯一采样边界：纯算法收到普通数据，不取得策略查询、动作端口或整个策略对象。
export function createFactCalculations(read: Read, invoke: Invoke) {
  const value = () => read("params").value;
  const world = () => read("obs").world;
  const friendly = () => {
    const self = read("obs").self;
    return { valueParams: value(), ships: invoke("ownShips", []), wingmen: self.wingmen, scouts: self.scouts };
  };
  const contacts = (maxAge: number) => ({ valueParams: value(), contacts: invoke("knownEnemyContacts", [{ maxAge }]) });
  const arcs = (contact: Contact | null = null) => {
    const obs = read("obs");
    const enemyUniform = obs.privileged
      ? Boolean(obs.privileged.enemyHasKyonFlagship)
      : Boolean(invoke("enemyHasUniformFireArcs", [contact]));
    return { worldSize: obs.world.size, ownUniform: obs.self.flags.kyonFlagship, enemyUniform };
  };
  return Object.freeze({
    zoneForPoint: (x: number, y: number) => geometry.zoneForPoint(world().zones, x, y),
    zoneCenter: (id: number) => geometry.zoneCenter(world().zones, id),
    safeRoutePadding: (extra?: number) => geometry.safeRoutePadding(world().size, extra),
    edgePressure: (ship: Ship) => geometry.edgePressure(world().size, ship),
    stableNoise: geometry.stableNoise,
    pointEdgeClearance: (x: number, y: number) => geometry.pointEdgeClearance(world().size, x, y),
    arcDensityFromState: geometry.arcDensityFromState,
    broadsideIntentAngle: geometry.broadsideIntentAngle,
    contactHpRatio: (contact: Contact) => evaluation.contactHpRatio(value(), contact),
    contactCombatValue: (contact: Contact) => evaluation.contactCombatValue(value(), contact),
    shipCombatValue: (ship: Ship) => evaluation.shipCombatValue(value(), ship),
    friendlyPowerAround: (x: number, y: number, radius?: number) => evaluation.friendlyPowerAround(friendly(), x, y, radius),
    enemyThreatAround: (x: number, y: number, radius?: number, maxAge = 8) => evaluation.enemyThreatAround(contacts(maxAge), x, y, radius),
    enemyIsolationScore: (contact: Contact, maxAge = 6) => evaluation.enemyIsolationScore(contacts(maxAge), contact),
    estimateVisionRange: evaluation.estimateVisionRange,
    shipVitality: (ship: Ship) => evaluation.shipVitality(value(), ship),
    shipThreatSnapshot: (ship: Ship, maxAge = 7) => evaluation.shipThreatSnapshot({ ...friendly(), ...contacts(maxAge) }, ship),
    escapeTargetForShip: (ship: Ship, x: number, y: number, maxAge = 7) => evaluation.escapeTargetForShip({ ...contacts(maxAge), worldSize: world().size }, ship, x, y),
    evaluateArcExchange: (ship: Ship, enemyEstimate: Estimate, candidate: Point, exposureWeight?: number) => evaluation.evaluateArcExchange(arcs(enemyEstimate), ship, enemyEstimate, candidate, exposureWeight),
    preferredFlankSign: (main: Ship, contact: Contact) => evaluation.preferredFlankSign({ ...arcs(contact), searchSign: read("searchSweepSign") }, main, contact),
    scoreMode: (mode: string, context: Context) => scoreMode(read("params").mode, mode, context),
    planMode: (context: Context) => planMode({ modeParams: read("params").mode, currentMode: read("mode"), currentTimer: read("modeTimer") }, context, read("rng").range),
  });
}
