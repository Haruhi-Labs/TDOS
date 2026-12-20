// 选择舰船与发送战斗指令分开：短时禁控仍保留选舰，动作权限继续读取权威 canControl。
export const CONTROLLED_SHIP_KEYS = Object.freeze(["main", "sub1", "sub2"]);

export function isControlledShipKey(shipKey) {
  return CONTROLLED_SHIP_KEYS.includes(shipKey);
}

export function isShipControlLocked(ship) {
  return Boolean(ship?.alive && (
    Number(ship.stunRemaining) > 0
    || ship.heroPowerShock?.controlLocked
    || ship.bunnyStageExposure?.controlLocked
    || ship.infernoShock?.controlLocked
  ));
}

export function isShipSelectable(ship) {
  return Boolean(ship?.alive && ship.entityRole !== "bunny_kyon" && !ship.attached && ship.koizumiOrb?.phase !== "returning"
    && (ship.canControl || isShipControlLocked(ship) || Boolean(ship.wizardYuki?.channeling?.phase)));
}

export function resolveSelectedShipKey(team, selectedKey) {
  const safeKey = isControlledShipKey(selectedKey) ? selectedKey : "main";
  if (isShipSelectable(team?.ships?.[safeKey])) return safeKey;
  return CONTROLLED_SHIP_KEYS.find((key) => isShipSelectable(team?.ships?.[key])) || safeKey;
}
