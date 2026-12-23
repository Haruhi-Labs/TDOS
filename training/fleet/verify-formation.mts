import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { perceive } = await import("./sensing.mjs");
const { createSeededRng } = await import("../../shared/game/foundation/rng.js");

const { battle, formats, scenario } = await import("./arena.mjs");
const { adapter, createExperiment, validateModel } = await import("./runtime.mjs");
const { chooseFormation, formationDecision } = await import("./formation.mjs");

const actor = JSON.parse(readFileSync(new URL("actor.json",import.meta.url),"utf8"));
const formation = JSON.parse(readFileSync(process.argv[2] || new URL("formation-neutral.json",import.meta.url),"utf8"));
const model = validateModel({...actor,formation});
assert.throws(()=>validateModel({...actor,formation:{...formation,rules:"过期"}}),/不兼容/);
assert.throws(()=>validateModel({...actor,formation:{...formation,w:[]}}),/参数无效/);
const options = {...scenario({format:"duel",seed:373}).options,seed:373};
{
  // 在同一份本席观测上单独改变视野与时钟，检验第一次目视触发和后续冷却。
  const game = createExperiment(options,["A"],model);
  const base = perceive(adapter(game,"A",{}).observe(),{},"duel")!;
  const frames: number[] = [], memory = {};
  const decide = (tick: number,seen: boolean,canRelease: (level: number) => boolean=()=>true)=>{
    const obs = {...base.obs,tick,time:tick/30};
    const scene = {...base,obs,visible:seen?[{}]:[]};
    return chooseFormation(scene as typeof base,6,memory,formation,()=>0,s=>frames.push(s.tick),canRelease);
  };
  for (const tick of [0,10,20,30,40,60,70,80,90]) {
    assert.equal(decide(tick,[30,40,70,80,90].includes(tick)),0);
  }
  assert.deepEqual(frames,[0,30,90]);
  assert.equal(decide(150,true,()=>false),0);
  assert.deepEqual(frames,[0,30,90]);
  assert.equal(decide(160,true,level=>level===1),0);
  assert.deepEqual(frames,[0,30,90,160]);
}
for (const level of [0,1,2]) {
  // 构造三个极端输出验证掩码、同帧连续分离及保持状态。禁用时原有开关仍应有效。
  const bias = [0,1,2].map(i=>i===level?1000:-1000);
  const forced = {...formation,bias,out:formation.out.map((row: number[])=>row.map(()=>0))};
  const match = createExperiment(options,["A"],{...actor,formation:forced});
  match.setAiEnabled("A",false);
  match.update();
  assert.equal(match.teamA!.splitLevel,0);
  match.setAiEnabled("A",true);
  for (let i=0;i<10;i++) match.update();
  assert.equal(match.teamA!.splitLevel,level);
  for (let i=0;i<180;i++) match.update();
  assert.equal(match.teamA!.splitLevel,level===0?0:2);
  assert.deepEqual(match.rejectedOrders,{});
}
const initial = Array(64).fill(0);
assert.ok(formationDecision(formation,initial,1,()=>.9999999).action<=1);
for (const format of formats) {
  const job = {format,seed:728,limit:28,allLearn:true,trackFormation:true,traceDecisions:true};
  const result = battle(job,{actor:model});
  assert.deepEqual(result,battle(job,{actor:model}));
  assert.deepEqual(result.rejects,{});
  const setup = scenario(job);
  const game = createExperiment({...setup.options,seed:job.seed},setup.seats,model);
  const levels: (number | null)[][] = game.seatOrder.map(()=>[null,null]);
  for (let tick=0;tick<840;tick++) {
    game.update();
    for (const [i,seat] of game.seatOrder.entries()) {
      const team = game.teamBySeat(seat)!;
      assert.equal(team.statMult,1);
      for (let k=0;k<team.splitLevel;k++) levels[i][k]??=tick;
    }
  }
  assert.deepEqual(game.rejectedOrders,{});
  for (const [i,t] of result.formations!.entries()) {
    assert.equal(t.actions![0][0],0);
    assert.equal(t.opening!.length,3);
    const u = createSeededRng(job.seed).fork("formation:"+t.seat).next();
    assert.equal(t.actions![0][1], u<t.opening![0]?0:u<t.opening![0]+t.opening![1]?1:2);
    if (t.first!==null) assert.equal(levels[i][0],t.first);
    if (t.second!==null) assert.equal(levels[i][1],t.second);
    assert.equal(game.teamBySeat(t.seat)!.splitLevel,t.level);
  }
}
console.log("分舰模型校验、合法动作、开关、独立随机流和七种赛制复演通过");
