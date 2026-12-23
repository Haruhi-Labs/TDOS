import type { Ship, Hostile, Observation } from "./observation.types.js";
import { readonlyIdSet } from "../../../data/readonly-id-set.js";

const EMPTY_LIST = Object.freeze([]);
const EMPTY_HOSTILE_EFFECTS = Object.freeze({
  visibleTeamBuffs: EMPTY_LIST,
  visionWaves: EMPTY_LIST,
  huntedBy: EMPTY_LIST,
  huntMarks: EMPTY_LIST,
  radarContacts: EMPTY_LIST,
  projectiles: EMPTY_LIST,
});

export function isMultiFleetObservation(observation: { schema: number | string; visibleHostiles?: readonly Hostile[]; enemy?: object }) {
  return observation?.schema === "multi-fleet-ai-v1"
    || (Array.isArray(observation?.visibleHostiles) && !observation?.enemy);
}

// 主舰存活或旧 1v1 拓扑沿用主舰（保持历史逐帧回放一致）；多舰队主舰阵亡后由血量比例更健康的存活副舰暂代指挥锚点，避免残余副舰停摆或被濒死副舰拖入持续撤退。
export function resolveCommandShip(observation: Observation) {
  const ships = observation?.self?.ships;
  if (!ships) return null;
  if (ships.main?.alive || !isMultiFleetObservation(observation)) {
    return ships.main || null;
  }
  const sub1 = ships.sub1?.alive ? ships.sub1 : null;
  const sub2 = ships.sub2?.alive ? ships.sub2 : null;
  if (sub1 && sub2) {
    const sub1Ratio = sub1.hp / Math.max(sub1.maxHp, 1);
    const sub2Ratio = sub2.hp / Math.max(sub2.maxHp, 1);
    return sub1Ratio >= sub2Ratio ? sub1 : sub2;
  }
  return sub1 || sub2 || ships.main || null;
}

export function readVisibleHostiles(observation: Observation) {
  if (Array.isArray(observation?.visibleHostiles)) {
    const selfSeat = observation.selfSeat;
    const selfSideId = observation.selfSideId;
    if (!selfSeat && !selfSideId) {
      return observation.visibleHostiles;
    }
    const excludeAlly = (entity: Hostile) => (
      (!selfSeat || entity?.sourceSeat !== selfSeat)
      && (!selfSideId || !entity?.sourceSideId || entity.sourceSideId !== selfSideId)
    );
    if (observation.visibleHostiles.every(excludeAlly)) {
      return observation.visibleHostiles;
    }
    return Object.freeze(observation.visibleHostiles.filter(excludeAlly));
  }
  return Array.isArray(observation?.enemy?.visible) ? observation.enemy.visible : EMPTY_LIST;
}

export function readHostileEffects(observation: Observation) {
  if (observation?.hostileEffects && typeof observation.hostileEffects === "object") {
    return observation.hostileEffects;
  }
  const enemy = observation?.enemy;
  const self = observation?.self;
  if ((!enemy || typeof enemy !== "object") && (!self || typeof self !== "object")) {
    return EMPTY_HOSTILE_EFFECTS;
  }
  const huntedBy = Array.isArray(self?.huntedBy)
    ? self.huntedBy
    : self?.hunted ? Object.freeze([self.hunted]) : EMPTY_LIST;
  return Object.freeze({
    visibleTeamBuffs: enemy?.visibleTeamBuffs ? Object.freeze([enemy.visibleTeamBuffs]) : EMPTY_LIST,
    visionWaves: enemy?.visionWave ? Object.freeze([enemy.visionWave]) : EMPTY_LIST,
    huntedBy,
    huntMarks: self?.hunt ? Object.freeze([self.hunt]) : EMPTY_LIST,
    radarContacts: Array.isArray(self?.radar?.contacts) ? self.radar.contacts : EMPTY_LIST,
    projectiles: Array.isArray(enemy?.projectiles) ? enemy.projectiles : EMPTY_LIST,
  });
}

// 索引仅由本对象持有；消费者不能修改缓存，也不能取得内部 Map。
export class ObservationView {
  #observation!: Observation;
  #hostileObservation!: Observation;
  #ships!: readonly Ship[];
  #byId!: Map<number, Ship>;
  #visible!: ReturnType<typeof readonlyIdSet>;
  #visibleHostiles!: readonly Hostile[];
  #visibleBySourceSeat!: Map<string, readonly Hostile[]>;
  #hostileSourceSeats!: readonly string[];
  #hostileEffects!: ReturnType<typeof readHostileEffects>;

  #refresh(observation: Observation) {
    if (this.#observation === observation) return;
    const self = observation.self;
    this.#ships = Object.freeze([self.ships.main, self.ships.sub1, self.ships.sub2, ...(self.extraShips || EMPTY_LIST)]);
    this.#byId = new Map(this.#ships.map((ship) => [ship.id, ship]));
    this.#observation = observation;
  }

  // 高频的己方舰船/能量查询无需连带构建敌方来源索引。
  #refreshHostiles(observation: Observation) {
    if (this.#hostileObservation === observation) return;
    const visibleEntities = readVisibleHostiles(observation);
    this.#visible = readonlyIdSet(visibleEntities.map((entity) => entity.id));
    this.#visibleHostiles = Object.freeze([...visibleEntities]);

    const grouped = new Map<string, Hostile[]>();
    const sourceOrder: string[] = [];
    const seenSources = new Set();
    const recordSource = (seat: string) => {
      if (typeof seat !== "string" || seat.length === 0 || seenSources.has(seat)) return;
      seenSources.add(seat);
      sourceOrder.push(seat);
    };

    for (const entity of visibleEntities) {
      if (typeof entity?.sourceSeat !== "string" || entity.sourceSeat.length === 0) continue;
      recordSource(entity.sourceSeat);
      let bucket = grouped.get(entity.sourceSeat);
      if (!bucket) {
        bucket = [];
        grouped.set(entity.sourceSeat, bucket);
      }
      bucket.push(entity);
    }

    const effects = readHostileEffects(observation);
    this.#hostileEffects = effects;
    for (const list of [
      effects.visibleTeamBuffs,
      effects.visionWaves,
      effects.huntedBy,
      effects.projectiles,
    ]) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        recordSource(item?.sourceSeat);
      }
    }

    const frozenBySourceSeat = new Map<string, readonly Hostile[]>();
    for (const [seat, bucket] of grouped.entries()) {
      frozenBySourceSeat.set(seat, Object.freeze(bucket));
    }
    this.#visibleBySourceSeat = frozenBySourceSeat;
    this.#hostileSourceSeats = Object.freeze(sourceOrder);
    this.#hostileObservation = observation;
  }

  ships(observation: Observation) { this.#refresh(observation); return this.#ships; }
  ship(observation: Observation, id: number) { this.#refresh(observation); return this.#byId.get(id) || null; }
  visible(observation: Observation) { this.#refreshHostiles(observation); return this.#visible; }
  visibleHostiles(observation: Observation) { this.#refreshHostiles(observation); return this.#visibleHostiles; }
  visibleHostilesBySeat(observation: Observation, sourceSeat: string) {
    this.#refreshHostiles(observation);
    if (typeof sourceSeat !== "string" || !this.#visibleBySourceSeat.has(sourceSeat)) {
      return EMPTY_LIST;
    }
    return this.#visibleBySourceSeat.get(sourceSeat);
  }
  hostileSourceSeats(observation: Observation) { this.#refreshHostiles(observation); return this.#hostileSourceSeats; }
  hostileEffects(observation: Observation) { this.#refreshHostiles(observation); return this.#hostileEffects; }
}
