import { clamp } from "../foundation/math.js";
import type { Point, Zone } from "../foundation/math.js";

export interface ScoutOptions {
  zoneId?: number;
  seekPoint?: Point | null;
  mission?: string;
  patrolCenter?: Point | null;
  patrolRadius?: number | null;
  cooldownMultiplier?: number;
  fromShipKey?: string;
}
interface Aircraft {
  readonly id: number;
  readonly kind: string;
  readonly alive: boolean;
  update(dt: number): void;
}
interface ScoutUnit extends Aircraft {
  readonly zone: Zone | null;
  assignMission(zone: Zone, options: ScoutOptions): void;
}
type LaunchSource = Point & Readonly<{
  key: string; angle: number; radius: number; alive: boolean; controlLocked: boolean; launchAvailable: boolean;
}>;
type AircraftConfig = Readonly<{ scoutCost: number; scoutCooldown: number; autoCooldownMultiplier: number }>;
export interface AircraftPort<Scout extends ScoutUnit, Wingman extends Aircraft> {
  sameMatch(entity: Scout | Wingman): boolean;
  owns(entity: Scout | Wingman): boolean;
  source(key: string): LaunchSource;
  sources(): readonly LaunchSource[];
  orderAvailable(key?: string): boolean;
  disabled(): boolean;
  launchCount(): number;
  readonly cooldowns: Readonly<{ scout: number; flagship: number }>;
  startCooldown(key: "scout", duration: number): void;
  spendEnergy(key: string, cost: number): boolean;
  createScout(x: number, y: number, options: ScoutOptions & { zone: Zone }): Scout;
  createWingman(x: number, y: number, zone: Zone): Wingman;
  record(action: "auto_scout" | "launch_scout"): void;
  readonly world: {
    zoneById(id: number): Zone;
    clampX(x: number, padding: number): number;
    clampY(y: number, padding: number): number;
  };
}

