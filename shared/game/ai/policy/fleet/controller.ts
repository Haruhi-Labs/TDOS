import type { Scene, Memory } from "./sensing.js";
import type { Model } from "./model.js";
export type FleetPort = {
  observe(): import("../observation.types.js").FleetObservation;
  submit(order: import("../observation.types.js").AiAction): boolean;
  releasable(level: number): boolean;
};
type Options = {
  format: string; weights?: Model; random?: (() => number) | null; formationRandom?: () => number;
  onFormation?: import("./formation.js").Report | null; onFrame?: ((scene: Scene, split: number) => void) | null;
  onDecision?: (decision: ReturnType<typeof encode> & { label?: number; action: number; logp?: number }) => void;
};

import { chooseFormation } from "./formation.js";
import { perceive, encode, teacher } from "./sensing.js";
import { execute } from "./orders.js";
import { infer } from "./network.js";

export function controller({ format, weights, random, onDecision, formationRandom, onFormation, onFrame }: Options) {
  const memory: Memory = {};
  let hidden: number[] | undefined;
  let mode: number | undefined;
  return (port: FleetPort) => {
    const obs = port.observe();
    const scene = perceive(obs, memory, format);
    if (!scene) return;
    if (obs.tick % 60 === 0 || mode === undefined) {
      const input = encode(scene);
      const label = (!weights || onDecision) ? teacher(scene) : undefined;
      const result: Partial<ReturnType<typeof infer>> = weights ? infer(weights, input, hidden, random) : { action: label };
      hidden = result.hidden;
      mode = result.action!;
      if (!input.mask[mode]) throw Error("所选战术不可用");
      onDecision?.({ ...input, label, action:mode, logp:result.logp });
    }
    const release = weights?.formation
      ? chooseFormation(scene,mode,memory,weights.formation,formationRandom,onFormation,port.releasable) : undefined;
    execute(scene,mode,memory,port,release);
    if (onFrame) onFrame(scene,obs.self.splitLevel===2 ? 2 : port.observe().self.splitLevel);
  };
}
