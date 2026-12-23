import type { RulePolicy } from "./rule-policy.js";
import type { Port, Range } from "./observation.types.js";

import type { Ship, ShipKey, Point, Estimate, Context, Contact } from "./observation.types.js";
import type { PlainData } from "../../../data/plain-data.js";

interface Methods {
  ownShip: typeof viewMethods.ownShip;
  fleetMembers: typeof viewMethods.fleetMembers;
  fleetEnergy: typeof viewMethods.fleetEnergy;
  visibleHostiles: typeof viewMethods.visibleHostiles;
  visibleHostilesBySeat: typeof viewMethods.visibleHostilesBySeat;
  hostileEffects: typeof viewMethods.hostileEffects;
  hasEffect: typeof viewMethods.hasEffect;
  clampX: typeof viewMethods.clampX;
  clampY: typeof viewMethods.clampY;
  zoneById: typeof viewMethods.zoneById;
  writeSplit: typeof commandsMethods.writeSplit;
  writeThrottle: typeof commandsMethods.writeThrottle;
  writeRoute: typeof commandsMethods.writeRoute;
  writeRouteEndpoint: typeof commandsMethods.writeRouteEndpoint;
  writeLaunchScout: typeof commandsMethods.writeLaunchScout;
  writeScoutMission: typeof commandsMethods.writeScoutMission;
  writeFlagshipSkill: typeof commandsMethods.writeFlagshipSkill;
  writeSubSkill: typeof commandsMethods.writeSubSkill;
  debugPoint: typeof debugStateMethods.debugPoint;
  debugPointMap: typeof debugStateMethods.debugPointMap;
  debugContact: typeof debugStateMethods.debugContact;
  debugThreatMap: typeof debugStateMethods.debugThreatMap;
  debugContext: typeof debugStateMethods.debugContext;
  debugDetachedPlan: typeof debugStateMethods.debugDetachedPlan;
  serializeDebugState: typeof debugStateMethods.serializeDebugState;
  energyProfile: typeof energyMethods.energyProfile;
  energyThrottleGearCap: typeof energyMethods.energyThrottleGearCap;
  energyAwareThrottleForShip: typeof energyMethods.energyAwareThrottleForShip;
  planEnergyThrottleCap: typeof energyMethods.planEnergyThrottleCap;
  energyRatioAfterSpend: typeof energyMethods.energyRatioAfterSpend;
  allowEnergyCommit: typeof energyMethods.allowEnergyCommit;
  selectEnemyFocus: typeof contextMethods.selectEnemyFocus;
  buildTacticalContext: typeof contextMethods.buildTacticalContext;
  splitUtilityForShip: typeof splitMethods.splitUtilityForShip;
  shouldSplit: typeof splitMethods.shouldSplit;
  likelyProbeZoneId: typeof scoutMethods.likelyProbeZoneId;
  pickScoutSourceKey: typeof scoutMethods.pickScoutSourceKey;
  planScoutDeployment: typeof scoutMethods.planScoutDeployment;
  shouldLaunchScout: typeof scoutMethods.shouldLaunchScout;
  shouldReserveEnergyForHaruhiFlagship: typeof scoutMethods.shouldReserveEnergyForHaruhiFlagship;
  characterSkillFacts: typeof skillsMethods.characterSkillFacts;
  usesAdvancedSkillCounterplay: typeof skillsMethods.usesAdvancedSkillCounterplay;
  incomingVisionWaveWillPurge: typeof skillsMethods.incomingVisionWaveWillPurge;
  shouldDelayFlagshipBuff: typeof skillsMethods.shouldDelayFlagshipBuff;
  shouldDelaySubBuff: typeof skillsMethods.shouldDelaySubBuff;
  shouldCastFlagshipSkill: typeof skillsMethods.shouldCastFlagshipSkill;
  shouldCastSubSkill: typeof skillsMethods.shouldCastSubSkill;
  chooseDetachedIntelLead: typeof detachedMethods.chooseDetachedIntelLead;
  detachedRetreatNeed: typeof detachedMethods.detachedRetreatNeed;
  planDetachedRoles: typeof detachedMethods.planDetachedRoles;
  computeDetachedDirective: typeof detachedMethods.computeDetachedDirective;
  combatCenter: typeof targetsMethods.combatCenter;
  computeRecoveryTarget: typeof targetsMethods.computeRecoveryTarget;
  computeSearchTarget: typeof targetsMethods.computeSearchTarget;
  computeSearchAssignments: typeof targetsMethods.computeSearchAssignments;
  computeSectorEncirclement: typeof targetsMethods.computeSectorEncirclement;
  computeMainTarget: typeof targetsMethods.computeMainTarget;
  engageTarget: typeof targetsMethods.engageTarget;
  sampleStuckState: typeof movementMethods.sampleStuckState;
  issueShipRoute: typeof movementMethods.issueShipRoute;
  executeOrbSteering: typeof movementMethods.executeOrbSteering;
  prepareMovement: typeof movementMethods.prepareMovement;
  executeMovement: typeof movementMethods.executeMovement;
}
type TargetData = Record<string, string | number | boolean | null | undefined> | null;
type ShipRef = Ship | ShipKey;
type SharedQueries = {
  ownShip(ship: ShipRef): Ship | null;
  debugPoint(point: Point | null): TargetData;
  debugContact(contact: Contact | null): TargetData;
  debugThreatMap(threats: Context["shipThreats"]): PlainData;
  debugContext(context: Context | null): PlainData;
  energyProfile(ship: ShipRef): Context["fleetEnergy"];
  energyThrottleGearCap(ship: ShipRef): number;
  energyRatioAfterSpend(ship: ShipRef, cost: number): number;
  selectEnemyFocus(main: Ship): Estimate | null;
  splitUtilityForShip(ship: Ship, context: Context): number;
  likelyProbeZoneId(focus: Estimate): number | null;
  shouldReserveEnergyForHaruhiFlagship(): boolean;
  characterSkillFacts(ship?: Ship | null): import("./characters/decision-view.js").Facts;
  usesAdvancedSkillCounterplay(): boolean;
  incomingVisionWaveWillPurge(ships: readonly Ship[], duration: number): boolean;
  shouldDelayFlagshipBuff(id: string, meta: { duration?: number } | null): boolean;
  shouldDelaySubBuff(ship: Ship, meta: { duration?: number } | null): boolean;
  chooseDetachedIntelLead(ships: readonly Ship[], enemy: Estimate, context: Context): Ship | null;
  detachedRetreatNeed(ship: Ship, enemy: Estimate, context: Context): number;
  computeRecoveryTarget(ship: Ship, enemy: Estimate): Point;
  issueShipRoute(ship: Ship, targetX: number, targetY: number, throttle: number, padding?: number): (Point & { throttle: number; padding: number; update: string }) | null;
};
type Facts = ReturnType<typeof createFactCalculations>;
type Method = keyof typeof POLICY_PROGRAM_INPUTS;
type Name = Method | keyof Facts;
type Operation = typeof OPERATIONS[number];
type Reads = Pick<RulePolicy, typeof READS[number]> & { port: Pick<Port, "submit">; rng: { range: Range } };
export type Read = <Key extends keyof Reads>(key: Key) => Reads[Key];
export type Invoke = <Key extends Operation>(key: Key, args: Parameters<RulePolicy[Key]>) => ReturnType<RulePolicy[Key]>;
type Commands = Extract<Method, `write${string}`>;
type Effect = Commands | "issueShipRoute" | "executeOrbSteering" | "executeMovement" | "computeSearchTarget" | "planMode";
type Use<Key> = Key extends Method ? Methods[Key] extends (inputs: infer _Inputs, ...args: infer Args) => infer Result
  ? (...args: Args) => Result : never
  : Key extends keyof Facts ? Facts[Key] : Key extends Operation ? RulePolicy[Key] : never;
