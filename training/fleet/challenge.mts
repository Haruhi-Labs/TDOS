type Challenge = import("./arena.mjs").Job & { group: string };
type Task = { model: string; jobs: Challenge[] };
type Score = "胜" | "负" | "平" | "超";
// 用相同的留出决斗，独立检验原版极限难度的数值加成。不混入同倍率成绩。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Worker, isMainThread, workerData, parentPort } from "node:worker_threads";

const { MatchSimulation } = await import("../../shared/game-core.js");
const { scenario } = await import("./arena.mjs");
const { createExperiment } = await import("./runtime.mjs");

if (isMainThread) {
  const [, , model, league] = process.argv;
  const mixed = process.argv.includes("--mixed");
  const digest = createHash("sha256").update(readFileSync(model)).digest("hex");
  const rows = readFileSync(league,"utf8").trim().split("\n").map(line=>JSON.parse(line))
    .filter(row=>mixed ? row.job.mixed : row.job.group==="duel");
  assert.ok(rows.length>0 && rows.every(r=>r.model===digest && r.job.split==="test"));
  const workers = Math.min(5,rows.length);
  const matches = await Promise.all(Array.from({length:workers},(_,index)=>new Promise<Score[]>((resolve,reject)=>{
    const jobs = rows.filter((_,i)=>i%workers===index).map(row=>row.job);
    const worker = new Worker(new URL('./challenge.mjs', import.meta.url),{workerData:{model,jobs}});
    worker.once("message",resolve);
    worker.once("error",reject);
    worker.once("exit",code=>{if (code) reject(Error("对局工作进程异常退出"));});
  })));
  const outcomes = rows.map((_,i)=>matches[i%workers][Math.floor(i/workers)]);
  const labels = rows.map(({job})=>job.mixed ? job.group+(job.baseline?" 规则对照":" 模型") : "原版极限决斗");
  for (const label of new Set(labels)) {
    const group = outcomes.filter((_,i)=>labels[i]===label);
    console.log(label,group.join(""));
    console.log("胜",group.filter(x=>x==="胜").length,"总场次",group.length,
      "超时",group.filter(x=>x==="超").length);
  }
} else {
  const actor = JSON.parse(readFileSync(workerData.model,"utf8"));
  const scores = (workerData as Task).jobs.map(job=>{
    const {options,seats,start,size} = scenario(job);
    const candidate = seats[start];
    const aiSeats = seats.filter(s=>job.baseline || s!==candidate);
    const allies = seats.slice(start,start+size);
    // 训练仅和普通规则队友混编。这里让模型和此前未混编过的困难队友并肩参战。
    const aiParams = Object.fromEntries(aiSeats.map(seat=>[seat,{
      difficulty:seat===candidate ? "normal" : allies.includes(seat) ? "hard" : "master",
    }]));
    const settings: import('../../shared/game/runtime/match-simulation.js').MatchOptions = {...options,aiPolicy:"rules",mode:"pvp",seed:job.seed,aiSeats,aiParams,aiDifficulty:job.mixed?"normal":"master"};
    const match = job.baseline ? new MatchSimulation(settings) : createExperiment(settings,[candidate],actor);
    for (const seat of seats) {
      const team = match.teamBySeat(seat)!;
      if (!allies.includes(seat)) team.configureAiHandicap({statMult:job.mixed ? 1 : 1.2,focusLowHp:true});
      assert.equal(team.statMult,job.mixed || seat===candidate ? 1 : 1.2);
    }
    while (match.phase==="running" && match.tick<360*30) match.update();
    if (!job.baseline) assert.deepEqual((match as ReturnType<typeof createExperiment>).rejectedOrders,{});
    if (match.phase!=="finished") return "超";
    const winner = match.winnerSeat ? match.teamBySeat(match.winnerSeat)!.sideId : match.outcome?.winnerSideId;
    if (!winner) return "平";
    return match.teamBySeat(candidate)!.sideId===winner ? "胜" : "负";
  });
  parentPort!.postMessage(scores);
}
