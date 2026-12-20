// 外星魔法使·长门白名单只读快照与状态栏投影；仅在对局启用该角色时输出新增字段。
import { WIZARD_YUKI_CONFIG } from "./config.js";
import { planInfernoBeat } from "./rules.js";
import {
  getInfernoCastCount,
  getInfernoChannel,
  getInfernoShock,
  isWizardYukiActive,
  serializeHijackedDroneIds,
  serializeInfernoEffects,
} from "./inferno-runtime.js";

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

export function projectWizardYukiTeam(team, baseProjection = {}) {
  if (!isWizardYukiActive(team.match)) return baseProjection;
  return {
    ...baseProjection,
    hijackedDroneIds: serializeHijackedDroneIds(team),
    wizardInfernoEffects: serializeInfernoEffects(team),
  };
}
