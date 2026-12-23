// 以相同策略接管所有席位，在每种合法规模逐个启动全部编队，检查实际指令是否合法。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { pool, formats, scenario, splits } = await import("./arena.mjs");
const { createExperiment } = await import("./runtime.mjs");

const actor = JSON.parse(readFileSync(process.argv[2] || new URL("actor.json",import.meta.url),"utf8"));
for (const format of formats) {
  const covered = new Set();
  let games = 0;
  for (const [split,choices] of Object.entries(splits)) {
    for (let offset=0;offset<choices.length;) {
      const seed = 192131+games;
      const {options,seats,loadouts} = scenario({format,split:split as keyof typeof splits,seed,offset});
      const match = createExperiment({...options,seed},seats,actor);
      for (let tick=0;tick<180;tick++) match.update();
      assert.deepEqual(match.rejectedOrders,{},format+" 出现无效动作");
      for (const [i,seat] of seats.entries()) {
        const team = match.teamBySeat(seat)!;
        assert.deepEqual(team.loadout,loadouts[i]);
        assert.equal(team.statMult,1);
        covered.add(JSON.stringify(team.loadout));
      }
      offset+=seats.length;
      games++;
    }
  }
  assert.equal(covered.size,pool.length);
  console.log(format,"开局六秒巡检通过，覆盖",covered.size,"种编队，共",games,"局");
}
