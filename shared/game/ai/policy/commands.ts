import type { ShipKey, ScoutOrders, SkillTarget, SubKey } from "./observation.types.js";
import type { Inputs } from "./policy-program.js";
// 把决策结果表达为动作并经端口提交；返回值是动作是否被接受。
// 每个算法显式声明事实和查询输入；执行算法按需重读动作后的事实。
import { aiActions } from "../actions.js";

export const commandsMethods = {
  // 以下方法把决策结果表达为动作并提交；返回值是动作是否被接受。
  writeSplit({ port: capPort }: Inputs<"writeSplit">, level: 1 | 2) {
    return capPort.submit(aiActions.split(level));
  },

  writeThrottle({ port: capPort }: Inputs<"writeThrottle">, shipKey: ShipKey, throttle: number) {
    return capPort.submit(aiActions.setThrottle({ shipKey, throttle }));
  },

  writeRoute({ port: capPort }: Inputs<"writeRoute">, shipKey: ShipKey, endX: number, endY: number, throttle: number) {
    return capPort.submit(aiActions.setRoute({ shipKey, endX, endY, throttle }));
  },

  writeRouteEndpoint({ port: capPort }: Inputs<"writeRouteEndpoint">, shipKey: ShipKey, endX: number, endY: number) {
    return capPort.submit(aiActions.routeEnd({ shipKey, endX, endY }));
  },

  writeLaunchScout({ port: capPort }: Inputs<"writeLaunchScout">, zoneId: number, { fromShipKey, ...orders }: Omit<ScoutOrders, "zoneId"> & { fromShipKey: ShipKey }) {
    return capPort.submit(aiActions.launchScout({ zoneId, shipKey: fromShipKey, ...orders }));
  },

  writeScoutMission({ port: capPort }: Inputs<"writeScoutMission">, scoutId: number, orders: ScoutOrders) {
    return capPort.submit(aiActions.retaskScout({ scoutId, ...orders }));
  },

  writeFlagshipSkill({ port: capPort }: Inputs<"writeFlagshipSkill">) {
    return capPort.submit(aiActions.castFlagshipSkill());
  },

  writeSubSkill({ port: capPort }: Inputs<"writeSubSkill">, shipKey: SubKey, target: SkillTarget = {}) {
    return capPort.submit(aiActions.castSubSkill({ shipKey, ...target }));
  },
};
