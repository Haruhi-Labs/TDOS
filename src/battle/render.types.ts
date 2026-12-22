import type { BattleShip, BattleTeam } from "../../shared/protocol/battle-state.types.js";
import type { ShipKey } from "../../shared/protocol/match-actions.js";
import type { DestructionEffects } from "../ship-destruction-effects.js";
import type { BattleView, BattleViewOptions } from "./battle-view.js";
import type { NativeBattleContext, Star } from "./webgl/native-context.js";
import type { Point } from "./webgl/matrix.js";

export type BattleContext = Pick<CanvasRenderingContext2D,
  | "canvas" | "save" | "restore" | "translate" | "rotate" | "globalAlpha" | "globalCompositeOperation"
  | "beginPath" | "closePath" | "stroke" | "fill" | "moveTo" | "lineTo" | "quadraticCurveTo"
  | "arc" | "arcTo" | "ellipse" | "rect" | "clip" | "fillRect" | "strokeRect"
  | "setLineDash" | "lineDashOffset" | "lineWidth" | "lineJoin" | "lineCap" | "shadowBlur" | "shadowColor"
  | "font" | "textAlign" | "textBaseline" | "fillText" | "strokeText" | "letterSpacing"
  | "createLinearGradient" | "createRadialGradient" | "fillStyle" | "strokeStyle"
> & Partial<Pick<NativeBattleContext,
  "nativeWebGL" | "drawRadarSweep" | "drawShamisenHuntKillEffect" | "drawStarBatch" | "drawProjectileBatch"
>> & {
  getTransform(): Pick<DOMMatrix, "a" | "b" | "c" | "d" | "e" | "f">;
  measureText(text: string): Pick<TextMetrics, "width">;
};

export type MinimapRect = Readonly<Point & { width: number; height: number }>;
export type BattleFrame = BattleViewOptions & Readonly<{
  battleView?: BattleView;
  ownTeam?: BattleTeam | null;
  enemyTeam?: BattleTeam | null;
  selectedKeyForTeam?: (team: BattleTeam) => ShipKey | null;
  routeForShip?: (team: BattleTeam, ship: BattleShip) => BattleShip["route"];
  mobileMode?: boolean;
  stars: readonly Star[];
  destructionEffects?: DestructionEffects;
  selectedZoneId?: number | null;
  pendingSubSkillAim?: { readonly shipKey: ShipKey } | null;
  pointer?: Point | null;
}>;
