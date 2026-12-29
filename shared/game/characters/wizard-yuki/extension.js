import { CHARACTER_DEFS } from "../catalog.js";
import { WIZARD_YUKI_CONFIG } from "./config.js";
import { DivinationRuntime } from "./divination-runtime.js";
import {
  advanceNanoWingmen,
  enforceTransferredNanoCap,
  hasAliveNanoScouts,
  nanoScoutLaunchCount,
  nanoScoutProfile,
  prepareNanoScoutOptions,
  registerNanoScout,
  serializeNanoScoutIds,
} from "./nano-runtime.js";
import {
  advanceInfernoChannelMovement,
  advanceInfernoChannels,
  clearInfernoShock,
  dispelHijackedDronesInVisionWaves,
  hasInfernoShock,
  initializeWizardYukiBattle,
  isHijackedDrone,
  isInfernoChanneling,
  maintainHijackedDrones,
} from "./inferno-runtime.js";
import { projectWizardYukiShip, projectWizardYukiStatuses, projectWizardYukiTeam } from "./projection.js";
import { visionWavesCoverEntity } from "../asakura/vision-wave.js";

const GUITAR_ENCORE = WIZARD_YUKI_CONFIG.flagship.guitarEncore;
const divinations = new WeakMap();

function divinationSource(team) {
  const source = team.ships.main;
  return team.mainCharacterId() === WIZARD_YUKI_CONFIG.characterId
    && source?.alive === true
    && !team.areSkillsDisabled()
    ? source
    : null;
}

function initializeDivination(team, facing) {
  if (!divinations.has(team)) {
    divinations.set(team, new DivinationRuntime(facing));
  }
}

export function updateDivinationPassive(team, enemyTeam, dt) {
  const runtime = divinations.get(team);
  if (!runtime) return;
  const source = divinationSource(team);
  const targets = source ? enemyTeam.getAllShips() : [];
  const revealedIds = runtime.advance({
    source: source ? { x: source.x, y: source.y } : null,
    targets: targets.map((target) => ({
      id: target.id,
      x: target.x,
      y: target.y,
      angle: target.angle,
      speed: target.speed,
      alive: target.alive,
      characterId: target.characterId,
      visible: team.visibleEnemyIds.has(target.id),
    })),
    now: team.match.elapsed,
    tick: team.match.tick,
    worldSize: team.match.worldSize,
  }, dt);
  if (revealedIds.length === 0) return;
  const targetById = new Map(targets.map((target) => [target.id, target]));
  for (const id of revealedIds) targetById.get(id)?.revealName();
}

function serializeDivinationSweep(team) {
  return divinations.get(team)?.sweep(divinationSource(team)?.id ?? null, team.match.elapsed) ?? null;
}

function serializeDivinationPassive(team) {
  return divinations.get(team)?.snapshot(divinationSource(team)?.id ?? null, team.match.elapsed) ?? null;
}

