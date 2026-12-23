export type Point = { x: number; y: number; zoneId?: number; angle?: number; enemyFacingAngle?: number; intentAngle?: number; preferredRange?: number };
export type Zone = Point & { id: number; width: number; height: number; row: number; col: number; };
export type Range = (min: number, max: number) => number;
export type AiParams = {
  value: Record<string, number>;
  mode: { scores: Record<"recover" | "harvest" | "search" | "regroup" | "kite" | "collapse" | "broadside" | "cutoff" | "press", Record<string, number>>; choose: { recoverEdgePressure: number; ownBarrierDownRange: number; breachCollapseMinHull: number; harvestRecoveryNeed: number; harvestEnergyBelow: number; harvestMinRange: number; forcedHoldMin: number; forcedHoldSearch: number; forcedHoldHarvest: number; forcedHoldOther: number; lowHullBelow: number; lowHullRange: number; lowHullHold: number[]; lowEnergyThreat: number; lowEnergyBelow: number; lowEnergyRange: number; lowEnergyHold: number[]; holdMinShort: number; holdMinLong: number; holdMaxLong: number; holdMaxShort: number; } };
};
export type Ship = Point & {
  id: number; key: string; isAuxiliary: boolean; alive: boolean; attached: boolean;
  angle: number; speed: number; hp: number; maxHp: number; energy: number; maxEnergy: number; radius: number;
  stats: { vision: number; damage: number; range: number; fireRate: number; baseSpeed: number; energyRegen: number; moveDrain: number; };
};
export type Scout = Pick<Point, "x" | "y"> & { alive: boolean; combatCapable: boolean };
export type Wingman = Point & { alive: boolean; hp: number; maxHp: number };
export type Tactics = {
  bladeQueenRemaining: number; catPawRemaining: number; koizumiOrbRemaining: number; haruhiSupportCount: number;
  haruhiImpactReady: boolean; haruhiBoostActive: boolean; koizumiBarrierActive: boolean;
  koizumiBarrierRadius: number; koizumiBarrierDisabledRemaining: number;
  future1096Form: string | null; bunnyStagePhase?: string; bunnyStageRadius?: number;
};
export type Contact = Point & Partial<Tactics> & {
  id: number | null; kind: string; key?: string | null; slotKey?: string | null;
  characterId?: string | null; sourceSeat?: string; sourceSideId?: string;
  angle: number; speed: number; hp?: number | null; maxHp?: number | null;
  radius?: number | null; combatCapable?: boolean; seenAt: number; source: string;
  zoneId: number; confidence?: number; uncertainty?: number; radarExpiresAt?: number;
  age?: number; visible?: boolean; radarDerived?: boolean;
};
export type Estimate = Contact & { age: number; confidence: number; uncertainty: number };

export type Context = {
  focus: Estimate;
  rangeRef: number; dist: number; mainHull: number; energyRatio: number; localAdvantage: number; detachedCount: number; edgePressure: number;
  enemyArcDensity: number; arcAdvantage: number; energySurplus: number; energyRecoveryNeed: number; encirclePressure: number;
  pressureDrive: number; isolatedTargetScore: number; maxShipThreat: number; counterCollapse: number;
  winning: boolean; closeoutWindow: boolean; intelSolid: boolean; searchRequired: boolean; killWindow: boolean; broadsideWindow: boolean;
  overextended: boolean; defensivePressure: boolean; enemyBroadsideRisk: boolean; safeExchange: boolean; trackableIntel: boolean; emergencyCommit: boolean;
  barrierTactics: {
    own: { active: boolean } | null;
    enemy: { active: boolean; disabledRemaining: number } | null;
    breachShipKey: string | null; incoming: object | null;
    infiltration: { shipKeys: readonly string[]; phase: string } | null;
  };
  shamisenHunt: { attack: { active: boolean; isFocus: boolean; targetVisible: boolean } | null };
};
