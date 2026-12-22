export const MATCH_ACTION_TYPES = Object.freeze({
  SET_ROUTE: "set_route",
  ROUTE_CONTROL: "route_control",
  ROUTE_END: "route_end",
  SET_THROTTLE: "set_throttle",
  CLEAR_ROUTE: "clear_route",
  SPLIT: "split",
  LAUNCH_SCOUT: "launch_scout",
  CONFIGURE_AUTO_SCOUT: "configure_auto_scout",
  CAST_FLAGSHIP_SKILL: "cast_flagship_skill",
  CAST_SUB_SKILL: "cast_sub_skill",
});

export type MatchActionType = (typeof MATCH_ACTION_TYPES)[keyof typeof MATCH_ACTION_TYPES];
export type ShipKey = "main" | "sub1" | "sub2";
type ShipTarget = { shipKey?: ShipKey };
type RouteEnd = ShipTarget & { endX: number; endY: number };
type RouteControl = ShipTarget & { controlX: number; controlY: number };
type Route = RouteEnd & Partial<RouteControl> & { throttle?: number; anchorToMain?: boolean };
type SubSkillTarget = {
  shipKey?: Exclude<ShipKey, "main">;
  zoneId?: number;
  targetX?: number;
  targetY?: number;
};

const MATCH_ACTION_TYPE_SET = new Set<string>(Object.values(MATCH_ACTION_TYPES));

function action<Type extends MatchActionType, Payload extends object>(
  type: Type, payload: Payload | undefined,
): { type: Type } & Payload;
function action(type: MatchActionType, payload: object = {}) {
  return { type, ...payload };
}

export const matchActions = Object.freeze({
  setRoute: (payload: Route) => action(MATCH_ACTION_TYPES.SET_ROUTE, payload),
  routeControl: (payload: RouteControl) => action(MATCH_ACTION_TYPES.ROUTE_CONTROL, payload),
  routeEnd: (payload: RouteEnd) => action(MATCH_ACTION_TYPES.ROUTE_END, payload),
  setThrottle: (payload: ShipTarget & { throttle: number }) => action(MATCH_ACTION_TYPES.SET_THROTTLE, payload),
  clearRoute: (payload?: ShipTarget) => action(MATCH_ACTION_TYPES.CLEAR_ROUTE, payload),
  split: (level: 1 | 2) => action(MATCH_ACTION_TYPES.SPLIT, { level }),
  launchScout: (payload: ShipTarget & { zoneId: number }) => action(MATCH_ACTION_TYPES.LAUNCH_SCOUT, payload),
  configureAutoScout: (payload: { enabled: boolean; zoneId: number }) => action(MATCH_ACTION_TYPES.CONFIGURE_AUTO_SCOUT, payload),
  castFlagshipSkill: (zoneId?: number) => action(MATCH_ACTION_TYPES.CAST_FLAGSHIP_SKILL, { zoneId }),
  castSubSkill: (payload?: SubSkillTarget) => action(MATCH_ACTION_TYPES.CAST_SUB_SKILL, payload),
});

export type MatchAction = ReturnType<(typeof matchActions)[keyof typeof matchActions]>;
export type InputEnvelope = Readonly<{
  type: "input";
  seq: number;
  action: MatchAction;
  clientTime: number;
}>;
export type MatchActionValidation =
  | { ok: true; type: MatchActionType; reason: "" }
  | { ok: false; type: string; reason: string };

export function validateMatchAction(input: unknown): MatchActionValidation {
  if (!input || typeof input !== "object") {
    return { ok: false, type: "", reason: "动作必须是对象" };
  }
  const actionValue = input as Record<string, unknown>;
  const type = String(actionValue.type || "");
  if (!MATCH_ACTION_TYPE_SET.has(type)) {
    return { ok: false, type, reason: "未知动作类型" };
  }

  if (type === MATCH_ACTION_TYPES.CAST_SUB_SKILL) {
    const allowed = new Set(["type", "shipKey", "zoneId", "targetX", "targetY"]);
    if (Object.keys(actionValue).some((key) => !allowed.has(key))
      || (actionValue.shipKey !== undefined && !(["sub1", "sub2"] as readonly unknown[]).includes(actionValue.shipKey))) {
      return { ok: false, type, reason: "分舰动作只能指定副舰槽位及目标，不能提交权威状态" };
    }
  }

  if (type === MATCH_ACTION_TYPES.SET_ROUTE) {
    const endX = Number(actionValue.endX);
    const endY = Number(actionValue.endY);
    if (!Number.isFinite(endX) || !Number.isFinite(endY)) {
      return { ok: false, type, reason: "航线终点无效" };
    }
  } else if (type === MATCH_ACTION_TYPES.ROUTE_CONTROL) {
    if (!Number.isFinite(Number(actionValue.controlX)) || !Number.isFinite(Number(actionValue.controlY))) {
      return { ok: false, type, reason: "航线控制点无效" };
    }
  } else if (type === MATCH_ACTION_TYPES.ROUTE_END) {
    if (!Number.isFinite(Number(actionValue.endX)) || !Number.isFinite(Number(actionValue.endY))) {
      return { ok: false, type, reason: "航线终点无效" };
    }
  } else if (type === MATCH_ACTION_TYPES.SET_THROTTLE) {
    if (!Number.isFinite(Number(actionValue.throttle))) {
      return { ok: false, type, reason: "推进档位无效" };
    }
  } else if (type === MATCH_ACTION_TYPES.SPLIT) {
    const level = Number(actionValue.level);
    if (level !== 1 && level !== 2) {
      return { ok: false, type, reason: "分离等级无效" };
    }
  }
  return { ok: true, type: type as MatchActionType, reason: "" };
}

export function isMatchAction(actionValue: unknown): boolean {
  return validateMatchAction(actionValue).ok;
}