export type Inputs<Key extends Method> = {
  readonly [Field in typeof POLICY_PROGRAM_INPUTS[Key][number]]: Field extends keyof Reads
    ? Key extends Effect ? Field extends "port" | "rng" ? Reads[Field] : () => Reads[Field] : Reads[Field]
    : Field extends keyof SharedQueries ? SharedQueries[Field] : Use<Field>;
};
export type ProgramArgs<Key extends Name> = Parameters<Use<Key>>;
type DynamicMethod = (...args: unknown[]) => unknown;

import { createFactCalculations } from "./fact-calculations.js";
import { POLICY_PROGRAM_INPUTS } from "./policy-inputs.js";
import { viewMethods } from "./view.js";
import { commandsMethods } from "./commands.js";
import { debugStateMethods } from "./debug-state.js";
import { energyMethods } from "./heuristics/energy.js";
import { contextMethods } from "./heuristics/context.js";
import { splitMethods } from "./heuristics/split.js";
import { scoutMethods } from "./heuristics/scout.js";
import { skillsMethods } from "./heuristics/skills.js";
import { detachedMethods } from "./heuristics/detached.js";
import { targetsMethods } from "./heuristics/targets.js";
import { movementMethods } from "./heuristics/movement.js";

const METHODS = Object.freeze({
  ...viewMethods,
  ...commandsMethods,
  ...debugStateMethods,
  ...energyMethods,
  ...contextMethods,
  ...splitMethods,
  ...scoutMethods,
  ...skillsMethods,
  ...detachedMethods,
  ...targetsMethods,
  ...movementMethods,
});
const READS = Object.freeze([
  "obs",
  "currentContext",
  "lastTacticalPlan",
  "rememberedMain",
  "rememberedContacts",
  "seat",
  "forwardSign",
  "mode",
  "modeTimer",
  "moveTimer",
  "scoutTimer",
  "flagshipTimer",
  "subTimers",
  "searchZoneId",
  "knownContactCount",
  "pendingContactCount",
  "lastScoutDecision",
  "scoutDoctrine",
  "lastFlagshipDecision",
  "lastSubSkillDecision",
  "lastSplitDecision",
  "params",
  "searchSweepSign",
  "profile",
  "stuckTimer",
  "lastMainPos",
  "koizumiOrbSteerTimer",
  "reactionMult",
] as const);
const OPERATIONS = Object.freeze([
  "ownShips",
  "ownShipById",
  "knownEnemyContacts",
  "primaryEnemyEstimate",
  "projectContact",
  "rememberedMainFor",
  "enemyHasUniformFireArcs",
  "predictEnemyVector",
  "planYukiDeployment",
  "beliefZoneWeights",
] as const);

