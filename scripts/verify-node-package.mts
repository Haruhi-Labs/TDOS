import assert from "node:assert/strict";
import { execFileSync, execSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import WebSocket from "ws";

const [channel, archive = "release.tgz"] = process.argv.slice(2);
assert.ok(["production", "staging"].includes(channel), "请指定要校验的通道 production 或 staging");
const base = channel === "production" ? "/" : "/test-game/";
const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const directory = mkdtempSync(join(tmpdir(), "tdos-package-"));
const children: ReturnType<typeof spawn>[] = [];
const host = "127.0.0.1";

function start(script: string, ready: RegExp) {
  const child = spawn(process.execPath, [script], {
    cwd: directory,
    env: {
      PATH: process.env.PATH, NODE_ENV: "production", HOST: host, WS_HOST: host, PORT: "0",
      STATS_DATA_DIR: join(directory, "statistics"), GAME_BUILD_ID: commit,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  return new Promise((resolvePort, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`${script} 启动超时：${output}`)), 10000);
    child.once("error", reject);
    child.once("exit", () => {
      clearTimeout(timer);
      reject(new Error(`${script} 提前退出：${output}`));
    });
    child.stderr.on("data", chunk => { output += chunk; });
    child.stdout.on("data", chunk => {
      output += chunk;
      const match = output.match(ready);
      if (match) {
        clearTimeout(timer);
        resolvePort(Number(match[1]));
      }
    });
  });
}

async function checkWeb() {
  const port = await start("serve.cjs", /http:\/\/127\.0\.0\.1:(\d+)/);
  const origin = `http://${host}:${port}/`;
  const info = await (await fetch(origin + "build-info.json")).json();
  const release = JSON.parse(readFileSync(join(directory, "shared/release.json"), "utf8"));
  assert.deepEqual(info, { commit, channel, base, gameVersion: release.version });
  const html = await (await fetch(origin + "play")).text();
  const assets = [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)];
  assert.ok(assets.length > 0, "深链没有返回构建入口");
  for (const [, url] of assets) {
    assert.ok(url.startsWith(base + "assets/"), `资源越出基路径：${url}`);
    const response = await fetch(origin + url.slice(base.length), { method: "HEAD" });
    assert.equal(response.status, 200, `静态资源不可读：${url}`);
    assert.match(response.headers.get("content-type")!, /javascript|css/);
  }
  return info;
}

async function checkMatch(info: {commit: string; gameVersion: string}) {
  const port = await start("server/server.js", /ws:\/\/localhost:(\d+)/);
  const conflict = spawnSync(process.execPath, ["server/server.js"], {
    cwd: directory, timeout: 10000, encoding: "utf8",
    env: { PATH: process.env.PATH, WS_HOST: host, PORT: String(port), STATS_DATA_DIR: join(directory, "conflict") },
  });
  assert.ifError(conflict.error);
  assert.notEqual(conflict.status, 0, "端口被占用时必须启动失败");
  assert.match(conflict.stderr, /EADDRINUSE/);
  assert.doesNotMatch(conflict.stdout, /网络对战服务器已启动/, "监听失败不得误报就绪");
  const socket = new WebSocket(`ws://${host}:${port}`);
  try {
    let joined = false;
    await new Promise<void>((done, reject) => {
      const timer = setTimeout(() => reject(new Error("未收到制品服务的对局首帧")), 10000);
      socket.once("error", reject);
      socket.once("close", () => {
        clearTimeout(timer);
        reject(new Error("收到首帧前连接关闭"));
      });
      socket.on("message", raw => {
        try {
          const message = JSON.parse(String(raw));
          if (message.type === "connected") {
            assert.equal(message.gameVersion, info.gameVersion);
            assert.equal(message.buildId, commit);
            assert.ok(message.rulesetVersion);
            socket.send(JSON.stringify({ type: "protocol_hello", protocolVersion: 2, rulesetVersion: message.rulesetVersion }));
            socket.send(JSON.stringify({ type: "create_room", visibility: "private", mode: "ai" }));
          }
          if (message.type === "room_state" && message.room.status === "running") joined = true;
          if (message.type === "snapshot") {
            assert.ok(joined, "服务端未确认建房开局");
            assert.ok(message.state.teams.A.ships.main && message.state.teams.B.ships.main);
            clearTimeout(timer);
            done();
          }
        } catch (error) {
          reject(error);
        }
      });
    });
  } finally {
    socket.terminate();
  }
}

try {
  execFileSync("tar", ["-xzf", resolve(archive), "-C", directory]);
  for (const folder of ["shared", "server"]) {
    for (const name of readdirSync(join(directory, folder), { recursive: true, encoding: 'utf8' })) {
      assert.ok(!name.endsWith(".ts"), `运行目录混入 TS 源码：${name}`);
    }
  }
  for (const file of ["shared/game-core.js", "server/server.js", "shared/release.json", "shared/game/ai/policy/fleet/selected.json"]) {
    assert.deepEqual(readFileSync(join(directory, file)), readFileSync(file), `${file} 不应被重新转译或改写`);
  }
  execSync("npm ci --omit=dev --prefer-offline --no-audit --no-fund", { cwd: directory, stdio: "inherit" });
  for (const dep of ["typescript", "tsx", "vite"]) {
    assert.ok(!existsSync(join(directory, "node_modules", dep)), `制品不得依赖 ${dep}`);
  }
  await checkMatch(await checkWeb());
  console.log(`纯 JS 制品通过：${channel} ${base} 深链、资源、生产依赖、握手、建房和首帧。`);
} finally {
  await Promise.all(children.map(async child => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const closed = once(child, "exit");
    child.kill();
    await closed;
  }));
  rmSync(directory, { recursive: true, force: true });
}
