// 仅指定席位使用朝比奈主舰。两次运行固定全部席位、种子和出生点，逐局对照施法逻辑。
import { readFileSync } from "node:fs";
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { MatchSimulation } from "../../shared/game-core.js";
import { createSeededRng } from "../../shared/game/foundation/rng.js";
import { formats, pool, scenario, splits } from "./arena.mjs";

class Trial extends MatchSimulation {
  damage = 0;
  kills = 0;
  active = new Set();
  recordDamage(source,target,amount,kind) {
    super.recordDamage(source,target,amount,kind);
    if (source?.team !== this.focus || target.team.sideId === this.focus.sideId ||
        !Object.values(target.team.ships).includes(target) || amount <= 0) return;
    this.damage += amount;
    this.active.add(Math.floor((this.tick-1)/360));
  }
  onShipDestroyed(ship,source) {
    super.onShipDestroyed(ship,source);
    if (source?.team === this.focus && ship.team.sideId !== this.focus.sideId &&
        Object.values(ship.team.ships).includes(ship)) this.kills++;
  }
}

const lineups = pool.filter(p=>p.main==="future1096");
function play({format,seed,split,index,slot}) {
  const {options,seats,loadouts} = scenario({format,seed,split});
  const others = splits[split].filter(p=>p.main!=="future1096");
  const rng = createSeededRng(seed).fork("other");
  for (const [i,seat] of seats.entries()) {
    const lineup = i===slot ? lineups[index%lineups.length] :
      loadouts[i].main==="future1096" ? others[Math.floor(rng.next()*others.length)] : loadouts[i];
    if (options.fleets) options.fleets[i].loadout=lineup;
    else options.teamLoadouts[seat]=lineup;
  }
  const game=new Trial({...options,mode:"pvp",seed,aiSeats:seats,aiDifficulty:"master"});
  if (seats.some(s=>game.teamBySeat(s).statMult!==1)) throw Error("对照必须保持双方同倍率");
  const team=game.teamBySeat(seats[slot]);
  game.focus=team;
  const changes=[];
  let form=team.future1096Form;
  while (game.phase==="running" && game.tick<10800) {
    game.update();
    if (form!==team.future1096Form) {
      form=team.future1096Form;
      changes.push([form,game.tick-1]);
    }
  }
  const side=game.winnerSeat ? game.teamBySeat(game.winnerSeat).sideId : game.outcome?.winnerSideId;
  return {format,seed,slot,index,changes,result:side ? +(side===team.sideId) : 0.5,
    damage:Math.round(game.damage),kills:game.kills,active:game.active.size,ticks:game.tick};
}

function readResults(path) {
  const games = new Map();
  for (const line of readFileSync(path,"utf8").trim().split("\n")) {
    const row = JSON.parse(line);
    const key = [row.format,row.seed,row.index,row.slot].join("/");
    if (games.has(key) || ![0,0.5,1].includes(row.result)) throw Error("对局重复或结果无效 " + key);
    games.set(key,row);
  }
  return games;
}

function compare(before,after) {
  const base = readResults(before), current = readResults(after);
  if (base.size !== current.size || [...base.keys()].some(k=>!current.has(k))) throw Error("两组赛程不一致");
  const report = [];
  for (const [mode,group] of [["单挑",["duel"]],["双人组队",["2v2"]],["三人组队",["3v3"]],["混战",formats.slice(3)]]) {
    for (const [label,games] of [["原版",base],["新版",current]]) {
      const rows = [...games.values()].filter(row=>group.includes(row.format));
      if (!rows.length) continue;
      const avg = field => +(rows.reduce((sum,row)=>sum+row[field],0)/rows.length).toFixed(2);
      report.push({
        赛制:mode, 版本:label, 场次:rows.length, 胜:rows.filter(r=>r.result===1).length,
        平或超时:rows.filter(r=>r.result===0.5).length,
        场均伤害:avg("damage"), 场均击毁:avg("kills"), 参战时段:avg("active"),
        开启A:rows.filter(r=>r.changes.length>0).length, 切换B:rows.filter(r=>r.changes.length>1).length,
        回到A:rows.filter(r=>r.changes.length>2).length,
      });
    }
  }
  console.table(report);
}

if (!isMainThread) {
  parentPort.on("message",job=>parentPort.postMessage(play(job)));
} else if (process.argv[2]==="compare") {
  compare(process.argv[3],process.argv[4]);
} else {
  const [split,...sizes]=process.argv.slice(2);
  const counts=sizes.map(Number);
  if (!["dev","test"].includes(split) || counts.length!==7 || counts.some(n=>!Number.isInteger(n)||n<0) || !counts.some(Boolean))
    throw Error("请指定对手阵容分区及七种赛制各自的种子数量");
  const jobs=[];
  for (const [k,mode] of formats.entries()) for(let index=0;index<counts[k];index++){
    const seed=(split==="dev"?2140000:3180000)+formats.indexOf(mode)*10000+index;
    const {size,seats}=scenario({format:mode,seed,split});
    const slots=mode.startsWith("ffa") ? [index%seats.length] : [index%size,index%size+size];
    for(const slot of slots)jobs.push({format:mode,seed,split,index,slot});
  }
  let cursor=0;
  for(let i=0;i<Math.min(10,availableParallelism(),jobs.length);i++){
    const worker=new Worker(new URL(import.meta.url));
    worker.on("message",result=>{
      console.log(JSON.stringify(result));
      if(cursor<jobs.length)worker.postMessage(jobs[cursor++]);
      else worker.terminate();
    });
    worker.postMessage(jobs[cursor++]);
  }
}