// 查询算法没有动作端口、随机流或其他执行算法。每个执行入口只获得声明的副作用能力。
// 子调用总以自己的能力上下文运行，不能继承调用方的写权限。
export const POLICY_PROGRAM_EFFECTS = Object.freeze(Object.fromEntries(Object.entries({
  ...Object.fromEntries(Object.keys(commandsMethods).map((name) => [name, ["port"]])),
  issueShipRoute: ["writeRoute", "writeThrottle", "writeRouteEndpoint"],
  executeOrbSteering: ["issueShipRoute"],
  executeMovement: ["issueShipRoute", "computeSearchTarget", "rng"],
  computeSearchTarget: ["rng"],
  planMode: ["rng"],
}).map(([name, capabilities]) => [name, Object.freeze(capabilities)])));

export function createPolicyProgram(read: Read, invoke: Invoke) {
  let visionWaveBuffDeferrals = 0;
  const calculations = createFactCalculations(read, invoke);
  const contexts = new Map<string, object>();
  const evaluate = (name: Name, args: unknown[]) => {
    const result = Object.hasOwn(calculations, name) ? (calculations[name as keyof Facts] as DynamicMethod)(...args) : (METHODS[name as Method] as DynamicMethod)(contexts.get(name), ...args);
    if (name === "incomingVisionWaveWillPurge" && result) visionWaveBuffDeferrals += 1;
    return result;
  };
  for (const name of Object.keys(METHODS) as Method[]) {
    const context = Object.create(null);
    for (const input of POLICY_PROGRAM_INPUTS[name]) {
      const effects = POLICY_PROGRAM_EFFECTS[name] || [];
      if (input === "port" || input === "rng" || Object.hasOwn(POLICY_PROGRAM_EFFECTS, input)) {
        if (!effects.includes(input)) throw new Error(`策略计算 ${name} 未声明执行能力 ${input}`);
      }
      if ((READS as readonly string[]).includes(input)) {
        if (Object.hasOwn(POLICY_PROGRAM_EFFECTS, name)) context[input] = () => read(input as keyof Reads);
        else Object.defineProperty(context, input, { get: () => read(input as keyof Reads) });
      } else if (input === "port" || input === "rng") Object.defineProperty(context, input, { get: () => read(input as keyof Reads) });
      else if ((OPERATIONS as readonly string[]).includes(input)) context[input] = (...args: unknown[]) => (invoke as DynamicMethod)(input, args);
      else if (Object.hasOwn(METHODS, input) || Object.hasOwn(calculations, input)) context[input] = (...args: unknown[]) => evaluate(input as Name, args);
      else throw new Error(`策略计算 ${name} 存在未知输入 ${input}`);
    }
    contexts.set(name, Object.freeze(context));
  }
  return Object.freeze({
    get metrics() { return Object.freeze({ visionWaveBuffDeferrals }); },
    run<Key extends Name>(name: Key, ...args: ProgramArgs<Key>): ReturnType<Use<Key>> {
      if (!Object.hasOwn(METHODS, name) && !Object.hasOwn(calculations, name)) throw new Error(`未声明的策略计算：${name}`);
      return evaluate(name, args) as ReturnType<Use<Key>>;
    },
  });
}
