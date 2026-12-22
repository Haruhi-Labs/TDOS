import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";
import "tsx/esm";

const { validateFormation } = await import("./formation.mjs");
const { battle } = await import("./arena.mjs");
const { validateModel } = await import("./runtime.mjs");
const cache = new Map();
function load(file, role) {
  if (!cache.has(file)) {
    if (cache.size>=6) cache.delete(cache.keys().next().value);
    const value=JSON.parse(readFileSync(file,"utf8"));
    cache.set(file,role==="formation" ? validateFormation(value) : validateModel(value));
  }
  return cache.get(file);
}
for await (const line of createInterface({input:process.stdin})) {
  const {files,...job} = JSON.parse(line);
  const models = Object.fromEntries(Object.entries(files||{}).map(([role,path])=>[role,load(path,role)]));
  if (models.formation) models.actor={...models.actor,formation:models.formation};
  console.log(JSON.stringify(battle(job,models)));
}
