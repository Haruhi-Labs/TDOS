// 宏动作执行器。每次提交后重读本席，禁控、冷却和资源均由游戏再次校验。
import { aiActions as action } from "../../actions.js";
import { CHARACTER_DEFS } from "../../../characters/catalog.js";
import { zoneForPoint } from "../algorithms/geometry.js";
import { shouldTransformBunny } from "../tactics/bunny-stage.js";
import { infernoLaserDodgeTarget } from "../tactics/character-counterplay.js";
import { clamp, dist, live, predict } from "./sensing.js";

function skill(ship, self, scene, mode) {
  const { target, obs, visible } = scene;
  const flag = ship.key === "main";
  const meta = CHARACTER_DEFS[ship.characterId][flag ? "flagshipSkill" : "subSkill"];
  if (!ship.canControl || ship.attached || ship.silenced || self.skillsDisabled || ship.koizumiOrb ||
      meta.type !== "active" || self.cooldowns[flag ? "flagship" : ship.key] > 0 ||
      ship.fleet.energy < (meta.cost || 0)) return;
  const d = target ? dist(ship,target) : Infinity;
  const firing = target && target.age < 1.6 && d < ship.stats.range;
  const hp = ship.hp / ship.maxHp;
  const attack = mode === 2 || mode === 1;
  if (flag) {
    if (ship.characterId === "wizard_yuki") {
      const state = ship.wizardYuki;
      if (state?.channeling || (state?.requiresSoloMain && !state.soloReady)) return null;
      if (ship.fleet.energy < (state?.replicatedCost ?? 0)) return null;
      const sourceId = state?.replicatedSourceCharacterId || self.loadout.sub1;
      switch (sourceId) {
        case "bunny_haruhi":
          return target && (hp <= 0.88 || ship.energy / Math.max(1, ship.maxEnergy) <= 0.75) && d <= 520
            ? action.castFlagshipSkill()
            : null;
        case "haruhi":
          return visible.some((p) => dist(ship, p) < 232) ? action.castFlagshipSkill() : null;
        case "asakura":
          return target && d < (attack ? 315 : 240) && target.age < 2 ? action.castFlagshipSkill() : null;
        case "kyon":
          return hp < 0.85 || (firing && hp < 0.96) ? action.castFlagshipSkill() : null;
        case "shamisen":
          return firing && target.visible ? action.castFlagshipSkill() : null;
        case "yuki":
          return target && d < 420 && !target.visible ? action.castFlagshipSkill() : null;
        case "koizumi":
          return target && d < 510 && target.age < 1 && (attack || hp < 0.5 || target.tactics?.koizumiBarrierActive)
            ? action.castFlagshipSkill()
            : null;
        case "future1096": {
          if (!firing || target.tactics?.koizumiBarrierActive) return null;
          const p = predict(target, 1);
          return action.castFlagshipSkill({ targetX: clamp(p.x, 0, scene.size), targetY: clamp(p.y, 0, scene.size) });
        }
        case "tsuruya": {
          const aircraft = obs.visibleHostiles.filter((p) => p.kind !== "ship");
          if (!aircraft.length) return null;
          const zones = aircraft.map((p) => zoneForPoint(obs.world.zones, p.x, p.y).id);
          const best = zones.sort((a, b) => zones.filter((x) => x === b).length - zones.filter((x) => x === a).length)[0];
          return action.castFlagshipSkill({ zoneId: best });
        }
        default:
          return null;
      }
    }
    if (ship.characterId === "future1096") {
      // A 会使全舰队承伤翻倍。大规模战斗或近处敌舰更多时，等目标残血再冒险。
      const outnumbered = visible.filter(p => dist(ship, p) < ship.stats.range).length > scene.ships.length;
      const waitForFinish = scene.ffa || scene.format === "3v3" || outnumbered;
      const attackNow = firing && target.visible && (!waitForFinish || target.wound > 0.6);
      const change = self.future1096Form === "A" ? outnumbered && !attackNow : attackNow;
      return change ? action.castFlagshipSkill() : null;
    }
    const willing = {
      haruhi: mode !== 5 && (obs.time < 1 || firing || !scene.ffa),
      asakura: mode !== 5 && (d < 540 || obs.time > 6),
      tsuruya: self.hullRatio < 0.95 || firing,
    };
    return willing[ship.characterId] ? action.castFlagshipSkill() : null;
  }
  const cast = options => action.castSubSkill({shipKey: ship.key, ...options});
  switch (ship.characterId) {
    case "bunny_haruhi":
      // 首次变身沿用角色的交战判断，避免远距离交战时一直等到残血近身。
      if (ship.bunny.form === "neutral" && shouldTransformBunny(ship, target)) return cast();
      return !ship.bunny.transformBlocked && ship.bunny.form !== "encore" &&
        (ship.bunny.form !== "neutral" || (firing && d < 170 && hp < 0.7)) ? cast() : null;
    case "haruhi": return visible.some(p => dist(ship,p) < 232) ? cast() : null;
    case "asakura": return d < (attack ? 315 : 240) && target.age < 2 ? cast() : null;
    case "kyon": return hp < 0.85 || (firing && hp < 0.96) ? cast() : null;
    case "shamisen": return firing && target.visible ? cast() : null;
    case "yuki": return d < 420 && !target.visible ? cast() : null;
    case "koizumi": return d < 510 && target.age < 1 && (attack || hp < 0.5 || target.tactics?.koizumiBarrierActive) ? cast() : null;
    case "future1096": {
      if (!firing || target.tactics?.koizumiBarrierActive) return;
      const p = predict(target,1);
      return cast({targetX: clamp(p.x,0,scene.size), targetY: clamp(p.y,0,scene.size)});
    }
    case "tsuruya": {
      const aircraft = obs.visibleHostiles.filter(p => p.kind !== "ship");
      if (!aircraft.length) return;
      const zones = aircraft.map(p => zoneForPoint(obs.world.zones,p.x,p.y).id);
      const best = zones.sort((a,b) => zones.filter(x=>x===b).length - zones.filter(x=>x===a).length)[0];
      return cast({zoneId:best});
    }
    case "wizard_yuki": {
      if (!target || ship.wizardYuki?.channeling) return;
      const nextMode = ship.wizardYuki?.nextMode || "lightning";
      if (nextMode === "laser") {
        const targetLocked = Boolean(
          target.tactics?.controlLocked
          || target.tactics?.infernoShockLocked
          || target.tactics?.infernoChanneling,
        );
        if (d < 160 || d > 640 || (hp < 0.25 && d < 180)) return;
        if (!targetLocked && target.tactics?.koizumiBarrierActive) return;
        const p = predict(target, 1.09);
        return cast({ targetX: clamp(p.x, 0, scene.size), targetY: clamp(p.y, 0, scene.size) });
      }
      const droneInPulse = obs.visibleHostiles.some((p) => p.kind !== "ship" && dist(ship, p) <= 260);
      if ((d > 550 || target.tactics?.koizumiBarrierActive) && !droneInPulse) return;
      const p = predict(target, 0.12);
      return cast({ targetX: clamp(p.x, 0, scene.size), targetY: clamp(p.y, 0, scene.size) });
    }
  }
}

