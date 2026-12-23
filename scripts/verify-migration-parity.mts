import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { LOADOUTS, applyFlightControlScenario, authorityActions } from "./fixtures/authority-scenario.mjs";

const root = resolve(import.meta.dirname, "..");
const step = 1 / 30;

async function loadSource(directory: string) {
  const shared = join(directory, "shared");
  if (readdirSync(shared, { recursive: true, encoding: "utf8" }).some(name => name.endsWith(".ts"))) {
    await import("tsx/esm" as string);
  }
  return (name: string) => import(pathToFileURL(join(shared, name)).href);
}

async function scenarios() {
  const load = await loadSource(root);
  const { matchActions } = await load("protocol/match-actions.js");
  const { SCENARIOS, MAX_SIMULATION_SECONDS } = await import("./fixtures/multifleet-scenarios.mjs");
  const { formats, scenario } = await import("../training/fleet/arena.mjs");
  return [
    {
      id: "authority", seed: 0x1096cafe, ticks: 90,
      options: { mode: "pvp", worldSize: 1440, teamLoadouts: LOADOUTS },
      actions: [...authorityActions(matchActions)],
    },
    ...SCENARIOS.map(({ id, seed, scriptedActions, ...options }) => ({
      id, seed, ticks: Math.ceil(MAX_SIMULATION_SECONDS / step), untilFinished: true,
      options: { ...options, seed, mode: "pvp", aiDifficulty: "master", aiPolicy: "rules" },
      actions: [...(scriptedActions || [])],
    })),
    ...formats.map(format => {
      const seed = 53182;
      const { options, seats } = scenario({ format, seed, split: "test" });
      return {
        id: `fleet-${format}`, seed, ticks: 720, pausedSeat: seats[1],
        options: {
          ...options, seed, mode: "pvp", aiDifficulty: "master", aiSeats: seats.slice(1).reverse(),
          ...(format === "duel" ? { teamNames: { A: "甲", B: "乙" } } : {}),
        },
      };
    }),
  ];
}

async function replay(directory: string, input: string) {
  const load = await loadSource(directory);
  const { MatchSimulation, TICK_DT, __resetEntityIds } = await load("game-core.js");
  const { quantizeNetworkState } = await load("network-patch.js");
  const { applyHaruhiHeroPowerShock } = await load("game/characters/haruhi/hero-power.js");
  assert.equal(TICK_DT, step, "权威步长必须为 1/30 秒");
  for (const scenario of JSON.parse(readFileSync(input, "utf8"))) {
    const { id, seed, ticks, pausedSeat } = scenario;
    let random = seed;
    Math.random = () => {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      return random / 0x100000000;
    };
    __resetEntityIds(1);
    const match = new MatchSimulation(scenario.options);
    const actions = new Map<number, [string, unknown][]>(scenario.actions);
    for (let tick = 1; tick <= ticks && match.phase === "running"; tick++) {
      const at = id === "authority" ? tick - 1 : tick;
      const accepted = (actions.get(at) || []).map(([seat, action]) => ({
        seat, accepted: match.applyActionForSeat(seat, action),
      }));
      if (id === "authority") applyFlightControlScenario(match, at, applyHaruhiHeroPowerShock);
      if (pausedSeat && (tick === 1 || tick === 21)) match.setAiEnabled(pausedSeat, tick === 21);
      match.update(step);
      const state = match.serializeState();
      const decisions = Object.fromEntries(match.aiSeats.map((seat: string) => [seat, match.botBySeat(seat).serializeDebugState()]));
      const summary = match.phase === "finished" || tick === ticks ? match.statisticsSummary() : null;
      const { zones, ...dynamic } = match.serializeState({ includeBots: false, freeze: false });
      const network = { ...quantizeNetworkState(dynamic), zones };
      const frame = { id, seed, seats: match.seatOrder, tick, accepted, state, decisions, summary, network };
      if (!process.stdout.write(JSON.stringify(frame) + "\n")) await once(process.stdout, "drain");
    }
    if (scenario.untilFinished) assert.equal(match.phase, "finished", `${id} 未在 ${ticks} 帧内终局`);
  }
}

