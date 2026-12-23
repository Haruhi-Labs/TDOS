import type { ScoutPlan, ScoutInput } from "./tactics/yuki-scout.js";
import type { AiParams, AiAction, SubKey, Point, Ship, Observation, Port, PolicyOptions, Contact, Estimate, Context } from "./observation.types.js";
type TacticalPlan = Record<string, import("../../../data/plain-data.js").PlainData>;
type ScoutDecision = { action: string; zoneId: number | null; launched: boolean; urgent: boolean; at: number };
type SplitDecision = { attempt1: boolean; attempt2: boolean; acted: readonly number[]; level: number; at: number };
import type { ProgramArgs, Read, Invoke } from "./policy-program.js";
import { createPolicyProgram } from "./policy-program.js";
import { copyPlainData, freezePlainData } from "../../../data/plain-data.js";
// 规则策略：只通过端口读取观测、提交动作，数值来自参数表，随机取自分配的随机流。
// 本文件编排阶段并持有移动计划；情报、搜索、侦察和技能调度由各组件独占，启发式阶段读取策略上下文。
import { SCOUT_LAUNCH_COST } from "../../rules/combat-rules.js";
import { normalizeAiDifficulty, resolveAiParams } from "../params/index.js";
import { ScoutDoctrine } from "./tactics/yuki-scout.js";
import { isMultiFleetObservation, ObservationView, resolveCommandShip } from "./observation-view.js";
import { IntelTracker } from "./state/intel-tracker.js";
import { SearchNavigation } from "./state/search-navigation.js";
import { SearchBelief } from "./state/belief.js";
import { characterDecisionInput } from "./characters/decision-view.js";
import { SkillDecisionCycle } from "./state/skill-decision-cycle.js";

function computeInitialForwardSign(seat: string, obs: Observation) {
  if (seat === "A") return 1;
  if (seat === "B") return -1;
  const main = obs.self.ships.main;
  const cosFacing = Math.cos(Number(main.angle) || 0);
  if (Math.abs(cosFacing) > 0.15) {
    return cosFacing > 0 ? 1 : -1;
  }
  const center = obs.world.size * 0.5;
  if (Math.abs(main.x - center) > 1) {
    return main.x < center ? 1 : -1;
  }
  return Math.sin(Number(main.angle) || 0) >= 0 ? 1 : -1;
}

function buildMultiFleetSearchPriors(obs: Observation, publicSpawns: readonly Point[] | null, padding: number) {
  const worldSize = obs.world.size;
  const main = obs.self.ships.main;
  const clampCoord = (value: number) => Math.min(worldSize - padding, Math.max(padding, value));
  const oppX = clampCoord(worldSize - main.x);
  const oppY = clampCoord(worldSize - main.y);
  if (Array.isArray(publicSpawns) && publicSpawns.length > 0) {
    const priors = publicSpawns
      .filter((item) => item && Number.isFinite(item.x) && Number.isFinite(item.y))
      .map((item) => ({ x: clampCoord(item.x), y: clampCoord(item.y), weight: 1 }));
    if (priors.length > 0) {
      let bestPoint = priors[0];
      let bestDist = Infinity;
      for (const point of priors) {
        const d = Math.hypot(point.x - oppX, point.y - oppY);
        if (d < bestDist) {
          bestDist = d;
          bestPoint = point;
        }
      }
      return { priors, initialPoint: { x: bestPoint.x, y: bestPoint.y } };
    }
  }
  const center = worldSize * 0.5;
  const baseAngle = Math.atan2(main.y - center, main.x - center);
  const ringRadius = worldSize * 0.32;
  const ringPoint = (offset: number, weight: number) => ({
    x: clampCoord(center + Math.cos(baseAngle + offset) * ringRadius),
    y: clampCoord(center + Math.sin(baseAngle + offset) * ringRadius),
    weight,
  });
  return {
    priors: [
      { x: oppX, y: oppY, weight: 1.0 },
      ringPoint(Math.PI + Math.PI / 3, 0.78),
      ringPoint(Math.PI - Math.PI / 3, 0.78),
      { x: center, y: center, weight: 0.62 },
      ringPoint(Math.PI / 2, 0.45),
      ringPoint(-Math.PI / 2, 0.45),
    ],
    initialPoint: { x: oppX, y: oppY },
  };
}

