import type { Ship } from "../../model/ship.js";
import type { Team } from "../../model/team.js";
import type { SupportSource, SupportHooks } from "../haruhi/support.js";
import { BUNNY_HARUHI_CONFIG } from "./config.js";
import { tickSupportSource, unlockSupport, suspendSupportSchedule, resumeSupportSchedule } from "../haruhi/support.js";

/**
 * 显式副舰来源适配。拒绝主舰、普通春日、额外实体和未初始化状态。
 * enabled由权威调用者传入（通常为!team.areSkillsDisabled()）；沉默不停止常驻支援。
 * 描述符可每阶段重建；封印历史保存在新角色独占的support.suspended中。
 */
export function bunnyHaruhiSupportSource(ship: Ship, enabled: boolean) {
  if (ship?.characterId !== BUNNY_HARUHI_CONFIG.characterId
    || !["sub1", "sub2"].includes(ship.slotKey)
    || ship.team?.ships?.[ship.slotKey as "sub1" | "sub2"] !== ship
    || !ship.bunnyHaruhi?.support) return null;
  return { sourceShip: ship, owner: ship, get state() { return ship.bunnyHaruhi!.support; }, enabled: Boolean(enabled) };
}

/** 仅新角色对局调用；固定ID次序使多来源消耗与几何判定可回放。 */
export function bunnyTeamSupportSources(team: Team) {
  return ([team.ships.sub1, team.ships.sub2]
    .map((ship) => bunnyHaruhiSupportSource(ship, !team.areSkillsDisabled()))
    .filter(Boolean) as NonNullable<ReturnType<typeof bunnyHaruhiSupportSource>>[]).sort((a, b) => a.sourceShip.id - b.sourceShip.id);
}

/** 只由成功形态事务调用；穷尽三项池后不再消费随机数。 */
export function unlockBunnyHaruhiSupport(source: SupportSource | null, now: number, random: () => number) {
  if (!source?.enabled || !source.sourceShip?.alive) return null;
  return unlockSupport(source.owner, BUNNY_HARUHI_CONFIG.supportIds, now, random);
}

/** 由Team.update显式传入副舰来源，不改变旧旗舰的支援调度。 */
export function updateBunnyHaruhiSupport(source: SupportSource | null, now: number, dt: number, hooks: SupportHooks = {}) {
  if (!source) return;
  const { owner } = source;
  if (!source.enabled || !source.sourceShip?.alive) {
    suspendSupportSchedule(owner);
    tickSupportSource(source, now, dt, hooks);
    return;
  }
  // 恢复只重排发射日程，不返还冲撞冷却或补发封印期间的光线。
  resumeSupportSchedule(owner, now);
  tickSupportSource(source, now, dt, hooks);
}
