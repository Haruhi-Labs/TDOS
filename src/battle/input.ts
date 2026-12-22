// 共享战场命中检测:世界坐标 → 战区/航线把手。纯函数,状态显式传入。
import type { BattleShip, BattleState } from "../../shared/protocol/battle-state.types.js";
import { distance } from "../../shared/game/foundation/math.js";
import { ROUTE_HANDLE_RADIUS } from "./render.js";

type Zone = BattleState["zones"][number];
type RouteHandles = Pick<NonNullable<BattleShip["route"]>, "p1" | "p2">;
export type RouteHandle = "control" | "end";

export function zoneFromPoint(state: Pick<BattleState, "zones"> | null | undefined, x: number, y: number): Zone | null {
  const zones = state && state.zones ? state.zones : [];
  return zones.find((zone) => x >= zone.x && x < zone.x + zone.width && y >= zone.y && y < zone.y + zone.height) || null;
}

export function routeHandleAtPoint(route: RouteHandles | null | undefined, x: number, y: number): RouteHandle | null {
  if (!route) {
    return null;
  }
  // 抓取半径明显大于绘制半径(11),让控制点/端点更好点中、减少"盲区"
  const grab = ROUTE_HANDLE_RADIUS + 15;
  if (distance(x, y, route.p1.x, route.p1.y) <= grab) {
    return "control";
  }
  if (distance(x, y, route.p2.x, route.p2.y) <= grab) {
    return "end";
  }
  return null;
}
