import {
  DEFAULT_WORLD_SIZE,
  throttleForGear,
} from "../../shared/game-core.js";
import {
  defaultFfaSpawns,
  defaultTeamSpawns,
} from "../../shared/game/runtime/match-topology.js";
import { matchActions } from "../../shared/protocol/match-actions.js";

export const MAX_SIMULATION_SECONDS = 360;

// 固定阵容池：保持输入阵容和出生点完全确定，不在仿真内部做随机抽卡。
const FIXED_LOADOUTS = Object.freeze([
  Object.freeze({ main: "haruhi", sub1: "koizumi", sub2: "asakura" }),
  Object.freeze({ main: "yuki", sub1: "kyon", sub2: "future1096" }),
  Object.freeze({ main: "shamisen", sub1: "tsuruya", sub2: "koizumi" }),
  Object.freeze({ main: "koizumi", sub1: "asakura", sub2: "haruhi" }),
  Object.freeze({ main: "asakura", sub1: "shamisen", sub2: "yuki" }),
  Object.freeze({ main: "kyon", sub1: "bunny_haruhi", sub2: "tsuruya" }),
  Object.freeze({ main: "tsuruya", sub1: "future1096", sub2: "asakura" }),
  Object.freeze({ main: "future1096", sub1: "koizumi", sub2: "shamisen" }),
]);

function cloneLoadout(index: number) {
  const item = FIXED_LOADOUTS[index % FIXED_LOADOUTS.length];
  return { main: item.main, sub1: item.sub1, sub2: item.sub2 };
}

function buildTeamScenarioFleets(formatId: "2v2" | "3v3", loadoutIndices: number[]) {
  const spawns = defaultTeamSpawns(formatId, DEFAULT_WORLD_SIZE);
  const perSide = formatId === "2v2" ? 2 : 3;
  const fleets = [];
  for (let i = 0; i < perSide * 2; i += 1) {
    const seat = `P${i + 1}`;
    const isSide1 = i < perSide;
    const sideId = isSide1 ? "side1" : "side2";
    const sideSpawn = isSide1 ? spawns.side1[i] : spawns.side2[i - perSide];
    fleets.push({
      seat,
      sideId,
      name: `舰队_${seat}`,
      loadout: cloneLoadout(loadoutIndices[i]),
      spawn: { x: sideSpawn.x, y: sideSpawn.y, facing: sideSpawn.facing },
    });
  }
  return fleets;
}

function buildFfaScenarioFleets(count: number, loadoutIndices: number[]) {
  const spawns = defaultFfaSpawns(count, DEFAULT_WORLD_SIZE);
  return Array.from({ length: count }, (_, i) => {
    const seat = `P${i + 1}`;
    return {
      seat,
      sideId: `side${i + 1}`,
      name: `混战_${seat}`,
      loadout: cloneLoadout(loadoutIndices[i]),
      spawn: { x: spawns[i].x, y: spawns[i].y, facing: spawns[i].facing },
    };
  });
}

// 混合对局中的真人脚本输入：通过标准对局动作协议驱动真人席位参战。
function buildHumanScriptedActions(seat = "P1") {
  return new Map<number, [string, import("../../shared/protocol/match-actions.js").MatchAction][]>([
    [15, [
      [seat, matchActions.setRoute({ shipKey: "main", endX: 720, endY: 640, throttle: throttleForGear(3) })],
    ]],
    [90, [
      [seat, matchActions.split(1)],
      [seat, matchActions.setRoute({ shipKey: "sub1", endX: 780, endY: 520, throttle: throttleForGear(3) })],
    ]],
    [180, [
      [seat, matchActions.split(2)],
      [seat, matchActions.setRoute({ shipKey: "sub2", endX: 760, endY: 820, throttle: throttleForGear(3) })],
      [seat, matchActions.castFlagshipSkill()],
    ]],
    [300, [
      [seat, matchActions.setRoute({ shipKey: "main", endX: 860, endY: 720, throttle: throttleForGear(3) })],
      [seat, matchActions.castSubSkill({ shipKey: "sub1" })],
    ]],
    [540, [
      [seat, matchActions.setRoute({ shipKey: "main", endX: 680, endY: 720, throttle: throttleForGear(2) })],
      [seat, matchActions.castSubSkill({ shipKey: "sub2" })],
    ]],
  ]);
}

export const SCENARIOS = Object.freeze([
  {
    id: "2v2-all-ai",
    battleMode: "team_elimination" as const,
    formatId: "2v2" as const,
    seed: 20261201,
    fleets: buildTeamScenarioFleets("2v2", [0, 1, 2, 3]),
    aiSeats: ["P1", "P2", "P3", "P4"],
    scriptedActions: null,
  },
  {
    id: "2v2-mixed-human-ai",
    battleMode: "team_elimination" as const,
    formatId: "2v2" as const,
    seed: 20261202,
    fleets: buildTeamScenarioFleets("2v2", [5, 4, 3, 2]),
    aiSeats: ["P2", "P3", "P4"],
    scriptedActions: buildHumanScriptedActions("P1"),
  },
  {
    id: "3v3-all-ai",
    battleMode: "team_elimination" as const,
    formatId: "3v3" as const,
    seed: 20261203,
    fleets: buildTeamScenarioFleets("3v3", [1, 2, 4, 3, 5, 6]),
    aiSeats: ["P1", "P2", "P3", "P4", "P5", "P6"],
    scriptedActions: null,
  },
  {
    id: "3v3-mixed-human-ai",
    battleMode: "team_elimination" as const,
    formatId: "3v3" as const,
    seed: 20261204,
    fleets: buildTeamScenarioFleets("3v3", [0, 4, 7, 2, 1, 3]),
    aiSeats: ["P2", "P3", "P4", "P5", "P6"],
    scriptedActions: buildHumanScriptedActions("P1"),
  },
  {
    id: "ffa-3-all-ai",
    battleMode: "ffa_elimination" as const,
    formatId: "ffa" as const,
    seed: 20261205,
    fleets: buildFfaScenarioFleets(3, [4, 2, 3]),
    aiSeats: ["P1", "P2", "P3"],
    scriptedActions: null,
  },
  {
    id: "ffa-4-mixed-human-ai",
    battleMode: "ffa_elimination" as const,
    formatId: "ffa" as const,
    seed: 20261206,
    fleets: buildFfaScenarioFleets(4, [0, 1, 2, 4]),
    aiSeats: ["P2", "P3", "P4"],
    scriptedActions: buildHumanScriptedActions("P1"),
  },
  {
    id: "ffa-5-all-ai",
    battleMode: "ffa_elimination" as const,
    formatId: "ffa" as const,
    seed: 20261207,
    fleets: buildFfaScenarioFleets(5, [1, 2, 3, 4, 6]),
    aiSeats: ["P1", "P2", "P3", "P4", "P5"],
    scriptedActions: null,
  },
  {
    id: "ffa-6-all-ai",
    battleMode: "ffa_elimination" as const,
    formatId: "ffa" as const,
    seed: 20261208,
    fleets: buildFfaScenarioFleets(6, [0, 1, 2, 3, 4, 5]),
    aiSeats: ["P1", "P2", "P3", "P4", "P5", "P6"],
    scriptedActions: null,
  },
]);
