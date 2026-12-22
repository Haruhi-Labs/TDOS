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
  const header = `
    import { cooldownProgressRatio, setCooldownProgress } from "../src/battle/cooldown-progress.js";
    import { isMatchAction, matchActions, type MatchAction } from "../shared/protocol/match-actions.js";
    import { createRemoteBattleActionTransport } from "../src/battle/action-transport.js";
    import { ROOM_FORMATS, type RoomFormatId, type RoomSeat } from "../shared/protocol/room-formats.js";
    import { evaluateRulesetCompatibility } from "../shared/protocol/ruleset-version.js";
    import { GAME_VERSION_LABELS, PUBLISHED_GAME_VERSIONS, type GameVersion } from "../shared/game-version.js";
    import { statisticsVersionGroup } from "../shared/statistics-version.js";
    import type { BattleState, BattleOutcome, LegacyBattleState } from "../shared/protocol/battle-state.types.js";
    import { createBattleView, teamBySeatStrict, validateBattleStateSchema } from "../src/battle/battle-view.js";
    import { interpolateBattleState } from "../src/battle/state-interpolation.js";
    import { fleetSlotLabel } from "../src/battle/hud.js";
    import { canvasBackingSize } from "../src/battle/canvas-resolution.js";
    import { transformPoint } from "../src/battle/webgl/matrix.js";
    import type { NativeBattleContext } from "../src/battle/webgl/native-context.js";
    import type { BattleFrame } from "../src/battle/render.types.js";
    import { createShipDestructionEffects } from "../src/ship-destruction-effects.js";
    import { setFaction } from "../src/profile.js";
    import { skillDetailRows } from "../src/character-select/skill-presentation.js";
    import { showConfirm } from "../src/confirm-dialog.js";
    import { getChangelogEntries } from "../src/changelog/entries.js";
    import { getGameIdentity } from "../src/identity.js";
    import { requestWinrateStatistics, reportSoloMatchStatistics, type PublicLineup } from "../src/statistics-client.js";
    declare const native: NativeBattleContext;
    declare const frame: BattleFrame;
    declare const row: PublicLineup;
    declare const projection: BattleState;
    declare const legacy: LegacyBattleState;
    declare const external: unknown;
    const missingStyle = { classList: document.createElement("button").classList };
  `.trim();
  const cases = [
    ["const wrong: string = cooldownProgressRatio(1, 2);", 2322],
    ["setCooldownProgress(missingStyle, 1, 2);", 2345],
    ["matchActions.split(3);", 2345],
    ["matchActions.setRoute({ endX: 1 });", 2345],
    ["matchActions.routeControl({ endX: 1, endY: 2 });", 2353],
    ['matchActions.castSubSkill({ shipKey: "main" });', 2322],
    ['matchActions.castSubSkill({ shipKey: "sub1", hp: 100 });', 2353],
    ["if (isMatchAction(external)) { const parsed: MatchAction = external; }", 2322],
    ["const seq: boolean = createRemoteBattleActionTransport().send(matchActions.split(1));", 2322],
    ["createRemoteBattleActionTransport({ canSend: () => true });", 2345],
    ['const wrongFormat: RoomFormatId = "4v4";', 2322],
    ['const wrongSeat: RoomSeat<"duel"> = "P1";', 2322],
    ['const wrongCapacity: 4 = ROOM_FORMATS["3v3"].capacity;', 2322],
    ['const wrongSchema: "legacy-v1" = ROOM_FORMATS.ffa.stateSchema;', 2322],
    ['const wrongReady: false = ROOM_FORMATS["2v2"].requiresReady;', 2322],
    ['ROOM_FORMATS.duel.seatSideMap.A = "side1";', 2540],
    ['const rules = evaluateRulesetCompatibility(external); if (rules.status === "mismatch") { const allowed: true = rules.compatible; }', 2322],
    ['const invalidVersion: GameVersion = "unversioned";', 2322],
    ['PUBLISHED_GAME_VERSIONS.push("v1.0");', 2339],
    ['GAME_VERSION_LABELS.zh = "v1.0";', 2540],
    ["const currentOnly: GameVersion = statisticsVersionGroup(external);", 2322],
    ["projection.outcome;", 2339],
    ["projection.seatOrder;", 2339],
    ["legacy.teams.A.ships.main.hp = 0;", 2540],
    ["legacy.teams.A.radarSweep?.contacts;", 2339],
    ['const badDraw: BattleOutcome = { type: "draw", winnerSideId: "side1", winnerSeats: [] };', 2322],
    ['const badWin: BattleOutcome = { type: "win", winnerSideId: "side1", winnerSeats: [] };', 2322],
    ["if (validateBattleStateSchema(external).ok) { const unchecked: BattleState = external; }", 2322],
    ['teamBySeatStrict(external, "A").ships;', 2571],
    ["createBattleView({ state: projection }).visibleEnemyIds.add(5);", 2339],
    ['createBattleView({ state: projection }).projectileColorBySeat.set("A", "red");', 2339],
    ['interpolateBattleState(legacy, legacy, 0.5).elapsed = 2;', 2540],
    ['legacy.teams.A.koizumiBarrier!.radius = 1;', 2540],
    ['fleetSlotLabel("companion");', 2345],
    ['canvasBackingSize("720px", 2);', 2345],
    ['transformPoint({ a: 1, d: 1 }, 0, 0);', 2345],
    ['native.getImageData(0, 0, 1, 1);', 2339],
    ['frame.stars.push({ x: 0, y: 0 });', 2339],
    ['createShipDestructionEffects().shipStates.set("A:1", { alive: 1 });', 2322],
    ['setFaction("purple");', 2345],
    ['skillDetailRows("haruhi", "main");', 2345],
    ['showConfirm({ danger: "true" });', 2322],
    ['getChangelogEntries("fr");', 2345],
    ['getChangelogEntries()[0].groups.pop();', 2339],
    ['getGameIdentity().user.nickname;', 2531],
    ['requestWinrateStatistics("latest");', 2345],
    ['reportSoloMatchStatistics({ eventId: "only" });', 2345],
    ['row.clientId;', 2339],
  ];
  write("negative.ts", [header, ...cases.map(([code]) => code)].join("\n"));
  write("tsconfig.json", JSON.stringify({ extends: "../tsconfig.web.json", include: ["negative.ts"] }));
  const compiler = join(root, "node_modules/typescript/bin/tsc");
  const result = spawnSync(process.execPath, [compiler, "--pretty", "false"], { cwd: fixture, encoding: "utf8" });
  if (result.error) throw result.error;
  assert.notEqual(result.status, 0, "反例应被编译器拒绝");
  const firstLine = header.split("\n").length + 1;
  const diagnostics = [...result.stdout.matchAll(/^negative\.ts\((\d+),\d+\): error TS(\d+):/gm)];
  assert.equal(diagnostics.length, result.stdout.match(/error TS\d+:/g)?.length, `反例之外出现编译错误：\n${result.stdout}`);
  assert.deepEqual(diagnostics.map(([, line, code]) => [Number(line), Number(code)]),
    cases.map(([, code], index) => [firstLine + index, code]), `反例行号或诊断不符：\n${result.stdout}`);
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
  write("shared/protocol/check-only.types.ts", "export type Seat = string;");
  write("src/battle/check-mixed.ts", 'import "../../shared/protocol/check-only.types.js";');
  check(boundaries, /运行时.*纯类型/);
  write("src/battle/check-mixed.ts", "export const sample: number = 42;");
  write("shared/protocol/check-only.types.ts", "export const seat = 'A';");
  check(boundaries, /纯类型.*包含运行时/);
  rmSync(join(fixture, "shared/protocol/check-only.types.ts"));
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
