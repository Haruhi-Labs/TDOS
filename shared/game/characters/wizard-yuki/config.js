// 外星魔法使·长门角色纯数据配置；零外部运行时依赖，不在此模块执行角色注册。
function freezeTree(value) {
  for (const child of Object.values(value)) {
    if (child && typeof child === "object") freezeTree(child);
  }
  return Object.freeze(value);
}

export const WIZARD_YUKI_CONFIG = freezeTree({
  characterId: "wizard_yuki",
  flagshipSkillId: "mysterious_guitarist",
  subSkillId: "starring_inferno",
  encoreReplicatedSkillId: "guitar_encore",
  baseStats: {
    hp: 720,
    energy: 170,
    energyRegen: 14.8,
    moveDrain: 7.2,
    speed: 31,
    turnRate: 0.48,
    accel: 0.94,
    vision: 176,
    range: 520,
    damage: 24,
    fireRate: 0.45,
    radius: 11.52,
  },
  flagship: {
    cooldownMultiplier: 0.9,
    costMultiplier: 0.8,
    soloRequiredSubIds: ["koizumi", "asakura"],
    guitarEncore: {
      baseCooldown: 30,
      cost: 48,
      durationSeconds: 8,
      hullRestoreRatio: 0.12,
      energyRestoreRatio: 0.2,
      multipliers: {
        speed: 1.18,
        turnRate: 1.18,
        damage: 1.18,
        fireRate: 1.18,
      },
    },
    nano: {
      mainLaunchCount: 2,
      subLaunchCount: 1,
      maxActivePerTeam: 6,
      hp: 1,
      radius: 4.2,
      vision: 156,
      lifeSeconds: 18,
      cruiseSpeed: 64,
      pounceSpeed: 98,
      pounceRange: 156,
      contactDamage: 16,
      silenceSeconds: 3,
      silenceImmunitySeconds: 7,
    },
    divination: {
      maxRadius: 480,
      identifyRadius: 240,
      rotationSeconds: 2.0,
      contactLifeSeconds: 2.4,
      predictionHorizonSeconds: 2.5,
      originNoiseBase: 6,
      originNoiseScale: 75,
      landingNoiseBase: 12,
      landingNoiseScale: 95,
    },
  },
  inferno: {
    cooldownSeconds: 12,
    energyCost: 56,
    target: "point",
    enhancedEvery: 3,
    lightning: {
      range: 560,
      hitRadius: 12,
      visualSeconds: 0.22,
      maxHpDamageRatio: 0.1,
    },
    hijack: {
      pulseRadius: 260,
      durationSeconds: 5.0,
      flightSpeed: 88,
      maxProjectionDistance: 480,
      visibleSeekRange: 240,
      resonanceMinDrones: 3,
      resonanceImpactRadius: 220,
      shockLockSeconds: 1.0,
      shockRecoverySeconds: 2.5,
      shockImmunitySeconds: 10.0,
    },
    laser: {
      chargeSeconds: 1.09,
      fireSeconds: 3.0,
      pulseIntervalSeconds: 0.5,
      pulseCount: 6,
      range: 680,
      hitRadius: 28,
      pulseDamageRatios: {
        single: 0.045,
        double: 0.038,
        triple: 0.032,
      },
    },
  },
});
