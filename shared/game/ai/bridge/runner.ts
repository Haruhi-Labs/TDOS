import type { AiMatch } from "./match.types.js";
// 每个 AI 席位的运行器：创建动作端口与策略，并在每个逻辑帧驱动策略一次。
// 仅允许在已注册席位与合法对局拓扑（A/B 双席、2v2/3v3 对称组队、3～6 席混战）上启动内置 AI。
import { assertSupportedAiSeatsForTopology } from "../../model/model-support.js";
import { BotController } from "../bot-controller.js";
import { createActionPort } from "./action-port.js";
import { isLegacyTwoFleetMatch } from "./observation.js";

export function createAiRunner(match: AiMatch, seat: string, { params }: { params?: import("../policy/observation.types.js").AiParamSpec } = {}) {
  // 仅内置运行器的同步决策允许导航动作局部重采样；外部调试及严格校验完整重采样。
  let updating = false;
  const port = createActionPort(match, seat, { reuseNavigation: () => updating });
  if (typeof match?.allTeams === "function") {
    const teams = match.allTeams();
    if (!Array.isArray(teams) || teams.length === 0) {
      throw new Error(`不支持在无效舰队集合下启用 AI（席位：${seat}）`);
    }
    const seatOrder = Array.isArray(match.seatOrder)
      ? match.seatOrder
      : teams.map((team) => team?.seat);
    assertSupportedAiSeatsForTopology({
      seatOrder,
      fleets: teams.map((team) => ({ seat: team?.seat, sideId: team?.sideId })),
    }, [seat]);
    if (typeof match.enemyTeamsOf === "function" && match.enemyTeamsOf(seat).length === 0) {
      throw new Error(`不支持在无敌对阵营拓扑下启用 AI（席位：${seat}）`);
    }
  } else if (!isLegacyTwoFleetMatch(match)) {
    throw new Error(`不支持在未知或非法拓扑下启用 AI（席位：${seat}）`);
  }
  const rngMap = match?.aiRng;
  const rng = rngMap && Object.hasOwn(rngMap, seat) ? rngMap[seat] : null;
  if (!rng || typeof rng.range !== "function") {
    throw new Error(`席位 ${seat} 缺少独立的 AI 随机流`);
  }
  if (params !== undefined && (!params || typeof params !== "object" || Array.isArray(params))) {
    throw new TypeError(`席位 ${seat} 的 AI 参数必须是普通对象`);
  }
  const policy = new BotController(port, { rng, params });
  return {
    seat,
    port,
    policy,
    update(dt: number, elapsed: number) {
      updating = true;
      try {
        policy.update(dt, elapsed);
      } finally {
        updating = false;
      }
    },
  };
}
