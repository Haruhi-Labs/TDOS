import type { Team } from "../../model/team.js";
import type { Projectile } from "../../model/projectile.js";
import type { ModelWorld } from "../../model/model-support.js";
import type { Point } from "../../foundation/math.js";
import { distance } from "../../foundation/math.js";
import { projectileStepEnd } from "../../rules/contact-geometry.js";
import { consumeKoizumiBarrierHit, koizumiBarrierGeometry, koizumiBarrierProjectileImpact,
  trackKoizumiBarrierProjectileCrossing, updateKoizumiBarrierRecovery } from "../koizumi/barrier.js";
import { haruhiEsperOrb, projectileAbsorptionPoint } from "../haruhi/flagship.js";
import { bunnyTeamSupportSources } from "../bunny-haruhi/support.js";
import { supportOrbGeometry } from "../haruhi/support.js";

const INTERCEPT_TIE_EPSILON = 1e-9;

function findSupportAbsorption(projectile: Projectile, dt: number, stepEnd: Point | null, defendingTeams: readonly Team[], orbsForTeam: (team: Team) => ReturnType<typeof supportOrbGeometry>[]) {
  let bestHit = null;
  let bestDistance = Infinity;
  for (const team of defendingTeams) {
    for (const orb of orbsForTeam(team)) {
      const hit = projectileAbsorptionPoint(projectile, dt, orb, stepEnd);
      if (!hit) continue;
      const travel = distance(projectile.x, projectile.y, hit.x, hit.y);
      if (travel < bestDistance - INTERCEPT_TIE_EPSILON) {
        bestDistance = travel;
        bestHit = hit;
      }
    }
  }
  return bestHit;
}

export function createProjectilePhase(match: ModelWorld) {
  // 护盾按阶段采样几何，剩余次数仍即时消费；支援几何按每颗弹体实时查询。
  const teams = match.allTeams();
  const barrierGeometryBySeat = new Map(
    teams.map((team) => [team.seat, koizumiBarrierGeometry(team)]),
  );
  return {
    intercept(projectile: Projectile, dt: number) {
      if (!projectile?.alive) return false;
      const sourceSeat = projectile?.team?.seat;
      const defendingTeams = sourceSeat ? match.enemyTeamsOf(sourceSeat) : [];
      if (!defendingTeams.length) return false;

      const stepEnd = projectileStepEnd(projectile, dt);
      // 先选定拦截再提交副作用。护盾、普通春日支援球、兔女郎支援球依次优先，等距沿用注册席位顺序。
      let bestBarrier = null;
      for (const defendingTeam of defendingTeams) {
        const barrier = barrierGeometryBySeat.get(defendingTeam.seat);
        const barrierImpact = koizumiBarrierProjectileImpact(projectile, dt, defendingTeam, barrier, stepEnd);
        if (!barrierImpact) continue;
        if (!bestBarrier || barrierImpact.t < bestBarrier.impact.t - INTERCEPT_TIE_EPSILON) {
          bestBarrier = { defendingTeam, impact: barrierImpact };
        }
      }
      let absorbedAt = null;
      let reached = stepEnd;
      if (bestBarrier) {
        const { t } = bestBarrier.impact;
        // t 是已受目标距离上限约束的线段比例。用它定位弹心，不能直接用它缩短 dt。
        reached = {
          x: projectile.x + (stepEnd.x - projectile.x) * t,
          y: projectile.y + (stepEnd.y - projectile.y) * t,
        };
      } else {
        absorbedAt = findSupportAbsorption(projectile, dt, stepEnd, defendingTeams, (team) => [haruhiEsperOrb(team)]);
        if (!absorbedAt && match.bunnyHaruhiActive) {
          absorbedAt = findSupportAbsorption(projectile, dt, stepEnd, defendingTeams,
            (team) => bunnyTeamSupportSources(team).map(supportOrbGeometry));
        }
        if (absorbedAt) reached = absorbedAt;
      }

      // 拦截同时截断弹心与移动护盾的扫掠。无拦截时保留既有整帧移动护盾规则。
      const maxTravel = Math.max(0, Number(projectile.speed) || 0) * dt;
      const frameFraction = bestBarrier || absorbedAt
        ? (maxTravel > 0 ? Math.min(1, distance(projectile.x, projectile.y, reached.x, reached.y) / maxTravel) : 0)
        : 1;
      for (const defendingTeam of defendingTeams) {
        const barrier = barrierGeometryBySeat.get(defendingTeam.seat);
        trackKoizumiBarrierProjectileCrossing(projectile, reached, defendingTeam, barrier, frameFraction);
      }
      if (bestBarrier) {
        const { defendingTeam, impact } = bestBarrier;
        consumeKoizumiBarrierHit(defendingTeam, impact, sourceSeat);
        projectile.discard();
        match.spawnKoizumiBarrierImpact({
          ...impact,
          teamSeat: defendingTeam.seat,
          sourceSeat,
          kind: "projectile",
        });
        return true;
      }

      if (absorbedAt) {
        projectile.discard();
        match.spawnBurst(absorbedAt.x, absorbedAt.y, "#ff526f", 6);
        return true;
      }
      return false;
    },
    advance: (projectile: Projectile, dt: number) => projectile.update(dt, match),
    finish() {
      // 所有弹体穿越均先重置静默计时，再判定修复；不能逐弹修复。
      for (const team of teams) {
        updateKoizumiBarrierRecovery(team);
      }
    },
  };
}
