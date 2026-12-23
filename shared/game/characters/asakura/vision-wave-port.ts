import type { Ship } from "../../model/ship.js";
import type { PurgePort } from "../../systems/vision-wave-purge.js";
type Handle = Readonly<{id: number}>;
import type { ModelWorld } from "../../model/model-support.js";
import { visionWavesCoverEntity } from "./vision-wave.js";

export function createVisionWavePurgePort(match: ModelWorld) {
  const handles = new WeakMap<Ship, Handle>();
  const ships = new WeakMap<Handle, Ship>();
  function handleFor(ship: Ship) {
    let handle = handles.get(ship);
    if (!handle) {
      handle = Object.freeze({ id: ship.id });
      handles.set(ship, handle);
      ships.set(handle, ship);
    }
    return handle;
  }
  function shipFor(handle: Handle) {
    const ship = ships.get(handle);
    if (!ship) throw new TypeError("无效的波带目标句柄");
    return ship;
  }
  return Object.freeze<PurgePort>({
    friendlyPairs: () => Object.freeze(
      match.allTeams().map((team) => Object.freeze([team.seat, team.seat] as const)),
    ),
    hostilePairs: () => Object.freeze(
      match.hostilePairs().map(([source, target]) => Object.freeze([source.seat, target.seat] as const)),
    ),
    targets: (sourceSeat, targetSeat) => {
      const source = match.teamBySeat(sourceSeat);
      const target = match.teamBySeat(targetSeat);
      if (!source || !target) return [];
      return target.getAllShips().filter(
        (ship) => ship.alive && visionWavesCoverEntity(source, ship),
      ).map(handleFor);
    },
    clearNegative: (handle) => shipFor(handle).clearNegativeEffects(),
    clearPositive: (seat, handle) => {
      const team = match.teamBySeat(seat);
      return team ? team.clearActiveSkillBuffsForShip(shipFor(handle)) : false;
    },
    present: (handle, friendly) => {
      const ship = shipFor(handle);
      match.spawnFloatingTextKey(ship.x + 10, ship.y - 10, "净化", {}, friendly ? "#9eefff" : "#ff9db5");
    },
  });
}
