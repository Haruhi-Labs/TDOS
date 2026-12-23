import assert from "node:assert/strict";

const { perceive, encode } = await import("./sensing.mjs");
import { readFileSync } from "node:fs";

const { MatchSimulation } = await import("../../shared/game-core.js");
const { battle, formats, splits, pool, scenario } = await import("./arena.mjs");
const { adapter } = await import("./runtime.mjs");

const models: Parameters<typeof battle>[1] = process.argv[2] ? {actor:JSON.parse(readFileSync(process.argv[2],"utf8"))} : {};
assert.equal(pool.length,504);
assert.equal(new Set(Object.values(splits).flat().map(p=>JSON.stringify(p))).size,pool.length);
for (const format of formats) {
  const job = {format, seed:719, limit:8, record:true, opponent:"teacher"};
  const first = battle(job,models);
  assert.deepEqual(first,battle(job,models));
  assert.deepEqual(first.rejects,{});
  for (const steps of first.trajectories) for (const step of steps) {
    assert.equal(step.context.length,32);
    assert.equal(step.mask[step.action],1);
    assert(step.context.every(Number.isFinite));
    assert(step.entities.every(row=>row.length===32 && row.every(Number.isFinite)));
  }
}
const {options} = scenario({format:"duel",seed:719});
const game = new MatchSimulation({...options,mode:"pvp",seed:719});
const port = adapter(game,"A",{});
const initial = port.observe();
assert.equal(initial.privileged,null);
assert.equal(initial.publicEnemySpawns,null);
assert.throws(()=>Reflect.apply(perceive,undefined,[{...initial,privileged:{}},{},"duel"]),/非特权/);
type Mutable<Value> = { -readonly [Key in keyof Value]: Mutable<Value[Key]> };
const obs: Mutable<typeof initial> = structuredClone(initial) as Mutable<typeof initial>;
obs.self.ships.main.alive=false;
obs.self.ships.sub2.hp=1;
const scene = perceive(obs,{},"duel");
assert.equal(scene!.lead.key,"sub1");
assert(encode(scene!).entities.length>=2);
console.log("七种赛制可复现，阵容隔离、特权拒绝及残局接管通过");

if (models.actor) {
  const {createExperiment,validateModel} = await import("./runtime.mjs");
  const model = models.actor;
  assert.throws(()=>validateModel({...model,rules:"旧规则"}),/不一致/);
  assert.throws(()=>validateModel({...model,weights:{}}),/损坏/);
  assert.throws(()=>createExperiment(options,["A","A"],model),/重复/);
  assert.throws(()=>createExperiment({...options,aiSeats:["B"]},["B"],model),/占用/);
  assert.throws(()=>createExperiment(options,["P1"],model),/未注册/);
  const splitGame = createExperiment({...options,seed:719},["B"],model);
  splitGame.setAiEnabled("B",false);
  splitGame.update();
  assert.equal(splitGame.teamBySeat("B")!.splitLevel,0);
  splitGame.setAiEnabled("B",true);
  for (let i=0;i<10;i++) splitGame.update();
  assert.equal(splitGame.teamBySeat("B")!.splitLevel,2);
  assert.equal(splitGame.teamBySeat("A")!.splitLevel,0);
  for (const format of formats) {
    const job = {format,seed:732,limit:20,opponent:"self"};
    const setup = scenario(job);
    const match = createExperiment({...setup.options,seed:job.seed},setup.seats,model);
    for (let i=0;i<600;i++) match.update();
    const reference = battle(job,{...models,self:model});
    assert.deepEqual(match.rejectedOrders,{});
    assert.deepEqual(reference.rejects,{});
    const hull = (t: ReturnType<typeof game.allTeams>[number])=>Object.values(t.ships).reduce((v,s)=>v+(s.alive?s.hp/s.maxHp:0),0)/3;
    const own = setup.seats.slice(setup.start,setup.start+setup.size);
    assert.equal(own.reduce((v,k)=>v+hull(match.teamBySeat(k)!),0)/own.length,reference.end[0]);
  }
  console.log("模型结构、规则、席位互斥、开关和七种赛制的实验接口对照通过");
}
