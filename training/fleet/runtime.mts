import { MatchSimulation } from "../../shared/game/runtime/match-simulation.js";
import { createFleetPort as adapter } from "../../shared/game/ai/bridge/fleet-port.js";
import { validateModel } from "../../shared/game/ai/policy/fleet/model.js";
import { controller } from "./controller.mjs";

export { adapter, validateModel };

// 本地实验入口。模型和内置 AI 分别注册，不替换规则或网络协议，未选席位仍由外部操控。
export function createExperiment(options: import("../../shared/game/runtime/match-simulation.js").MatchOptions, seats: readonly string[], model: Parameters<typeof validateModel>[0]) {
  if (!Array.isArray(seats) || seats.length===0 || new Set(seats).size!==seats.length)
    throw Error("实验席位不能为空或重复");
  const weights = validateModel(model);
  const rejects = {};
  class LocalMatch extends MatchSimulation {
    #controllers;
    constructor() {
      super({...options, mode:"pvp", aiSeats:options.aiSeats ?? []});
      if (this.tutorialMode || seats.some(s=>!this.seatOrder.includes(s) || this.aiSeats.includes(s)))
        throw Error("实验席位未注册、被占用或处于教程中");
      const format = this.formatId==="ffa" ? "ffa"+this.seatOrder.length : this.formatId;
      this.#controllers = this.seatOrder.filter(s=>seats.includes(s)).map(seat=>{
        const port = adapter(this,seat,rejects);
        const decide = controller({format,weights,formationRandom:this.rng.fork("formation:"+seat).next});
        return () => { if (this.aiEnabled[seat]) decide(port); };
      });
    }
    update(dt?: number) {
      if (this.phase==="running" && this.tick%10===0) {
        for (const run of this.#controllers) run();
      }
      super.update(dt);
    }
    get rejectedOrders() { return {...rejects}; }
  }
  return new LocalMatch();
}
