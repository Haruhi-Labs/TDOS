// 离线换边评测。每局使用真实执行入口，混合档位只在此处按席分配，不改变联机协议。
import { Worker, isMainThread, parentPort } from "node:worker_threads";
import { availableParallelism } from "node:os";
import { MatchSimulation, __resetEntityIds } from "../../shared/game-core.js";
import { createFleetRunner } from "../../shared/game/ai/bridge/fleet-runner.js";
import { AI_DIFFICULTY_IDS as levels, aiHandicapFor } from "../../shared/game/ai/params/difficulty.js";
import { scenario, formats } from "./arena.mjs";

class Trial extends MatchSimulation {
  stats = new Map(this.seatOrder.map(seat => [seat, { damage: 0, kills: 0, windows: new Set() }]));
  recordDamage(source, target, amount, kind) {
    super.recordDamage(source, target, amount, kind);
    if (amount <= 0 || !source?.team || source.team.sideId === target.team.sideId ||
        !Object.values(target.team.ships).includes(target)) return;
    const row = this.stats.get(source.team.seat);
    row.damage += amount;
    row.windows.add(Math.max(0, Math.floor((this.tick - 1) / 360)));
  }
  onShipDestroyed(ship, source) {
    super.onShipDestroyed(ship, source);
    if (source?.team && source.team.sideId !== ship.team.sideId && Object.values(ship.team.ships).includes(ship))
      this.stats.get(source.team.seat).kills++;
  }
}

function play({ format, seed, split, pair, turn }) {
  __resetEntityIds(1);
  const { options, seats, size } = scenario({ format, seed, split });
  const game = new Trial({ ...options, seed, mode: "pvp", aiSeats: [] });
  const ffa = format.startsWith("ffa");
  const assignments = seats.map((_, i) => ffa ? (i + turn) % 4 : pair + ((Math.floor(i / size) + turn) % 2));
  const runners = seats.map((seat, i) => {
    const level = levels[assignments[i]];
    game.teamBySeat(seat).configureAiHandicap(aiHandicapFor(level));
    return createFleetRunner(game, seat, level);
  });
  while (game.phase === "running" && game.tick < 10800) {
    if (game.tick % 10 === 0) for (const runner of runners) runner.decide();
    game.update();
  }
  const winner = game.winnerSeat ? game.teamBySeat(game.winnerSeat).sideId : game.outcome?.winnerSideId;
  const rows = seats.map((seat, i) => {
    const team = game.teamBySeat(seat);
    if (team.statMult !== aiHandicapFor(levels[assignments[i]]).statMult || team.aiFocusLowHp)
      throw Error("舰队倍率或自动火控与难度配置不符");
    const { damage, kills, windows } = game.stats.get(seat);
    return { level: assignments[i], win: winner === team.sideId, damage: Math.round(damage), kills, active: windows.size };
  });
  return { format, seed, pair, turn, ticks: game.tick, finished: game.phase === "finished", rows };
}

if (!isMainThread) {
  parentPort.on("message", job => parentPort.postMessage(play(job)));
} else {
  const [split, mode, countText, offsetText = "0"] = process.argv.slice(2);
  const count = Number(countText), offset = Number(offsetText);
  if (!["dev", "test"].includes(split) || !formats.includes(mode) || !Number.isInteger(count) || count < 1 ||
      !Number.isInteger(offset) || offset < 0) throw Error("请指定阵容分区、赛制和正整数种子数");
  const jobs = [], results = [];
  const ffa = mode.startsWith("ffa");
  for (let i = 0; i < count; i++) {
    const seed = (split === "test" ? 770000 : 440000) + offset + i;
    for (const pair of ffa ? [null] : [0, 1, 2]) {
      for (let turn = 0; turn < (ffa ? 4 : 2); turn++) jobs.push({ format: mode, seed, split, pair, turn });
    }
  }
  let cursor = 0;
  for (let i = 0; i < Math.min(10, availableParallelism(), jobs.length); i++) {
    const worker = new Worker(new URL(import.meta.url));
    worker.on("message", result => {
      results.push(result);
      console.log(JSON.stringify(result));
      if (results.length === jobs.length) report(results, ffa);
      if (cursor < jobs.length) worker.postMessage(jobs[cursor++]);
      else worker.terminate();
    });
    worker.postMessage(jobs[cursor++]);
  }
}

// 逐局数据写入标准输出，汇总写到标准错误，便于重放和独立核对。
function report(games, ffa) {
  if (ffa) {
    const seats = games.flatMap(game => game.rows);
    for (const [index, name] of levels.entries()) {
      const rows = seats.filter(row => row.level === index);
      const mean = key => (rows.reduce((sum, row) => sum + row[key], 0) / rows.length).toFixed(2);
      console.error(name, rows.length, "席，场均伤害", mean("damage"), "击毁", mean("kills"), "参战时段", mean("active"));
    }
  } else {
    for (const pair of [0, 1, 2]) {
      const matches = games.filter(game => game.pair === pair);
      const wins = level => matches.filter(game => game.rows.some(row => row.level === level && row.win)).length;
      const won = wins(pair + 1), lost = wins(pair), drawn = matches.length - won - lost;
      const score = (100 * (won + drawn / 2) / matches.length).toFixed(1);
      console.error(levels[pair + 1], "对", levels[pair], won, "胜", lost, "负", drawn, "平，得分率", score + "%");
    }
  }
  console.error("共", games.length, "局，超时", games.filter(game => !game.finished).length, "局");
}
