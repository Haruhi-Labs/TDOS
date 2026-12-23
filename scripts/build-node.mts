import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { isTypeModule, sourceFiles } from "./source-module.mjs";

const root = resolve(import.meta.dirname, "..");

export function buildNode(outDir?: string) {
  const sources = sourceFiles(root, ["shared", "server"]);
  const emitted = mkdtempSync(join(tmpdir(), "tdos-emit-"));
  try {
    execFileSync(process.execPath, [
      join(root, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.emit.json", "--outDir", emitted,
    ], { cwd: root, stdio: "inherit" });
    const output = outDir ? resolve(outDir) : mkdtempSync(join(tmpdir(), "tdos-node-"));
    if (outDir) mkdirSync(output);
    for (const [id, source] of sources) {
      if (isTypeModule(source)) continue;
      const name = relative(root, id);
      cpSync(id === source ? source : join(emitted, name), join(output, name));
    }
    for (const name of ["package.json", "package-lock.json", "shared/release.json", "shared/game/ai/policy/fleet/selected.json"]) {
      cpSync(join(root, name), join(output, name));
    }
    return output;
  } finally {
    rmSync(emitted, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url.replace(/\.mts$/, '.mjs')) {
  const { values } = parseArgs({ options: { outDir: { type: "string" } } });
  console.log(`Node 制品目录：${buildNode(values.outDir)}`);
}