export class AircraftOperations<Scout extends ScoutUnit, Wingman extends Aircraft> {
  #scoutView?: readonly Scout[];
  #wingmanView?: readonly Wingman[];
  #port;
  #config;
  #scouts: Scout[] = [];
  #wingmen: Wingman[] = [];
  #autoScout: Readonly<{ enabled: boolean; zoneId: number }> = Object.freeze({ enabled: false, zoneId: 5 });
  constructor(port: AircraftPort<Scout, Wingman>, config: AircraftConfig) { this.#port = port; this.#config = Object.freeze({ ...config }); }
  get scouts() { return this.#scoutView ??= Object.freeze([...this.#scouts]); }
  get wingmen() { return this.#wingmanView ??= Object.freeze([...this.#wingmen]); }
  get autoScout() { return this.#autoScout; }
  acceptsScout(scout: Scout) { return this.#accepts(scout, "scout", this.#scouts); }
  acceptsWingman(wingman: Wingman) { return this.#accepts(wingman, "wingman", this.#wingmen); }
  #accepts(entity: Scout | Wingman, kind: "scout" | "wingman", members: readonly Aircraft[]) {
    return Boolean(entity && entity.kind === kind && this.#port.sameMatch(entity)
      && !members.some((member) => member === entity || member.id === entity.id));
  }
  addScout(scout: Scout) {
    if (!this.acceptsScout(scout) || !this.#port.owns(scout)) return false;
    this.#scoutView = undefined;
    this.#scouts.push(scout);
    return true;
  }
  removeScout(scout: Scout) {
    this.#scoutView = undefined;
    this.#scouts = this.#scouts.filter((item) => item !== scout);
  }
  addWingman(wingman: Wingman) {
    if (!this.acceptsWingman(wingman) || !this.#port.owns(wingman)) return false;
    this.#wingmanView = undefined;
    this.#wingmen.push(wingman);
    return true;
  }
  removeWingman(wingman: Wingman) {
    this.#wingmanView = undefined;
    this.#wingmen = this.#wingmen.filter((item) => item !== wingman);
  }
  configureAutoScout(enabled: boolean, zoneId: number) {
    this.#autoScout = Object.freeze({ enabled: Boolean(enabled), zoneId: Number.isFinite(Number(zoneId))
      ? clamp(Number(zoneId), 1, 9) : this.#autoScout.zoneId });
    return true;
  }
  advance(dt: number) {
    this.maybeAutoLaunchScout();
    for (const scout of this.#scouts) scout.update(dt);
    for (const wingman of this.#wingmen) wingman.update(dt);
  }
  collectRetired() {
    this.#wingmanView = undefined;
    this.#scoutView = undefined;
    this.#scouts = this.#scouts.filter((item) => item.alive);
    this.#wingmen = this.#wingmen.filter((item) => item.alive);
  }
  maybeAutoLaunchScout() {
    if (!this.#autoScout.enabled) {
      return false;
    }
    return this.launchScout(this.#autoScout.zoneId, {
      cooldownMultiplier: this.#config.autoCooldownMultiplier,
    });
  }

  assignScoutMission(scout: Scout, options: ScoutOptions = {}) {
    if (!scout?.alive || !this.#scouts.includes(scout)) {
      return false;
    }
    const zone = this.#port.world.zoneById(options.zoneId || scout.zone?.id || 5);
    scout.assignMission(zone, options);
    return true;
  }

  launchScout(zoneId: number, options: ScoutOptions = {}) {
    this.#scoutView = undefined;
    if (!this.#port.orderAvailable(options.fromShipKey)) return false;
    const cost = this.#config.scoutCost;
    const cooldownMultiplier = Number.isFinite(options.cooldownMultiplier) ? Math.max(1, options.cooldownMultiplier!) : 1;
    if (this.#port.disabled()) {
      return false;
    }
    if (this.#port.cooldowns.scout > 0) {
      return false;
    }
    // 侦察机从「指定舰船」处发出(默认主舰)——前出的分离舰可更快把侦察部署到位。
    // 能量从该舰所属能量池扣除(分离后副舰用自己的池)。
    const requested = options.fromShipKey ? this.#port.source(options.fromShipKey) : null;
    if (requested && requested.controlLocked) {
      return false;
    }
    const source = (requested && requested.alive ? requested : null)
      || (this.#port.source("main").alive ? this.#port.source("main") : this.#port.sources().find((ship) => ship.alive));
    if (!source || source.controlLocked || !source.launchAvailable) {
      return false;
    }
    if (!this.#port.spendEnergy(source.key || "main", cost)) {
      return false;
    }
    const zone = this.#port.world.zoneById(zoneId);
    const launchCount = this.#port.launchCount();
    const lateralAngle = source.angle + Math.PI * 0.5;
    const lateralDistance = source.radius + 6;
    for (let index = 0; index < launchCount; index += 1) {
      const side = launchCount === 1 ? 0 : index * 2 - 1;
      const x = this.#port.world.clampX(source.x + Math.cos(lateralAngle) * lateralDistance * side, 8);
      const y = this.#port.world.clampY(source.y + Math.sin(lateralAngle) * lateralDistance * side, 8);
      this.addScout(this.#port.createScout(x, y, {
        zone,
        seekPoint: options.seekPoint,
        mission: options.mission,
        patrolCenter: options.patrolCenter,
        patrolRadius: options.patrolRadius,
      }));
    }
    this.#port.startCooldown("scout", this.#config.scoutCooldown * cooldownMultiplier);
    this.#port.record(options.cooldownMultiplier ? "auto_scout" : "launch_scout");
    return true;
  }

  launchWingman(zoneId: number) {
    this.#wingmanView = undefined;
    const cost = 55;
    if (this.#port.cooldowns.flagship > 0) {
      return false;
    }
    if (!this.#port.spendEnergy("main", cost)) {
      return false;
    }
    const zone = this.#port.world.zoneById(zoneId);
    const main = this.#port.source("main");
    if (!main.alive) {
      return false;
    }
    this.addWingman(this.#port.createWingman(main.x, main.y, zone));
    return true;
  }

}