export default {
  id: WIZARD_YUKI_CONFIG.characterId,
  statusEffects: [[170, (ship, helpers) => projectWizardYukiStatuses(ship, helpers)]],
  positiveTimedEffects: ["guitarEncoreUntil"],
  timedAttributes: [
    [
      30,
      {
        until: "guitarEncoreUntil",
        multipliers: GUITAR_ENCORE.multipliers,
      },
    ],
  ],
  queries: {
    scoutProfile: [[10, nanoScoutProfile]],
    scoutLaunchCount: [[10, nanoScoutLaunchCount]],
    prepareScoutOptions: [[10, prepareNanoScoutOptions]],
    onScoutCreated: [[10, registerNanoScout]],
    onScoutTransferred: [[10, enforceTransferredNanoCap]],
    navigationAllowed: [[10, (ship) => !isInfernoChanneling(ship)]],
    weaponAllowed: [[10, (ship) => !isInfernoChanneling(ship)]],
    scoutOrderAllowed: [[10, (ship) => !isInfernoChanneling(ship)]],
    exclusiveMovement: [[10, (ship) => isInfernoChanneling(ship)]],
    hostileTargetable: [[10, (_attackerTeam, target) => !isHijackedDrone(target)]],
  },
  ship: {
    hooks: {
      // 古泉的 advanceMovement（顺序 10）在非光球态返回 false 会截断后续 hooks.first，因此这里以顺序 5 前置并在未引导时返回 null 透传。
      advanceMovement: [[5, (ship) => (advanceInfernoChannelMovement(ship) ? true : null)]],
      clearControl: [[40, (ship) => clearInfernoShock(ship)]],
      hasNegative: [[40, (ship) => hasInfernoShock(ship)]],
      clearNegative: [[40, (ship) => clearInfernoShock(ship)]],
    },
  },
  activeSkills: {
    flagship: (port, meta) => {
      if (!meta || !meta.sourceCharacterId || !meta.replicatedId) return false;
      // 复刻入口统一扣费一次，委托分舰效果时不再重复扣费。
      if (!port.spendEnergy(meta.cost || 0)) return false;

      if (meta.mode === "guitar_encore") {
        port.grantMainResources({
          hullRestoreRatio: GUITAR_ENCORE.hullRestoreRatio,
          energyRestoreRatio: GUITAR_ENCORE.energyRestoreRatio,
        });
        port.activateMainEffect("guitarEncoreUntil", GUITAR_ENCORE.durationSeconds);
        return true;
      }

      if (meta.mode === "direct") {
        const baseSubMeta = CHARACTER_DEFS[meta.sourceCharacterId]?.subSkill;
        if (!baseSubMeta) return false;
        const replicatedMeta = {
          ...baseSubMeta,
          cost: meta.cost,
          cooldown: meta.cooldown,
        };
        return port.executeReplicatedSub(meta.sourceCharacterId, replicatedMeta);
      }

      return false;
    },
    sub: (port, meta) => port.castInferno(meta),
  },
  createTeam: (team, facing) => ({
    hooks: {
      initializeMembers: [[15, () => initializeDivination(team, facing)]],
      serializeRadarPassive: [[10, () => team.mainCharacterId() === WIZARD_YUKI_CONFIG.characterId ? serializeDivinationPassive(team) : null]],
    },
  }),
  createBattle: (match) => ({
    initialize: [[30, () => initializeWizardYukiBattle(match)]],
    operations: {
      nanoWingmen: {
        phases: { afterTeams: 70 },
        run: () => advanceNanoWingmen(match, isHijackedDrone),
      },
      hijackMaintenance: {
        phases: { afterTeams: 75, beforeVisibility: 35, afterVisuals: 25 },
        run: () => maintainHijackedDrones(match),
      },
      hijackDispel: {
        phases: { beforeVisibility: 25 },
        run: () => dispelHijackedDronesInVisionWaves(match, visionWavesCoverEntity),
      },
      divination: {
        phases: { beforeBeams: 15 },
        run: (dt) => {
          for (const team of match.allTeams()) {
            updateDivinationPassive(team, match.hostileView(team.seat), dt);
          }
        },
      },
      infernoChannels: {
        phases: { beforeBeams: 20 },
        run: (dt) => advanceInfernoChannels(match, dt),
      },
    },
  }),
  projectShip: (ship) => projectWizardYukiShip(ship),
  projectTeam: (team) => {
    const isWizardMain = team.mainCharacterId() === WIZARD_YUKI_CONFIG.characterId;
    const hasNano = hasAliveNanoScouts(team);
    const projection = {};
    if (isWizardMain) {
      projection.radarSweep = serializeDivinationSweep(team);
    }
    if (isWizardMain || hasNano) {
      projection.nanoScoutIds = serializeNanoScoutIds(team);
    }
    return projectWizardYukiTeam(team, projection);
  },
};