export class RulePolicy {
  #program;
  #moveTimer: number;
  get moveTimer() { return this.#moveTimer; }
  #koizumiOrbSteerTimer: number;
  get koizumiOrbSteerTimer() { return this.#koizumiOrbSteerTimer; }
  #scoutTimer: number;
  get scoutTimer() { return this.#scoutTimer; }
  #modeTimer: number;
  get modeTimer() { return this.#modeTimer; }
  #mode: string;
  get mode() { return this.#mode; }
  #lastMainPos: Point;
  get lastMainPos() { return this.#lastMainPos; }
  #stuckTimer: number;
  get stuckTimer() { return this.#stuckTimer; }
  #lastTacticalPlan!: TacticalPlan;
  get lastTacticalPlan() { return this.#lastTacticalPlan; }
  #lastScoutDecision!: ScoutDecision;
  get lastScoutDecision() { return this.#lastScoutDecision; }
  #lastSplitDecision!: SplitDecision;
  get lastSplitDecision() { return this.#lastSplitDecision; }
  #currentContext!: Context | null;
  get currentContext() { return this.#currentContext; }
  #paramSpec: import("./observation.types.js").AiParamSpec;
  get paramSpec() { return this.#paramSpec; }
  #params!: AiParams;
  get params() { return this.#params; }
  #profile!: AiParams["profile"];
  get profile() { return this.#profile; }
  #difficulty!: string;
  get difficulty() { return this.#difficulty; }
  #reactionMult!: number;
  get reactionMult() { return this.#reactionMult; }
  #replanMult!: number;
  get replanMult() { return this.#replanMult; }
  #rng;
  #port: Port;
  #seat;
  get seat() { return this.#seat; }
  #forwardSign;
  get forwardSign() { return this.#forwardSign; }
  ownShip(...args: ProgramArgs<"ownShip">) { return this.#program.run("ownShip", ...args); }
  fleetMembers(...args: ProgramArgs<"fleetMembers">) { return this.#program.run("fleetMembers", ...args); }
  fleetEnergy(...args: ProgramArgs<"fleetEnergy">) { return this.#program.run("fleetEnergy", ...args); }
  hasEffect(...args: ProgramArgs<"hasEffect">) { return this.#program.run("hasEffect", ...args); }
  clampX(...args: ProgramArgs<"clampX">) { return this.#program.run("clampX", ...args); }
  clampY(...args: ProgramArgs<"clampY">) { return this.#program.run("clampY", ...args); }
  zoneById(...args: ProgramArgs<"zoneById">) { return this.#program.run("zoneById", ...args); }
  writeSplit(...args: ProgramArgs<"writeSplit">) { return this.#program.run("writeSplit", ...args); }
  writeThrottle(...args: ProgramArgs<"writeThrottle">) { return this.#program.run("writeThrottle", ...args); }
  writeRoute(...args: ProgramArgs<"writeRoute">) { return this.#program.run("writeRoute", ...args); }
  writeRouteEndpoint(...args: ProgramArgs<"writeRouteEndpoint">) { return this.#program.run("writeRouteEndpoint", ...args); }
  writeLaunchScout(...args: ProgramArgs<"writeLaunchScout">) { return this.#program.run("writeLaunchScout", ...args); }
  writeScoutMission(...args: ProgramArgs<"writeScoutMission">) { return this.#program.run("writeScoutMission", ...args); }
  writeFlagshipSkill(...args: ProgramArgs<"writeFlagshipSkill">) { return this.#program.run("writeFlagshipSkill", ...args); }
  writeSubSkill(...args: ProgramArgs<"writeSubSkill">) { return this.#program.run("writeSubSkill", ...args); }
  debugPoint(...args: ProgramArgs<"debugPoint">) { return this.#program.run("debugPoint", ...args); }
  debugPointMap(...args: ProgramArgs<"debugPointMap">) { return this.#program.run("debugPointMap", ...args); }
  debugContact(...args: ProgramArgs<"debugContact">) { return this.#program.run("debugContact", ...args); }
  debugThreatMap(...args: ProgramArgs<"debugThreatMap">) { return this.#program.run("debugThreatMap", ...args); }
  debugContext(...args: ProgramArgs<"debugContext">) { return this.#program.run("debugContext", ...args); }
  debugDetachedPlan(...args: ProgramArgs<"debugDetachedPlan">) { return this.#program.run("debugDetachedPlan", ...args); }
  serializeDebugState(...args: ProgramArgs<"serializeDebugState">) { return this.#program.run("serializeDebugState", ...args); }
  zoneForPoint(...args: ProgramArgs<"zoneForPoint">) { return this.#program.run("zoneForPoint", ...args); }
  zoneCenter(...args: ProgramArgs<"zoneCenter">) { return this.#program.run("zoneCenter", ...args); }
  safeRoutePadding(...args: ProgramArgs<"safeRoutePadding">) { return this.#program.run("safeRoutePadding", ...args); }
  edgePressure(...args: ProgramArgs<"edgePressure">) { return this.#program.run("edgePressure", ...args); }
  stableNoise(...args: ProgramArgs<"stableNoise">) { return this.#program.run("stableNoise", ...args); }
  pointEdgeClearance(...args: ProgramArgs<"pointEdgeClearance">) { return this.#program.run("pointEdgeClearance", ...args); }
  arcDensityFromState(...args: ProgramArgs<"arcDensityFromState">) { return this.#program.run("arcDensityFromState", ...args); }
  broadsideIntentAngle(...args: ProgramArgs<"broadsideIntentAngle">) { return this.#program.run("broadsideIntentAngle", ...args); }
  contactHpRatio(...args: ProgramArgs<"contactHpRatio">) { return this.#program.run("contactHpRatio", ...args); }
  contactCombatValue(...args: ProgramArgs<"contactCombatValue">) { return this.#program.run("contactCombatValue", ...args); }
  shipCombatValue(...args: ProgramArgs<"shipCombatValue">) { return this.#program.run("shipCombatValue", ...args); }
  friendlyPowerAround(...args: ProgramArgs<"friendlyPowerAround">) { return this.#program.run("friendlyPowerAround", ...args); }
  enemyThreatAround(...args: ProgramArgs<"enemyThreatAround">) { return this.#program.run("enemyThreatAround", ...args); }
  enemyIsolationScore(...args: ProgramArgs<"enemyIsolationScore">) { return this.#program.run("enemyIsolationScore", ...args); }
  estimateVisionRange(...args: ProgramArgs<"estimateVisionRange">) { return this.#program.run("estimateVisionRange", ...args); }
  shipVitality(...args: ProgramArgs<"shipVitality">) { return this.#program.run("shipVitality", ...args); }
  shipThreatSnapshot(...args: ProgramArgs<"shipThreatSnapshot">) { return this.#program.run("shipThreatSnapshot", ...args); }
  escapeTargetForShip(...args: ProgramArgs<"escapeTargetForShip">) { return this.#program.run("escapeTargetForShip", ...args); }
  evaluateArcExchange(...args: ProgramArgs<"evaluateArcExchange">) { return this.#program.run("evaluateArcExchange", ...args); }
  preferredFlankSign(...args: ProgramArgs<"preferredFlankSign">) { return this.#program.run("preferredFlankSign", ...args); }
  energyProfile(...args: ProgramArgs<"energyProfile">) { return this.#program.run("energyProfile", ...args); }
  energyThrottleGearCap(...args: ProgramArgs<"energyThrottleGearCap">) { return this.#program.run("energyThrottleGearCap", ...args); }
  energyAwareThrottleForShip(...args: ProgramArgs<"energyAwareThrottleForShip">) { return this.#program.run("energyAwareThrottleForShip", ...args); }
  enforceEnergyThrottleCaps() {
    for (const ship of Object.values(this.obs.self.ships)) {
      const order = this.#program.run("planEnergyThrottleCap", ship);
      if (order) this.writeThrottle(order.shipKey, order.throttle);
    }
  }
  energyRatioAfterSpend(...args: ProgramArgs<"energyRatioAfterSpend">) { return this.#program.run("energyRatioAfterSpend", ...args); }
  allowEnergyCommit(...args: ProgramArgs<"allowEnergyCommit">) { return this.#program.run("allowEnergyCommit", ...args); }
  selectEnemyFocus(...args: ProgramArgs<"selectEnemyFocus">) { return this.#program.run("selectEnemyFocus", ...args); }
  buildTacticalContext(...args: ProgramArgs<"buildTacticalContext">) { return this.#program.run("buildTacticalContext", ...args); }
  splitUtilityForShip(...args: ProgramArgs<"splitUtilityForShip">) { return this.#program.run("splitUtilityForShip", ...args); }
  shouldSplit(...args: ProgramArgs<"shouldSplit">) { return this.#program.run("shouldSplit", ...args); }
  scoreMode(...args: ProgramArgs<"scoreMode">) { return this.#program.run("scoreMode", ...args); }
  likelyProbeZoneId(...args: ProgramArgs<"likelyProbeZoneId">) { return this.#program.run("likelyProbeZoneId", ...args); }
  pickScoutSourceKey(...args: ProgramArgs<"pickScoutSourceKey">) { return this.#program.run("pickScoutSourceKey", ...args); }
  planScoutDeployment(...args: ProgramArgs<"planScoutDeployment">) { return this.#program.run("planScoutDeployment", ...args); }
  shouldLaunchScout(...args: ProgramArgs<"shouldLaunchScout">) { return this.#program.run("shouldLaunchScout", ...args); }
  shouldReserveEnergyForHaruhiFlagship(...args: ProgramArgs<"shouldReserveEnergyForHaruhiFlagship">) { return this.#program.run("shouldReserveEnergyForHaruhiFlagship", ...args); }
  characterSkillFacts(...args: ProgramArgs<"characterSkillFacts">) { return this.#program.run("characterSkillFacts", ...args); }
  usesAdvancedSkillCounterplay(...args: ProgramArgs<"usesAdvancedSkillCounterplay">) { return this.#program.run("usesAdvancedSkillCounterplay", ...args); }
  incomingVisionWaveWillPurge(...args: ProgramArgs<"incomingVisionWaveWillPurge">) { return this.#program.run("incomingVisionWaveWillPurge", ...args); }
  shouldDelayFlagshipBuff(...args: ProgramArgs<"shouldDelayFlagshipBuff">) { return this.#program.run("shouldDelayFlagshipBuff", ...args); }
  shouldDelaySubBuff(...args: ProgramArgs<"shouldDelaySubBuff">) { return this.#program.run("shouldDelaySubBuff", ...args); }
  shouldCastFlagshipSkill(...args: ProgramArgs<"shouldCastFlagshipSkill">) { return this.#program.run("shouldCastFlagshipSkill", ...args); }
  shouldCastSubSkill(...args: ProgramArgs<"shouldCastSubSkill">) { return this.#program.run("shouldCastSubSkill", ...args); }
  chooseDetachedIntelLead(...args: ProgramArgs<"chooseDetachedIntelLead">) { return this.#program.run("chooseDetachedIntelLead", ...args); }
  detachedRetreatNeed(...args: ProgramArgs<"detachedRetreatNeed">) { return this.#program.run("detachedRetreatNeed", ...args); }
  planDetachedRoles(...args: ProgramArgs<"planDetachedRoles">) { return this.#program.run("planDetachedRoles", ...args); }
  computeDetachedDirective(...args: ProgramArgs<"computeDetachedDirective">) { return this.#program.run("computeDetachedDirective", ...args); }
  combatCenter(...args: ProgramArgs<"combatCenter">) { return this.#program.run("combatCenter", ...args); }
  computeRecoveryTarget(...args: ProgramArgs<"computeRecoveryTarget">) { return this.#program.run("computeRecoveryTarget", ...args); }
  computeSearchTarget(...args: ProgramArgs<"computeSearchTarget">) { return this.#program.run("computeSearchTarget", ...args); }
  computeSearchAssignments(...args: ProgramArgs<"computeSearchAssignments">) { return this.#program.run("computeSearchAssignments", ...args); }
  computeSectorEncirclement(...args: ProgramArgs<"computeSectorEncirclement">) { return this.#program.run("computeSectorEncirclement", ...args); }
  computeMainTarget(...args: ProgramArgs<"computeMainTarget">) { return this.#program.run("computeMainTarget", ...args); }
  engageTarget(...args: ProgramArgs<"engageTarget">) { return this.#program.run("engageTarget", ...args); }
  issueShipRoute(...args: ProgramArgs<"issueShipRoute">) { return this.#program.run("issueShipRoute", ...args); }


  #observationView = new ObservationView();
  ownShips() { return this.#observationView.ships(this.obs); }
  ownShipById(id: number) { return this.#observationView.ship(this.obs, id); }
  get visibleIds() { return this.#observationView.visible(this.obs); }

  #search: SearchNavigation;
  get searchZoneId() { return this.#search.state.zoneId; }
  get searchSweepSign() { return this.#search.state.sweepSign; }
  #searchInput(main: Ship, focus: Estimate | null) {
    const peak = focus?.visible && focus.zoneId ? null : this.beliefPeak();
    return {
      main, focus, peak, peakZoneId: peak ? this.zoneForPoint(peak.x, peak.y)?.id : null,
      zones: this.obs.world.zones, now: this.obs.time,
      arrivalRadius: this.#profile.searchArrivalRadius, advanceWindow: this.#profile.searchAdvanceWindow,
    };
  }
  acquireSearchCenter(main: Ship, focus: Estimate | null = null) {
    return this.#search.planCenter(this.#searchInput(main, focus)).point;
  }
  advanceSearchCenter(main: Ship, focus: Estimate) {
    return this.#search.consume(this.#search.planCenter(this.#searchInput(main, focus))).point;
  }
  #scoutSearchPlan(main: Ship, enemyEstimate: Estimate | null) {
    const focus = enemyEstimate || this.primaryEnemyEstimate();
    const probeZoneId = focus?.zoneId ? this.likelyProbeZoneId(focus) : null;
    const input = focus?.zoneId && (focus.visible || focus.age <= 12)
      ? { focus } : this.#searchInput(main, focus);
    return this.#search.planScout({
      ...input, probeZoneId,
      visibleNoise: focus?.visible ? this.stableNoise(Math.round(this.obs.time * 10), focus.zoneId) : 1,
      recentNoise: !focus?.visible && probeZoneId ? this.stableNoise(Math.round(this.obs.time * 8), probeZoneId) : 1,
    });
  }
  pickScoutZoneId(main: Ship, focus: Estimate | null = null) { return this.#scoutSearchPlan(main, focus).zoneId; }
  #selectScoutZone(main: Ship, focus: Estimate | null) { return this.#search.consume(this.#scoutSearchPlan(main, focus)).zoneId; }

  chooseMode(context: Context) {
    const result = this.#program.run("planMode", context);
    this.#mode = result.mode; this.#modeTimer = result.modeTimer;
    return this.#mode;
  }
  evaluateSplit(elapsed: number, context: Context | null) {
    const acted = [];
    const attempt1 = this.shouldSplit(1, context, elapsed);
    if (attempt1 && this.writeSplit(1)) acted.push(1);
    // 第二次规划必须消费第一次动作之后的观测，不能提前批量规划两次分离。
    const attempt2 = this.shouldSplit(2, context, elapsed);
    if (attempt2 && this.writeSplit(2)) acted.push(2);
    this.#lastSplitDecision = freezePlainData({ attempt1, attempt2, acted, level: this.obs.self.splitLevel, at: elapsed });
  }
  updateStuckState(dt: number) {
    const result = this.#program.run("sampleStuckState", dt);
    this.#stuckTimer = result.stuckTimer; this.#lastMainPos = freezePlainData(copyPlainData(result.lastMainPos));
  }
  steerActiveKoizumiOrbs(context = this.#currentContext) {
    const timer = this.#program.run("executeOrbSteering", context);
    if (timer !== undefined) this.#koizumiOrbSteerTimer = timer;
  }
  issueMovement(context = this.#currentContext) {
    const prepared = this.#program.run("prepareMovement", context);
    if (!prepared) return;
    const searchCenter = this.advanceSearchCenter(prepared.main, prepared.enemyEstimate);
    const mode = this.chooseMode(prepared.tactical);
    const result = this.#program.run("executeMovement", prepared, searchCenter, mode);
    if (result) this.#lastTacticalPlan = freezePlainData(copyPlainData(result));
  }

  scheduleDecision(kind: string, delay: number) {
    if (!Number.isFinite(delay)) throw new Error("策略调度时间必须有限");
    if (kind === "movement") this.#moveTimer = delay;
    else if (kind === "orb") this.#koizumiOrbSteerTimer = delay;
    else if (kind === "scout") this.#scoutTimer = delay;
    else if (kind === "mode") this.#modeTimer = delay;
    else throw new Error("未知的策略调度类别");
  }
  pinMode(mode: string, duration: number) {
    if (!["harvest", "regroup", "kite", "collapse", "broadside", "cutoff", "press", "recover", "search"].includes(mode)) throw new Error("未知的战术模式");
    this.#mode = mode; this.scheduleDecision("mode", duration);
  }

  #skillCycle;
  #intel: IntelTracker;
  #belief: SearchBelief;
  #scouting = new ScoutDoctrine();
  get scoutDoctrine() { return this.#scouting.snapshot; }
  get rememberedMain() { return this.#intel.rememberedMainFor(this.#currentContext?.focus); }
  get rememberedContacts() { return this.#intel.contacts; }
  get knownContactCount() { return this.#intel.contactCount; }
  get pendingContactCount() { return this.#intel.pendingCount; }

  // port 是 AI 与对局之间的唯一通道：port.observe() 读取观测，port.submit(action) 提交动作。
  // params 指定难度、预设与覆盖：{ difficulty, preset, overrides }。
  constructor(port: Port, { rng, params }: PolicyOptions = {} as PolicyOptions) {
    const commands = Object.freeze({ submit: (action: AiAction) => port.submit(action) });
    this.#program = createPolicyProgram(((key) => key === "port" ? commands : key === "rng" ? this.#rng : this[key as keyof RulePolicy]) as Read, ((key, args) => (this[key] as (...values: unknown[]) => unknown)(...args)) as Invoke);
    this.#port = port;
    this.#seat = port.seat;
    this.#forwardSign = computeInitialForwardSign(this.#seat, this.obs);
    // 每席 AI 使用对局分配的随机流；未带种子的对局里它就是环境随机源。
    this.#rng = Object.freeze({ range: (...args: [number, number]) => rng.range(...args) });
    // 决策用到的全部数值都来自参数表；难度与旧版对照是其上的覆盖层。
    this.#paramSpec = freezePlainData(copyPlainData({ difficulty: "master", preset: null, overrides: null, ...(params || {}) }));
    this.applyParamSpec();

    this.#moveTimer = 0;
    this.#koizumiOrbSteerTimer = 0;
    this.#scoutTimer = this.obs.self.flags.yukiFlagship ? 0.55 : this.#profile.initialScoutTimer;
    // 春日第一次立即检查；其余角色保持原开局观察窗。
    this.#skillCycle = new SkillDecisionCycle({
      flagship: this.obs.self.loadout.main === "haruhi" ? 0 : this.#profile.initialFlagshipTimer,
      sub1: this.#profile.initialSubTimers.sub1, sub2: this.#profile.initialSubTimers.sub2,
      now: this.obs.time,
    });
    this.#modeTimer = 0;
    this.#mode = "press";

    this.#lastMainPos = freezePlainData(copyPlainData({
      x: this.obs.self.ships.main.x,
      y: this.obs.self.ships.main.y,
    }));
    this.#stuckTimer = 0;

    let spawnZone;
    if (isMultiFleetObservation(this.obs)) {
      const publicSpawns = typeof this.#port.enemySpawns === "function"
        ? this.#port.enemySpawns()
        : (this.obs.publicEnemySpawns || null);
      const { priors, initialPoint } = buildMultiFleetSearchPriors(
        this.obs,
        publicSpawns,
        this.safeRoutePadding(),
      );
      spawnZone = this.zoneForPoint(initialPoint.x, initialPoint.y);
      this.#search = new SearchNavigation(spawnZone.id, this.obs.time);
      this.#belief = new SearchBelief(this.obs.world.size, priors);
      this.#intel = new IntelTracker({
        observe: () => this.obs,
        parameters: () => ({ params: this.#params, profile: this.#profile, reactionMult: this.#reactionMult }),
        contactZone: (zoneId: number) => this.#search.contact(zoneId),
        searchPriorPoint: () => this.beliefPeak() || initialPoint,
      }, null, { searchPrior: initialPoint });
    } else {
      const enemyMain = this.#port.enemySpawn();
      spawnZone = this.zoneForPoint(enemyMain.x, enemyMain.y);
      this.#search = new SearchNavigation(spawnZone.id, this.obs.time);
      this.#intel = new IntelTracker({
        observe: () => this.obs,
        parameters: () => ({ params: this.#params, profile: this.#profile, reactionMult: this.#reactionMult }),
        contactZone: (zoneId: number) => this.#search.contact(zoneId),
      }, enemyMain);
      // 情报占据图(belief)：像人一样推理敌人位置——持续预测(向外扩散可能区)、排除(己方视野
      // 看过且无敌的区清零)、缩小到最高概率未排除区去搜。初始以敌出生点为峰。
      this.#belief = new SearchBelief(this.obs.world.size, enemyMain);
    }
    this.#lastTacticalPlan = freezePlainData(copyPlainData({
      focus: this.debugContact(this.rememberedMain),
      searchCenter: this.debugPoint(this.zoneCenter(spawnZone.id)),
      combatCenter: null,
      searchAssignments: null,
      sectorPlan: null,
      detachedPlan: null,
      orders: {},
      useSearchSectorPlan: false,
      shouldUseDetachedRoles: false,
    }));
    this.#lastScoutDecision = freezePlainData(copyPlainData({
      action: "idle",
      zoneId: spawnZone.id,
      launched: false,
      urgent: false,
      at: this.obs.time,
    }));
    this.#lastSplitDecision = freezePlainData(copyPlainData({
      attempt1: false,
      attempt2: false,
      acted: [],
      level: this.obs.self.splitLevel,
      at: this.obs.time,
    }));
  }

  get flagshipTimer() { return this.#skillCycle.timers.flagship; }
  get subTimers() {
    const { sub1, sub2 } = this.#skillCycle.timers;
    return Object.freeze({ sub1, sub2 });
  }
  get lastFlagshipDecision() { return this.#skillCycle.decisions.flagship; }
  get lastSubSkillDecision() {
    const { sub1, sub2 } = this.#skillCycle.decisions;
    return Object.freeze({ sub1, sub2 });
  }
  scheduleSkillDecision(key: SubKey | "flagship", delay: number) { this.#skillCycle.schedule(key, delay); }

  tryFlagshipSkill(context = this.#currentContext) {
    if (this.flagshipTimer > 0) return;
    const estimate = context?.focus || this.primaryEnemyEstimate();
    this.#skillCycle.tryFlagship(characterDecisionInput({
      T: this.#params.skills.flagshipTimers, now: this.obs.time,
      characterId: this.obs.self.loadout.main, estimate, context,
    }), {
      shouldCast: () => this.shouldCastFlagshipSkill(estimate, context),
      cast: () => this.writeFlagshipSkill(),
      cooldown: () => this.obs.self.cooldowns.flagship,
      randomRange: (min: number, max: number) => this.#rng.range(min, max),
      describeTarget: (target) => this.debugContact(target),
    });
  }

  trySubSkill(shipKey: SubKey, context = this.#currentContext) {
    if (this.subTimers[shipKey] > 0) return;
    const ship = this.obs.self.ships[shipKey];
    // 不可用分支不读取情报，保留原判定次序。
    const estimate = ship?.alive && !ship.attached ? context?.focus || this.primaryEnemyEstimate() : null;
    const replanMovement = this.#skillCycle.trySub(characterDecisionInput({
      T: this.#params.skills.subTimers, now: this.obs.time, shipKey, ship, estimate, context,
      facts: ship ? this.characterSkillFacts(ship) : null,
    }), {
      shouldCast: () => this.shouldCastSubSkill(ship, estimate!, context),
      cast: (target) => target ? this.writeSubSkill(shipKey, target) : this.writeSubSkill(shipKey),
      cooldown: () => this.obs.self.cooldowns[shipKey],
      randomRange: (min: number, max: number) => this.#rng.range(min, max),
      describeTarget: (target) => this.debugContact(target),
    });
    if (replanMovement) {
      // 破盾成功的同一帧重规划冲撞和能量球，不能等常规改航周期。
      this.#moveTimer = 0;
      this.#koizumiOrbSteerTimer = 0;
    }
  }

  predictEnemyVector(...args: Parameters<IntelTracker["predictEnemyVector"]>) { return this.#intel.predictEnemyVector(...args); }
  projectContact(...args: Parameters<IntelTracker["projectContact"]>) { return this.#intel.projectContact(...args); }
  rememberContact(...args: Parameters<IntelTracker["rememberContact"]>) { return this.#intel.rememberContact(...args); }
  rememberedMainFor(...args: Parameters<IntelTracker["rememberedMainFor"]>) { return this.#intel.rememberedMainFor(...args); }
  enemyHasUniformFireArcs(...args: Parameters<IntelTracker["enemyHasUniformFireArcs"]>) { return this.#intel.enemyHasUniformFireArcs(...args); }
  refreshIntel(...args: Parameters<IntelTracker["refreshIntel"]>) { return this.#intel.refreshIntel(...args); }
  primaryEnemyEstimate(...args: Parameters<IntelTracker["primaryEnemyEstimate"]>) { return this.#intel.primaryEnemyEstimate(...args); }
  knownEnemyContacts(...args: Parameters<IntelTracker["knownEnemyContacts"]>) { return this.#intel.knownEnemyContacts(...args); }

  updateBelief(dt: number) {
    this.#belief.update(dt, {
      observation: this.obs, indirectIntel: this.#params.features.indirectIntel,
      contacts: this.rememberedContacts, main: this.rememberedMain,
      projectContact: (contact, lead) => this.#intel.projectContact(contact, lead),
    });
  }
  beliefPeak() { return this.#belief.peak(); }
  beliefZoneWeights() { return this.#belief.zoneWeights(this.obs.world.zones); }

  planYukiDeployment(input: ScoutInput) { return this.#scouting.plan(input); }
  #scoutRetasks = 0;
  get decisionMetrics() { return Object.freeze({ ...this.#program.metrics, scoutRetasks: this.#scoutRetasks }); }

  retaskYukiCombatScouts(plan: ScoutPlan | null) {
    const count = this.#scouting.retask(plan, {
      now: this.obs.time, scouts: this.obs.self.scouts, zones: this.obs.world.zones,
    }, (id, options) => this.writeScoutMission(id, options));
    this.#scoutRetasks += count;
    return count;
  }

  get obs() {
    return this.#port.observe();
  }

  applyParamSpec() {
    this.#params = resolveAiParams(this.#paramSpec);
    this.#profile = this.#params.profile;
    this.#difficulty = normalizeAiDifficulty(this.#paramSpec.difficulty);
    this.#reactionMult = this.#params.difficulty.reactionMult;
    this.#replanMult = this.#params.difficulty.replanMult;
  }

  // 只切换 AI 决策参数的难度覆盖层；数值缩放等让分由对局在构造时写入舰队。
  setDifficulty(level: string) {
    this.#paramSpec = freezePlainData(copyPlainData({ ...this.#paramSpec, difficulty: level }));
    this.applyParamSpec();
    return this;
  }

  // 旧版 AI 对照：等价于启用 legacy 预设。
  get legacy() {
    return this.#paramSpec.preset === "legacy";
  }

  set legacy(value: boolean) {
    this.#paramSpec = freezePlainData(copyPlainData({ ...this.#paramSpec, preset: value ? "legacy" as const : null }));
    this.applyParamSpec();
  }

  // 控制变量对照：关闭间接情报。
  get noIndirectIntel() {
    return !this.#params.features.indirectIntel;
  }

  set noIndirectIntel(value: boolean) {
    const overrides = this.#paramSpec.overrides || {};
    this.#paramSpec = freezePlainData(copyPlainData({
      ...this.#paramSpec,
      overrides: { ...overrides, features: { ...overrides.features, indirectIntel: !value } },
    }));
    this.applyParamSpec();
  }

  update(dt: number, elapsed: number) {
    const ST = this.#params.scout.timers;
    this.#moveTimer -= dt;
    this.#koizumiOrbSteerTimer -= dt;
    this.#scoutTimer -= dt;
    this.#skillCycle.advance(dt);
    this.#modeTimer -= dt;

    this.refreshIntel();
    this.updateBelief(dt);
    this.updateStuckState(dt);
    const leadShip = resolveCommandShip(this.obs);
    const focus = leadShip?.alive ? this.selectEnemyFocus(leadShip) : null;
    // 上下文由纯计算新建，引用的情报记录也已不可变，无需再次深拷贝。
    this.#currentContext = freezePlainData(leadShip?.alive && focus ? this.buildTacticalContext(leadShip, focus) : null);
    this.evaluateSplit(elapsed, this.#currentContext);
    this.enforceEnergyThrottleCaps();
    const scoutPlan = this.#scouting.selectPlan({
      enabled: this.obs.self.flags.yukiFlagship, now: this.obs.time,
      scoutDue: this.#scoutTimer <= 0, refreshInterval: ST.planRefresh,
    }, () => this.planScoutDeployment(this.#currentContext));
    const retaskedScouts = this.retaskYukiCombatScouts(scoutPlan);

    if (
      this.#currentContext
      && this.#currentContext.intelUrgency > ST.urgentIntel
      && this.obs.self.scouts.filter((item) => item.alive).length === 0
    ) {
      this.#scoutTimer = Math.min(this.#scoutTimer, this.#profile.aggressiveScoutWindow);
    }

    if (
      this.#currentContext
      && this.#currentContext.maxShipThreat > ST.urgentThreat
      && this.obs.self.scouts.filter((item) => item.alive).length <= 1
    ) {
      this.#scoutTimer = Math.min(this.#scoutTimer, this.#profile.aggressiveScoutWindow);
    }

    if (this.#moveTimer <= 0 || this.#stuckTimer > this.#profile.stuckTrigger) {
      this.issueMovement(this.#currentContext);
      this.#moveTimer = this.#rng.range(this.#profile.moveReplanMin, this.#profile.moveReplanMax) * (this.#replanMult || 1);
      this.#stuckTimer = 0;
    }
    this.steerActiveKoizumiOrbs(this.#currentContext);

    if (this.#scoutTimer <= 0 && !this.obs.self.scoutsDisabled) {
      if (this.shouldLaunchScout(this.#currentContext, scoutPlan)) {
        const focusEst = this.#currentContext?.focus || this.primaryEnemyEstimate();
        const zoneId = scoutPlan?.zoneId || this.#selectScoutZone(resolveCommandShip(this.obs) || this.obs.self.ships.main, focusEst);
        // 侦察目标点：看得见就奔可见处；看不见就奔 belief 占据图的最高概率(未排除)区——
        // 让侦察去"最该排查"的地方，系统化缩小可能区(类人搜索)。前出分离舰就近发出，最快覆盖。
        const peak = (focusEst && focusEst.visible) ? null : this.beliefPeak();
        const scoutAim = scoutPlan?.seekPoint || peak || focusEst;
        const scoutSourceKey = this.pickScoutSourceKey(zoneId, scoutAim);
        const seekPoint = scoutAim && Number.isFinite(scoutAim.x) ? { x: scoutAim.x, y: scoutAim.y } : null;
        // 侦察机也必须纳入能量预算。尤其是分离副舰，不能只因刚好攒够28点就立即花光，
        // 否则下一秒既无法机动，也无法使用自保技能。
        const scoutEnergyFloors = this.obs.self.flags.yukiFlagship
          ? { emergencyFloor: ST.yukiEmergencyFloor, normalFloor: ST.yukiNormalFloor, conserveFloor: ST.yukiConserveFloor }
          : { emergencyFloor: ST.emergencyFloor, normalFloor: ST.normalFloor, conserveFloor: ST.conserveFloor };
        const hasScoutReserve = this.allowEnergyCommit(
          scoutSourceKey,
          SCOUT_LAUNCH_COST,
          this.#currentContext,
          scoutEnergyFloors,
        );
        const launched = hasScoutReserve
          && this.writeLaunchScout(zoneId, {
            fromShipKey: scoutSourceKey,
            seekPoint,
            patrolCenter: scoutPlan?.seekPoint || seekPoint,
            patrolRadius: scoutPlan?.patrolRadius,
            mission: scoutPlan?.mission,
          });
        if (launched && scoutPlan) {
          this.#scouting.deployed(scoutPlan, this.obs.time);
        }
        this.#lastScoutDecision = freezePlainData(copyPlainData({
          action: launched ? "launch" : hasScoutReserve ? "retry" : "hold-energy",
          zoneId,
          launched,
          urgent: Boolean(this.#currentContext?.emergencyCommit || this.#currentContext?.searchRequired || this.#currentContext?.trackableIntel),
          doctrineMode: scoutPlan?.mode || null,
          mission: scoutPlan?.mission || null,
          primaryZoneId: scoutPlan?.primaryZoneId || null,
          predictedZoneId: scoutPlan?.predictedZoneId || null,
          retasked: retaskedScouts,
          at: this.obs.time,
        }));
        if (launched) {
          if (scoutPlan) {
            this.#scoutTimer = this.#rng.range(scoutPlan.cadenceMin, scoutPlan.cadenceMax);
          } else if (this.#currentContext?.scoutPriority! > ST.highPriority || this.#currentContext?.searchRequired || this.#currentContext?.maxShipThreat! > ST.highThreat) {
            this.#scoutTimer = this.#rng.range(ST.launchedUrgent[0], ST.launchedUrgent[1]);
          } else if (this.#currentContext?.trackableIntel) {
            this.#scoutTimer = this.#rng.range(ST.launchedTrackable[0], ST.launchedTrackable[1]);
          } else if (this.#currentContext?.conserveEnergy) {
            this.#scoutTimer = this.#rng.range(ST.launchedConserve[0], ST.launchedConserve[1]);
          } else {
            this.#scoutTimer = this.#rng.range(ST.launched[0], ST.launched[1]);
          }
        } else {
          this.#scoutTimer = !hasScoutReserve
            ? this.obs.self.flags.yukiFlagship ? this.#rng.range(ST.noEnergyYuki[0], ST.noEnergyYuki[1]) : this.#rng.range(ST.noEnergy[0], ST.noEnergy[1])
            : this.#currentContext?.emergencyCommit
              ? this.#rng.range(ST.rejectedEmergency[0], ST.rejectedEmergency[1])
              : this.#rng.range(ST.rejected[0], ST.rejected[1]);
        }
      } else {
        this.#lastScoutDecision = freezePlainData(copyPlainData({
          action: "hold",
          zoneId: this.searchZoneId || null,
          launched: false,
          urgent: false,
          doctrineMode: scoutPlan?.mode || null,
          mission: scoutPlan?.mission || null,
          primaryZoneId: scoutPlan?.primaryZoneId || null,
          predictedZoneId: scoutPlan?.predictedZoneId || null,
          retasked: retaskedScouts,
          at: this.obs.time,
        }));
        this.#scoutTimer = this.obs.self.flags.yukiFlagship
          ? this.#currentContext?.conserveEnergy ? this.#rng.range(ST.holdYukiConserve[0], ST.holdYukiConserve[1]) : this.#rng.range(ST.holdYuki[0], ST.holdYuki[1])
          : this.#currentContext?.conserveEnergy ? this.#rng.range(ST.holdConserve[0], ST.holdConserve[1]) : this.#rng.range(ST.hold[0], ST.hold[1]);
      }
    }

    this.tryFlagshipSkill(this.#currentContext);
    this.trySubSkill("sub1", this.#currentContext);
    this.trySubSkill("sub2", this.#currentContext);
    // 技能可能在本 tick 内显著消耗能量，立即降档，不能等下一轮改航才停止4档消耗。
    this.enforceEnergyThrottleCaps();
  }
}
