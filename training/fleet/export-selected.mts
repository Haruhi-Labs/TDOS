// 导出采用的快照，不改变训练存档。不能用精度损失换取体积。
import { readFileSync, writeFileSync } from "node:fs";

const { validateModel } = await import("./runtime.mjs");

const read = (name: string) => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8"));
const { weights, formation, ...meta } = validateModel({
  ...read("actor.json"), formation: read("formation-neutral.json"),
});
function tensor(values: number[] | number[][]) {
  const columns = Array.isArray(values[0]) ? values[0].length : 0;
  const flat = values.flat();
  const data = Buffer.alloc(flat.length * 4);
  flat.forEach((value, i) => {
    if (!Object.is(value, Math.fround(value))) throw new Error("原始权重不能无损转换成单精度");
    data.writeFloatLE(value, i * 4);
  });
  return { columns, bytes: data.toString("base64") };
}
const packed = {
  ...meta,
  weights: Object.fromEntries(Object.entries(weights).map(([key, value]) => [key, tensor(value)])),
  formation: {
    ...formation, w: tensor(formation!.w), b: tensor(formation!.b),
    out: tensor(formation!.out), bias: tensor(formation!.bias),
  },
};
const path = new URL("../../shared/game/ai/policy/fleet/selected.json", import.meta.url);
writeFileSync(path, JSON.stringify(packed) + "\n");
