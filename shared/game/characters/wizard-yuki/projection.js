// 外星魔法使·长门白名单只读快照与状态栏投影；仅在对局启用该角色时输出新增字段。
import { WIZARD_YUKI_CONFIG } from "./config.js";
import { WIZARD_YUKI_VIEW_PARAMS } from "./view-params.js";
import { planInfernoBeat } from "./rules.js";
import {
  getInfernoCastCount,
  getInfernoChannel,
  getInfernoShock,
  isWizardYukiActive,
  serializeHijackedDroneIds,
  serializeInfernoEffects,
} from "./inferno-runtime.js";

const GUITAR_ENCORE = WIZARD_YUKI_CONFIG.flagship.guitarEncore;
const INFERNO_HIJACK = WIZARD_YUKI_CONFIG.inferno.hijack;
const INFERNO_LASER = WIZARD_YUKI_CONFIG.inferno.laser;

export function projectWizardYukiShip(ship) {
  if (!isWizardYukiActive(ship.team.match)) return {};
  const now = ship.team.match.elapsed;
  const projection = {};

  if (ship.characterId === WIZARD_YUKI_CONFIG.characterId) {
    const castCount = getInfernoCastCount(ship);
    const nextPlan = planInfernoBeat(castCount);
    const channel = getInfernoChannel(ship);
    const replicated = ship.key === "main" && ship.team.mainCharacterId() === WIZARD_YUKI_CONFIG.characterId
      ? ship.team.flagshipSkillMeta()
      : null;
    projection.wizardYuki = {
      replicatedSubId: replicated?.replicatedId ?? null,
      requiresSoloMain: Boolean(replicated?.requiresSoloMain),
      soloReady: ship.team.fleetMemberCountForShip("main") === 1,
      infernoCastCount: castCount,
      nextBeat: nextPlan.beat,
      nextMode: nextPlan.mode,
      channeling: channel
        ? {
            phase: channel.phase,
            remaining: Math.max(0, (channel.phase === "charge" ? channel.fireAt : channel.endsAt) - now),
            angle: channel.angle,
          }
        : null,
    };
  }

  const shock = getInfernoShock(ship);
  if (shock && shock.recoverUntil > now) {
    const controlLocked = shock.lockUntil > now;
    projection.infernoShock = {
      active: true,
      controlLocked,
      lockRemaining: Math.max(0, shock.lockUntil - now),
      recoveryRemaining: Math.max(0, shock.recoverUntil - now),
    };
  }

  return projection;
}

export function projectWizardYukiStatuses(ship, { add }) {
  if (!isWizardYukiActive(ship.team.match) || !ship.alive) return;
  const team = ship.team;
  const now = team.match.elapsed;
  const skillsDisabled = team.areSkillsDisabled();

  const encoreUntil = Number(ship.effects?.guitarEncoreUntil) || 0;
  if (!skillsDisabled && encoreUntil > now) {
    add("guitar_encore", encoreUntil, GUITAR_ENCORE.durationSeconds, {
      encoreBoost: WIZARD_YUKI_VIEW_PARAMS.encoreBoost,
      encoreDuration: WIZARD_YUKI_VIEW_PARAMS.encoreDuration,
    });
  }

  if (ship.characterId === WIZARD_YUKI_CONFIG.characterId) {
    const channel = getInfernoChannel(ship);
    if (channel) {
      const isCharge = channel.phase === "charge";
      const expiresAt = isCharge ? channel.fireAt : channel.endsAt;
      const duration = isCharge ? INFERNO_LASER.chargeSeconds : INFERNO_LASER.fireSeconds;
      if (expiresAt > now) {
        add("inferno_channel", expiresAt, duration, { phase: channel.phase });
      }
    } else if (!skillsDisabled && ship.key !== "main") {
      const nextPlan = planInfernoBeat(getInfernoCastCount(ship));
      if (nextPlan.enhanced) {
        add("inferno_ready", null, null);
      }
    }
  }

  const shock = getInfernoShock(ship);
  if (shock && shock.recoverUntil > now && !ship.isControlImmune()) {
    const totalDuration = INFERNO_HIJACK.shockLockSeconds + INFERNO_HIJACK.shockRecoverySeconds;
    add("inferno_shock", shock.recoverUntil, totalDuration, {
      shockLock: WIZARD_YUKI_VIEW_PARAMS.shockLock,
      shockRecovery: WIZARD_YUKI_VIEW_PARAMS.shockRecovery,
      controlLocked: shock.lockUntil > now,
    });
  }
}

export function projectWizardYukiTeam(team, baseProjection = {}) {
  if (!isWizardYukiActive(team.match)) return baseProjection;
  return {
    ...baseProjection,
    hijackedDroneIds: serializeHijackedDroneIds(team),
    wizardInfernoEffects: serializeInfernoEffects(team),
  };
}
