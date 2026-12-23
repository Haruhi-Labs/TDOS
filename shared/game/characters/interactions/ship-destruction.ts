import type { Ship } from "../../model/ship.js";
import type { ModelWorld } from "../../model/model-support.js";
import { cleanupBunnyCompanions } from "../bunny-haruhi/companion-runtime.js";
import { resolveShamisenHuntKill } from "../shamisen/hunt.js";

// 死亡扩展在当前承伤调用内完成，不能延后到表现消费或下一逻辑帧。
export function resolveShipDestruction(match: ModelWorld, ship: Ship, feedback: {huntKill(seat: string, ship: Ship): void}) {
  if (!ship) return;
  if (match.bunnyHaruhiActive) cleanupBunnyCompanions(match);
  if (typeof match.allTeams === "function" && typeof match.hostileView === "function") {
    for (const hunter of match.allTeams()) {
      if (ship.team && match.relations && !match.relations.areEnemies(hunter.seat, ship.team.seat)) continue;
      if (hunter.shamisenHunt?.targetId !== ship.id) continue;
      feedback.huntKill(hunter.seat, ship);
      resolveShamisenHuntKill(hunter, match.hostileView(hunter.seat), ship, match.rng.next);
    }
    return;
  }
  for (const [hunter, huntedTeam] of [[match.teamA, match.teamB], [match.teamB, match.teamA]]) {
    if (hunter?.shamisenHunt?.targetId !== ship.id) continue;
    feedback.huntKill(hunter.seat, ship);
    resolveShamisenHuntKill(hunter, huntedTeam, ship, match.rng.next);
  }
}
