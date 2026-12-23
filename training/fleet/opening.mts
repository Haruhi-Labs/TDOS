// 固定对手、队友、出生席和种子，仅替换受测舰队阵容，直接读取第一帧三种动作的概率。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { MatchSimulation } = await import("../../shared/game-core.js");
const { formats, pool, scenario } = await import("./arena.mjs");
const { adapter, validateModel } = await import("./runtime.mjs");
const { controller } = await import("./controller.mjs");

const actor = JSON.parse(readFileSync(new URL("actor.json",import.meta.url),"utf8"));
const heads = process.argv.slice(2).map(file=>JSON.parse(readFileSync(file,"utf8")));
if (!heads.length) throw Error("需要指定分舰模型");
const fixed={main:"kyon",sub1:"asakura",sub2:"haruhi"};
const weights=heads.map(formation=>validateModel({...actor,formation}));
const seed=697264;
for (const format of formats) {
  const {options,seats}=scenario({format,seed});
  for (const choice of pool) {
    if (format==="duel") options.teamLoadouts={A:choice,B:fixed};
    else for (const [i,f] of options.fleets!.entries()) f.loadout=i===0 ? choice : fixed;
    const game = new MatchSimulation({...options,mode:"pvp",seed});
    const obs = adapter(game,seats[0],{}).observe();
    // 只比较开局输出。跳过动作提交，不让一个模型改变下一个模型的观测。
    const scores=weights.map(model=>{
      let probs!: number[];
      const policy=controller({format,weights:model,onFormation:step=>{probs=step.probabilities;}});
      policy({observe:()=>obs,releasable:()=>true,submit:()=>true});
      assert.equal(probs.length,3);
      return probs;
    });
    console.log(JSON.stringify([format,choice,...scores]));
  }
}
