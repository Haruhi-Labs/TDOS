import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { build, createServer, preview } from "vite";

const root = mkdtempSync(resolve(import.meta.dirname, "../.ts-runtime-"));
const config = { root, configFile: false, publicDir: false, envDir: false, logLevel: "error" };
const loopback = { host: "127.0.0.1", port: 0 };

function write(name, code) {
  writeFileSync(join(root, name), code);
}

function changeValue(value) {
  write("mixed.ts", `import { offset } from "./leaf.js"; export const total: number = ${value} + offset;`);
}

async function checkBrowser() {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const dev = await createServer({ ...config, server: loopback });
    try {
      await dev.listen();
      await page.goto(dev.resolvedUrls.local[0]);
      await page.getByText("42", { exact: true }).waitFor();
      await page.evaluate(() => { window.beforeUpdate = true; });
      changeValue(41);
      await page.getByText("43", { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => window.beforeUpdate), true, "热更新不应整页刷新");
    } finally {
      await dev.close();
    }
    await build({ ...config, build: { target: "es2020" } });
    const production = await preview({ ...config, preview: loopback });
    try {
      await page.goto(production.resolvedUrls.local[0]);
      await page.getByText("43", { exact: true }).waitFor();
    } finally {
      await production.close();
    }
  } finally {
    await browser.close();
  }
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
  console.log("Node 子进程、Vite 开发、热更新与生产预览的 JS/TS 混合加载通过。");
} finally {
  rmSync(root, { recursive: true, force: true });
}
