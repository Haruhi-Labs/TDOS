// delay 是延迟的观测次数，每 10 帧一次。tactic、plan、course、command 分别是战术、战略、改航、技能与侦察的帧间隔。
// lead 缩放外推速度，sample 是使用模型原生分布采样的概率。极限沿用原有决策链，不创建延迟队列或额外采样。
const fleetPaces = Object.freeze({
  easy: Object.freeze({ delay: 7, tactic: 150, plan: 720, course: 160, command: 60, lead: 0.25, sample: 1 }),
  normal: Object.freeze({ delay: 4, tactic: 110, plan: 540, course: 110, command: 40, lead: 0.55, sample: 0.60 }),
  hard: Object.freeze({ delay: 2, tactic: 80, plan: 450, course: 60, command: 20, lead: 0.80, sample: 0.20 }),
});

// 决斗横切需要独立校准，避免同一套节奏在多人模式里延误队友支援。
const duelPaces = Object.freeze({
  easy: Object.freeze({ ...fleetPaces.easy, delay: 9, course: 200, command: 90, formationTemperature: 6 }),
  normal: Object.freeze({ ...fleetPaces.normal, delay: 6, course: 140, command: 50 }),
  hard: Object.freeze({ ...fleetPaces.hard, delay: 3, course: 70, command: 30 }),
});

export function fleetPace(format, difficulty) {
  return (format === "duel" ? duelPaces : fleetPaces)[difficulty];
}

// 仅缓存本席获准读取的信息。敌舰脱离视野立即移出可见列表，己方资源与禁控始终按当前帧判断。
export function delayedObservation(pace) {
  const queue = [];
  return obs => {
    if (queue.length && queue.at(-1).tick + 10 !== obs.tick) queue.length = 0;
    queue.push({ tick: obs.tick, enemies: obs.visibleHostiles, effects: obs.hostileEffects, allies: obs.allies });
    const old = queue.length > pace.delay ? queue.shift() : null;
    const visibleHostiles = old ? old.enemies.filter(p => obs.visibleHostiles.some(x => x.id === p.id))
      .map(p => ({ ...p, speed: (p.speed || 0) * pace.lead })) : [];
    return {
      ...obs, visibleHostiles, allies: old?.allies ?? obs.allies,
      hostileEffects: old?.effects ?? { ...obs.hostileEffects, radarContacts: [], projectiles: [], huntedBy: [] },
    };
  };
}
