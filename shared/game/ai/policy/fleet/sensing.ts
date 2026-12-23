import type { FleetObservation, Ship, Hostile, Point } from "../observation.types.js";

type Known = Point & Partial<Omit<Hostile, "id" | "tactics">> & { id: number; at: number; tactics?: Hostile["tactics"] };
type Target = Known & { age: number; visible: boolean; distance: number; wound: number; score: number };
export type Memory = {
  seen?: Map<number, Known>; start?: Point; last?: Known; nextSplit?: number;
  contact?: boolean; launches?: number; retask?: number; main?: number; sub1?: number; sub2?: number;
};
export type Scene = NonNullable<ReturnType<typeof perceive>>;
type Token = Partial<Omit<Ship, "effects" | "radius" | "characterId" | "hp" | "maxHp" | "angle" | "speed" | "key">> & {
  key?: string | null; characterId?: string | null; angle?: number | null; speed?: number | null;
  hp?: number | null; maxHp?: number | null; tactics?: Hostile["tactics"]; visible?: boolean;
  age?: number; hullRatio?: number; aliveShipCount?: number;
};

// 策略只消费本席多舰队观测，连传统决斗也禁用特权数据。
import { CHARACTER_ORDER, CHARACTER_DEFS } from "../../../characters/catalog.js";

export const dist = (a: Pick<Point, "x" | "y">, b: Pick<Point, "x" | "y">) => Math.hypot(a.x - b.x, a.y - b.y);
export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(x, hi));
export const predict = (p: Pick<Known, "x" | "y" | "angle" | "speed">, t: number) => ({
  x: p.x + Math.cos(p.angle || 0) * (p.speed || 0) * t,
  y: p.y + Math.sin(p.angle || 0) * (p.speed || 0) * t,
});
export const live = (obs: FleetObservation) => Object.values(obs.self.ships).filter(s => s.alive);

export function perceive(obs: FleetObservation, memory: Memory, format: string) {
  if (obs.privileged !== null || !obs.visibleHostiles) throw Error("训练策略要求非特权观测");
  const ships = live(obs);
  const lead = ships.find(s => s.key === "main") || ships.sort((a,b) => b.hp/b.maxHp - a.hp/a.maxHp)[0];
  if (!lead) return null;
  const { time, self, hostileEffects: fx } = obs;
  const visible = obs.visibleHostiles.filter(x => x.kind === "ship");
  const size = obs.world.size;
  const center = size / 2;
  const ffa = format.startsWith("ffa");
  memory.seen ??= new Map();
  memory.start ??= { x: lead.x, y: lead.y };
  const sign = memory.start.x < center ? 1 : -1;
  const rally = { x: center - sign * 265, y: center };
  for (const p of fx.radarContacts) {
    const old = memory.seen.get(p.id);
    if (!old || old.at < p.detectedAt) memory.seen.set(p.id, { ...p, at: p.detectedAt, speed: 22 });
  }
  for (const p of visible) memory.seen.set(p.id, { ...p, at: time });
  if (self.hunt) {
    const h = self.hunt;
    memory.seen.set(h.targetId, { ...memory.seen.get(h.targetId), id: h.targetId, at: time, x: h.x, y: h.y });
  }
  const contacts = [];
  for (const [id, p] of memory.seen) {
    const age = time - p.at;
    const q = { ...p, ...predict(p, Math.min(age, 4)), age, visible: visible.some(v => v.id === id) } as Target;
    q.x = clamp(q.x, 20, size - 20);
    q.y = clamp(q.y, 20, size - 20);
    if (age > 12 || (age > 0.4 && !q.visible && self.visionSources.some(v => dist(v,q) < v.range * 0.8))) {
      memory.seen.delete(id);
      continue;
    }
    q.distance = dist(lead,q);
    q.wound = q.maxHp ? 1 - q.hp!/q.maxHp : 0;
    q.score = q.distance + age * 54 - 172 * q.wound - 115 * Number(q.visible)
      - (id === self.hunt?.targetId ? 160 : 0) + (q.tactics?.koizumiOrbRemaining! > age ? 500 : 0);
    contacts.push(q);
  }
  contacts.sort((a,b) => a.score - b.score);
  const target = contacts[0];
  if (target) memory.last = { ...target, at: time };
  const since = time - (memory.last?.at ?? 0);
  const angle = time * 0.105 + (sign < 0 ? Math.PI : 0);
  const sweep = { x: center + 440*Math.cos(angle), y: center + 440*Math.sin(angle) };
  let search = time < 21 ? { x: center + 180*sign, y: center } : sweep;
  if (memory.last && since < 6) search = memory.last;
  const bullet = fx.projectiles.at(-1);
  if (bullet) {
    const bearing = Math.atan2(bullet.y-bullet.targetY, bullet.x-bullet.targetX);
    search = { x: bullet.x + Math.cos(bearing)*210, y: bullet.y + Math.sin(bearing)*210 };
  }
  const allies = obs.allies.filter(a => a.alive);
  return { obs, ships, lead, target, contacts, visible, search, rally, allies, ffa, size,
    center, start: memory.start, sign, since, format };
}

