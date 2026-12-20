// 与 PyTorch 训练图一致的单查询交叉注意力及门控循环单元，无平台依赖。
import { compatibleWeights } from "./compatibility.js";

const dot = (row,x) => {
  let sum = 0;
  for (let i=0;i<row.length;i++) sum += row[i]*x[i];
  return sum;
};
const sigmoid = x => 1/(1+Math.exp(-x));

export function infer(model, {context, entities, mask}, previous, random) {
  if (model.version !== 1 || !compatibleWeights(model.rules) || !entities.length || !mask.some(Boolean))
    throw Error("战术模型与规则或输入不兼容");
  const w = model.weights;
  const layer = (key,x) => w[key+".weight"].map((row,i) => w[key+".bias"][i]+dot(row,x));
  const query = layer("query",context).map(Math.tanh);
  const tokens = entities.map(p => layer("entity",p).map(Math.tanh));
  const scores = tokens.map(x => Math.exp(dot(query,x)/Math.sqrt(query.length)));
  const z = scores.reduce((a,b)=>a+b);
  const pool = query.map((_,j) => tokens.reduce((sum,x,i)=>sum+scores[i]*x[j],0)/z);
  const inputs = query.concat(pool);
  const n = model.width;
  const old = previous || Array(n).fill(0);
  const gates = (suffix,x) => w["gru.weight_"+suffix+"_l0"].map((row,i) => dot(row,x)+w["gru.bias_"+suffix+"_l0"][i]);
  const a = gates("ih",inputs), b = gates("hh",old);
  const hidden = old.map((h,i) => {
    const reset = sigmoid(a[i]+b[i]), keep = sigmoid(a[n+i]+b[n+i]);
    return keep*h+(1-keep)*Math.tanh(a[2*n+i]+reset*b[2*n+i]);
  });
  const logits = layer("policy",hidden.concat(query)).map((v,i)=>mask[i] ? v : -Infinity);
  const best = Math.max(...logits);
  if (!Number.isFinite(best)) throw Error("模型输出异常");
  const probs = logits.map(x=>Math.exp(x-best));
  const total = probs.reduce((x,y)=>x+y);
  let action = logits.indexOf(best);
  if (random) {
    let coin = random()*total;
    for (let i=0;i<probs.length;i++) {
      coin -= probs[i];
      if (coin<0) { action=i; break; }
    }
  }
  return { action, logp:Math.log(probs[action]/total), hidden };
}
