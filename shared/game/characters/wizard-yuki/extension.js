import { CHARACTER_DEFS } from "../catalog.js";
import { WIZARD_YUKI_CONFIG } from "./config.js";

const GUITAR_ENCORE = WIZARD_YUKI_CONFIG.flagship.guitarEncore;

export default {
  id: WIZARD_YUKI_CONFIG.characterId,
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
  },
};
