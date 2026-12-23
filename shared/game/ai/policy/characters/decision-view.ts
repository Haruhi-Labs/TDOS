import type { AiParams, SkillTarget, Ship, Observation, Estimate, Context } from "../observation.types.js";
export type Facts = Readonly<{ obs: Observation; mode: string; energyHigh: boolean; skillAimLead: boolean; aimPadding: number; searchZoneId: number }>;
type Skills = AiParams["skills"];
type Base = { estimate: Estimate; context: Context | null; dist: number };
type Flagship = Base & { K: Skills["flagship"]; main: Ship };
type Sub = Base & { K: Skills["sub"]; ship: Ship; assignedToBreach: boolean; breachDistance: number; blockedByBarrier: boolean };
type Skill<View> = {
  purgeableBuff?: boolean;
  timerFollowsCooldown?: boolean;
  shouldCast?(facts: Facts, view: View): boolean;
};
export type Profile = {
  id: string | null;
  splitBias?(params: AiParams["split"]["utility"]): number;
  intelLeadBias?(params: AiParams["detached"]["intelLead"]): number;
  detachedDefaultRole?: string;
  splitsEarlyAgainstBarrier?: boolean;
  flagship?: Skill<Flagship> & {
    energyFloors?(params: Skills["flagship"]): { emergencyFloor: number; normalFloor: number; conserveFloor: number };
  };
  sub?: Skill<Sub> & {
    decideAlone?(facts: Facts, view: Pick<Sub, "ship" | "estimate" | "context">): boolean;
    target?(facts: Facts, view: { T: import("../../../../data/plain-data.js").DeepReadonly<Skills["subTimers"]>; estimate: Estimate }): SkillTarget | null;
  };
};

import { copyPlainData, freezePlainData } from "../../../../data/plain-data.js";

// 角色决策只消费这一份数据契约；不接收策略对象、随机源、执行端口或能力回调。
export function characterDecisionFacts({ obs, mode, energyHigh, skillAimLead, aimPadding, searchZoneId }: Facts) {
  return freezePlainData(copyPlainData({ obs, mode, energyHigh, skillAimLead, aimPadding, searchZoneId }));
}

export function characterDecisionInput<Input extends import("../../../../data/plain-data.js").PlainData>(input: Input): import("../../../../data/plain-data.js").DeepReadonly<Input>;
export function characterDecisionInput(input: object) {
  return freezePlainData(copyPlainData(input));
}