function course(s, ship, mode, memory, pace) {
  if (pace && ship.route && s.obs.tick < (memory.nextCourse?.[ship.key] ?? 0)) return;
  const { size, center, target, search, rally, obs, start } = s;
  const lane = ship.key === "main" ? 0 : ship.key === "sub1" ? 1 : -1;
  const offset = lane * 52;
  const energy = ship.fleet.energy / Math.max(1, ship.fleet.maxEnergy);
  const orb = ship.koizumiOrbActive;
  const blade = ship.effects.bladeQueenUntil > obs.time;
  let point = search;
  let throttle = energy < 0.34 ? 0.7 : 1;
  if (s.allies.length && !orb && !blade && obs.time < 16 && (!target || target.distance > 280)) {
    point = {x:rally.x, y:rally.y+offset};
    throttle = energy>0.6 ? 1.4 : 1;
  } else if (mode === 5 && !orb && !blade) {
    const r = Math.hypot(start.x-center,start.y-center) || 1;
    point = { x: center + (start.x-center)/r*size*0.46, y: center + (start.y-center)/r*size*0.46 };
    throttle = dist(point,ship) < 80 ? 0 : 1;
  } else if (mode === 4 && !orb && !blade) {
    point = {x:rally.x, y:rally.y+offset};
  } else if (target) {
    const d = dist(ship,target);
    const aim = predict(target, orb ? clamp(d/164,0.1,0.8) : 1);
    if (orb || blade || (mode === 2 && d > 105) || (mode === 6 && !target.visible)) {
      point = aim;
      throttle = energy > 0.45 || blade || orb ? 1.4 : 1;
    } else {
      const theta = Math.atan2(aim.y-ship.y,aim.x-ship.x);
      const sign = Math.sin(ship.angle-theta) < 0 ? -1 : 1;
      const radius = obs.time > 145 ? 105 : mode === 3 ? 410 : mode === 1 ? 115 : 210;
      const radial = clamp((d-radius)/110,-0.92,0.96);
      const heading = theta + sign*Math.acos(radial);
      point = predict({...ship,angle:heading,speed:205},1);
      if (d < 170 && energy > 0.52) throttle = 1.4;
      if (d > ship.stats.range && energy > 0.6) throttle = 1.4;
      if (Math.min(point.x,point.y,size-point.x,size-point.y)<45) point = {x:center,y:center};
    }
  } else if (obs.time < 16) {
    point = {x:search.x,y:search.y+offset};
  }
  // 不跟随负责引开追兵的舰船。
  const guard = s.ships.find(v => v.hp > v.maxHp*0.22 && !obs.hostileEffects.huntedBy.some(h=>h.shipId===v.id));
  if (guard && ship.id !== guard.id && !orb && !blade) {
    const shield = obs.self.koizumiBarrier;
    if (dist(ship,guard) > (shield?.active ? 88 : 115)) {
      point = predict(guard, 1.7);
      throttle = energy > 0.5 ? 1.4 : 1;
    }
  }
  // 猎杀目标负责牵制，其他舰继续争夺视野；血量告急优先脱离。
  const hunted = obs.hostileEffects.huntedBy.some(h=>h.shipId===ship.id);
  if (target && !orb && !blade && (hunted || ship.hp < ship.maxHp*0.22) && s.ships.length>1) {
    const away = Math.atan2(ship.y-target.y,ship.x-target.x);
    const shift = Math.sin(ship.angle-away)>0 ? 1 : -1;
    point = predict({...ship, angle:away + shift*(dist(ship,target)<415 ? 0.46 : 1.55),speed:250},1);
    if (Math.min(point.x,point.y,size-point.x,size-point.y)<26)
      point = {x:center,y:center};
    throttle = energy>0.5 ? 1.4 : 1;
  }
  if (!blade && !orb && target && target.distance>500 && obs.time > 145) {
    point = target;
    throttle = energy > 0.42 ? 1.4 : 1;
  }
  // 侧舷已经对准时减速回能，为技能和派机留出余量。
  if (!orb && !blade && target && !hunted && mode !== 2 && ship.hp>ship.maxHp*0.22) {
    const d = dist(ship,target);
    const angle = Math.atan2(target.y-ship.y,target.x-ship.x);
    const broadside = Math.abs(Math.cos(ship.angle-angle))<0.42;
    if (d<370 && d>95 && broadside) throttle = energy>0.75 ? 0.7 : 0.4;
    else if (d<350 && energy<0.55) throttle=0.7;
  }
  if (!blade && !orb && !ship.wizardYuki?.channeling && obs.visibleHostiles.length) {
    const laserDodge = infernoLaserDodgeTarget(ship, obs.visibleHostiles, size, 26);
    if (laserDodge) {
      point = { x: laserDodge.x, y: laserDodge.y };
      throttle = 1.4;
    }
  }
  const next = {x:clamp(point.x,26,size-26),y:clamp(point.y,26,size-26)};
  const last = memory[ship.key] ?? -10;
  // 只依据当前可见的炮弹落点和本舰航向，在停车和加速之间比较预测命中风险。
  if (!blade && !orb && obs.hostileEffects.projectiles.length) {
    let best = Infinity;
    const requested = throttle;
    for (const gear of [requested, 0, 1.4]) {
      let loss = gear === requested ? 0 : 0.2;
      for (const shot of obs.hostileEffects.projectiles) {
        const end = {x:shot.targetX,y:shot.targetY};
        const eta = dist(shot,end)/240;
        if (eta < 0.1 || eta > 1.7 || dist(ship,end)>120) continue;
        const distance = ship.speed * eta + (ship.stats.baseSpeed*gear-ship.speed)*(eta+Math.exp(-eta)-1);
        const miss = dist(end,predict({...ship,speed:distance},1));
        loss += clamp((ship.radius+13-miss)*0.12,0,1.25);
      }
      if (loss < best) { best = loss; throttle = gear; }
    }
  }
  if (ship.route && !orb && obs.time-last < 1 && dist(next,ship.route.p2)<215)
    return ship.throttle === throttle ? null : action.setThrottle({shipKey:ship.key,throttle});
  memory[ship.key] = obs.time;
  if (pace) (memory.nextCourse ??= {})[ship.key] = obs.tick + pace.course;
  return action.setRoute({shipKey:ship.key,endX:next.x,endY:next.y,throttle});
}

