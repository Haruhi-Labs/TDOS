import type { AiMatch } from "./match.types.js";
import type { Ship } from "../../model/ship.js";
import type { Team } from "../../model/team.js";
import type { AiAction, Observation, ShipKey } from "../policy/observation.types.js";

type SubmittedAction = AiAction & { seat?: string; sideId?: string; shipKey?: ShipKey };
// AI 与对局之间的端口：读取只有观测，写入只有动作。
// 实时 Team 仅保留在桥接闭包；决策代码无法取得实体或切换到绕过校验的执行路径。
import { applyMatchAction } from "../../runtime/action-dispatcher.js";
import { AI_ACTION_TYPES } from "../actions.js";
import { freezePlainData } from "../../../data/plain-data.js";
import {
  buildObservation,
  observeEnemySpawn,
  observeEnemySpawns,
  refreshNavigationObservation,
} from "./observation.js";

const OWN_SHIP_KEYS = new Set(["main", "sub1", "sub2"]);

function isPlainObject(value: unknown) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function pureData<Value>(value: Value): Value {
  return JSON.parse(JSON.stringify(value));
}

function scoutOptions(action: Extract<AiAction, { type: "ai_launch_scout" | "ai_retask_scout" }>) {
  return {
    seekPoint: action.seekPoint,
    patrolCenter: action.patrolCenter,
    patrolRadius: action.patrolRadius ?? undefined,
    mission: action.mission ?? undefined,
  };
}

function applyScoutAction(team: Team, action: SubmittedAction) {
  if (action.type === AI_ACTION_TYPES.AI_LAUNCH_SCOUT) {
    return team.launchScout(action.zoneId, { fromShipKey: action.shipKey, ...scoutOptions(action) });
  }
  if (action.type === AI_ACTION_TYPES.AI_RETASK_SCOUT) {
    const scout = team.scouts.find((item) => item.id === action.scoutId && item.alive);
    return Boolean(scout) && team.assignScoutMission(scout!, { zoneId: action.zoneId, ...scoutOptions(action) });
  }
  return null;
}

function applyDispatch(team: Team, action: SubmittedAction) {
  const scoutResult = applyScoutAction(team, action);
  return scoutResult !== null ? scoutResult : applyMatchAction(team, action as import("../../../protocol/match-actions.js").MatchAction);
}

// 保留拒绝原因计数供诊断；所有动作只有同一条执行链。
const PERMISSION_CHECKED_TYPES = new Set<string>([
  AI_ACTION_TYPES.SET_ROUTE,
  AI_ACTION_TYPES.ROUTE_END,
  AI_ACTION_TYPES.SET_THROTTLE,
]);

export function createActionPort(match: AiMatch, seat: string, { reuseNavigation = (): boolean => false } = {}) {
  if (typeof seat !== "string" || seat.length === 0) {
    throw new Error(`无法为未知席位创建 AI 动作端口：${String(seat)}`);
  }
  const team = typeof match?.teamBySeat === "function" ? match.teamBySeat(seat) : null;
  if (!team || team.seat !== seat) {
    throw new Error(`无法为未知席位创建 AI 动作端口：${seat}`);
  }
  let observation: Observation | null = null;
  let navigationBase: Observation | null = null;
  let navigationShip: Ship | null = null;
  const permissionRejections = { count: 0, controlLocked: 0, firstTick: null as number | null };
  const port = {
    seat,
    // 校验用：观测先经 JSON 往返再交给决策，证明决策没有依赖实时对象引用或非纯数据值。
    strict: false,
    // 标准执行链拒绝、而旧路径会生效的动作计数，用于归因两种模式的行为差异。
    get permissionRejections() { return Object.freeze({ ...permissionRejections }); },

    invalidate() {
      observation = null;
      navigationBase = null;
      navigationShip = null;
    },

    // 自上次构建后没有外部刷新或动作提交时复用同一份观测。
    observe(): Observation {
      if (!observation) {
        if (reuseNavigation() && !port.strict && navigationBase && navigationBase.tick === match.tick) {
          observation = refreshNavigationObservation(navigationBase, navigationShip!) as Observation;
        } else {
          const built = buildObservation(match, seat);
          observation = freezePlainData(port.strict ? pureData(built) : built);
        }
        navigationBase = null;
        navigationShip = null;
      }
      return observation!;
    },

    enemySpawn() {
      return freezePlainData(observeEnemySpawn(match, seat));
    },

    enemySpawns() {
      const spawns = observeEnemySpawns(match, seat);
      return spawns === null ? null : freezePlainData(spawns);
    },

    // 立即执行并返回是否被接受。被拒绝的动作也可能触发规则层的状态整理，因此一律让观测失效。
    submit(action: SubmittedAction) {
      let accepted = false;
      try {
        if (!isPlainObject(action)) {
          return false;
        }
        // 动作中的 seat / sideId / team 不具跨席授权效力；与本席冲突的身份字段一律拒绝。
        if (Object.hasOwn(action, "team")) {
          return false;
        }
        if (Object.hasOwn(action, "seat") && action.seat !== seat) {
          return false;
        }
        if (Object.hasOwn(action, "sideId") && action.sideId !== team.sideId) {
          return false;
        }
        // 合法槽位只能映射本席 main / sub1 / sub2，不允许跨席寻址或原型键穿透。
        if (action.shipKey !== undefined && (typeof action.shipKey !== "string" || !OWN_SHIP_KEYS.has(action.shipKey))) {
          return false;
        }
        accepted = Boolean(applyDispatch(team, action));
        if (!accepted && PERMISSION_CHECKED_TYPES.has(action.type)) {
          const shipKey = typeof action.shipKey === "string" && OWN_SHIP_KEYS.has(action.shipKey)
            ? action.shipKey
            : "main";
          const ship = team.ships[shipKey];
          permissionRejections.count += 1;
          if (ship?.alive && !ship.canControl()) permissionRejections.controlLocked += 1;
          permissionRejections.firstTick ??= match.tick;
        }
        return accepted;
      } finally {
        // 只对成功的纯导航动作复用未受影响的分支；所有技能、分舰、侦察及拒绝动作仍完整重采样。
        if (reuseNavigation() && !port.strict && accepted && observation && PERMISSION_CHECKED_TYPES.has(action.type)) {
          navigationBase = observation;
          navigationShip = team.ships[action.shipKey || "main"];
        } else {
          navigationBase = null;
          navigationShip = null;
        }
        observation = null;
      }
    },
  };
  return port;
}