function firstDifference(before: unknown, after: unknown, path = "$"): { path: string; before: unknown; after: unknown } | null {
  if (before === after) return null;
  if (before && after && typeof before === "object" && typeof after === "object"
    && Array.isArray(before) === Array.isArray(after)) {
    const keys = Object.keys(before);
    const next = Object.keys(after);
    for (let index = 0; index < Math.max(keys.length, next.length); index++) {
      const key = keys[index];
      if (key !== next[index]) {
        const missing = key !== undefined && !Object.hasOwn(after, key) ? key : next[index];
        if (!Object.hasOwn(before, missing) || !Object.hasOwn(after, missing)) {
          return { path: `${path}.${missing}`, before: (before as Record<string, unknown>)[missing], after: (after as Record<string, unknown>)[missing] };
        }
        return { path: `${path}.键序[${index}]`, before: key, after: next[index] };
      }
      const subpath = Array.isArray(before) ? `${path}[${key}]` : `${path}.${key}`;
      const difference = firstDifference((before as Record<string, unknown>)[key], (after as Record<string, unknown>)[key], subpath);
      if (difference) return difference;
    }
    return null;
  }
  return { path, before, after };
}

function worker(directory: string, input: string) {
  const child = spawn(process.execPath, [import.meta.filename.replace(/\.mts$/, ".mjs"), "--worker", directory, input], {
    cwd: root, stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, NODE_OPTIONS: "" },
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  return { child, frames: lines[Symbol.asyncIterator](), closed: once(child, "close") };
}

async function compare(base: string, probe: boolean) {
  assert.match(base || "", /^[a-f0-9]{40}$/, "请以 --base 指定迁移前的完整提交号");
  const temporary = mkdtempSync(join(tmpdir(), "tdos-parity-"));
  const workers = [];
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
    const candidate = git("rev-parse", "HEAD") + (git("status", "--porcelain") ? "+工作树" : "");
    const archive = join(temporary, "base.tar");
    git("archive", base, "shared", "package.json", "-o", archive);
    execFileSync("tar", ["-xf", archive, "-C", temporary]);
    const fixtures = await scenarios();
    const input = join(temporary, "input.json");
    writeFileSync(input, JSON.stringify(fixtures));
    const changed = join(temporary, "changed.json");
    if (probe) {
      const split = (fixtures[0] as { actions: ReturnType<typeof Array.from<[number, [string, { type: string; level?: number }][]]>> }).actions.find(([tick]: [number, unknown]) => tick === 3);
      split![1][0][1].level = 3;
      writeFileSync(changed, JSON.stringify(fixtures));
    }
    console.log(`迁移对照：${base} → ${probe ? base + "+单动作反例" : candidate}，Node ${process.version}`);
    workers.push(worker(temporary, input));
    workers.push(probe ? worker(temporary, changed) : worker(root, input));
    let count = 0;
    for (;;) {
      const [left, right] = await Promise.all(workers.map(item => item.frames.next()));
      if (left.done && right.done) break;
      if (left.value !== right.value) {
        const before = JSON.parse(left.value ?? "null");
        const after = JSON.parse(right.value ?? "null");
        const { id, seed, seats, tick } = before ?? after;
        const diff = firstDifference(before, after);
        const show = (value: unknown) => JSON.stringify(value)?.slice(0, 300) ?? "缺失";
        throw new Error(`首个差异：场景=${id} seed=${seed} 席位=${seats} tick=${tick} ${diff!.path} 基线=${show(diff!.before)} 候选=${show(diff!.after)}`);
      }
      count++;
    }
    for (const { closed } of workers) assert.equal((await closed)[0], 0, "回放进程异常退出");
    assert.ok(count > 0, "未获得任何权威帧");
    assert.ok(!probe, "反例未被识别");
    console.log(`迁移对照通过：${fixtures.length} 个场景、${count} 帧，动作结果、原始状态、AI 决策、统计摘要和网络量化一致。`);
  } finally {
    for (const { child } of workers) if (child.exitCode === null) child.kill();
    await Promise.allSettled(workers.map(item => item.closed));
    rmSync(temporary, { recursive: true, force: true });
  }
}

if (process.argv[2] === "--worker") {
  await replay(process.argv[3], process.argv[4]);
} else {
  const { values } = parseArgs({ options: { base: { type: "string" }, probe: { type: "boolean" } } });
  await compare(values.base!, values.probe!);
}
