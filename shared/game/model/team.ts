import type { ModelWorld, TrainingStats } from "./model-support.js";
import type { Point } from "../foundation/math.js";
import type { Scout } from "./scout.js";
import type { Wingman } from "./wingman.js";
import type { createHostileView } from "../adapters/combat-targets.js";
import type { CooldownKey, SubSkillOptions } from "../systems/skill-cycle.js";

export type EnemyView = ReturnType<typeof createHostileView>;
export type CombatUnit = (Ship | Scout | Wingman) & {
  isDamageImmune?(): boolean;
  isTargetableByFire?(): boolean;
};
type Presentation = Partial<Record<"color" | "huntColor" | "projectileColor", string>>;
type TeamOptions = {
  sideId?: string;
  presentation?: Presentation;
  loadout?: Record<string, string>;
};

import { CHARACTER_ASSEMBLY } from "../characters/assembly/character-assembly.js";
import { FleetRoster } from "../systems/fleet-roster.js";
import { FleetPerception } from "../systems/visibility.js";
import { AUTO_SCOUT_COOLDOWN_MULTIPLIER, MANUAL_SCOUT_COOLDOWN, SCOUT_LAUNCH_COST } from "../rules/combat-rules.js";
import { AircraftOperations } from "../systems/aircraft-operations.js";
import { createAircraftPort } from "../adapters/aircraft-port.js";
import { SkillCycle } from "../systems/skill-cycle.js";
import { createTeamSkillPort } from "../adapters/team-skill-port.js";
import { FleetFormation } from "../systems/fleet-formation.js";
import { createFormationPort } from "../adapters/formation-port.js";
import { BeamSystem } from "../systems/beam-system.js";
import { createTeamBeamPort, beamCasterState } from "../adapters/beam-port.js";
// 舰队状态所有者与领域操作。
import { DEFAULT_TEAM_LOADOUT, normalizeLoadout } from "../characters/catalog.js";
import { rotateOffset } from "../foundation/math.js";
import { serializeShipStatusEffects, statusEffectNames } from "../projection/status-effects.js";
import { visibilityInputs } from "../adapters/visibility-port.js";
import { FleetFireControl } from "../systems/targeting-system.js";
import { projectVolleyAttackers, fireCandidates as teamFireCandidates, pickTeamTarget } from "../adapters/fire-control.js";
import { Ship } from "../model/ship.js";
import { isValidTopologyId } from "../rules/team-relations.js";
import { BEAM_CHARGE_DURATION, BEAM_VISUAL_DURATION, BEAM_BASE_RANGE, BEAM_HIT_RADIUS, beamDamageRatioForHitCount, FLAGSHIP_TURN_PENALTIES, TEAM_COLORS, TEAM_HUNT_COLORS, TEAM_PROJECTILE_COLORS } from "../model/model-support.js";

const DEFAULT_LEGACY_SIDES = Object.freeze({ A: "side1", B: "side2" });

function resolveTeamSideId(seat: string, sideId: string | undefined) {
  if (sideId !== undefined) {
    if (!isValidTopologyId(sideId)) {
      throw new Error(`舰队 ${String(seat)} 的阵营 sideId 非法：${String(sideId)}`);
    }
    return sideId;
  }
  if (typeof seat === "string" && Object.hasOwn(DEFAULT_LEGACY_SIDES, seat)) {
    return DEFAULT_LEGACY_SIDES[seat as keyof typeof DEFAULT_LEGACY_SIDES];
  }
  throw new Error(`非 A/B 席位 ${String(seat)} 构造舰队时必须提供有效的 sideId`);
}

function resolvePresentationColor(seat: string, presentation: Presentation | undefined, field: keyof Presentation, fallbackTable: Record<string, string>) {
  if (presentation !== undefined && Object.hasOwn(presentation, field) && presentation[field] !== undefined) {
    const value = presentation[field];
    if (typeof value !== "string" || value.trim().length === 0) {
      throw new Error(`舰队 ${String(seat)} 的展示颜色 ${field} 必须是非空字符串`);
    }
    return value;
  }
  const fallback = typeof seat === "string" && Object.hasOwn(fallbackTable, seat) ? fallbackTable[seat] : undefined;
  if (typeof fallback === "string" && fallback.trim().length > 0) {
    return fallback;
  }
  throw new Error(`舰队 ${String(seat)} 缺少展示颜色 ${field}`);
}

