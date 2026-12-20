// 走位下发：卡死检测、航线提交、光球转向与每轮改航的编排。
// 每个算法显式声明事实和查询输入；执行算法按需重读动作后的事实。
import { clamp, distance } from "../../../foundation/math.js";
import { throttleForGear } from "../../../rules/throttle.js";
import { isNonContactPrior } from "../algorithms/evaluation.js";
import { readVisibleHostiles, resolveCommandShip } from "../observation-view.js";
import { bunnyStageRoute } from "../tactics/bunny-stage.js";
import {
  applyKoizumiBarrierMainStrategy,
  clampPointToAnchorRadius,
  infernoLaserDodgeTarget,
  keepDirectiveInsideKoizumiBarrier,
} from "../tactics/character-counterplay.js";
import { planShamisenHuntFormation } from "../tactics/shamisen-hunt.js";

export const movementMethods = {
  sampleStuckState({ stuckTimer: policyStuckTimer, lastMainPos: policyLastMainPos, obs: policyObs, edgePressure: capEdgePressure }, dt) {
    let stuckTimer = policyStuckTimer;
    let lastMainPos = policyLastMainPos;
    const main = resolveCommandShip(policyObs);
    if (!main || !main.alive || !main.route) {
      stuckTimer = 0;
      lastMainPos = main ? { x: main.x, y: main.y } : policyLastMainPos;
      return { stuckTimer, lastMainPos };
    }

    const moved = distance(main.x, main.y, policyLastMainPos.x, policyLastMainPos.y);
    const progressing = main.route.t > 0.08;
    const edgePressure = capEdgePressure(main);
    const pinnedOnEdge = edgePressure > 0.42 && main.speed < 6.5;
    if ((moved < 2.5 && main.speed < 3.5 && progressing) || pinnedOnEdge) {
      stuckTimer += dt * (1 + edgePressure * 1.8);
    } else {
      stuckTimer = Math.max(0, policyStuckTimer - dt * (0.9 + edgePressure));
    }

    lastMainPos = { x: main.x, y: main.y };
    return { stuckTimer, lastMainPos };
  },

  issueShipRoute({
    obs: readObs,
    currentContext: readCurrentContext,
    clampX: capClampX,
    clampY: capClampY,
    energyAwareThrottleForShip: capEnergyAwareThrottleForShip,
    writeRoute: capWriteRoute,
    writeThrottle: capWriteThrottle,
    writeRouteEndpoint: capWriteRouteEndpoint,
  }, ship, targetX, targetY, throttle, padding = readObs().world.mapPadding) {
    if (!ship || !ship.alive || !ship.canControl || ship.wizardYuki?.channeling) {
      return null;
    }
    if (readObs().rules.bunnyStage) {
      const target = bunnyStageRoute(ship, { x: targetX, y: targetY }, readCurrentContext()?.focus, readObs().time);
      targetX = target.x;
      targetY = target.y;
    }
    const tx = capClampX(targetX, padding);
    const ty = capClampY(targetY, padding);
    const requestedThrottle = clamp(throttle, 0.45, 1.2);
    // AI 的战术层以 >1 表示明确的超速意图；离散化后应进入前进4档，
    // 不能因为 1.04～1.18 在数值上更靠近标准巡航而丢掉脱困/追击加速。
    const th = capEnergyAwareThrottleForShip(ship, requestedThrottle);
    let update = "new";

    if (!ship.route) {
      capWriteRoute(ship.key, tx, ty, th);
      return {
        x: tx,
        y: ty,
        throttle: th,
        padding,
        update,
      };
    }

    const endpointGap = distance(ship.route.p2.x, ship.route.p2.y, tx, ty);
    if (endpointGap > 90 || ship.route.t > 0.7) {
      capWriteRoute(ship.key, tx, ty, th);
      update = "reset";
    } else {
      capWriteThrottle(ship.key, th);
      capWriteRouteEndpoint(ship.key, tx, ty);
      update = "retarget";
    }
    return {
      x: tx,
      y: ty,
      throttle: th,
      padding,
      update,
    };
  },

  executeOrbSteering({
    currentContext: readCurrentContext,
    koizumiOrbSteerTimer: readKoizumiOrbSteerTimer,
    obs: readObs,
    projectContact: capProjectContact,
    rememberedMain: readRememberedMain,
    rememberedMainFor: capRememberedMainFor,
    selectEnemyFocus: capSelectEnemyFocus,
    primaryEnemyEstimate: capPrimaryEnemyEstimate,
    issueShipRoute: capIssueShipRoute,
    safeRoutePadding: capSafeRoutePadding,
    reactionMult: readReactionMult,
  }, context = readCurrentContext()) {
    if (readKoizumiOrbSteerTimer() > 0) return;
    const activeOrbs = [readObs().self.ships.main, readObs().self.ships.sub1, readObs().self.ships.sub2].filter(
      (ship) => ship?.alive && ship.koizumiOrb?.phase === "active" && ship.canControl,
    );
    if (activeOrbs.length === 0) {
      return 0;
    }

    for (const ship of activeOrbs) {
      const barrier = context?.barrierTactics?.enemy;
      const rawBarrierMain = readObs().privileged
        ? readRememberedMain()
        : capRememberedMainFor(context?.focus);
      const knownBarrierMain = barrier?.active
        ? capProjectContact(rawBarrierMain, 0.8)
        : null;
      const estimate = knownBarrierMain
        ? { ...knownBarrierMain, x: barrier.x, y: barrier.y }
        : capSelectEnemyFocus(ship) || context?.focus || capPrimaryEnemyEstimate();
      if (!estimate || isNonContactPrior(estimate)) continue;
      const dist = distance(ship.x, ship.y, estimate.x, estimate.y);
      const cruiseSpeed = Math.max(120, Number(ship.koizumiOrb.cruiseSpeed) || 164);
      const leadSeconds = clamp(dist / cruiseSpeed, 0.16, 0.72);
      const targetX = estimate.x + Math.cos(Number(estimate.angle) || 0) * (Number(estimate.speed) || 0) * leadSeconds;
      const targetY = estimate.y + Math.sin(Number(estimate.angle) || 0) * (Number(estimate.speed) || 0) * leadSeconds;
      capIssueShipRoute(ship, targetX, targetY, 1.2, capSafeRoutePadding(4));
    }
    // 高速冲撞需要比常规舰队战术更密的前视修正；难度仍通过反应倍率保留差异。
    return clamp(0.18 * Math.sqrt(readReactionMult() || 1), 0.18, 0.48);
  },

  prepareMovement({
    currentContext: policyCurrentContext,
    obs: policyObs,
    selectEnemyFocus: capSelectEnemyFocus,
    primaryEnemyEstimate: capPrimaryEnemyEstimate,
    buildTacticalContext: capBuildTacticalContext,
  }, context = policyCurrentContext) {
    const main = resolveCommandShip(policyObs);
    if (!main || !main.alive) {
      return;
    }

    const enemyEstimate = context?.focus || capSelectEnemyFocus(main) || capPrimaryEnemyEstimate();
    if (!enemyEstimate) {
      return;
    }

    const tactical = context || capBuildTacticalContext(main, enemyEstimate);
    return { main, enemyEstimate, tactical };
  },

  executeMovement({
    combatCenter: capCombatCenter,
    computeSectorEncirclement: capComputeSectorEncirclement,
    computeSearchAssignments: capComputeSearchAssignments,
    computeSearchTarget: capComputeSearchTarget,
    computeMainTarget: capComputeMainTarget,
    preferredFlankSign: capPreferredFlankSign,
    planDetachedRoles: capPlanDetachedRoles,
    obs: readObs,
    ownShips: capOwnShips,
    safeRoutePadding: capSafeRoutePadding,
    debugContact: capDebugContact,
    debugPoint: capDebugPoint,
    debugPointMap: capDebugPointMap,
    debugDetachedPlan: capDebugDetachedPlan,
    clampX: capClampX,
    clampY: capClampY,
    evaluateArcExchange: capEvaluateArcExchange,
    engageTarget: capEngageTarget,
    rng: capRng,
    fleetMembers: capFleetMembers,
    hasEffect: capHasEffect,
    issueShipRoute: capIssueShipRoute,
    computeDetachedDirective: capComputeDetachedDirective,
    params: readParams,
  }, { main, enemyEstimate, tactical }, searchCenter, mode) {
    const center = mode === "search" ? searchCenter : capCombatCenter(enemyEstimate);
    const sectorPlan = ((mode === "search" || mode === "cutoff" || mode === "collapse" || mode === "press") && (tactical.trackableIntel || tactical.searchRequired || tactical.isolatedTargetScore > 0.28 || !tactical.intelSolid))
      ? capComputeSectorEncirclement(main, enemyEstimate, searchCenter, tactical.encirclePressure)
      : null;
    const useSearchSectorPlan = Boolean(sectorPlan && mode === "search" && (tactical.trackableIntel || !isNonContactPrior(tactical.focus)));
    const searchAssignments = mode === "search"
      ? (useSearchSectorPlan ? sectorPlan : capComputeSearchAssignments(main, enemyEstimate, searchCenter))
      : null;
    let mainTarget = mode === "search"
      ? (useSearchSectorPlan ? sectorPlan.main : capComputeSearchTarget(main, enemyEstimate, searchAssignments.main))
      : sectorPlan && (mode === "cutoff" || mode === "press")
        ? sectorPlan.main
        : capComputeMainTarget(mode, main, enemyEstimate, center);
    const toEnemyX = enemyEstimate.x - main.x;
    const toEnemyY = enemyEstimate.y - main.y;
    const len = Math.max(1, Math.hypot(toEnemyX, toEnemyY));
    const toward = { x: toEnemyX / len, y: toEnemyY / len };
    const side = { x: -toward.y, y: toward.x };
    const sign = tactical.flankSign || capPreferredFlankSign(main, enemyEstimate);
    const detachedPlan = capPlanDetachedRoles(main, enemyEstimate, tactical);
    let shamisenHuntPlan = planShamisenHuntFormation({
      tactics: tactical.shamisenHunt,
      obs: readObs(),
      ships: capOwnShips(),
      main,
      focus: enemyEstimate,
      now: readObs().time,
      padding: capSafeRoutePadding(12),
    });
    // 古泉盾的突破/渗透已有独立的精确策略。猎杀方先执行破盾战术，避免把“追标记”
    // 误解成无视能量圈硬冲；防守方的护卫阵型仍保持生效。
    if (shamisenHuntPlan?.kind === "attack" && tactical.barrierTactics?.enemy?.active) {
      shamisenHuntPlan = null;
    }
    // 脱离地图边缘优先于角色战术，否则后撤中的被猎杀舰可能被自己的护卫阵型钉在边界。
    if (tactical.edgePressure > 0.34) {
      shamisenHuntPlan = null;
    }
    if (shamisenHuntPlan) {
      for (const [shipKey, role] of Object.entries(shamisenHuntPlan.roles)) {
        detachedPlan.roles[shipKey] = role;
      }
      detachedPlan.intelLeadKey = shamisenHuntPlan.kind === "attack"
        ? shamisenHuntPlan.leadKey
        : null;
      detachedPlan.retreatKey = shamisenHuntPlan.kind === "defense"
        ? tactical.shamisenHunt?.defense?.huntedShipKey || null
        : null;
    }
    const debugPlan = {
      focus: capDebugContact(enemyEstimate),
      searchCenter: capDebugPoint(searchCenter),
      combatCenter: capDebugPoint(center),
      searchAssignments: capDebugPointMap(searchAssignments),
      sectorPlan: capDebugPointMap(sectorPlan),
      shamisenHuntPlan: shamisenHuntPlan
        ? {
            kind: shamisenHuntPlan.kind,
            phase: shamisenHuntPlan.phase,
            targetId: shamisenHuntPlan.targetId,
            blockerId: shamisenHuntPlan.blockerId,
            leadKey: shamisenHuntPlan.leadKey,
            points: capDebugPointMap(shamisenHuntPlan.points),
            roles: { ...shamisenHuntPlan.roles },
          }
        : null,
      detachedPlan: capDebugDetachedPlan(detachedPlan),
      orders: {},
      useSearchSectorPlan,
      shouldUseDetachedRoles: false,
    };
    const intelLeadShip = detachedPlan.intelLeadKey ? readObs().self.ships[detachedPlan.intelLeadKey] : null;
    const barrierBreachWindow = Boolean(
      tactical.barrierTactics?.enemy
      && !tactical.barrierTactics.enemy.active
      && tactical.barrierTactics.enemy.disabledRemaining > 0,
    );
    let mainHeldForIntelLead = false;
    if (
      detachedPlan.intelLeadKey
      && !shamisenHuntPlan
      && !barrierBreachWindow
      && !tactical.killWindow
      && (!tactical.emergencyCommit || (intelLeadShip?.characterId === "yuki" && (enemyEstimate.visible || tactical.intelSolid)))
      && (mode !== "collapse" || (intelLeadShip?.characterId === "yuki" && (enemyEstimate.visible || tactical.intelSolid)))
    ) {
      const supportRange = clamp(
        main.stats.range * (tactical.trackableIntel || tactical.searchRequired ? 1.04 : 0.96) * (intelLeadShip?.characterId === "yuki" ? 1.18 : 1),
        240,
        intelLeadShip?.characterId === "yuki" ? 430 : 390,
      );
      const supportCandidate = {
        x: capClampX(enemyEstimate.x - toward.x * supportRange - side.x * sign * 54, capSafeRoutePadding(8)),
        y: capClampY(enemyEstimate.y - toward.y * supportRange - side.y * sign * 54, capSafeRoutePadding(8)),
        intentAngle: Math.atan2(
          enemyEstimate.y - (enemyEstimate.y - toward.y * supportRange - side.y * sign * 54),
          enemyEstimate.x - (enemyEstimate.x - toward.x * supportRange - side.x * sign * 54),
        ),
        preferredRange: supportRange,
      };
      const currentRange = distance(mainTarget.x, mainTarget.y, enemyEstimate.x, enemyEstimate.y);
      const supportExchange = capEvaluateArcExchange(main, enemyEstimate, supportCandidate, 1.24);
      if (currentRange < supportRange - 28 || supportExchange.enemyDensity <= 1.15 || (intelLeadShip?.characterId === "yuki" && (enemyEstimate.visible || tactical.intelSolid))) {
        mainTarget = supportCandidate;
        // 仅长门前探(其视野远、专职侦察)时主舰保持支援位不压近；其余情况仍可压近夺视野/吃侧舷
        mainHeldForIntelLead = intelLeadShip?.characterId === "yuki";
      }
    }
    // U1 视野收尾：主舰若非"为前探僚舰保持火力支援位"，则在进攻意图下压近到视野距离夺取目标
    if (!mainHeldForIntelLead && !shamisenHuntPlan) {
      mainTarget = capEngageTarget(main, enemyEstimate, mainTarget, mode, tactical);
    }
    if (shamisenHuntPlan?.points?.[main.key]) {
      mainTarget = shamisenHuntPlan.points[main.key];
    }
    mainTarget = applyKoizumiBarrierMainStrategy({
      main,
      enemyEstimate,
      target: mainTarget,
      tactics: tactical.barrierTactics,
      worldSize: readObs().world.size,
      padding: capSafeRoutePadding(14),
      flankSign: tactical.flankSign || 1,
    });
    const throttleShift = tactical.emergencyCommit
      ? 0.06 + tactical.energySurplus * 0.05
      : tactical.energySurplus * 0.05 - tactical.energyRecoveryNeed * 0.18;
    const throttleBand = (min, max) => {
      const adjustedMin = clamp(min + throttleShift, 0.52, 1.18);
      const adjustedMax = clamp(max + throttleShift, adjustedMin + 0.04, 1.2);
      return capRng.range(adjustedMin, adjustedMax);
    };
    let mainThrottle = mode === "recover"
      ? throttleBand(1.02, 1.18)
      : mode === "harvest"
        ? throttleBand(0.68, 0.88)
        : mode === "search"
          ? throttleBand(tactical.conserveEnergy ? 0.94 : 1.04, tactical.conserveEnergy ? 1.08 : 1.18)
        : mode === "collapse"
          ? throttleBand(1.02, 1.18)
          : mode === "regroup"
            ? throttleBand(0.9, 1.08)
            : mode === "kite"
              ? throttleBand(0.86, 1.04)
              : tactical.pressureDrive > 0.95 || tactical.emergencyCommit
                ? throttleBand(1.02, 1.18)
                : throttleBand(0.94, 1.14);
    if (shamisenHuntPlan?.throttles?.[main.key]) {
      const band = shamisenHuntPlan.throttles[main.key];
      mainThrottle = throttleBand(band.min, band.max);
    }
    const attachedBladeQueenActive = capFleetMembers(main).some(
      (ship) => ship.alive && capHasEffect(ship, "bladeQueenUntil"),
    );
    if (attachedBladeQueenActive) {
      mainThrottle = throttleForGear(4);
    } else if (
      tactical.barrierTactics?.incoming
      || (tactical.barrierTactics?.own && !tactical.barrierTactics.own.active)
      || (
        tactical.barrierTactics?.enemy?.active
        && (
          tactical.barrierTactics.breachShipKey === main.key
          || (
            tactical.barrierTactics.infiltration?.phase === "commit"
            && tactical.barrierTactics.infiltration.shipKeys.includes(main.key)
          )
        )
      )
    ) {
      mainThrottle = throttleForGear(4);
    } else if (
      tactical.barrierTactics?.infiltration?.phase === "stage"
      && tactical.barrierTactics.infiltration.shipKeys.includes(main.key)
    ) {
      mainThrottle = throttleForGear(3);
    }
    const leadShip = readObs().self.ships[main.key] || readObs().self.ships.main;
    const visibleHostiles = readVisibleHostiles(readObs());
    const mainLaserDodge = !leadShip?.wizardYuki?.channeling
      ? infernoLaserDodgeTarget(leadShip, visibleHostiles, readObs().world.size, capSafeRoutePadding(10))
      : null;
    if (mainLaserDodge) {
      mainTarget = { ...mainTarget, x: mainLaserDodge.x, y: mainLaserDodge.y };
      mainThrottle = throttleForGear(4);
    }
    const mainIssued = leadShip?.wizardYuki?.channeling
      ? null
      : capIssueShipRoute(
          leadShip,
          mainTarget.x,
          mainTarget.y,
          mainThrottle,
          capSafeRoutePadding(mode === "recover" ? 24 : 0),
        );
    if (mainIssued) {
      debugPlan.orders[leadShip.key] = {
        shipKey: leadShip.key,
        role: shamisenHuntPlan?.roles?.[leadShip.key] || mode,
        detached: leadShip.key !== "main",
        target: capDebugPoint(mainTarget),
        throttle: mainIssued.throttle,
        padding: mainIssued.padding,
        update: mainIssued.update,
      };
    }

    const focus = mode === "search" ? searchCenter : enemyEstimate;
    const shouldUseDetachedRoles = readObs().self.splitLevel > 0 && (Boolean(shamisenHuntPlan)
      || (
        !(sectorPlan && !tactical.intelSolid && !enemyEstimate.visible && tactical.trackableIntel)
        && (mode !== "search" || tactical.trackableIntel || tactical.intelSolid || !isNonContactPrior(tactical.focus))
      ));
    debugPlan.shouldUseDetachedRoles = shouldUseDetachedRoles;
    const routeDetachedShip = (ship) => {
      if (!ship || !ship.alive || ship.attached) {
        return;
      }
      const role = detachedPlan.roles[ship.key] || "fire";
      const laneSign = detachedPlan.laneSigns[ship.key] || sign;
      const huntPoint = shamisenHuntPlan?.points?.[ship.key];
      let directive = huntPoint
        ? {
            target: huntPoint,
            throttle: shamisenHuntPlan.throttles[ship.key] || { min: 0.9, max: 1.08 },
            role,
          }
        : capComputeDetachedDirective(ship, role, enemyEstimate, tactical, main, mainTarget, laneSign);
      if (!directive) {
        return;
      }
      if (!huntPoint && role !== "breach" && role !== "infiltrate") {
        directive.target = capEngageTarget(ship, enemyEstimate, directive.target, mode, tactical, { combatRole: role === "fire" || role === "front" });
      }
      directive = keepDirectiveInsideKoizumiBarrier(
        directive,
        ship,
        mainTarget,
        tactical.barrierTactics,
        role,
      );
      // 编队凝聚(反孤立)：交战角色的分离舰不得离主力太远，避免被各个击破，并让火力自然汇聚到同一片战区
      // (公平的"集中兵力"——靠站位凝聚，而非锁定目标)。后撤/侦察/逃逸不受此限。
      if (!huntPoint && readParams().features.formationLeash && (role === "fire" || role === "flank" || role === "front") && main.alive) {
        const leash = clamp(main.stats.range * 0.40, 150, 235);
        const dxm = directive.target.x - main.x;
        const dym = directive.target.y - main.y;
        const dm = Math.hypot(dxm, dym);
        if (dm > leash) {
          directive.target = {
            ...directive.target,
            x: capClampX(main.x + (dxm / dm) * leash, capSafeRoutePadding(8)),
            y: capClampY(main.y + (dym / dm) * leash, capSafeRoutePadding(8)),
          };
        }
      }
      let throttleRange = directive.throttle;
      if (role === "escape") {
        throttleRange = { min: 1.04, max: 1.2 };
      } else if (role === "breach" || role === "infiltrate") {
        throttleRange = role === "breach"
          ? { min: 1.12, max: 1.2 }
          : tactical.barrierTactics?.infiltration?.phase === "commit"
            ? { min: 1.12, max: 1.2 }
            : { min: 0.94, max: 1.04 };
      } else if (mode === "harvest" && role !== "intel") {
        throttleRange = { min: 0.58, max: Math.min(0.88, throttleRange.max) };
      } else if (mode === "regroup" && role !== "intel" && role !== "front") {
        throttleRange = {
          min: Math.max(0.68, throttleRange.min - 0.08),
          max: Math.max(Math.max(0.78, throttleRange.min), throttleRange.max - 0.06),
        };
      } else if (mode === "kite" && role === "rear") {
        throttleRange = { min: 0.54, max: 0.76 };
      }
      const shipLaserDodge = !ship.wizardYuki?.channeling
        ? infernoLaserDodgeTarget(ship, visibleHostiles, readObs().world.size, capSafeRoutePadding(10))
        : null;
      if (shipLaserDodge) {
        directive = {
          ...directive,
          target: { ...directive.target, x: shipLaserDodge.x, y: shipLaserDodge.y },
        };
      }
      const issued = ship.wizardYuki?.channeling
        ? null
        : capIssueShipRoute(
            ship,
            directive.target.x,
            directive.target.y,
            shipLaserDodge
              ? throttleForGear(4)
              : capHasEffect(ship, "bladeQueenUntil")
                ? throttleForGear(4)
                : throttleBand(throttleRange.min, throttleRange.max),
            capSafeRoutePadding(role === "rear" || role === "escape" ? 14 : 8),
          );
      if (issued) {
        debugPlan.orders[ship.key] = {
          shipKey: ship.key,
          role: directive.role,
          detached: true,
          target: capDebugPoint(directive.target),
          throttle: issued.throttle,
          padding: issued.padding,
          update: issued.update,
        };
      }
    };

    if (main.key !== "sub1" && readObs().self.splitLevel >= 1 && readObs().self.ships.sub1.alive) {
      if (shouldUseDetachedRoles) {
        routeDetachedShip(readObs().self.ships.sub1);
      } else {
        let sub1Target = mode === "search"
        ? searchAssignments.sub1
        : sectorPlan && (mode === "cutoff" || mode === "press")
          ? sectorPlan.sub1
        : {
            x: mode === "harvest"
              ? main.x - toward.x * 70 + side.x * 145
              : mode === "regroup"
                ? main.x - toward.x * 70 + side.x * 120
                : mode === "kite"
                  ? main.x - toward.x * 40 + side.x * 170
                  : mode === "collapse"
                    ? focus.x - side.x * 180 - toward.x * 28
                    : mode === "broadside"
                      ? focus.x + side.x * sign * 220 - toward.x * 90
                      : focus.x + capRng.range(-250, 250),
            y: mode === "harvest"
              ? main.y - toward.y * 70 + side.y * 145
              : mode === "regroup"
                ? main.y - toward.y * 70 + side.y * 120
                : mode === "kite"
                  ? main.y - toward.y * 40 + side.y * 170
                  : mode === "collapse"
                    ? focus.y - side.y * 180 - toward.y * 28
                    : mode === "broadside"
                      ? focus.y + side.y * sign * 220 - toward.y * 90
                      : focus.y + capRng.range(-250, 250),
          };
      if (tactical.barrierTactics?.own) {
        const barrier = tactical.barrierTactics.own;
        sub1Target = clampPointToAnchorRadius(
          sub1Target,
          mainTarget,
          barrier.active ? Math.max(42, barrier.radius - 34) : Math.min(96, barrier.radius * 0.58),
        );
      }
      const sub1Ship = readObs().self.ships.sub1;
      const sub1Dodge = !sub1Ship.wizardYuki?.channeling
        ? infernoLaserDodgeTarget(sub1Ship, visibleHostiles, readObs().world.size, capSafeRoutePadding(10))
        : null;
      if (sub1Dodge) {
        sub1Target = { x: sub1Dodge.x, y: sub1Dodge.y };
      }
      const issued = sub1Ship.wizardYuki?.channeling
        ? null
        : capIssueShipRoute(
            sub1Ship,
            sub1Target.x,
            sub1Target.y,
            sub1Dodge
              ? throttleForGear(4)
              : mode === "harvest"
                ? throttleBand(0.7, 0.88)
                : mode === "collapse"
                  ? throttleBand(1, 1.16)
                  : mode === "regroup"
                    ? throttleBand(0.92, 1.08)
                    : throttleBand(0.86, 1.12),
            capSafeRoutePadding(10),
          );
      if (issued) {
        debugPlan.orders.sub1 = {
          shipKey: "sub1",
          role: mode === "search" ? "search" : "support",
          detached: false,
          target: capDebugPoint(sub1Target),
          throttle: issued.throttle,
          padding: issued.padding,
          update: issued.update,
        };
      }
      }
    }

    if (main.key !== "sub2" && readObs().self.splitLevel >= 2 && readObs().self.ships.sub2.alive) {
      if (shouldUseDetachedRoles) {
        routeDetachedShip(readObs().self.ships.sub2);
      } else {
        const orbitAngle = Number.isFinite(focus.angle) ? focus.angle : Math.atan2(focus.y - main.y, focus.x - main.x);
        let sub2Target = mode === "search"
        ? searchAssignments.sub2
        : sectorPlan && (mode === "cutoff" || mode === "press")
          ? sectorPlan.sub2
        : {
            x: mode === "harvest"
              ? main.x - toward.x * 70 - side.x * 145
              : mode === "regroup"
                ? main.x - toward.x * 70 - side.x * 120
                : mode === "kite"
                  ? main.x - toward.x * 40 - side.x * 170
                  : mode === "collapse"
                    ? focus.x + side.x * 180 - toward.x * 28
                    : mode === "broadside"
                      ? focus.x + side.x * sign * 120 + toward.x * 70
                      : focus.x + Math.cos(orbitAngle + Math.PI * 0.5) * capRng.range(160, 300),
            y: mode === "harvest"
              ? main.y - toward.y * 70 - side.y * 145
              : mode === "regroup"
                ? main.y - toward.y * 70 - side.y * 120
                : mode === "kite"
                  ? main.y - toward.y * 40 - side.y * 170
                  : mode === "collapse"
                    ? focus.y + side.y * 180 - toward.y * 28
                    : mode === "broadside"
                      ? focus.y + side.y * sign * 120 + toward.y * 70
                      : focus.y + Math.sin(orbitAngle + Math.PI * 0.5) * capRng.range(160, 300),
          };
      if (tactical.barrierTactics?.own) {
        const barrier = tactical.barrierTactics.own;
        sub2Target = clampPointToAnchorRadius(
          sub2Target,
          mainTarget,
          barrier.active ? Math.max(42, barrier.radius - 34) : Math.min(96, barrier.radius * 0.58),
        );
      }
      const sub2Ship = readObs().self.ships.sub2;
      const sub2Dodge = !sub2Ship.wizardYuki?.channeling
        ? infernoLaserDodgeTarget(sub2Ship, visibleHostiles, readObs().world.size, capSafeRoutePadding(10))
        : null;
      if (sub2Dodge) {
        sub2Target = { x: sub2Dodge.x, y: sub2Dodge.y };
      }
      const issued = sub2Ship.wizardYuki?.channeling
        ? null
        : capIssueShipRoute(
            sub2Ship,
            sub2Target.x,
            sub2Target.y,
            sub2Dodge
              ? throttleForGear(4)
              : mode === "harvest"
                ? throttleBand(0.68, 0.86)
                : mode === "collapse"
                  ? throttleBand(0.98, 1.14)
                  : mode === "regroup"
                    ? throttleBand(0.9, 1.06)
                    : throttleBand(0.84, 1.1),
            capSafeRoutePadding(6),
          );
      if (issued) {
        debugPlan.orders.sub2 = {
          shipKey: "sub2",
          role: mode === "search" ? "search" : "support",
          detached: false,
          target: capDebugPoint(sub2Target),
          throttle: issued.throttle,
          padding: issued.padding,
          update: issued.update,
        };
      }
      }
    }
    return debugPlan;
  },
};