function scout(s, port, memory, mode) {
  const { obs, size, target, center } = s;
  const self = port.observe().self;
  if (self.scoutsDisabled) return;
  const seekers = self.scouts.filter(p=>p.alive && p.zoneId);
  const p = target ? predict(target,target.visible ? 1 : 1.5) : mode === 5 ? { x:center, y:center } : {...s.search};
  const i = memory.launches || 0;
  const spread = target?.visible ? 0 : [0,1,-1,0.5,-0.5][i%5] * (target ? 95 : 230);
  if (!target && obs.time > 28) {
    const delta = i*2.4;
    const radius = size*(0.28 + 0.17*(i%2));
    p.x = center + Math.cos(delta)*radius;
    p.y = center + Math.sin(delta)*radius;
  }
  const bearing = Math.atan2(p.y-s.lead.y,p.x-s.lead.x);
  const screen = target?.visible ? 43 : 0;
  const seekPoint = {x:clamp(p.x-Math.cos(bearing)*screen-Math.sin(bearing)*spread,16,size-16),
    y:clamp(p.y-Math.sin(bearing)*screen+Math.cos(bearing)*spread,16,size-16)};
  const zoneId = zoneForPoint(obs.world.zones,seekPoint.x,seekPoint.y).id;
  const orders = {zoneId, seekPoint, patrolCenter:seekPoint, patrolRadius:target ? 30 : 150};
  if (target || obs.visibleHostiles.some(e=>e.kind==="scout")) {
    const incoming = obs.visibleHostiles.filter(v => v.kind==="scout" && s.ships.some(ship=>dist(ship,v)<190));
    const cover = new Set();
    const focus = target || seekPoint;
    for (const unit of seekers.sort((a,b)=>dist(a,focus)-dist(b,focus))) {
      let point;
      if (!target || dist(unit,focus)>108) {
        let best = 2.6;
        for (const v of incoming) {
          if (cover.has(v.id) || dist(v,unit)>170) continue;
          const dx = v.x-unit.x, dy = v.y-unit.y;
          const closing = -Math.cos(v.angle)*dx-Math.sin(v.angle)*dy;
          if (closing < 6 && dist(v,unit)>55) continue;
          // 侦察机同速，解直线相遇时间。每架来机最多分配一架拦截机。
          const t = (dx*dx+dy*dy)/(124*Math.max(6,closing));
          if (t<best) { point=v; best=t; }
        }
        if (point) { cover.add(point.id); point=predict(point,best); }
      }
      if (!point) {
        if (!target || obs.time < (memory.retask || 0)) continue;
        point = seekPoint;
        if (target.visible && dist(unit,target)<165) {
          const enemy = s.visible.find(t=>!cover.has(t.id) && dist(t,unit)<125) || target;
          cover.add(enemy.id);
          point = predict({...predict(enemy,0.55),angle:enemy.angle,speed:-40},1);
        }
      }
      const q = {x:clamp(point.x,16,size-16),y:clamp(point.y,16,size-16)};
      if (dist(unit,q)>8) port.submit(action.retaskScout({scoutId:unit.id,
        ...orders,zoneId:zoneForPoint(obs.world.zones,q.x,q.y).id,seekPoint:q,patrolCenter:q}));
    }
    if (obs.time >= (memory.retask||0)) memory.retask = obs.time + 0.5;
  }
  if (self.cooldowns.scout>0) return;
  const source = live(port.observe()).filter(ship=>ship.canControl && !ship.attached && !ship.koizumiOrb &&
    (!ship.bunny || ship.bunny.form === "neutral") && ship.energy >= 28 && (ship.energy >= 38 || !self.scouts.length))
    .sort((a,b) => (b.energy-a.energy) + (dist(a,seekPoint)-dist(b,seekPoint))*0.12)[0];
  if (source && port.submit(action.launchScout({...orders,shipKey:source.key}))) memory.launches=i+1;
}