export class Team {
  declare readonly match: ModelWorld;
  declare readonly seat: string;
  declare readonly sideId: string;
  declare readonly name: string;
  declare readonly color: string;
  declare readonly projectileColor: string;
  declare readonly huntColor: string;
  declare readonly loadout: Readonly<Record<"main" | "sub1" | "sub2", string>>;

  #statMult;
  get statMult() { return this.#statMult; }
  #aiFocusLowHp;
  get aiFocusLowHp() { return this.#aiFocusLowHp; }
  #forceSkillsDisabled;
  get forceSkillsDisabled() { return this.#forceSkillsDisabled; }
  #forceCharacterSkillsDisabled;
  get forceCharacterSkillsDisabled() { return this.#forceCharacterSkillsDisabled; }
  #forceScoutsDisabled;
  get forceScoutsDisabled() { return this.#forceScoutsDisabled; }
  #damageFloorRatio;
  get damageFloorRatio() { return this.#damageFloorRatio; }
  #focusHpFrac;
  get focusHpFrac() { return this.#focusHpFrac; }
  setRestrictions({ skills = this.#forceSkillsDisabled, characters = this.#forceCharacterSkillsDisabled, scouts = this.#forceScoutsDisabled }: { skills?: boolean; characters?: boolean; scouts?: boolean }) {
    this.#forceSkillsDisabled = Boolean(skills);
    this.#forceCharacterSkillsDisabled = Boolean(characters);
    this.#forceScoutsDisabled = Boolean(scouts);
  }

  #perception = new FleetPerception();
  #fireControl = new FleetFireControl();
  get visibleEnemyIds() { return this.#perception.visibleIds; }

  #characters;
  get effects() { return this.#characters.effects; }
  #roster: FleetRoster<Ship>;
  get extraShips() { return this.#roster.extra; }
  get ships() { return this.#roster.ships; }
  #aircraft: AircraftOperations<Scout, Wingman>;
  get scouts() { return this.#aircraft.scouts; }
  get wingmen() { return this.#aircraft.wingmen; }
  get autoScout() { return this.#aircraft.autoScout; }
  #skills;
  get cooldowns() { return this.#skills.cooldowns; }
  startCooldown(key: CooldownKey, duration: number) { this.#skills.startCooldown(key, duration); }
  #formation;
  get splitLevel() { return this.#formation.level; }
  #beamSystem;
  constructor(match: ModelWorld, seat: string, name: string, spawnX: number, spawnY: number, facing: number, options: TeamOptions = {}) {
    if (options.presentation !== undefined && (!options.presentation || typeof options.presentation !== "object" || Array.isArray(options.presentation))) {
      throw new TypeError(`舰队 ${String(seat)} 的 presentation 配置必须是普通对象`);
    }
    const sideId = resolveTeamSideId(seat, options.sideId);
    const color = resolvePresentationColor(seat, options.presentation, "color", TEAM_COLORS);
    const projectileColor = resolvePresentationColor(seat, options.presentation, "projectileColor", TEAM_PROJECTILE_COLORS);
    const huntColor = resolvePresentationColor(seat, options.presentation, "huntColor", TEAM_HUNT_COLORS);
    this.#roster = new FleetRoster<Ship>(this);
    Object.defineProperties(this, {
      match: { enumerable: true, value: match },
      seat: { enumerable: true, value: seat },
      sideId: { enumerable: true, value: sideId },
      name: { enumerable: true, value: name },
      color: { enumerable: true, value: color },
      projectileColor: { enumerable: true, value: projectileColor },
      huntColor: { enumerable: true, value: huntColor },
    });
    Object.defineProperty(this, "loadout", {
      enumerable: true,
      value: Object.freeze(normalizeLoadout(options.loadout || DEFAULT_TEAM_LOADOUT, DEFAULT_TEAM_LOADOUT)),
    });

    this.#formation = new FleetFormation(createFormationPort(this), FLAGSHIP_TURN_PENALTIES);
    // 单人难度对本队的影响(仅当本队由AI控制时,由 MatchSimulation 按难度让分表写入):
    //  statMult    敌方数值缩放(简单0.8/普通1.0/困难1.2/极限1.0),作用于本队舰船的血量与伤害;
    //  aiFocusLowHp 历史规则对照专用:开火时锁定射程内血量最低的敌人(其余难度仍与玩家同规则"取最近")。
    // 玩家队没有 BotController,二者保持默认(1 / false),行为与既有完全一致。
    this.#statMult = 1;
    this.#aiFocusLowHp = false;
    // 独立教程使用的安全门：敌军全程禁用技能，友军在自由战前锁血至 1/4。
    // 常规对战均保持默认值，不改变既有规则。
    this.#forceSkillsDisabled = false;
    this.#forceCharacterSkillsDisabled = false;
    this.#forceScoutsDisabled = false;
    this.#damageFloorRatio = 0;
    // 极限集火只对"残血"目标生效(血量 ≤ 该值×自身上限才值得转火去收人头);
    // 健康目标仍走取最近以保证射界/火力密度。0=从不集火(等同取最近),1=对任何目标都集火。
    this.#focusHpFrac = 0.5;
    this.#skills = new SkillCycle(createTeamSkillPort(this, {
      activateSupport: (duration: number) => this.#characters.castSupport(duration),
      activateSponsor: (duration: number) => this.#characters.activateSponsor(duration),
    }));
    this.#aircraft = new AircraftOperations<Scout, Wingman>(createAircraftPort(this), {
      autoCooldownMultiplier: AUTO_SCOUT_COOLDOWN_MULTIPLIER, scoutCooldown: MANUAL_SCOUT_COOLDOWN, scoutCost: SCOUT_LAUNCH_COST,
    });

    this.#characters = CHARACTER_ASSEMBLY.createTeam(this, facing);

    const sub1FormationOffset = { x: -36, y: 22 };
    const sub2FormationOffset = { x: -36, y: -22 };
    const sub1SpawnOffset = rotateOffset(sub1FormationOffset.x * 0.5, sub1FormationOffset.y * 0.5, facing);
    const sub2SpawnOffset = rotateOffset(sub2FormationOffset.x * 0.5, sub2FormationOffset.y * 0.5, facing);

    this.#roster.initialize({
      main: new Ship(this, "main", spawnX, spawnY, facing, {
        slotKey: "main",
        characterId: this.loadout.main,
      }),
      sub1: new Ship(this, "sub1", spawnX + sub1SpawnOffset.x, spawnY + sub1SpawnOffset.y, facing, {
        slotKey: "sub1",
        characterId: this.loadout.sub1,
        formationOffset: sub1FormationOffset,
      }),
      sub2: new Ship(this, "sub2", spawnX + sub2SpawnOffset.x, spawnY + sub2SpawnOffset.y, facing, {
        slotKey: "sub2",
        characterId: this.loadout.sub2,
        formationOffset: sub2FormationOffset,
      }),
    });

    this.#characters.initializeMembers();

    this.#beamSystem = new BeamSystem<EnemyView>(createTeamBeamPort(this), {
      range: BEAM_BASE_RANGE, chargeDuration: BEAM_CHARGE_DURATION,
      visualDuration: BEAM_VISUAL_DURATION, hitRadius: BEAM_HIT_RADIUS,
      damageRatio: beamDamageRatioForHitCount,
    });
  }

  mainCharacterId() {
    return this.loadout.main;
  }

  hasYukiFlagship() {
    return this.mainCharacterId() === "yuki";
  }

  hasKyonFlagship() {
    return this.mainCharacterId() === "kyon";
  }

  hasTsuruyaFlagship() {
    return this.mainCharacterId() === "tsuruya";
  }

  get future1096Form() {
    return this.#characters.form;
  }

  future1096FormDefinition(form = this.future1096Form) {
    return this.#characters.formDefinition(form);
  }

  future1096StatMultiplier(statKey: string) {
    return this.#characters.statMultiplier(statKey);
  }

  future1096DamageTakenMultiplier() {
    return this.#characters.damageMultiplier();
  }

  switchFuture1096Form() {
    return this.#characters.switchForm();
  }

  hasActiveSponsor() {
    return this.#characters.sponsorActive();
  }

  hasActiveVisionWaveSkill() {
    return this.visionWaveSkill.activeUntil > this.match.elapsed;
  }

  getPlayerShips() {
    return [this.ships.main, this.ships.sub1, this.ships.sub2];
  }

  canAcceptScout(scout: Scout) { return this.#aircraft.acceptsScout(scout); }
  addScout(scout: Scout) { return this.#aircraft.addScout(scout); }
  removeScout(scout: Scout) { this.#aircraft.removeScout(scout); }
  canAcceptWingman(wingman: Wingman) { return this.#aircraft.acceptsWingman(wingman); }
  addWingman(wingman: Wingman) { return this.#aircraft.addWingman(wingman); }
  removeWingman(wingman: Wingman) { this.#aircraft.removeWingman(wingman); }

  activateHaruhiSupport(duration: number, random: () => number) {
    return this.#characters.activateSupport(duration, random);
  }

  addAuxiliaryShip(ship: Ship) {
    return this.#roster.add(ship);
  }

  canAcceptAuxiliaryShip(ship: Ship) { return this.#roster.accepts(ship); }

  removeAuxiliaryShip(ship: Ship) {
    return this.#roster.remove(ship);
  }

  getAllShips() {
    return [...this.getPlayerShips(), ...this.extraShips];
  }

  configureAiHandicap({ focusLowHp, statMult }: { focusLowHp: boolean; statMult: number }) {
    this.#aiFocusLowHp = focusLowHp;
    this.applyAiStatMult(statMult);
  }

  setTrainingDamageFloor(ratio: number) {
    this.#damageFloorRatio = ratio;
  }

  configureTrainingFleet(stats: TrainingStats, positions: Record<string, Point>) {
    this.#forceCharacterSkillsDisabled = true;
    this.configureFormation(2);
    for (const ship of this.getAllShips()) ship.configureTraining(stats, positions[ship.key] || positions.main);
  }

  // 难度数值缩放:按 mult 缩放本队所有舰船的最大/当前血量(伤害缩放在 effectiveDamage 中按 statMult 动态生效)。
  // 幂等——以已生效的 statMult 为基准取比值,重复调用同一倍率不再叠加。
  applyAiStatMult(mult: number) {
    const m = Number(mult) > 0 ? Number(mult) : 1;
    const prev = this.#statMult || 1;
    if (m !== prev) {
      const ratio = m / prev;
      for (const ship of this.getAllShips()) {
        ship.scaleHullCapacity(ratio);
      }
    }
    this.#statMult = m;
    return this;
  }

  shipByKey(key: string) {
    if (this.ships[key as keyof typeof this.ships]) {
      return this.ships[key as keyof typeof this.ships];
    }
    return this.extraShips.find((ship) => ship.key === key || ship.slotKey === key) || null;
  }

  getEntities() {
    const list = [];
    for (const ship of this.getAllShips()) {
      if (ship.alive) {
        list.push(ship);
      }
    }
    for (const scout of this.scouts) {
      if (scout.alive) {
        list.push(scout);
      }
    }
    for (const wingman of this.wingmen) {
      if (wingman.alive) {
        list.push(wingman);
      }
    }
    return list;
  }

  getVisionSources() {
    const sources = [];
    for (const ship of this.getAllShips()) {
      if (ship.alive) {
        if (ship.key !== "main" && ship.isAttached() && !ship.isAuxiliary) {
          continue;
        }
        sources.push({
          id: ship.id,
          x: ship.x,
          y: ship.y,
          range: ship.effectiveVision(),
        });
      }
    }
    for (const scout of this.scouts) {
      if (scout.alive) {
        sources.push({
          id: scout.id,
          x: scout.x,
          y: scout.y,
          range: scout.vision,
        });
      }
    }
    for (const wingman of this.wingmen) {
      if (wingman.alive) {
        sources.push({
          id: wingman.id,
          x: wingman.x,
          y: wingman.y,
          range: wingman.vision,
        });
      }
    }
    return sources;
  }

  getVictoryShips() {
    return this.getAllShips().filter((ship) => this.match.rules.countsForVictory(ship));
  }

  hasLivingShips() {
    return this.getVictoryShips().some((ship) => ship.alive);
  }

  hullRatio() {
    const ships = this.getVictoryShips();
    const hp = ships.reduce((sum, ship) => sum + Math.max(0, ship.hp), 0);
    const max = ships.reduce((sum, ship) => sum + ship.maxHp, 0);
    return max <= 0 ? 0 : hp / max;
  }

  fleetKeyForShip(shipOrKey: Ship | string) { return this.#formation.fleetKeyForShip(typeof shipOrKey === "string" ? shipOrKey : shipOrKey.key); }
  fleetMembersByKey(key: string) { return this.#formation.fleetMembersByKey(key).map((unit) => this.shipByKey(unit.key)!); }
  fleetMembersForShip(shipOrKey: Ship | string) { return this.fleetMembersByKey(this.fleetKeyForShip(shipOrKey)); }
  fleetMemberCountForShip(shipOrKey: Ship | string) { return this.fleetMembersForShip(shipOrKey).length; }
  turnModifierForShip(shipOrKey: Ship | string) { return this.#formation.turnModifierForShip(typeof shipOrKey === "string" ? shipOrKey : shipOrKey.key); }
  accelerationModifierForShip(shipOrKey: Ship | string) { return this.#formation.accelerationModifierForShip(); }
  fleetEnergyForShip(shipOrKey: Ship | string) { return this.#formation.fleetEnergyForShip(typeof shipOrKey === "string" ? shipOrKey : shipOrKey.key); }
  availableEnergyForShip(shipOrKey: Ship | string) { return this.fleetEnergyForShip(shipOrKey).current; }
  spendEnergyForShip(shipOrKey: Ship | string, cost: number) { return this.#formation.spendEnergyForShip(typeof shipOrKey === "string" ? shipOrKey : shipOrKey.key, cost); }

  listShipBuffs(ship: Ship) {
    return statusEffectNames(serializeShipStatusEffects(ship));
  }

  areSkillsDisabled() {
    return this.#forceSkillsDisabled || this.#forceCharacterSkillsDisabled;
  }

  areScoutsDisabled() {
    return this.#forceSkillsDisabled || this.#forceScoutsDisabled;
  }

  cooldownStep(dt: number) {
    return this.#characters.cooldownStep(dt);
  }

  clearActiveTeamSkillBuffs({ preserveCurrentTick = true } = {}) {
    return this.#characters.clearPositive(preserveCurrentTick);
  }

  clearActiveSkillBuffs({ preserveCurrentTick = true } = {}) {
    let cleared = this.clearActiveTeamSkillBuffs({ preserveCurrentTick });
    for (const ship of this.getAllShips()) {
      if (ship.clearActiveSkillBuffs({ preserveCurrentTick })) {
        cleared = true;
      }
    }
    return cleared;
  }

  clearActiveSkillBuffsForShip(ship: Ship, { preserveCurrentTick = true } = {}) {
    if (!ship || ship.team !== this) return false;
    const teamCleared = this.clearActiveTeamSkillBuffs({ preserveCurrentTick });
    const shipCleared = ship.clearActiveSkillBuffs({ preserveCurrentTick });
    return teamCleared || shipCleared;
  }

  configureAutoScout(enabled: boolean, zoneId = 5) { return this.#aircraft.configureAutoScout(enabled, zoneId); }

  sponsorRegeneration(dt: number) {
    this.#characters.regenerate(dt);
  }

  configureFormation(level: number) { this.#formation.configure(level); }
  resolvePostCasualtyState(match?: ModelWorld | null): void;
  resolvePostCasualtyState() { this.#formation.resolvePostCasualtyState(); }
  split(level: number) { return this.#formation.split(level); }

  updateEnergy(dt: number) {
    for (const ship of this.getAllShips()) {
      if (!ship.alive) {
        continue;
      }
      const throttle = ship.isAttached() ? this.ships.main.throttle : ship.throttle;
      const energyRate = this.match.rules.energyRate(ship, throttle);
      ship.restoreEnergy(energyRate * dt);
    }
  }

  update(dt: number) {
    this.resolvePostCasualtyState();
    const cooldownStep = this.cooldownStep(dt);
    this.#skills.advance(cooldownStep);

    this.sponsorRegeneration(dt);
    this.updateEnergy(dt);
    for (const ship of this.getAllShips()) {
      ship.update(dt);
    }
    this.#characters.afterMovement(dt);
    this.#aircraft.advance(dt);
    this.advanceBeams(dt);
    this.#aircraft.collectRetired();
  }

  maybeAutoLaunchScout() { return this.#aircraft.maybeAutoLaunchScout(); }
  assignScoutMission(scout: Scout, options: import("../systems/aircraft-operations.js").ScoutOptions = {}) { return this.#aircraft.assignScoutMission(scout, options); }
  launchScout(zoneId: number, options: import("../systems/aircraft-operations.js").ScoutOptions = {}) { return this.#aircraft.launchScout(zoneId, options); }
  launchWingman(zoneId: number) { return this.#aircraft.launchWingman(zoneId); }
  castFlagshipSkill(zoneId?: number): boolean;
  castFlagshipSkill() { return this.#skills.castFlagship(); }
  castSubSkill(key: "sub1" | "sub2", options: SubSkillOptions = {}) { return this.#skills.castSub(key, options); }

  castBeamFromShip(shipKey: string, directionX: number, directionY: number) {
    const ship = this.ships[shipKey as keyof typeof this.ships];
    if (!ship || ship.isAttached() || !ship.alive) {
      return false;
    }
    const aimDx = Number(directionX) - ship.x;
    const aimDy = Number(directionY) - ship.y;
    const aimLen = Math.hypot(aimDx, aimDy);
    if (!Number.isFinite(aimLen) || aimLen < 1e-4) {
      return false;
    }
    const dirX = aimDx / aimLen;
    const dirY = aimDy / aimLen;
    return this.queueBeamDirection(ship, dirX, dirY);
  }

  get beams() {
    return this.#beamSystem.inspect();
  }

  advanceBeams(dt: number) {
    this.#beamSystem.advance(dt);
  }

  queueBeamDirection(ship: Ship, dirX: number, dirY: number) {
    return this.#beamSystem.enqueue(beamCasterState(ship), dirX, dirY);
  }

  resolveChargedBeams(enemyTeam: EnemyView) {
    this.#beamSystem.resolve(enemyTeam);
  }

  serializeRadarPassive() {
    return this.#characters.serializeRadarPassive();
  }

  computeVisibility(enemyTeam: EnemyView) {
    this.#perception.sample(visibilityInputs(this, enemyTeam));
  }

  // 某攻击者当前可开火的候选目标:已过滤"真实可见 + 进射程",并带上距离与射界密度。
  // 取最近/锁血/集火分配都基于这同一份候选,确保 AI 与玩家走完全一致的命中判定口径。
  fireCandidates(attacker: CombatUnit, enemyTeam: EnemyView) {
    return teamFireCandidates(this, attacker, enemyTeam);
  }

  pickTargetFor(attacker: CombatUnit, enemyTeam: EnemyView) {
    return pickTeamTarget(this, attacker, enemyTeam, this.#fireControl);
  }

  stepCombat(enemyTeam: EnemyView) {
    if (this.#aiFocusLowHp) this.#fireControl.prepare(projectVolleyAttackers(this, enemyTeam), this.#focusHpFrac);
    // 攻击立即结算；后续攻击者必须看见前一发造成的死亡和状态变化。
    for (const ship of this.getAllShips()) ship.tryAttack(this.match, enemyTeam);
    for (const wingman of this.wingmen) wingman.tryAttack(this.match, enemyTeam);
    for (const scout of this.scouts) scout.tryAttack(this.match, enemyTeam);
  }

  serializeBeams() { return this.#beamSystem.serialize(); }

  serialize() { return CHARACTER_ASSEMBLY.projectTeam(this); }
}
