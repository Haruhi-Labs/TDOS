import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { build, createServer, preview } from "vite";

const root = mkdtempSync(resolve(import.meta.dirname, "../.ts-runtime-"));
const config = { root, configFile: false, publicDir: false, envDir: false, logLevel: "error" } as const;
const loopback = { host: "127.0.0.1", port: 0 };

function write(name: string, code: string) {
  writeFileSync(join(root, name), code);
}

function changeValue(value: number) {
  write("mixed.ts", `import { offset } from "./leaf.js"; export const total: number = ${value} + offset;`);
}

async function checkBrowser() {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const dev = await createServer({ ...config, server: loopback });
    try {
      await dev.listen();
      await page.goto(dev.resolvedUrls!.local[0]);
      await page.getByText("42", { exact: true }).waitFor();
      await page.evaluate(() => { (window as Window & { beforeUpdate?: boolean }).beforeUpdate = true; });
      changeValue(41);
      await page.getByText("43", { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => (window as Window & { beforeUpdate?: boolean }).beforeUpdate), true, "热更新不应整页刷新");
    } finally {
      await dev.close();
    }
    await build({ ...config, build: { target: "es2020" } });
    const production = await preview({ ...config, preview: loopback });
    try {
      await page.goto(production.resolvedUrls!.local[0]);
      await page.getByText("43", { exact: true }).waitFor();
    } finally {
      await production.close();
    }
  } finally {
    await browser.close();
  }
}

async function checkBattleProjections() {
  const { MatchSimulation } = await import("../shared/game-core.js");
  const { SCENARIOS } = await import("./fixtures/multifleet-scenarios.mjs");
  const legacy = new MatchSimulation({
    seed: 741, mode: "ai", teamLoadouts: { A: { main: "yuki", sub1: "haruhi", sub2: "asakura" } },
  });
  legacy.update();
  const states = [legacy.serializeState()];
  const { createShipDestructionEffects, syncShipDestructionEffects, resetShipDestructionEffects } =
    await import("../src/ship-destruction-effects.js");
  const effects = createShipDestructionEffects();
  const main = states[0].teams.A.ships.main;
  const sunk = { ...main, alive: false };
  const sync = (ship: typeof main, time: number) => syncShipDestructionEffects(effects, [{ seat: "A", ships: [ship], color: "#abcdef" }], time);
  sync(main, 0);
  sync(sunk, 10);
  sync(sunk, 20);
  assert.equal(effects.bursts.length, 1);
  assert.equal(effects.bursts[0].startedAt, 10);
  sync(sunk, 910);
  assert.equal(effects.bursts.length, 0);
  sync(main, 920);
  resetShipDestructionEffects(effects);
  sync(sunk, 930);
  assert.equal(effects.bursts.length, 0, "重开后不能沿用旧局舰损记录");
  const radar = legacy.serializeRadarForSeat("A");
  assert.ok(radar?.active && Array.isArray(radar.contacts));
  for (const id of ["2v2-mixed-human-ai", "3v3-all-ai", "ffa-3-all-ai"]) {
    const { seed, battleMode, formatId, fleets } = SCENARIOS.find(item => item.id === id)!;
    const match = new MatchSimulation({ seed, battleMode, formatId, fleets });
    match.update();
    states.push(match.serializeState({ includeBots: false }));
    const draw = formatId === "ffa";
    for (const team of match.allTeams()) {
      if (draw || team.sideId !== "side1") {
        for (const ship of team.getAllShips()) ship.retireWithoutLoss();
      }
    }
    match.checkVictory();
    const result = match.serializeState();
    assert.equal((result as import("../shared/protocol/battle-state.types.js").MultiFleetBattleState).outcome?.type, draw ? "draw" : "win");
    states.push(result);
  }
  write("projections.ts", `
    import type { BattleState } from "../shared/protocol/battle-state.types.js";
    import type { BattleRadar } from "../src/battle/battle-view.js";
    const states = ${JSON.stringify(states)} satisfies readonly BattleState[];
    const radar: BattleRadar | null = ${JSON.stringify(radar)};
  `);
  write("tsconfig.json", JSON.stringify({ extends: "../tsconfig.web.json", include: ["projections.ts"] }));
  execFileSync(process.execPath, [resolve(root, "../node_modules/typescript/bin/tsc"), "--pretty", "false"], {
    cwd: root, stdio: "inherit",
  });
}

try {
  write("leaf.js", "export const offset = 1;");
  changeValue(40);
  write("lazy.ts", "export const increment = (value: number): number => value + 1;");
  write("entry.js", `
    import { total } from "./mixed.js";
    export async function read() {
      const { increment } = await import("./lazy.js");
      return increment(total);
    }
  `);
  write("index.html", '<output></output><script type="module" src="/screen.js"></script>');
  write("screen.js", `
    import { read } from "./entry.js";
    read().then(value => { document.querySelector("output").textContent = String(value); });
    if (import.meta.hot) import.meta.hot.accept();
  `);
  const result = execFileSync(process.execPath, [
    "--import", "tsx", "--input-type=module", "--eval", 'import { read } from "./entry.js"; console.log(await read());',
  ], { cwd: root, env: { ...process.env, NODE_OPTIONS: "" }, encoding: "utf8" });
  assert.equal(result.trim(), "42", "Node 子进程未按 .js 路径加载混合模块");
  await checkBrowser();
  await checkBattleProjections();
  console.log("Node 子进程、Vite 开发、热更新、生产预览和真实战场投影类型校验通过。");
} finally {
  rmSync(root, { recursive: true, force: true });
}
