import type { BotController } from "../../shared/game/ai/bot-controller.js";
import type { Ship } from "../../shared/game/model/ship.js";

type FromFixture<Value> = Value extends { id: number; x: number; y: number } ? Value | Ship | import('../../shared/game/model/scout.js').Scout : Value;
type FixturePolicy = {
  [Key in keyof BotController]: BotController[Key] extends (...args: infer Args) => infer Result
    ? (...args: { [Index in keyof Args]: FromFixture<Args[Index]> }) => Result : BotController[Key];
};
import { observeOwnShip, observeEnemyEntity } from "../../shared/game/ai/bridge/observation.js";

// 旧场景用实体布置战场；在测试边界显式投影，生产 AI 不再承担夹具转换职责。
export function aiFixture(sim: import("../../shared/game/runtime/battle-runtime.js").BattleRuntime, seat = "B"): FixturePolicy {
  const policy = sim.botBySeat(seat) as BotController;
  return new Proxy(policy, {
    get(target, key) {
      const value = target[key as keyof typeof target];
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => (value as (...values: unknown[]) => unknown).apply(target, (args as Ship[]).map((arg) => {
        if (!arg?.team || arg.team.match !== sim) return arg;
        return arg.team.seat === seat ? observeOwnShip(arg) : observeEnemyEntity(arg, sim.elapsed);
      }));
    },
  }) as FixturePolicy;
}
