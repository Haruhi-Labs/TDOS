// 外星魔法使·长门共享 HUD 视图辅助：单人、联机与观战共用，只读消费最新权威快照。
import { CHARACTER_DEFS, effectiveFlagshipSkillMeta } from "../../shared/game/characters/catalog.js";
import { WIZARD_YUKI_CONFIG as C } from "../../shared/game/characters/wizard-yuki/config.js";
import { skillText, t } from "../i18n.js";
import { isShipControlLocked } from "./ship-selection.js";

export function isFlagshipAim(pendingAim) {
  return Boolean(pendingAim && (pendingAim.slot === "flagship" || pendingAim.shipKey === "main"));
}

export function isWizardYukiMain(own, fallbackLoadout = null) {
  const loadout = own?.loadout || fallbackLoadout;
  return Boolean((own?.ships?.main?.characterId || loadout?.main) === C.characterId);
}

export function wizardReplicatedDisplayName(meta) {
  if (!meta) return skillText(C.characterId, "flagship");
  if (meta.mode === "guitar_encore" || meta.replicatedId === C.encoreReplicatedSkillId) {
    return t("吉他复刻·{name}", { name: t("激奏共鸣") });
  }
  const sourceId = meta.sourceCharacterId;
  if (sourceId && CHARACTER_DEFS[sourceId]) {
    return t("吉他复刻·{name}", { name: skillText(sourceId, "sub") });
  }
  return skillText(C.characterId, "flagship");
}

export function effectiveFlagshipSkillPresentation(own, fallbackLoadout = null) {
  const loadout = own?.loadout || fallbackLoadout;
  if (!loadout?.main) return null;
  if (loadout.main !== C.characterId) return null;
  const meta = effectiveFlagshipSkillMeta({ loadout });
  if (!meta || meta.id !== C.flagshipSkillId) return null;
  return {
    ...meta,
    name: wizardReplicatedDisplayName(meta),
    description: skillText(C.characterId, "flagship", "description"),
  };
}

export function wizardFlagshipSoloReady(own, mainShip) {
  if (typeof mainShip?.wizardYuki?.soloReady === "boolean") {
    return mainShip.wizardYuki.soloReady;
  }
  const ships = own?.ships || {};
  const attachedSubAlive = ["sub1", "sub2"].some((key) => {
    const sub = ships[key];
    return Boolean(sub && sub.alive && sub.attached);
  });
  return !attachedSubAlive;
}

export function wizardFlagshipBlockReason(own, mainShip, meta) {
  if (!mainShip?.alive) return "dead";
  if (own?.skillsDisabled) return "skills_disabled";
  if (isShipControlLocked(mainShip)) return mainShip.stunRemaining > 0 ? "stun" : "control_locked";
  if (mainShip.silenced) return "silenced";
  if (mainShip.koizumiOrb?.active) return "orb";
  if (meta?.requiresSoloMain && !wizardFlagshipSoloReady(own, mainShip)) return "solo_required";
  if ((Number(own?.cooldowns?.flagship) || 0) > 0) return "cooldown";
  if ((Number(mainShip.fleetEnergy ?? mainShip.energy) || 0) < (Number(meta?.cost) || 0)) return "low_energy";
  return null;
}

export function wizardFlagshipStateLabel(own, mainShip, meta, pendingAim = null) {
  const reason = wizardFlagshipBlockReason(own, mainShip, meta);
  if (reason === "dead") return t("已击沉");
  if (reason === "skills_disabled") return t("已封印");
  if (reason === "stun") return t("眩晕");
  if (reason === "control_locked") return t("不可操控");
  if (reason === "silenced") return t("沉默中");
  if (reason === "orb") return mainShip.koizumiOrb?.phase === "returning" ? t("自动归航") : t("光球形态");
  if (reason === "solo_required") return t("单飞后可用");
  if (reason === "cooldown") return `${(Number(own?.cooldowns?.flagship) || 0).toFixed(1)}s`;
  if (reason === "low_energy") return t("能量不足");
  if (isFlagshipAim(pendingAim)) return t("点击战场瞄准");
  return t("就绪");
}

export function wizardFlagshipSuffix(own, mainShip, meta, pendingAim = null) {
  const reason = wizardFlagshipBlockReason(own, mainShip, meta);
  if (reason === "skills_disabled") return t("（已被封印）");
  if (reason === "silenced") return t("（沉默中）");
  if (reason === "orb") return mainShip.koizumiOrb?.phase === "returning" ? t("（自动归航）") : t("（光球形态）");
  if (reason === "solo_required") return t("（单飞后可用）");
  if (reason === "cooldown") return t("（冷却{seconds}秒）", { seconds: (Number(own?.cooldowns?.flagship) || 0).toFixed(1) });
  if (isFlagshipAim(pendingAim)) return t("（地图点击瞄准）");
  return "";
}

export function wizardInfernoBeatInfo(ship) {
  const state = ship?.wizardYuki;
  const every = C.inferno.enhancedEvery;
  const rawBeat = Number(state?.nextBeat);
  const beat = Number.isInteger(rawBeat) && rawBeat >= 1 && rawBeat <= every ? rawBeat : 1;
  const enhanced = beat === every || state?.nextMode === "laser";
  const channeling = state?.channeling?.phase ? state.channeling : null;
  return { beat, every, enhanced, channeling };
}

export function wizardInfernoTitle(ship) {
  const { beat, every, enhanced, channeling } = wizardInfernoBeatInfo(ship);
  if (channeling) {
    return `${skillText(C.characterId, "sub")} · ${t(channeling.phase === "charge" ? "蓄力中" : "照射中")}`;
  }
  return enhanced
    ? t("Starring Inferno · 终焉激光 ({beat}/{every})", { beat, every })
    : t("Starring Inferno ({beat}/{every})", { beat, every });
}

export function wizardInfernoStateLabel(own, ship, meta, pendingAim = null) {
  if (!ship?.alive) return t("已击沉");
  const { beat, every, enhanced, channeling } = wizardInfernoBeatInfo(ship);
  if (channeling) {
    const remaining = Math.max(0, Number(channeling.remaining) || 0).toFixed(1);
    return t(channeling.phase === "charge" ? "蓄力中 {seconds}s" : "照射中 {seconds}s", { seconds: remaining });
  }
  if (own?.skillsDisabled) return t("已封印");
  if (isShipControlLocked(ship)) return t(ship.stunRemaining > 0 ? "眩晕" : "不可操控");
  if (ship.silenced) return t("沉默中");
  if (ship.koizumiOrb?.active) return ship.koizumiOrb.phase === "returning" ? t("自动归航") : t("光球形态");
  if (ship.attached) return t("分离后可用");
  if (!ship.canControl) return t("不可操控");
  const cooldown = Number(own?.cooldowns?.[ship.key]) || 0;
  if (cooldown > 0) return `${cooldown.toFixed(1)}s`;
  if ((Number(ship.fleetEnergy ?? ship.energy) || 0) < (Number(meta?.cost) || 0)) return t("能量不足");
  if (pendingAim && !isFlagshipAim(pendingAim) && pendingAim.shipKey === ship.key) return t("点击战场瞄准");
  return enhanced ? t("终焉激光 ({beat}/{every})", { beat, every }) : `${beat}/${every}`;
}
