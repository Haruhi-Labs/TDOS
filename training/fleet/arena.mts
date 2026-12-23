import type { MatchOptions } from "../../shared/game/runtime/match-simulation.js";
import type { Model } from "../../shared/game/ai/policy/fleet/model.js";
import type { Report } from "../../shared/game/ai/policy/fleet/formation.js";

type Team = ReturnType<MatchSimulation["allTeams"]>[number];
type Decision = Parameters<NonNullable<Parameters<typeof controller>[0]["onDecision"]>>[0];
type Trace = {
  seat: string; first: number | null; second: number | null; contact: number | null;
  steps: Parameters<Report>[0][]; opening?: number[]; actions?: [number, number][];
  hull?: number; balance?: number; result?: number; level?: number;
};

export type Scenario = {
  format: string; seed: number; split?: keyof typeof splits; flip?: boolean;
  offset?: number; indices?: number[];
};
export type Job = Scenario & {
  opponent?: string; sample?: boolean; record?: boolean; mixed?: boolean; limit?: number;
  allLearn?: boolean; baseline?: boolean; learnFormation?: boolean; sampleSeed?: number;
  trackFormation?: boolean; traceDecisions?: boolean;
};

import { MatchSimulation, CHARACTER_ORDER, TICK_DT } from "../../shared/game-core.js";
import { createSeededRng } from "../../shared/game/foundation/rng.js";
import { defaultFfaSpawns, defaultTeamSpawns } from "../../shared/game/runtime/match-topology.js";
import { adapter } from "./runtime.mjs";
import { controller } from "./controller.mjs";

export const formats = ["duel","2v2","3v3","ffa3","ffa4","ffa5","ffa6"];
export const pool: Record<"main" | "sub1" | "sub2", string>[] = [];
for (const main of CHARACTER_ORDER) for (const sub1 of CHARACTER_ORDER) for (const sub2 of CHARACTER_ORDER) {
  if (new Set([main,sub1,sub2]).size === 3) pool.push({main,sub1,sub2});
}
const shuffle = createSeededRng(20151017);
for (let i=pool.length-1;i>0;i--) {
  const j = Math.floor(shuffle.next()*(i+1));
  [pool[i],pool[j]]=[pool[j],pool[i]];
}
// 固定隔离验证与最终盲测阵容，所有席位均遵守。全组合巡检另行运行。
export const splits = { train:pool.slice(0,360), dev:pool.slice(360,432), test:pool.slice(432) };
export function scenario({format,seed,split="train",flip=false,offset,indices}: Scenario) {
  if (!formats.includes(format) || !splits[split] || !Number.isInteger(seed)) throw Error("场景参数无效");
  const duel = format==="duel", ffa=format.startsWith("ffa");
  const count = duel ? 2 : ffa ? Number(format.at(-1)) : 2*Number(format[0]);
  const size = ffa ? 1 : count/2;
  const rng = createSeededRng(seed).fork("lineup");
  const spawns = duel ? [] : ffa ? defaultFfaSpawns(count) : Object.values(defaultTeamSpawns(format)).flat();
  const seats = Array.from({length:count},(_,i)=>duel ? "AB"[i] : "P"+(i+1));
  const draw = () => splits[split][Math.floor(rng.next()*splits[split].length)];
  const loadouts = seats.map(draw);
  const start = ffa ? seed%count : flip ? size : 0;
  if (offset !== undefined) {
    if (!Number.isInteger(offset) || offset < 0) throw Error("阵容编号无效");
    for (let i=0;i<count;i++) loadouts[i] = splits[split][(offset+i)%splits[split].length];
  }
  if (indices) {
    if (indices.length !== count || !indices.every(i=>Number.isInteger(i) && splits[split][i]))
      throw Error("指定的阵容不在当前分区内");
    for (const [i,index] of indices.entries()) loadouts[i] = splits[split][index];
  }
  const fleets = seats.map((seat,i)=>({seat,sideId:"side"+(1+Math.floor(i/size)),
    name:"舰队"+seat,loadout:loadouts[i],spawn:spawns[i]}));
  const options: MatchOptions = duel ? {teamLoadouts:{A:loadouts[0],B:loadouts[1]}} :
    {battleMode:ffa?"ffa_elimination":"team_elimination",formatId:ffa?"ffa":format,fleets};
  return { seats, loadouts, start, size, options };
}

