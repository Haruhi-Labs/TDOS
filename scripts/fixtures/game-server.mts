import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
export const testClientRoot = resolve(process.env.TDOS_TEST_CLIENT_ROOT || root);
const serverRoot = resolve(process.env.TDOS_TEST_SERVER_ROOT || root);

export function testClientModule(stem: string) {
  return existsSync(join(testClientRoot, stem + ".ts")) ? `/${stem}.ts` : `/${stem}.js`;
}

export function spawnTestServer(options: import('node:child_process').SpawnOptions) {
  const mixed = ["server", "shared"].some(folder =>
    readdirSync(join(serverRoot, folder), { recursive: true, encoding: "utf8" }).some(file => file.endsWith(".ts")));
  const args = mixed && !existsSync(join(serverRoot, "server/server-main.ts")) ? ["--import", "tsx", "server/server.js"] : ["server/server.js"];
  return spawn(process.execPath, args, {
    ...options,
    cwd: serverRoot,
    env: { ...options.env, WS_HOST: "127.0.0.1", NODE_OPTIONS: "" },
  });
}
