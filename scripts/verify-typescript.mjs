import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const fixture = mkdtempSync(join(root, ".ts-check-"));

function write(path, source) {
  writeFileSync(join(fixture, path), source);
}

function check(script, expectedError) {
  const result = spawnSync(process.execPath, [join("scripts", script)], { cwd: fixture, encoding: "utf8" });
  if (result.error) throw result.error;
  const output = result.stdout + result.stderr;
  assert.equal(result.status, expectedError ? 1 : 0, `${script} 返回值异常：${output}`);
  if (expectedError) assert.match(output, expectedError);
}

function checkTypeErrors() {
  write("negative.ts", `
    import { cooldownProgressRatio, setCooldownProgress } from "../src/battle/cooldown-progress.js";
    const wrong: string = cooldownProgressRatio(1, 2);
    const missingStyle = { classList: document.createElement("button").classList };
    setCooldownProgress(missingStyle, 1, 2);
  `);
  write("tsconfig.json", JSON.stringify({ extends: "../tsconfig.web.json", include: ["negative.ts"] }));
  const compiler = join(root, "node_modules/typescript/bin/tsc");
  const result = spawnSync(process.execPath, [compiler, "--pretty", "false"], { cwd: fixture, encoding: "utf8" });
  assert.notEqual(result.status, 0, "不能把冷却比例当作字符串使用");
  assert.match(result.stdout, /negative\.ts.*TS2322/, "必须因类型不兼容而失败");
  assert.match(result.stdout, /negative\.ts.*TS2345[\s\S]*'style'/, "缺少 style 的按钮必须被拒绝");
  assert.equal(existsSync(join(fixture, "negative.js")), false, "检查不能生成 JS");
}

function checkGuards() {
  for (const source of ["src", "shared", "server", "styles.css"]) {
    cpSync(join(root, source), join(fixture, source), { recursive: true });
  }
  mkdirSync(join(fixture, "scripts"));
  const boundaries = "check-module-boundaries.mjs";
  const drift = "check-battle-drift.mjs";
  const index = "generate-architecture-index.mjs";
  for (const name of [boundaries, drift, index, "source-module.mjs"]) {
    copyFileSync(join(import.meta.dirname, name), join(fixture, "scripts", name));
  }
  write("src/battle/check-entry.js", 'export { sample } from "./check-mixed.js";');
  write("src/battle/check-leaf.js", "export const value = 42;");
  write("src/battle/check-mixed.ts", `
    import { value } from "./check-leaf.js";
    import type { sample as publicSample } from "./check-entry.js";
    export const sample: number = value;
  `);
  check(boundaries);
  mkdirSync(join(fixture, "docs"));
  check(index);
  const table = readFileSync(join(fixture, "docs/architecture-module-index.md"), "utf8");
  const row = table.split("\n").find(line => line.includes("[check-mixed.ts]"));
  assert.match(row ?? "", /\(\.\.\/src\/battle\/check-mixed\.ts\) \| \d+ \| 1 \| 1 \|/, "索引应识别真实 TS 路径，并排除纯类型引用");
  write("src/battle/check-mixed.ts", 'export const load = () => import("./missing-file.js");');
  check(boundaries, /引用了不存在的模块 .*missing-file\.js/);
  write("src/battle/check-mixed.ts", 'export { sample } from "./check-entry.js";');
  check(boundaries, /循环依赖.*check-mixed/);
  write("src/battle/check-mixed.ts", "export const sample: number = 42;");
  write("shared/protocol/check-import.ts", 'import { type Ship } from "../game/model/ship.js";');
  check(boundaries, /共享协议定义不得依赖/);
  write("shared/protocol/check-import.ts", "export type Seat = string;");
  write("src/battle/check-mixed.js", "export const sample = 42;");
  check(boundaries, /同名.*check-mixed/);

  rmSync(join(fixture, "src/battle/check-mixed.js"));
  if (existsSync(join(fixture, "src/battle/hud.js"))) {
    renameSync(join(fixture, "src/battle/hud.js"), join(fixture, "src/battle/hud.ts"));
  }
  write("src/battle/hud.ts", 'import type { setCooldownProgress } from "./cooldown-progress.js";');
  check(boundaries, /必须通过 \.\/cooldown-progress\.js/);
  if (existsSync(join(fixture, "src/solo.js"))) {
    renameSync(join(fixture, "src/solo.js"), join(fixture, "src/solo.ts"));
  }
  check(drift);
  write("src/solo.ts", "function drawExtra<Value>(value: Value) { return value; }");
  check(drift, /drawExtra/);
  write("src/solo.ts", "function repeated<Value>(value: Value) { return value; }");
  write("src/battle/check-mixed.ts", "export function repeated(value: number) { return value; }");
  check(drift, /同名.*repeated/);
}

try {
  checkTypeErrors();
  checkGuards();
  console.log("类型错误、JS/TS 混合模块、索引、依赖边界与战场绘制守卫验证通过。");
} finally {
  rmSync(fixture, { recursive: true, force: true });
}