export function battle(job: Job, models: Record<string, Model>={}) {
  const { format, seed, opponent="master", sample=false, record=false, mixed=false, limit=360 } = job;
  const {seats,loadouts,start,size,options} = scenario(job);
  const trained = job.allLearn ? seats : seats.slice(start,start+(mixed ? 1 : size));
  const roles = seats.map((seat,i) => trained.includes(seat) ? (job.baseline ? "normal" : "actor") :
    i>=start && i<start+size ? "normal" : opponent);
  const aiSeats = seats.filter((_,i) => ["normal","master"].includes(roles[i]));
  const game = new MatchSimulation({...options,mode:"pvp",seed,aiDifficulty:"normal",aiSeats,
    aiParams:Object.fromEntries(aiSeats.map(seat=>[seat,{difficulty:roles[seats.indexOf(seat)]}]))});
  const side = game.teamBySeat(seats[start])!.sideId;
  const counts: Record<number, number> = {}, rejects: Record<string, number> = {};
  const trajectories: (Decision & { global: number[] })[][] = [];
  const bots = [];
  const formations: Trace[] = [];
  if (job.learnFormation && (!models.actor?.formation || job.split!=="train"))
    throw Error("分舰采样要求专用策略及训练阵容");
  for (const [i,seat] of seats.entries()) {
    if (roles[i]==="master") game.teamBySeat(seat)!.configureAiHandicap({statMult:1,focusLowHp:true});
    if (game.teamBySeat(seat)!.statMult !== 1) throw Error("评测不允许数值加成");
    if (aiSeats.includes(seat)) continue;
    const actor = roles[i]==="actor";
    const history: typeof trajectories[number] = [];
    if (actor && record) trajectories.push(history);
    const weights = actor ? models.actor : models[roles[i]];
    if (!actor && !weights && roles[i]!=="teacher") throw Error("缺少对手策略");
    const port = adapter(game,seat,rejects);
    const trace: Trace = {seat,first:null,second:null,contact:null,steps:[]};
    const tracking = actor && (job.learnFormation || job.trackFormation);
    if (tracking) formations.push(trace);
    const decide = controller({
      formationRandom:actor && job.learnFormation ?
        createSeededRng(job.sampleSeed!).fork(seat).next : game.rng.fork("formation:"+seat).next,
      onFormation:tracking ? step=>{
        if (job.learnFormation) trace.steps.push(step);
        if (step.tick===0) trace.opening=step.probabilities;
        if (job.traceDecisions) (trace.actions??=[]).push([step.tick,step.action]);
      } : null,
      onFrame:tracking ? (scene,level)=>{
        const tick = scene.obs.tick;
        if (scene.visible.length && trace.contact===null) trace.contact=tick;
        // 主动指令仅记录在同一帧内引起的层级提升，排除战损导致的被动脱离。
        if (scene.obs.self.splitLevel<level) {
          if (scene.obs.self.splitLevel===0) trace.first=tick;
          if (level===2) trace.second=tick;
        }
      } : null,
      format, weights, random:actor && sample ? createSeededRng(seed).fork(seat).next : null,
      onDecision(step) {
        if (!actor) return;
        counts[step.action]=(counts[step.action]||0)+1;
        if (record) history.push({...step, global:central()});
      }});
    bots.push(()=>decide(port));
  }

  // 仅用于训练时的集中价值函数及势能差奖励，绝不回流策略输入。
  function central() {
    const all = game.allTeams();
    const hull = (t: Team) => Object.values(t.ships).reduce((n,s) => n+(s.alive ? s.hp/s.maxHp : 0),0)/3;
    const own = all.filter(t=>t.sideId===side).map(hull);
    const other = all.filter(t=>t.sideId!==side).map(hull);
    const avg = (a: number[]) => a.reduce((x,y)=>x+y,0)/a.length;
    return [avg(own),avg(other),Math.max(...other),other.filter(x=>x>0).length/5];
  }
  while (game.phase==="running" && game.tick < limit/TICK_DT) {
    if (game.tick%10===0) for (const decide of bots) decide();
    game.update(TICK_DT);
  }
  const winner = game.winnerSeat ? game.teamBySeat(game.winnerSeat)!.sideId : game.outcome?.winnerSideId;
  const result = winner ? (winner===side ? 1 : -1) : 0;
  if (formations.length) {
    const all=game.allTeams();
    const fraction=(t: Team)=>Object.values(t.ships).reduce((n,s)=>n+(s.alive?s.hp/s.maxHp:0),0)/3;
    const average=(teams: Team[])=>teams.reduce((n,t)=>n+fraction(t),0)/teams.length;
    for (const trace of formations) {
      const team=game.teamBySeat(trace.seat)!;
      const own=average(all.filter(t=>t.sideId===team.sideId));
      const enemy=average(all.filter(t=>t.sideId!==team.sideId));
      trace.hull=fraction(team);
      trace.balance=0.6*own+0.4*trace.hull-enemy;
      trace.result=winner ? (team.sideId===winner ? 1 : -1) : 0;
      trace.level=team.splitLevel;
    }
  }
  return {format,seed,start,loadouts,result,...(formations.length ? {formations} : {}),finished:game.phase==="finished",seconds:game.elapsed,
    counts,rejects,end:central(),trajectories};
}
