// 保留既有 JSON 字段顺序，避免纯装配调整改变快照字节与回放摘要；新字段自动追加。
export function orderedProjection<Base extends object, Extra extends object>(base: Base, extension: Extra, order: readonly string[]): Base & Extra {
  for (const key of Object.keys(extension)) if (Object.hasOwn(base, key)) throw new Error(`角色投影覆盖基础字段：${key}`);
  const result: Record<string, unknown> = {};
  for (const key of order) {
    if (Object.hasOwn(base, key)) result[key] = base[key as keyof Base];
    else if (Object.hasOwn(extension, key)) result[key] = extension[key as keyof Extra];
  }
  for (const key of Object.keys(base)) if (!Object.hasOwn(result, key)) result[key] = base[key as keyof Base];
  for (const key of Object.keys(extension)) if (!Object.hasOwn(result, key)) result[key] = extension[key as keyof Extra];
  return result as Base & Extra;
}
export const SHIP_WIRE_FIELDS = Object.freeze("id key slotKey characterId characterName name x y angle speed cooldown hp maxHp energy maxEnergy fleetEnergy fleetMaxEnergy alive radius throttle vision range attached canControl bladeQueen catPawVolley silenced stunRemaining silenceRemaining heroPowerShock koizumiOrb knockedBack haruhiImpactReady clawMarks nameRevealed buffs statusEffects bunnyHaruhi bunnyStageExposure entityRole bunnyCompanion bunnyReliable route".split(" "));
export const TEAM_WIRE_FIELDS = Object.freeze("seat name color splitLevel loadout bunnyStage energy maxEnergy hullRatio future1096Form haruhiFlagship koizumiBarrier shamisenHunt skillsDisabled autoScout cooldowns visibleEnemyIds radarSweep visionWaves koizumiImpactWaves ships extraShips scouts wingmen beams".split(" "));
export const MULTI_FLEET_TEAM_WIRE_FIELDS = Object.freeze(["seat", "sideId", ...TEAM_WIRE_FIELDS.slice(1)]);
