import { delayedObservation } from "./pace.js";
import { chooseFormation } from "./formation.js";
import { perceive, encode, teacher } from "./sensing.js";
import { execute } from "./orders.js";
import { infer } from "./network.js";

export function controller({
  format, weights, random, onDecision, formationRandom, onFormation, onFrame, maneuver, pace, tacticRandom,
}) {
  const memory = {};
  const observe = pace && delayedObservation(pace);
  let hidden;
  let mode;
  return port => {
    const obs = observe ? observe(port.observe()) : port.observe();
    const scene = perceive(obs, memory, format);
    if (!scene) return;
    if (obs.tick % (pace?.tactic ?? 60) === 0 || mode === undefined) {
      const input = encode(scene);
      const label = (!weights || onDecision) ? teacher(scene) : undefined;
      // 复用训练时的策略分布采样；不指定某个战术，也不覆盖模型输出。
      const sample = pace && tacticRandom() < pace.sample ? tacticRandom : random;
      const result = weights ? infer(weights, input, hidden, sample) : { action: label };
      hidden = result.hidden;
      mode = result.action;
      if (!input.mask[mode]) throw Error("所选战术不可用");
      onDecision?.({ ...input, label, action:mode, logp:result.logp });
    }
    const release = weights?.formation
      ? chooseFormation(scene,mode,memory,weights.formation,formationRandom,onFormation,port.releasable,pace?.formationTemperature) : undefined;
    // 分舰仍按原网络判断。决斗机动只影响当前执行，不覆盖下次分舰的输入。
    execute(scene,maneuver ? maneuver(scene,mode) : mode,memory,port,release,pace);
    if (onFrame) onFrame(scene,obs.self.splitLevel===2 ? 2 : port.observe().self.splitLevel);
  };
}
