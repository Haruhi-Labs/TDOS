import assert from "node:assert/strict";
import "tsx/esm";

const contracts = new Map([
  ["../src/battle/battle-view.js", [
    "LEGACY_STATE_SCHEMA", "MULTI_FLEET_STATE_SCHEMA", "SUPPORTED_STATE_SCHEMAS", "createBattleView", "ensureBattleView",
    "isTeamEliminated", "resolveStateSeatOrder", "teamBySeatStrict", "validateBattleStateSchema",
  ]],
  ["../shared/game-version.js", [
    "GAME_VERSION", "GAME_VERSION_LABELS", "PUBLISHED_GAME_VERSIONS", "UNVERSIONED_GAME_VERSION", "normalizeGameVersion",
  ]],
  ["../shared/statistics-version.js", ["LEGACY_STATISTICS_VERSION", "isStatisticsVersion", "statisticsVersionGroup"]],
  ["../shared/protocol/ruleset-version.js", ["RULESET_VERSION", "evaluateRulesetCompatibility"]],
  ["../shared/protocol/room-formats.js", [
    "LEGACY_STATE_SCHEMA", "MULTI_FLEET_STATE_SCHEMA", "ROOM_FORMATS", "ROOM_FORMAT_IDS", "SUPPORTED_STATE_SCHEMAS",
    "evaluateRoomFormatCapability", "getRoomFormat", "isSupportedRoomFormat", "resolveRequestedRoomFormat", "seatsForSide", "sideForSeatInFormat",
  ]],
  ["../shared/protocol/match-actions.js", ["MATCH_ACTION_TYPES", "isMatchAction", "matchActions", "validateMatchAction"]],
  ["../src/battle/action-transport.js", ["createLocalBattleActionTransport", "createRemoteBattleActionTransport"]],
  ["../shared/game/characters/haruhi/flagship.js", [
    "HARUHI_ALIEN_INTERVAL", "HARUHI_BOOST_MULTIPLIER", "HARUHI_DAMAGE_TAKEN_MULTIPLIER",
    "HARUHI_ESPER_ABSORB_RADIUS_MULTIPLIER", "HARUHI_ESPER_ORBIT_SPEED",
    "HARUHI_OTHERWORLDER_COOLDOWN", "HARUHI_OTHERWORLDER_DAMAGE_RATIO",
    "HARUHI_OTHERWORLDER_KNOCKBACK_DURATION", "HARUHI_SUPPORTS", "HARUHI_SUPPORT_LABELS",
    "HARUHI_TIME_TRAVELER_BEAM_GAP", "HARUHI_TIME_TRAVELER_INTERVAL",
    "activateHaruhiFlagship", "createHaruhiFlagshipState", "haruhiBoostActive",
    "haruhiDamageTakenMultiplier", "haruhiEsperOrb", "haruhiOtherworlderReady",
    "haruhiStatMultiplier", "hasHaruhiSupport", "projectileAbsorptionPoint",
    "serializeHaruhiFlagship", "triggerHaruhiOtherworlder", "updateHaruhiFlagship",
  ]],
  ["../shared/game-core.js", [
    "AUTO_SCOUT_COOLDOWN_MULTIPLIER", "BotController", "CHARACTER_DEFS", "CHARACTER_ORDER",
    "DEFAULT_AI_LOADOUT", "DEFAULT_MAP_PADDING", "DEFAULT_TEAM_LOADOUT", "DEFAULT_THROTTLE_GEAR",
    "DEFAULT_WORLD_SIZE", "ENERGY_GEAR_PROFILES", "FIRE_ARC_BANDS",
    "MANUAL_SCOUT_COOLDOWN", "MatchSimulation", "SCOUT_LAUNCH_COST", "SNAPSHOT_RATE",
    "THROTTLE_GEAR_VALUES", "TICK_DT", "TICK_RATE", "YUKI_RADAR_ROTATION_SECONDS", "__resetEntityIds",
    "buildZones", "clamp", "cloneLoadout", "distance", "energyProfileForThrottle", "energyRateForThrottle",
    "fireArcDensityMultiplier", "lerp", "normalizeLoadout", "normalizeThrottleToGear", "quadraticPoint",
    "randomAiLoadout", "skillMetaForCharacter", "slotLabel", "throttleForGear", "throttleGearForValue",
  ]],
  ["../src/i18n.js", [
    "SUPPORTED_LOCALES", "bindLanguageSelector", "characterName", "characterShortName",
    "characterText", "fleetSideLabel", "formatClockTime", "formatSeconds", "getLocale", "getLocaleInfo",
    "initI18n", "languageSelectorHTML", "localizeFloatingText", "roomFormatLabel", "seatLabel", "setLocale",
    "shipCharacterName", "shipDisplayName", "sideLabel", "skillText", "slotLabel", "splitLabel", "t", "translateServerText",
  ]],
  ["../src/character-presentation.js", ["characterPresentation", "skillPresentation"]],
  ["../src/character-select.js", [
    "CHARACTER_THEMES", "TEAM_COLORS", "createCharacterSelect", "drawInGamePortrait",
    "getLoadedPortraitImage", "getPortrait", "invalidatePortrait", "loadPortraitImage",
  ]],
  ["../src/battle/render.js", [
    "ROUTE_HANDLE_RADIUS", "drawBackground", "drawBattleCountdown", "drawBattleWorld", "drawBeam",
    "drawBladeQueenAura", "drawBurst", "drawCurveKnob", "drawFloatingText", "drawMinimap", "drawNoDataHint",
    "drawPauseOverlay", "drawProjectile", "drawRoute", "drawScout", "drawSelectedFireArc",
    "drawSelectedVisionCircle", "drawShip", "drawShipNameLabel", "drawSubSkillAimHint", "drawTargetMarker",
    "drawTeamVisionCircles", "drawWingman", "drawYukiRadar", "drawYukiRadarMinimap", "drawZones",
  ]],
]);

for (const [modulePath, expectedExports] of contracts) {
  const module = await import(modulePath);
  assert.deepEqual(
    Object.keys(module).sort(),
    [...expectedExports].sort(),
    `${modulePath} 的公共导出发生变化；若为有意修改，请同步更新兼容契约`,
  );
}

console.log(`公共 API 校验通过：${contracts.size} 个兼容入口的导出保持稳定。`);
