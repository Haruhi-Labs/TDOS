import type { BattleShip } from "../../shared/protocol/battle-state.types.js";
import type { ShipKey } from "../../shared/protocol/match-actions.js";

type ControlShip = Pick<BattleShip, "alive"> & Partial<Pick<BattleShip, "stunRemaining" | "heroPowerShock" | "bunnyStageExposure">>;
type SelectableShip = ControlShip & Pick<BattleShip, "canControl"> & Partial<Pick<BattleShip, "entityRole" | "attached" | "koizumiOrb">>;

// 选择舰船与发送战斗指令分开：短时禁控仍保留选舰，动作权限继续读取权威 canControl。
export const CONTROLLED_SHIP_KEYS = Object.freeze(["main", "sub1", "sub2"] as const satisfies readonly ShipKey[]);

export function isControlledShipKey(shipKey: unknown): shipKey is ShipKey {
  return (CONTROLLED_SHIP_KEYS as readonly unknown[]).includes(shipKey);
}

export function isShipControlLocked(ship: ControlShip | null | undefined): boolean {
  return Boolean(ship?.alive && (Number(ship.stunRemaining) > 0 || ship.heroPowerShock?.controlLocked || ship.bunnyStageExposure?.controlLocked));
}

export function isShipSelectable(ship: SelectableShip | null | undefined): boolean {
  return Boolean(ship?.alive && ship.entityRole !== "bunny_kyon" && !ship.attached && ship.koizumiOrb?.phase !== "returning"
    && (ship.canControl || isShipControlLocked(ship)));
}

export function resolveSelectedShipKey(
  team: { readonly ships?: Readonly<Partial<Record<ShipKey, SelectableShip>>> } | null | undefined,
  selectedKey: unknown,
): ShipKey {
  const safeKey = isControlledShipKey(selectedKey) ? selectedKey : "main";
  if (isShipSelectable(team?.ships?.[safeKey])) return safeKey;
  return CONTROLLED_SHIP_KEYS.find((key) => isShipSelectable(team?.ships?.[key])) || safeKey;
}