export function execute(scene, mode, memory, port, release, pace) {
  const { obs } = scene;
  // 仅旧模型与示范教练使用原有固定时机。
  const needsWizardSolo = Boolean(obs.self.ships.main.wizardYuki?.requiresSoloMain && !obs.self.ships.main.wizardYuki.soloReady);
  const splitAt = needsWizardSolo ? 0 : mode === 4 ? 2 : mode === 5 ? 5 : 0;
  const goal = release === undefined ? (obs.time >= splitAt ? 2 : 0) : obs.self.splitLevel+release;
  if (goal>obs.self.splitLevel) {
    for (let level=obs.self.splitLevel+1;level<=goal;level++) {
      const self = port.observe().self;
      if (self.splitLevel === level-1 && self.ships.main.canControl && self.ships["sub"+level].alive)
        port.submit(action.split(level));
    }
  }
  const commandDue = !pace || obs.tick % pace.command === 0;
  for (const key of ["main","sub1","sub2"]) {
    const self = port.observe().self;
    const ship = self.ships[key];
    if (!ship.alive || ship.attached || !ship.canControl) continue;
    const cast = commandDue && skill(ship,self,scene,mode);
    if (cast) port.submit(cast);
    const current = port.observe().self.ships[key];
    if (current.canControl) {
      const move = course(scene,current,mode,memory,pace);
      if (move) port.submit(move);
    }
  }
  if (commandDue) scout(scene,port,memory,mode);
}
