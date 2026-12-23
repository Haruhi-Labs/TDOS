import type { Formation, RawFormation } from "./formation.js";

type MatrixKey = "query.weight" | "entity.weight" | "policy.weight" | "gru.weight_ih_l0" | "gru.weight_hh_l0";
type VectorKey = "query.bias" | "entity.bias" | "policy.bias" | "gru.bias_ih_l0" | "gru.bias_hh_l0";
type RawModel = { version: number; rules: string; width: number; weights: Record<string, unknown>; formation?: RawFormation };
export type Model = {
  version: 1; width: 48; rules: string;
  weights: Record<MatrixKey, number[][]> & Record<VectorKey, number[]>;
  formation?: Formation;
};

import { compatibleWeights } from "./compatibility.js";
import { validateFormation } from "./formation.js";

export function validateModel(model: RawModel): Model {
  if (model?.version !== 1 || !compatibleWeights(model.rules) || model.width !== 48)
    throw Error("训练快照与当前规则或网络结构不一致");
  const shapes = {
    "query.weight":[48,32], "query.bias":[48], "entity.weight":[48,32], "entity.bias":[48],
    "gru.weight_ih_l0":[144,96], "gru.weight_hh_l0":[144,48],
    "gru.bias_ih_l0":[144], "gru.bias_hh_l0":[144],
    "policy.weight":[7,96], "policy.bias":[7],
  };
  function check(data: unknown,shape: number[]): boolean {
    if (!shape.length) return Number.isFinite(data);
    return Array.isArray(data) && data.length === shape[0] && data.every(v=>check(v,shape.slice(1)));
  }
  for (const [key,shape] of Object.entries(shapes)) {
    if (!check(model.weights?.[key],shape)) throw Error("策略权重缺失或损坏");
  }
  if (model.formation !== undefined) validateFormation(model.formation);
  return model as Model;
}
