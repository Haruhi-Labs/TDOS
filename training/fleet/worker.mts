import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";

const { validateFormation } = await import("./formation.mjs");
const { battle } = await import("./arena.mjs");
const { validateModel } = await import("./runtime.mjs");
type Model = ReturnType<typeof validateModel>;
type Formation = ReturnType<typeof validateFormation>;
type Request = import("./arena.mjs").Job & { files?: Record<string, string> };
const cache = new Map<string, Model | Formation>();
function load(file: string, role: string) {
  if (!cache.has(file)) {
    if (cache.size>=6) cache.delete(cache.keys().next().value!);
    const value=JSON.parse(readFileSync(file,"utf8"));
    cache.set(file,role==="formation" ? validateFormation(value) : validateModel(value));
  }
  return cache.get(file);
}
for await (const line of createInterface({input:process.stdin})) {
  const {files,...job}: Request = JSON.parse(line);
  const models = Object.fromEntries(Object.entries(files||{}).map(([role,path])=>[role,load(path,role)])) as Record<string, Model> & { formation?: Formation };
  if (models.formation) models.actor={...models.actor,formation:models.formation};
  console.log(JSON.stringify(battle(job,models)));
}
