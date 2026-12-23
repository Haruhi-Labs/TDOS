import type { Scene, Memory } from "./sensing.js";
export type RawFormation = { version: number; rules: string; w: unknown; b: unknown; out: unknown; bias: unknown };
export type Formation = { version: 1; rules: string; w: number[][]; b: number[]; out: number[][]; bias: number[] };
export type Report = (entry: ReturnType<typeof formationDecision> & { x: number[]; count: number; tick: number }) => void;

// 分舰策略只能读取本席观测。动作表示本次主动释放的副舰数，顺序由游戏限定。
import { CHARACTER_ORDER } from "../../../characters/catalog.js";
import { compatibleWeights } from "./compatibility.js";
import { dist } from "./sensing.js";

export const formationWidth = 64;

export function validateFormation(head: RawFormation): Formation {
  if (head?.version!==1 || !compatibleWeights(head.rules)) throw Error("分舰模型不兼容");
  const vector = (v: unknown,n: number)=>Array.isArray(v) && v.length===n && v.every(Number.isFinite);
  const matrix = (v: unknown,n: number,m: number)=>Array.isArray(v) && v.length===n && v.every(row=>vector(row,m));
  if (!matrix(head.w,24,formationWidth) || !vector(head.b,24) ||
      !matrix(head.out,3,24) || !vector(head.bias,3)) throw Error("分舰模型参数无效");
  return head as Formation;
}

export function formationInput(s: Scene, mode: number) {
  const {obs, target, allies, visible, ffa} = s;
  const {ships, splitLevel, cooldowns} = obs.self;
  const {main,sub1,sub2} = ships;
  const x = [
    +(s.format==="duel"),+(s.format==="2v2"),+(s.format==="3v3"),+ffa,
    ffa ? Number(s.format.at(-1))/6 : 0, allies.length/2,
    +(obs.tick===0),Math.min(obs.time/12,2),splitLevel,
    +!!target, +!!visible.length, Math.min(visible.length/3,1),
    target ? Math.min(dist(main,target)/500,2) : 2,
    +!!obs.hostileEffects.projectiles.length, +!!obs.hostileEffects.huntedBy.length,
    +!!obs.self.hunt, +!!obs.self.koizumiBarrier?.active,
    Math.min(1,obs.self.scouts.length/4), cooldowns.flagship/24,
    main.fleet.energy/main.fleet.maxEnergy, main.speed/50,
    ...Array.from({length:7},(_,i)=>+(mode===i)),
  ];
  for (const p of [main,sub1,sub2]) {
    x.push(p.alive ? p.hp/p.maxHp : 0,p.energy/p.maxEnergy,+(p.silenced||false),
      ...CHARACTER_ORDER.map(id=>+(p.characterId===id)));
  }
  if (x.length!==formationWidth || !x.every(Number.isFinite)) throw Error("分舰观测无效");
  return x;
}

export function formationDecision(head: Formation, x: number[], count: number, random?: () => number) {
  const linear = (w: number[][],b: number[],v: number[])=>w.map((row,i)=>row.reduce((a,z,j)=>a+z*v[j],b[i]));
  const hidden = linear(head.w,head.b,x).map(Math.tanh);
  const logits = linear(head.out,head.bias,hidden).slice(0,count+1);
  const best = Math.max(...logits);
  const p = logits.map(z=>Math.exp(z-best));
  const sum = p.reduce((a,b)=>a+b);
  let action = logits.indexOf(best);
  if (random) {
    let q=random()*sum;
    for (let i=0;i<p.length;i++) if ((q-=p[i])<0) { action=i; break; }
  }
  return {action,logp:Math.log(p[action]/sum),probabilities:p.map(v=>v/sum)};
}

// 固定周期外，首次看到敌舰时允许立即再决策。不能强制限时分离。
export function chooseFormation(scene: Scene, mode: number, memory: Memory, head: Formation, random: (() => number) | undefined, report: Report | null | undefined, releasable: (level: number) => boolean) {
  const {obs,visible} = scene;
  const {splitLevel,ships} = obs.self;
  if (splitLevel===2 || !ships.main.alive) return 0;
  const contact = visible.length>0 && !memory.contact;
  if (contact) memory.contact = true;
  if (!contact && memory.nextSplit !== undefined && obs.tick<memory.nextSplit) return 0;
  if (!ships.main.canControl) return 0;
  let count=0;
  for (let k=splitLevel+1;k<=2;k++) {
    if (!releasable(k)) break;
    count++;
  }
  if (!count) return 0;
  const x = formationInput(scene,mode);
  const choice = formationDecision(head,x,count,random);
  memory.nextSplit = obs.tick+60;
  report?.({x,count,...choice,tick:obs.tick});
  return choice.action;
}
