import { YUKI_COMBAT_SCOUT_STATS, YUKI_COMBAT_SCOUT_LAUNCH_COUNT } from "../../model/model-support.js";
import { initializeRadar, updateRadarPassive, serializeRadarSweep, serializeRadarPassive } from "./radar-port.js";
export default {
  activeSkills: {
    sub: (port) => { port.launchBurstScouts(); return true; },
  },
  rules: {
    effectiveVision(ship) {
      let value = ship.statWithBuffs("vision", ship.base.vision);
      if (ship.characterId === "yuki" && !ship.isAttached()) value += 24;
      return value;
    },
  },
  queries: {
    scoutProfile: [[20, (team, config, pattern) => {
      const combatCapable = config.combatCapable ?? team.hasYukiFlagship();
      const vision = combatCapable ? YUKI_COMBAT_SCOUT_STATS.vision : config.vision || (pattern === "burst" ? 86 : 95);
      return {
        combatCapable, vision, attackRange: combatCapable ? vision : 0,
        damage: combatCapable ? YUKI_COMBAT_SCOUT_STATS.damage : 0,
        fireRate: combatCapable ? YUKI_COMBAT_SCOUT_STATS.fireRate : 0,
      };
    }]],
    scoutLaunchCount: [[20, (team) => team.hasYukiFlagship() ? YUKI_COMBAT_SCOUT_LAUNCH_COUNT : 1]],
  },
  id: "yuki",
  createTeam: (team, facing) => ({
    hooks: {
      initializeMembers: [[10, () => initializeRadar(team, facing)]],
      serializeRadarPassive: [[20, () => team.hasYukiFlagship() ? serializeRadarPassive(team) : null]],
    },
  }),
  createBattle: (match) => ({ operations: { radar: { phases: { beforeBeams: 10 }, run: (dt) => {
    for (const team of match.allTeams()) {
      updateRadarPassive(team, match.hostileView(team.seat), dt);
    }
  } } } }),
  projectTeam: (team) => team.mainCharacterId() === "wizard_yuki" ? {} : ({ radarSweep: serializeRadarSweep(team) }),
};