// 宏动作依次为远程侧舷、近距压制、冲锋、脱离、集结、外围侦察、主动搜索。
export function encode(s: Scene) {
  const { obs, lead, target, ships, visible, allies, ffa, contacts, size, center } = s;
  const self = obs.self;
  const context = [
    +ffa, obs.allies.length/2, allies.length/2, ffa ? Number(s.format.at(-1))/6 : 0,
    Math.min(1, obs.time/180), Math.min(1,s.since/15), self.hullRatio, ships.length/3,
    (lead.x-center)/center, (lead.y-center)/center, Math.cos(lead.angle), Math.sin(lead.angle),
    visible.length/4, contacts.length/4, target ? target.distance/500 : 2,
    +(target?.visible || false), target?.wound || 0, +(target?.tactics?.koizumiBarrierActive || false),
    self.scouts.length/5, self.splitLevel/2, self.cooldowns.scout/3, self.cooldowns.flagship/24,
    self.cooldowns.sub1/30, self.cooldowns.sub2/30, obs.hostileEffects.projectiles.length/4,
    +self.flags.yukiFlagship, +self.flags.kyonFlagship, +(self.koizumiBarrier?.active || false),
    +(self.hunt != null), obs.hostileEffects.huntedBy.length, dist(lead,s.rally)/size,
    dist(lead,s.start)/size,
  ];
  const token = (p: Token, relation: number) => {
    const stats = p.stats || CHARACTER_DEFS[p.characterId as keyof typeof CHARACTER_DEFS]?.stats as Pick<Ship["stats"], "vision" | "range" | "damage" | "fireRate">;
    return [
      +(relation === 0), +(relation === 1), +(relation === 2), +(p === target),
      +(p.key === "main"), +(p.key === "sub1"), +(p.key === "sub2"), +(p.attached || false),
      (p.x!-lead.x)/500 || 0, (p.y!-lead.y)/500 || 0, Math.cos(p.angle || 0), Math.sin(p.angle || 0),
      (p.speed || 0)/50, p.maxHp ? p.hp!/p.maxHp : p.hullRatio ?? -1, p.maxEnergy ? p.energy!/p.maxEnergy : -1,
      (p.age || 0)/12, +(p.visible || false), (stats?.vision || 0)/200, (stats?.range || 0)/500,
      (stats?.damage || 0)/25, stats?.fireRate || 0, +(p.tactics?.koizumiBarrierActive || false),
      (p.aliveShipCount || 0)/3, ...CHARACTER_ORDER.map(id => +(p.characterId === id)),
    ];
  };
  const entities = [...ships.map(p => token(p,0)), ...allies.map(p => token(p,1)), ...contacts.map(p => token(p,2))];
  const mask = [+!!target, +!!target, +!!target, +!!target, +(allies.length > 0), +ffa, +!target];
  return { context, entities, mask };
}

export function teacher(s: Scene) {
  const { obs, target, allies, visible, ffa, lead } = s;
  const pressure = obs.hostileEffects.projectiles.length > 0;
  if (ffa && obs.time < 65 && !pressure && (!target || target.distance > 390)) return 5;
  if (!target) return allies.length && obs.time < 14 ? 4 : 6;
  if (allies.length && obs.time < 9 && target.distance > 455) return 4;
  if (target.distance < 170 && visible.length >= s.ships.length && !obs.self.koizumiBarrier?.active) return 3;
  if (target.tactics?.koizumiBarrierActive || (target.distance > 450 && target.wound > 0.5)) return 2;
  if (target.distance < 300 || (lead.hp/lead.maxHp < 0.3 && !pressure)) return 0;
  return visible.length && target.distance < 425 ? 0 : 1;
}
