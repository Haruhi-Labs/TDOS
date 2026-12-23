import packed from "./selected.json" with { type: "json" };
import { freezePlainData } from "../../../../data/plain-data.js";
import { validateModel } from "./model.js";

// 权重以小端单精度存储，首次选用时展开。形状和有限值仍由模型校验器检查。
function tensor({ columns, bytes }: { columns: number; bytes: string }) {
  const raw = atob(bytes);
  const view = new DataView(Uint8Array.from(raw, ch => ch.charCodeAt(0)).buffer);
  if (view.byteLength % 4) throw new Error("强化学习权重字节数无效");
  const values = Array.from({ length: view.byteLength / 4 }, (_, i) => view.getFloat32(i * 4, true));
  if (columns === 0) return values;
  if (!Number.isInteger(columns) || columns < 1 || values.length % columns)
    throw new Error("强化学习权重列数无效");
  return Array.from({ length: values.length / columns }, (_, i) => values.slice(i * columns, (i + 1) * columns));
}

let selected: import("./model.js").Model | undefined;
export function selectedModel() {
  if (!selected) {
    const { weights, formation, ...meta } = packed;
    const model = {
      ...meta,
      weights: Object.fromEntries(Object.entries(weights).map(([key, value]) => [key, tensor(value)])),
      formation: {
        ...formation, w: tensor(formation.w), b: tensor(formation.b),
        out: tensor(formation.out), bias: tensor(formation.bias),
      },
    };
    selected = freezePlainData(validateModel(model)) as import("./model.js").Model;
  }
  return selected;
}
