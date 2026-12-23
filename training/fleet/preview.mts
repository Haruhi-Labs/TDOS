// 只在独立本地开发服务器中替换单人会话，正式客户端和服务端不导入实验代码。
import { createServer, normalizePath } from "vite";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const { validateModel } = await import("./runtime.mjs");
const { selectedModel } = await import("../../shared/game/ai/policy/fleet/selected.js");

const local = import.meta.dirname;
const root = resolve(local,"../..");
const soloEntry = normalizePath(resolve(root,"src/solo.ts"));
const soloSetup = normalizePath(resolve(root,"src/solo-setup.ts"));
const previewSession = normalizePath(resolve(local,"preview-session.mjs"));
const actor = "virtual:fleet-actor";

export function loadActor(file?: string, formationFile?: string) {
  if (!file && !formationFile) return selectedModel();
  file ??= resolve(local,"actor.json");
  const model = JSON.parse(readFileSync(file,"utf8"));
  if (formationFile) model.formation = JSON.parse(readFileSync(formationFile,"utf8"));
  return validateModel(model);
}

export async function preview(file?: string, formationFile?: string) {
  const model = file || formationFile ? loadActor(file,formationFile) : null;
  const vite = await createServer({
    root, configFile:false, envFile:false, logLevel:"warn", cacheDir:resolve(local,"runs/vite"),
    server:{host:"127.0.0.1",port:Number(process.env.FLEET_PREVIEW_PORT || 5198),hmr:false,watch:null,
      headers:{"Content-Security-Policy":"default-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'"}},
    plugins:[{
      name:"fleet-local", enforce:"pre",
      configureServer(server) {
        server.middlewares.use((req,res,next)=>{
          if (req.url!.startsWith("/api/")) {
            res.setHeader("Content-Type","application/json");
            return res.end(JSON.stringify({authenticated:false,items:[]}));
          }
          next();
        });
      },
      resolveId(id, importer) {
        if (id===actor) return "\0"+actor;
        if (importer===soloEntry) {
          if (id==="./solo/session.js") return previewSession;
          if (id==="./statistics-client.js") return "\0local-statistics";
        }
      },
      load(id) {
        if (id==="\0"+actor) return "export default "+JSON.stringify(model);
        if (id==="\0local-statistics") return "export async function reportSoloMatchStatistics() {}";
      },
      transform(source,id) {
        if (model && id===soloSetup) {
          return source.replace("强化学习版AI",model.formation ? "自选分舰模型" : "固定分离对照");
        }
      },
    }],
  });
  await vite.listen();
  return vite;
}

if (process.argv[1]===import.meta.filename.replace(/\.mts$/, ".mjs")) {
  const vite = await preview(process.argv[2],process.argv[3]);
  console.log("本地试玩地址",vite.resolvedUrls!.local[0]+"play","请选择标准对战和极限");
}
