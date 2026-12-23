import { launchBurstScouts } from "../characters/interactions/character-launch.js";
import { convertZoneSupport } from "../characters/interactions/support-conversion.js";
import { skillMetaForCharacter } from "../characters/catalog.js";
import { activateKoizumiOrb } from "../characters/koizumi/orb.js";
import { activateVisionWaveSkill } from "../characters/asakura/vision-wave.js";
import { executeFlagshipEffect, executeSubEffect } from "../characters/assembly/active-skills.js";

import type { Team } from "../model/team.js";
import type { Ship } from "../model/ship.js";
import type { SkillMeta, SkillPort, SubSkillOptions } from "../systems/skill-cycle.js";

interface FlagshipEffects {
  activateSupport(duration: number): boolean;
  activateSponsor(duration: number): void;
}

export function createTeamSkillPort(team: Team, flagship: FlagshipEffects): SkillPort {
  function subEffects(ship: Ship, options: SubSkillOptions) {
    return {
      emitHeroPower: (meta: SkillMeta) => team.match.queueHeroPower(ship, meta),
      activateOrb: (duration: number) => {
        const ok = activateKoizumiOrb(ship, duration);
        if (ok) ship.markActiveSkillEffectStarted("koizumiOrb");
        return ok;
      },
      launchBurstScouts: () => launchBurstScouts(team, ship),
      castBeam: () => team.castBeamFromShip(ship.key, options.targetX!, options.targetY!),
      refundEnergy: (amount: number) => ship.restoreEnergy(amount),
      activateEffect: (key: Parameters<Ship["activateTimedEffect"]>[0], duration: number) => ship.activateTimedEffect(key, duration),
      restoreHullFraction: (fraction: number) => ship.restoreHull(ship.maxHp * fraction),
      bribeZone: () => convertZoneSupport(ship, Number(options.zoneId) || 5),
      ensureMinimumSpeed: () => ship.setFlightSpeed(Math.max(ship.speed, ship.minimumFlightSpeed())),
    };
  }
  return Object.freeze<SkillPort>({
    flagshipAvailable: () => team.match.rules.flagshipSkillAvailable(team),
    metadata: (key, mode) => skillMetaForCharacter(team.ships[key].characterId, mode),
    caster: (key) => {
      const ship = team.ships[key];
      return ship && Object.freeze({
        get alive() { return ship.alive; },
        canControl: () => ship.canControl(), isSilenced: () => ship.isSilenced(),
        isAttached: () => ship.isAttached(),
        exclusiveMovement: () => team.match.rules.orbActive(ship),
      });
    },
    disabled: () => team.areSkillsDisabled(),
    exclusive: (key) => team.match.shipEffects.castExclusiveSubSkill(team.ships[key]),
    spendEnergy: (key, cost) => team.spendEnergyForShip(team.ships[key], cost),
    executeFlagship: (meta) => executeFlagshipEffect(team.loadout.main, {
      spendEnergy: (cost: number) => team.spendEnergyForShip("main", cost),
      switchForm: () => team.switchFuture1096Form(),
      activateVisionWave: (options: Parameters<typeof activateVisionWaveSkill>[1]) => activateVisionWaveSkill(team, options),
      ...flagship,
    }, meta),
    executeSub: (key, options, meta) => executeSubEffect(team.ships[key].characterId, subEffects(team.ships[key], options), meta),
    refreshVisibility: () => {
      for (const item of team.match.allTeams()) {
        item.computeVisibility(team.match.hostileView(item.seat)!);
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
