import type { AiMatch } from "./match.types.js";
import { createActionPort } from "./action-port.js";
import { buildMultiFleetObservation } from "./observation.js";

// 训练与实战都只通过游戏动作端口操作；不暴露任何授权实体或敌方出生点。
export function createFleetPort(game: AiMatch, seat: string, rejects: Record<string, number>) {
  const actions = createActionPort(game, seat);
  let cached: import("../policy/observation.types.js").FleetObservation | null;
  return {
    observe() {
      if (!cached || cached.tick !== game.tick) cached = Object.freeze({ ...buildMultiFleetObservation(game,seat), publicEnemySpawns:null });
      return cached;
    },
    // 附着舰的 canControl 恒为假，将本席分离所需的禁控资格单独投影为布尔值。
    releasable(level: number) {
      const ship = game.teamBySeat(seat)!.ships[("sub"+level) as "sub1" | "sub2"];
      return !!ship?.alive && !ship.isControlLocked();
    },
    submit(order: import("../policy/observation.types.js").AiAction) {
      const ok = actions.submit(order);
      cached = null;
      if (!ok) rejects[order.type] = (rejects[order.type] || 0)+1;
      return ok;
    },
  };
}
