import type { Ship, Estimate } from "../observation.types.js";
import type { Inputs } from "../policy-program.js";
// 焦点目标选择与战术上下文。
// 每个算法显式声明事实和查询输入；执行算法按需重读动作后的事实。
import { clamp, distance } from "../../../foundation/math.js";
import { isNonContactPrior } from "../algorithms/evaluation.js";
import { buildKoizumiBarrierTactics, characterTargetPriorityBonus } from "../tactics/character-counterplay.js";
import { buildShamisenHuntTactics } from "../tactics/shamisen-hunt.js";

function hasHigherFocusTiePriority(candidate: Estimate, current: Estimate) {
  const candidateMain = candidate.slotKey === "main" ? 1 : 0;
  const currentMain = current.slotKey === "main" ? 1 : 0;
  if (candidateMain !== currentMain) {
    return candidateMain > currentMain;
  }
  const candidateSeat = String(candidate.sourceSeat || "");
  const currentSeat = String(current.sourceSeat || "");
  if (candidateSeat !== currentSeat) {
    return candidateSeat < currentSeat;
  }
  const candidateId = Number.isFinite(candidate.id) ? candidate.id! : Infinity;
  const currentId = Number.isFinite(current.id) ? current.id! : Infinity;
  return candidateId < currentId;
}

