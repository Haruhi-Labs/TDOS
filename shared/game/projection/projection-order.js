// 保留既有 JSON 字段顺序，避免纯装配调整改变快照字节与回放摘要；新字段自动追加。
export function orderedProjection(base, extension, order) {
  for (const key of Object.keys(extension)) if (Object.hasOwn(base, key)) throw new Error(`角色投影覆盖基础字段：${key}`);
  const result = {};
  for (const key of order) {
    if (Object.hasOwn(base, key)) result[key] = base[key];
    else if (Object.hasOwn(extension, key)) result[key] = extension[key];
  }
  for (const key of Object.keys(base)) if (!Object.hasOwn(result, key)) result[key] = base[key];
  for (const key of Object.keys(extension)) if (!Object.hasOwn(result, key)) result[key] = extension[key];
  return result;
}
export const SHIP_WIRE_FIELDS = Object.freeze("id key slotKey characterId characterName name x y angle speed cooldown hp maxHp energy maxEnergy fleetEnergy fleetMaxEnergy alive radius throttle vision range attached canControl bladeQueen catPawVolley silenced stunRemaining silenceRemaining heroPowerShock koizumiOrb knockedBack haruhiImpactReady clawMarks nameRevealed buffs statusEffects bunnyHaruhi bunnyStageExposure entityRole bunnyCompanion bunnyReliable route wizardYuki infernoShock".split(" "));
export const TEAM_WIRE_FIELDS = Object.freeze("seat name color splitLevel loadout bunnyStage energy maxEnergy hullRatio future1096Form haruhiFlagship koizumiBarrier shamisenHunt skillsDisabled autoScout cooldowns visibleEnemyIds radarSweep visionWaves koizumiImpactWaves ships extraShips scouts wingmen beams nanoScoutIds hijackedDroneIds wizardInfernoEffects".split(" "));
export const MULTI_FLEET_TEAM_WIRE_FIELDS = Object.freeze(["seat", "sideId", ...TEAM_WIRE_FIELDS.slice(1)]);
