import type { Team } from "../../model/team.js";
import type { Range, Zone } from "../policy/observation.types.js";

export type AiMatch = {
  tick: number; elapsed: number; worldSize: number; mapPadding: number; zones: readonly Zone[];
  bunnyHaruhiActive?: boolean; publicEnemySpawns?: boolean; rules?: Readonly<Record<string, unknown>> & { publicEnemySpawns?: boolean };
  topology?: { fleets: readonly { seat: string; spawn?: { x: number; y: number; facing: number } }[] };
  projectiles: readonly { alive: boolean; team: Pick<Team, "seat" | "sideId">; x: number; y: number; targetX: number; targetY: number }[];
  allTeams(): readonly Team[]; teamBySeat(seat: string): Team | null;
  enemyTeamBySeat(seat: string): Team; enemyTeamsOf(seat: string): readonly Team[]; alliedTeamsOf(seat: string): readonly Team[];
  formatId: string; seatOrder: readonly string[];
  aiRng: Record<string, { range: Range }>; rng: { fork(label: string): { next(): number } };
};