export const contextMethods = {
  selectEnemyFocus({
    params: policyParams,
    knownEnemyContacts: capKnownEnemyContacts,
    primaryEnemyEstimate: capPrimaryEnemyEstimate,
    contactHpRatio: capContactHpRatio,
    enemyIsolationScore: capEnemyIsolationScore,
    friendlyPowerAround: capFriendlyPowerAround,
    enemyThreatAround: capEnemyThreatAround,
    obs: policyObs,
  }: Inputs<"selectEnemyFocus">, main: Ship) {
    const F = policyParams.focus;
    const contacts = capKnownEnemyContacts({ maxAge: F.maxAge });
    if (contacts.length === 0) {
      return capPrimaryEnemyEstimate();
    }

    let best = null;
    let bestScore = -Infinity;
    for (const contact of contacts) {
      if (contact.kind === "scout") {
        continue;
      }
      const dist = distance(main.x, main.y, contact.x, contact.y);
      const proximity = clamp(1 - dist / Math.max(main.stats.range * F.proximityRangeMult, 1), F.proximityMin, F.proximityMax);
      const freshness = clamp(1 - contact.age / F.freshnessWindow, 0, 1);
      const vulnerability = 1 - capContactHpRatio(contact);
      const isolation = capEnemyIsolationScore(contact, F.isolationMaxAge);
      const overwhelmOpportunity = clamp(
        (capFriendlyPowerAround(contact.x, contact.y, F.overwhelmFriendlyRadius) + 0.2) / Math.max(capEnemyThreatAround(contact.x, contact.y, F.overwhelmEnemyRadius, 6) + 0.2, 0.2) - 1,
        F.overwhelmMin,
        F.overwhelmMax,
      );
      const typeBias = contact.slotKey === "main" ? F.typeMain : contact.kind === "ship" ? F.typeShip : F.typeOther;
      const visibleBias = contact.visible ? F.visible : F.hidden;
      const huntBias = contact.source === "hunt" ? F.hunt : 0;
      const uncertaintyPenalty = clamp((contact.uncertainty || 0) / F.uncertaintyScale, 0, F.uncertaintyMax);
      const score = typeBias
        + proximity
        + freshness * F.freshness
        + vulnerability * F.vulnerability
        + isolation * F.isolation
        + overwhelmOpportunity * F.overwhelm
        + visibleBias
        + huntBias
        + (policyParams.features.characterPriority ? characterTargetPriorityBonus(contact, policyObs.time) : 0)
        - uncertaintyPenalty;
      if (
        score > bestScore
        || (!policyObs.privileged && score === bestScore && best && hasHigherFocusTiePriority(contact, best))
      ) {
        bestScore = score;
        best = contact;
      }
    }
    return best || capPrimaryEnemyEstimate();
  },

  buildTacticalContext({
    params: policyParams,
    energyProfile: capEnergyProfile,
    obs: policyObs,
    friendlyPowerAround: capFriendlyPowerAround,
    enemyThreatAround: capEnemyThreatAround,
    ownShips: capOwnShips,
    knownEnemyContacts: capKnownEnemyContacts,
    contactHpRatio: capContactHpRatio,
    shipThreatSnapshot: capShipThreatSnapshot,
    preferredFlankSign: capPreferredFlankSign,
    arcDensityFromState: capArcDensityFromState,
    enemyIsolationScore: capEnemyIsolationScore,
    projectContact: capProjectContact,
    rememberedMain: policyRememberedMain,
    rememberedMainFor: capRememberedMainFor,
    enemyHasUniformFireArcs: capEnemyHasUniformFireArcs,
    usesAdvancedSkillCounterplay: capUsesAdvancedSkillCounterplay,
    edgePressure: capEdgePressure,
  }: Inputs<"buildTacticalContext">, main: Ship, focus: Estimate) {
    const X = policyParams.context;
    const fleetEnergy = capEnergyProfile(main.key);
    const rangeRef = main.stats.range;
    const dist = distance(main.x, main.y, focus.x, focus.y);
    const mainHull = main.hp / Math.max(main.maxHp, 1);
    const mainEnergyRatio = clamp(main.energy / Math.max(main.maxEnergy, 1), 0, 1);
    const fleetHull = policyObs.self.hullRatio;
    const energyRatio = fleetEnergy.ratio;
    const friendlyLocal = capFriendlyPowerAround(focus.x, focus.y, X.localRadius);
    const friendlyEscort = capFriendlyPowerAround(main.x, main.y, X.escortRadius);
    const enemyLocal = capEnemyThreatAround(focus.x, focus.y, X.localRadius, X.localMaxAge);
    const localAdvantage = (friendlyLocal + friendlyEscort * X.escortWeight + X.advantageBias) / Math.max(enemyLocal + X.advantageBias, X.advantageBias);
    const shamisenHunt = buildShamisenHuntTactics({
      obs: policyObs,
      ships: capOwnShips(),
      main,
      focus,
      knownContacts: capKnownEnemyContacts({ maxAge: X.huntContactMaxAge }),
      localAdvantage,
    });
    const hiddenHuntTarget = Boolean(
      shamisenHunt.attack?.active
      && shamisenHunt.attack.isFocus
      && !shamisenHunt.attack.targetVisible,
    );
    const intelSolid = focus.visible || (
      !isNonContactPrior(focus)
      && focus.source !== "hunt"
      && focus.age <= X.solidMaxAge
      && focus.confidence >= X.solidMinConfidence
    );
    const searchRequired = hiddenHuntTarget || isNonContactPrior(focus) || focus.age > X.searchAgeAbove || focus.confidence < X.searchConfidenceBelow;
    const killWindow = capContactHpRatio(focus) < X.killHpBelow && dist < rangeRef * X.killRange;
    const broadsideWindow = dist > rangeRef * X.broadsideMinRange && dist < rangeRef * X.broadsideMaxRange && intelSolid;
    const detachedShips = [policyObs.self.ships.sub1, policyObs.self.ships.sub2].filter((ship) => ship.alive && !ship.attached && ship.key !== main.key);
    const detachedSpread = detachedShips.reduce((max, ship) => Math.max(max, distance(ship.x, ship.y, main.x, main.y)), 0);
    const overextended = detachedSpread > X.overextendedSpread && localAdvantage < X.overextendedAdvantage;
    const shipThreats: Record<string, ReturnType<typeof capShipThreatSnapshot>> = {};
    let maxShipThreat = 0;
    let overwhelmedShipKey = null;
    for (const ship of [main, ...detachedShips]) {
      const threat = capShipThreatSnapshot(ship);
      shipThreats[ship.key] = threat;
      if (threat.danger > maxShipThreat) {
        maxShipThreat = threat.danger;
      }
      if (!overwhelmedShipKey && threat.overwhelmed) {
        overwhelmedShipKey = ship.key;
      }
    }
    const defensivePressure = (localAdvantage < X.defensiveAdvantage && dist < rangeRef * X.defensiveRange)
      || mainHull < X.defensiveHull
      || Boolean(shamisenHunt.defense?.active && shamisenHunt.defense.huntedHpRatio < X.defensiveHuntedHp);
    const flankSign = capPreferredFlankSign(main, focus);
    const ownArcDensity = capArcDensityFromState(main.angle, main.x, main.y, focus.x, focus.y, policyObs.self.flags.kyonFlagship);
    const enemyUniform = policyObs.privileged
      ? Boolean(policyObs.privileged.enemyHasKyonFlagship)
      : Boolean(capEnemyHasUniformFireArcs(focus));
    const enemyArcDensity = capArcDensityFromState(focus.angle, focus.x, focus.y, main.x, main.y, enemyUniform);
    const arcAdvantage = ownArcDensity - enemyArcDensity;
    const enemyBroadsideRisk = enemyArcDensity >= X.broadsideRiskDensity;
    const safeExchange = enemyArcDensity <= 1 && ownArcDensity >= 1;
    const focusFreshness = clamp(1 - focus.age / X.freshnessWindow, 0, 1);
    const trackableIntel = !intelSolid && !isNonContactPrior(focus) && focus.age <= X.trackableMaxAge && focus.confidence >= X.trackableMinConfidence;
    const intelUrgency = focus.visible ? X.intelUrgencyVisible : isNonContactPrior(focus) ? X.intelUrgencySpawn : clamp(X.intelUrgencyBase + focus.age / X.intelUrgencyAgeScale + (1 - focus.confidence) * X.intelUrgencyConfidence, X.intelUrgencyMin, X.intelUrgencyMax);
    const isolatedTargetScore = clamp(capEnemyIsolationScore(focus, X.isolationMaxAge) + Math.max(0, localAdvantage - X.isolationAdvantageFloor) * X.isolationAdvantageWeight, X.isolatedMin, X.isolatedMax);
    const combatUrgency = clamp(
      (focus.visible ? X.combatUrgency.visible : X.combatUrgency.hidden)
      + (dist < rangeRef * X.combatUrgency.inRangeRatio ? X.combatUrgency.inRange : 0)
      + (killWindow ? X.combatUrgency.killWindow : 0)
      + (enemyLocal > friendlyLocal * X.combatUrgency.pressuredRatio && dist < rangeRef * X.combatUrgency.pressuredRange ? X.combatUrgency.pressured : 0)
      + (trackableIntel ? X.combatUrgency.trackableIntel : 0)
      + Math.max(0, maxShipThreat - X.combatUrgency.threatFloor) * X.combatUrgency.threat
      + isolatedTargetScore * X.combatUrgency.isolatedTarget,
      0,
      X.combatUrgency.max,
    );
    const counterCollapse = clamp(maxShipThreat - X.counterCollapseThreatFloor, 0, X.counterCollapseMax) * clamp(localAdvantage, X.counterCollapseAdvantageMin, X.counterCollapseAdvantageMax);
    const emergencyCommit = killWindow
      || maxShipThreat > X.emergencyThreat
      || (focus.visible && (combatUrgency > X.emergencyUrgency || dist < rangeRef * X.emergencyVisibleRange))
      || (trackableIntel && !hiddenHuntTarget && dist < rangeRef * X.emergencyTrackableRange && localAdvantage > X.emergencyTrackableAdvantage);
    const energySurplus = clamp((energyRatio - X.surplusFloor) / X.surplusSpan, 0, 1);
    const energyRecoveryNeed = clamp((X.recoveryCeiling - energyRatio) / X.recoveryCeiling, 0, 1) * (emergencyCommit ? X.recoveryEmergencyFactor : X.recoveryFactor);
    const conserveEnergy = energyRecoveryNeed > X.conserveAbove && !emergencyCommit && !trackableIntel;
    const mobilityBias = clamp(X.mobilityBase + energySurplus * X.mobilitySurplus + (emergencyCommit ? X.mobilityEmergency : 0) - energyRecoveryNeed * X.mobilityRecovery, X.mobilityMin, X.mobilityMax);
    const skillAggression = clamp(
      X.skillAggression.base
      + energySurplus * X.skillAggression.energySurplus
      + combatUrgency * X.skillAggression.combatUrgency
      + (trackableIntel ? X.skillAggression.trackableIntel : 0)
      + isolatedTargetScore * X.skillAggression.isolatedTarget
      - energyRecoveryNeed * X.skillAggression.energyRecoveryNeed,
      0,
      X.skillAggression.max,
    );
    const scoutPriority = clamp(
      intelUrgency * X.scoutPriority.intelUrgency
      + (searchRequired ? X.scoutPriority.searchRequired : 0)
      + (trackableIntel ? X.scoutPriority.trackableIntel : 0)
      + (hiddenHuntTarget ? X.scoutPriority.hiddenHuntTarget : 0)
      + Math.max(0, maxShipThreat - X.scoutPriority.threatFloor) * X.scoutPriority.threat
      - combatUrgency * X.scoutPriority.combatUrgency
      - energyRecoveryNeed * X.scoutPriority.energyRecoveryNeed,
      0,
      X.scoutPriority.max,
    );
    const encirclePressure = clamp(
      X.encirclePressure.base
      + focusFreshness * X.encirclePressure.freshness
      + (trackableIntel ? X.encirclePressure.trackableIntel : 0)
      + (searchRequired ? X.encirclePressure.searchRequired : 0)
      + isolatedTargetScore * X.encirclePressure.isolatedTarget,
      X.encirclePressure.min,
      X.encirclePressure.max,
    );
    const pressureDrive = clamp(localAdvantage - X.pressureDrive.advantageFloor, 0, X.pressureDrive.advantageMax) * X.pressureDrive.advantage
      + energySurplus * X.pressureDrive.energySurplus
      + clamp(focusFreshness - X.pressureDrive.freshnessFloor, 0, X.pressureDrive.freshnessMax) * X.pressureDrive.freshness
      + (killWindow ? X.pressureDrive.killWindow : 0)
      + (trackableIntel ? X.pressureDrive.trackableIntel : 0)
      + (emergencyCommit ? X.pressureDrive.emergencyCommit : 0)
      + counterCollapse * X.pressureDrive.counterCollapse
      + isolatedTargetScore * X.pressureDrive.isolatedTarget
      + (shamisenHunt.attack?.targetVisible && !shamisenHunt.attack.overcommitRisk ? X.pressureDrive.huntTargetVisible : 0)
      - (shamisenHunt.attack?.overcommitRisk ? X.pressureDrive.huntOvercommit : 0)
      - energyRecoveryNeed * X.pressureDrive.energyRecoveryNeed;

    // 收尾判断：旧 1v1 读取对手全局生命与存活数；多席非特权模式仅依据己方存活、局部兵力优势与已观测焦点血量推导，
    // 破解残局双方低血互防拉锯且绝不读取迷雾外隐藏敌舰统计。
    let winning = false;
    let closeoutWindow = false;
    if (policyObs.privileged) {
      const enemyHullTeam = policyObs.privileged.enemyHullRatio;
      const ownHullTeam = policyObs.self.hullRatio;
      const enemyAliveCount = policyObs.privileged.enemyAliveCount;
      const ownAliveCount = capOwnShips().filter((s) => s && s.alive).length;
      winning = !policyParams.features.closeout ? false : (ownAliveCount > enemyAliveCount || ownHullTeam > enemyHullTeam + X.winningHullLead);
      closeoutWindow = !policyParams.features.closeout ? false : (enemyAliveCount > 0
        && (enemyAliveCount < ownAliveCount || enemyHullTeam < X.closeoutEnemyHull || (killWindow && winning)));
    } else if (policyParams.features.closeout && !isNonContactPrior(focus) && (focus.visible || focus.age <= X.solidMaxAge)) {
      const ownAliveCount = capOwnShips().filter((s) => s && s.alive).length;
      const focusHpRatio = capContactHpRatio(focus);
      // 单舰血量比例同口径对比，避免已阵亡编队计入分母导致残局领先方误判劣势而双方同时撤退。
      winning = localAdvantage >= 1.25
        || mainHull > focusHpRatio + X.winningHullLead
        || (focusHpRatio < X.closeoutEnemyHull && mainHull >= focusHpRatio)
        || (ownAliveCount >= 2 && localAdvantage >= 1.05);
      closeoutWindow = (killWindow && (winning || localAdvantage >= 1.05))
        || (intelSolid && focusHpRatio < X.closeoutEnemyHull)
        || (intelSolid && ownAliveCount >= 2 && localAdvantage >= 1.35);
    }
    const rawEnemyMain = policyObs.privileged
      ? policyRememberedMain
      : capRememberedMainFor(focus);
    const enemyMainContact = capProjectContact(rawEnemyMain, X.enemyMainLead);
    const advancedCounterplay = capUsesAdvancedSkillCounterplay();
    const barrierTactics = buildKoizumiBarrierTactics({
      obs: policyObs,
      ships: capOwnShips(),
      enemyMainContact,
      main,
      enemyContacts: capKnownEnemyContacts({ maxAge: X.barrierContactMaxAge }),
      now: policyObs.time,
      legacy: !policyParams.features.barrierTactics,
      advanced: advancedCounterplay,
    });

    return {
      focus,
      rangeRef,
      winning,
      closeoutWindow,
      dist,
      mainHull,
      mainEnergyRatio,
      fleetHull,
      energyRatio,
      friendlyLocal,
      enemyLocal,
      localAdvantage,
      intelSolid,
      searchRequired,
      killWindow,
      broadsideWindow,
      detachedCount: detachedShips.length,
      detachedSpread,
      overextended,
      defensivePressure,
      edgePressure: capEdgePressure(main),
      flankSign,
      ownArcDensity,
      enemyArcDensity,
      arcAdvantage,
      enemyBroadsideRisk,
      safeExchange,
      fleetEnergy,
      focusFreshness,
      trackableIntel,
      intelUrgency,
      combatUrgency,
      emergencyCommit,
      energySurplus,
      energyRecoveryNeed,
      conserveEnergy,
      mobilityBias,
      skillAggression,
      scoutPriority,
      encirclePressure,
      pressureDrive,
      isolatedTargetScore,
      maxShipThreat,
      overwhelmedShipKey,
      counterCollapse,
      shipThreats,
      shamisenHunt,
      barrierTactics,
    };
  },
};
