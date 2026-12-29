import { launchBurstScouts } from "../characters/interactions/character-launch.js";
import { convertZoneSupport } from "../characters/interactions/support-conversion.js";
import { skillMetaForCharacter } from "../characters/catalog.js";
import { activateKoizumiOrb } from "../characters/koizumi/orb.js";
import { activateVisionWaveSkill } from "../characters/asakura/vision-wave.js";
import { castStarringInferno } from "../characters/wizard-yuki/inferno-runtime.js";
import { executeFlagshipEffect, executeSubEffect } from "../characters/assembly/active-skills.js";

export function createTeamSkillPort(team, flagship) {
  function subEffects(ship, options = {}, { allowReplicated = false, refundEnergy = null } = {}) {
    return {
      emitHeroPower: (meta) => team.match.queueHeroPower(ship, meta),
      activateOrb: (duration) => {
        const ok = activateKoizumiOrb(ship, duration, { allowReplicated });
        if (ok) ship.markActiveSkillEffectStarted("koizumiOrb");
        return ok;
      },
      launchBurstScouts: () => launchBurstScouts(team, ship),
      castBeam: () => team.castBeamFromShip(ship.key, options.targetX, options.targetY),
      refundEnergy: (amount) => (refundEnergy ? refundEnergy(amount) : ship.restoreEnergy(amount)),
      activateEffect: (key, duration) => ship.activateTimedEffect(key, duration),
      restoreHullFraction: (fraction) => ship.restoreHull(ship.maxHp * fraction),
      bribeZone: () => convertZoneSupport(ship, Number(options.zoneId) || 5),
      ensureMinimumSpeed: () => ship.setFlightSpeed(Math.max(ship.speed, ship.minimumFlightSpeed())),
      castInferno: (meta) => castStarringInferno(
        ship,
        options,
        meta,
        (amount) => (refundEnergy ? refundEnergy(amount) : ship.restoreEnergy(amount)),
      ),
    };
  }
  return Object.freeze({
    flagshipAvailable: () => team.match.rules.flagshipSkillAvailable(team),
    metadata: (key, mode) => (mode === "flagship" && key === "main"
      ? team.flagshipSkillMeta()
      : skillMetaForCharacter(team.ships[key].characterId, mode)),
    isSoloMain: () => team.fleetMemberCountForShip("main") === 1,
    caster: (key) => {
      const ship = team.ships[key];
      return ship && Object.freeze({
        get alive() { return ship.alive; },
        canControl: () => ship.canControl(), isSilenced: () => ship.isSilenced(),
        isAttached: () => ship.isAttached(),
        exclusiveMovement: () => team.match.rules.orbActive(ship) || team.match.rules.isExclusiveMovement(ship),
      });
    },
    disabled: () => team.areSkillsDisabled(),
    exclusive: (key) => team.match.shipEffects.castExclusiveSubSkill(team.ships[key]),
    spendEnergy: (key, cost) => team.spendEnergyForShip(team.ships[key], cost),
    executeFlagship: (meta, options = {}) => {
      let spendSnapshot = null;
      const refundReplicatedEnergy = (amount) => {
        if (!spendSnapshot) {
          team.ships.main.restoreEnergy(amount);
          return;
        }
        for (const entry of spendSnapshot) {
          if (entry.ship.alive && entry.ship.energy < entry.energy) {
            entry.ship.restoreEnergy(entry.energy - entry.ship.energy);
          }
        }
        spendSnapshot = null;
      };
      return executeFlagshipEffect(team.loadout.main, {
        spendEnergy: (cost) => {
          const snapshot = team.fleetMembersForShip("main")
            .filter((member) => member.alive)
            .map((member) => ({ ship: member, energy: member.energy }));
          const ok = team.spendEnergyForShip("main", cost);
          spendSnapshot = ok ? snapshot : null;
          return ok;
        },
        switchForm: () => team.switchFuture1096Form(),
        activateVisionWave: (waveOptions) => activateVisionWaveSkill(team, waveOptions),
        executeReplicatedSub: (characterId, subMeta, replicatedOptions = options) =>
          executeSubEffect(
            characterId,
            subEffects(team.ships.main, replicatedOptions, {
              allowReplicated: true,
              refundEnergy: refundReplicatedEnergy,
            }),
            subMeta,
          ),
        grantMainResources: (resources) => team.ships.main.grantResources(resources),
        activateMainEffect: (key, duration) => team.ships.main.activateTimedEffect(key, duration),
        ...flagship,
      }, meta);
    },
    executeSub: (key, options, meta) => executeSubEffect(team.ships[key].characterId, subEffects(team.ships[key], options), meta),
    refreshVisibility: () => {
      for (const item of team.match.allTeams()) {
        item.computeVisibility(team.match.hostileView(item.seat));
      }
    },
    record: (action) => team.match.recordAction(team.seat, action),
    reveal: (key) => {
      const ship = team.ships[key];
      if (!ship || ship.nameRevealed) return;
      if (team.match.enemyTeamsOf(team.seat).some((enemy) => enemy.visibleEnemyIds.has(ship.id))) {
        ship.revealName();
      }
    },
  });
}
