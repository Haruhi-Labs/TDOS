export const LOADOUTS = {
  A: { main: "kyon", sub1: "asakura", sub2: "koizumi" },
  B: { main: "koizumi", sub1: "tsuruya", sub2: "haruhi" },
};

export function authorityActions(matchActions: typeof import('../../shared/protocol/match-actions.js').matchActions) {
  return new Map<number, [string, import('../../shared/protocol/match-actions.js').MatchAction | { type: 'emergency_brake'; shipKey: 'main' }][]>([
    [0, [
      ["A", matchActions.setThrottle({ shipKey: "main", throttle: 1.4 })],
      ["A", matchActions.setThrottle({ shipKey: "main", throttle: 0.7 })],
      ["B", matchActions.setThrottle({ shipKey: "main", throttle: 1 })],
    ]],
    [1, [
      ["A", matchActions.setRoute({ shipKey: "main", endX: 430, endY: 520, throttle: 0.7, anchorToMain: true })],
      ["B", matchActions.setRoute({ shipKey: "main", endX: 1010, endY: 920, throttle: 1, anchorToMain: true })],
    ]],
    [3, [["A", matchActions.split(1)], ["B", matchActions.split(1)]]],
    [4, [
      ["A", matchActions.setRoute({ shipKey: "sub1", endX: 380, endY: 820, throttle: 1 })],
      ["B", matchActions.setRoute({ shipKey: "sub1", endX: 1060, endY: 620, throttle: 1 })],
    ]],
    [5, [
      ["A", matchActions.launchScout({ shipKey: "main", zoneId: 4 })],
      ["B", matchActions.launchScout({ shipKey: "main", zoneId: 6 })],
    ]],
    [8, [
      ["A", matchActions.configureAutoScout({ enabled: true, zoneId: 1 })],
      ["B", matchActions.configureAutoScout({ enabled: true, zoneId: 9 })],
    ]],
    [10, [["A", { type: "emergency_brake", shipKey: "main" }]]],
    [15, [["A", matchActions.routeControl({ shipKey: "sub1", controlX: 310, controlY: 760 })]]],
    [16, [["A", matchActions.routeEnd({ shipKey: "sub1", endX: 400, endY: 860 })]]],
    [20, [["A", matchActions.split(2)], ["B", matchActions.split(2)]]],
    [21, [
      ["A", matchActions.setRoute({ shipKey: "sub2", endX: 520, endY: 1020, throttle: 1.4 })],
      ["B", matchActions.setRoute({ shipKey: "sub2", endX: 920, endY: 420, throttle: 1.4 })],
    ]],
    [34, [["A", matchActions.castSubSkill({ shipKey: "sub2" })]]],
    [35, [["A", matchActions.clearRoute({ shipKey: "sub1" })]]],
    [36, [["A", matchActions.castSubSkill({ shipKey: "sub1" })]]],
    [41, [["A", matchActions.setThrottle({ shipKey: "sub1", throttle: 0 })]]],
  ]);
}

export function applyFlightControlScenario(simulation: import('../../shared/game/runtime/match-simulation.js').MatchSimulation, tick: number, applyHaruhiHeroPowerShock: typeof import('../../shared/game/characters/haruhi/hero-power.js').applyHaruhiHeroPowerShock) {
  if (tick === 40) {
    for (const key of ["sub1", "sub2"] as const) applyHaruhiHeroPowerShock(simulation.teamA!.ships[key], simulation.elapsed, { lockDuration: 0.2, recoveryDuration: 0.4 });
  }
  if (tick === 50) simulation.teamA!.ships.sub2.clearActiveSkillBuffs();
}
