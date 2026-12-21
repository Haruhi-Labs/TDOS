import profile from "./duel-line.json" with { type: "json" };
import { clamp, dist, predict } from "./sensing.js";

// 横切第 4 轮的航行参数和基础交战策略。横切不可用时仍按同一份交战策略行动。
const { line, plans } = profile;
const fields = ["depth", "lane", "range", "turn", "lag", "reach", "risk", "finish", "fatigue", "until"];
if (plans.length !== 6 || !plans.every(row => row.length === 42 && row.every(Number.isFinite)) ||
    !fields.every(key => Number.isFinite(line[key])) || line.turn <= 0 || line.reach <= 0) {
  throw Error("决斗横切策略参数无效");
}

function local(s, target) {
  const friends = s.ships.filter(p => dist(p, target) < p.stats.range).length;
  const threats = s.contacts.filter(p => p.age < 3 && dist(p, target) < 310);
  const escort = threats.filter(p => p.id !== target.id && p.sourceSideId &&
    p.sourceSideId === target.sourceSideId).length;
  return { friends, foes: threats.length, escort };
}

function choosePlan(s, lastPlan, confirmed) {
  const { obs, ships, target, visible, contacts, lead, center } = s;
  const { self, time, hostileEffects: fx } = obs;
  const role = id => +ships.some(p => p.characterId === id && p.key !== "main");
  const { friends, foes, escort } = target ? local(s, target) : { friends: 0, foes: 0, escort: 0 };
  // 保留训练时的 42 维顺序，决斗中的混战、队友和联合行动特征固定为零。
  const x = [
    1, 1, 0, 0, 0, +(time < 20), Math.min(1, time / 160), +(time > 145),
    self.hullRatio, ships.length / 3, ships.reduce((a, p) => a + p.energy / p.maxEnergy, 0) / ships.length,
    +!!target, +!!target?.visible, target ? Math.min(1, target.distance / 500) : 1, target?.wound ?? 0,
    Math.min(1, visible.length / 4), Math.min(1, contacts.length / 5), 0,
    +!!fx.projectiles.length, +!!fx.huntedBy.length, Math.min(1, self.scouts.length / 4),
    Math.min(1, dist(lead, { x: center, y: center }) / center),
    +!!target?.tactics?.koizumiBarrierActive, +!!self.koizumiBarrier?.active,
    +!!self.flags.yukiFlagship, +!!self.flags.kyonFlagship,
    role("asakura"), role("haruhi"), role("koizumi"), role("future1096"),
    0, friends / 3, Math.min(foes / 3, 2), escort / 3, +(friends > foes), +(foes > friends),
    +visible.some(p => local(s, p).escort === 0), 0, 0, Math.min(1, (time - confirmed) / 48),
    +(time >= 180), +!!self.hunt,
  ];
  const danger = foes > friends || fx.projectiles.length || fx.huntedBy.length;
  const retreat = target && danger && lastPlan !== 5 && self.hullRatio < 0.8;
  let best = 0, high = -Infinity;
  for (let i = 0; i < (retreat ? 6 : 5); i++) {
    const score = plans[i].reduce((sum, w, j) => sum + w * x[j], 0);
    if (score > high) { high = score; best = i; }
  }
  return best;
}

function engage(s, plan, base) {
  if (!s.target) return plan === 0 ? base : 6;
  if (plan === 0) return base;
  if (plan === 1) return s.target.distance < 250 ? 3 : 0;
  if (plan === 2) return s.target.distance > 380 ? 2 : 1;
  if (plan === 5) return 3;
  // 包抄与截击会重新选择机动目标。实际开火对象仍由通用火控决定。
  let best = Infinity;
  for (const p of s.contacts) {
    if (p.age > 3 || p.distance > 670) continue;
    const { friends, foes, escort } = local(s, p);
    const cost = p.score + 85 * escort + 45 * (foes - friends) - 205 * p.wound;
    if (cost < best) { s.target = p; best = cost; }
  }
  const { friends, foes } = local(s, s.target);
  if (foes > friends + 1 && s.target.distance < 315) return 3;
  if (plan === 3) return s.target.distance < 170 ? 3 : 0;
  if (s.target.distance > 410 && (foes < 3 || s.target.wound > 0.45)) return 2;
  return friends >= foes || s.target.wound > 0.4 ? 1 : 0;
}

function power(ships) {
  return ships.reduce((sum, p) => sum + (0.35 + 0.65 * p.hp / p.maxHp), 0);
}

export function createDuelLine(pace) {
  let plan, desired, aim, confirmed = 0;
  return (s, base) => {
    const { obs, lead, center, sign } = s;
    if (s.visible.length) confirmed = obs.time;
    // 极限的战略每 12 秒更新，舰体和能量只使用当前有权观察到的信息。
    if (obs.tick % (pace?.plan ?? 360) === 0 || plan === undefined) {
      plan = choosePlan(s, plan, confirmed);
      const deficit = s.visible.length ? power(s.visible) - power(s.ships) : 0;
      desired = line.range + line.risk * deficit +
        line.fatigue * (0.6 - lead.fleet.energy / Math.max(1, lead.fleet.maxEnergy));
    }
    const original = engage(s, plan, base);
    const p = s.target;
    if (!p && obs.time < 16) {
      s.search = { x: center + sign * line.depth, y: center + sign * line.lane };
    }
    if (!p?.visible || p.distance > line.reach || obs.time > line.until) return original;

    // 首次横切或战术周期到达时更新共同航点。失去真实视野即停止执行横切。
    if (!aim || obs.tick % (pace?.tactic ?? 60) === 0) {
      const radius = clamp(desired - line.finish * p.wound, 60, 390);
      const a = predict(p, line.lag);
      const theta = Math.atan2(a.y - lead.y, a.x - lead.x);
      const dir = Math.sin(lead.angle - theta) < 0 ? -1 : 1;
      const phi = theta + dir * Math.acos(clamp((dist(a, lead) - radius) / line.turn, -0.85, 0.92));
      aim = predict({ ...lead, angle: phi, speed: 245 }, 1);
      if (Math.min(aim.x, aim.y, s.size - aim.x, s.size - aim.y) < 0) aim = { x: center, y: center };
    }
    s.rally = aim;
    return 4;
  };
}
