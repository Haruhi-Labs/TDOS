import { setScenarioField } from './ship-fixture.mjs';
import assert from "node:assert/strict";
import { MatchSimulation, throttleForGear } from "../../shared/game-core.js";
import { AI_ACTION_TYPES, aiActions } from "../../shared/game/ai/actions.js";
import { buildObservation } from "../../shared/game/ai/bridge/observation.js";
import { createActionPort } from "../../shared/game/ai/bridge/action-port.js";
import { validateMatchAction } from "../../shared/protocol/match-actions.js";

const LOADOUTS = {
  A: { main: "kyon", sub1: "tsuruya", sub2: "future1096" },
  B: { main: "yuki", sub1: "koizumi", sub2: "asakura" },
};

function createMatch(options = {}) {
  return new MatchSimulation({ aiPolicy: "rules", mode: "pvp", worldSize: 1440, teamLoadouts: LOADOUTS, ...options });
}

function vocabularyCheck() {
  for (const action of [
    aiActions.launchScout({ zoneId: 5, shipKey: "main", seekPoint: { x: 1, y: 2 } }),
    aiActions.retaskScout({ scoutId: 1, zoneId: 5 }),
  ]) {
    assert.equal(validateMatchAction(action).ok, false, "AI 扩展动作不得通过对局动作协议校验");
    assert.deepEqual(JSON.parse(JSON.stringify(action)), action, "动作必须是纯数据");
  }
  for (const action of [
    aiActions.setRoute({ shipKey: "main", endX: 10, endY: 20, throttle: 1 }),
    aiActions.routeEnd({ shipKey: "main", endX: 10, endY: 20 }),
    aiActions.setThrottle({ shipKey: "main", throttle: 0.7 }),
    aiActions.split(1),
    aiActions.castFlagshipSkill(),
    aiActions.castSubSkill({ shipKey: "sub1", targetX: 3, targetY: 4 }),
  ]) {
    assert.equal(validateMatchAction(action).ok, true, `${action.type} 必须是合法的标准动作`);
  }
  assert.deepEqual(Object.keys(aiActions.castSubSkill({ shipKey: "sub2" })).sort(), ["shipKey", "type"]);
  assert.equal(aiActions.setRoute({ shipKey: "main", endX: 1, endY: 2, throttle: 1 }).anchorToMain, false);
}

function portCheck() {
  const sim = createMatch();
  const team = sim.teamB;
  const port = createActionPort(sim, "B");

  const first = port.observe();
  assert.equal(port.observe(), first, "没有动作提交时必须复用同一份观测");
  assert.equal(port.submit(aiActions.split(1)), true);
  assert.equal(team!.splitLevel, 1);
  const afterSplit = port.observe();
  assert.notEqual(afterSplit, first, "动作提交后观测必须重建");
  assert.equal(afterSplit.self.splitLevel, 1);
  assert.equal(port.submit(aiActions.split(1)), false, "重复分离应被拒绝");

  assert.equal(port.submit(aiActions.setRoute({ shipKey: "sub1", endX: 700, endY: 500, throttle: 1.4 })), true);
  assert.equal(team!.ships.sub1.route!.anchorToMain, false);
  assert.equal(team!.ships.sub1.throttle, throttleForGear(4));
  assert.equal(port.submit(aiActions.routeEnd({ shipKey: "sub1", endX: 640, endY: 520 })), true);
  assert.deepEqual(team!.ships.sub1.route!.p2, { x: 640, y: 520 });
  assert.equal(port.submit(aiActions.setThrottle({ shipKey: "sub1", throttle: 0.72 })), true);
  assert.equal(team!.ships.sub1.throttle, throttleForGear(2), "档位值必须归一到离散档");

  setScenarioField(team!.ships.main, 'energy', team!.ships.main.maxEnergy);
  assert.equal(port.submit(aiActions.launchScout({
    zoneId: 4,
    shipKey: "main",
    seekPoint: { x: 300, y: 400 },
    patrolCenter: { x: 310, y: 410 },
    patrolRadius: 80,
    mission: "battlefield",
  })), true);
  const scout = team!.scouts.at(-1);
  assert.deepEqual(scout!.command, { x: 300, y: 400 }, "扩展发射动作必须把寻的点交给侦察机");
  assert.equal(scout!.mission, "battlefield");
  assert.equal(port.submit(aiActions.retaskScout({
    scoutId: scout!.id,
    zoneId: 6,
    seekPoint: { x: 900, y: 700 },
    mission: "forward-harass",
  })), true);
  assert.equal(scout!.zone!.id, 6);
  assert.equal(scout!.mission, "forward-harass");
  assert.equal(port.submit(aiActions.retaskScout({ scoutId: -1, zoneId: 6 })), false);
  // @ts-expect-error 向运行时提交未注册的动作。
  assert.equal(port.submit({ type: "unknown_action" }), false);
}

function navigationReuseCheck() {
  for (const strict of [false, true]) {
    const sim = createMatch();
    const port = createActionPort(sim, "B", { reuseNavigation: () => true });
    port.strict = strict;
    const steps = [
      aiActions.split(1),
      aiActions.setRoute({ shipKey: "sub1", endX: 700, endY: 500, throttle: 1.4 }),
      aiActions.routeEnd({ shipKey: "sub1", endX: 640, endY: 520 }),
      aiActions.setThrottle({ shipKey: "sub1", throttle: 0.72 }),
    ];
    let previous = port.observe();
    for (const action of steps) {
      assert.equal(port.submit(action), true);
      const next = port.observe();
      assert.notEqual(next, previous);
      assert.deepEqual(next, JSON.parse(JSON.stringify(buildObservation(sim, "B"))), "局部刷新必须与完整观测逐字段相同");
      // @ts-expect-error 冻结观测必须拒绝航线写入。
      assert.throws(() => { next.self.ships.sub1.route = null; }, TypeError);
      if (!strict && action.type !== AI_ACTION_TYPES.SPLIT) assert.equal(next.enemy, previous.enemy);
      previous = next;
    }
    sim.teamB!.ships.main.takeDamage(10, null, sim);
    // @ts-expect-error 向运行时提交未注册的动作。
    port.submit({ type: "invalid" });
    assert.deepEqual(port.observe(), JSON.parse(JSON.stringify(buildObservation(sim, "B"))), "动作拒绝后必须完整刷新");
  }
}

function permissionCheck() {
  const sim = createMatch();
  const ship = sim.teamB!.ships.main;
  const port = createActionPort(sim, "B");
  setScenarioField(ship, 'throttle', throttleForGear(4));
  ship.stunUntil(sim.elapsed + 5);
  // 即使调用方写入旧模式字段，也没有可切换的执行分支。
  // @ts-expect-error 旧调用方写入执行模式不得改变提交行为。
  port.mode = "direct";
  assert.equal(port.submit(aiActions.setThrottle({ shipKey: "main", throttle: throttleForGear(1) })), false);
  assert.equal(ship.throttle, throttleForGear(4));
  assert.deepEqual(port.permissionRejections, { count: 1, controlLocked: 1, firstTick: sim.tick });
}

function runnerCheck() {
  const sim = createMatch({ aiSeats: ["B"] });
  const runner = sim.aiRunners.B as ReturnType<typeof import('../../shared/game/ai/bridge/runner.js').createAiRunner>;
  // @ts-expect-error 执行模式不得出现在端口契约中。
  assert.equal(runner.port.mode, undefined, "端口不公开执行模式切换");
  assert.equal(runner.policy, sim.botBySeat("B"));
  assert.equal(Object.hasOwn(runner.policy, "legacyWrite"), false, "AI 不得绕过端口保存己方舰队的写入入口");
  // @ts-expect-error 执行模式不得出现在端口契约中。
  assert.equal(createMatch({ aiSeats: ["B"], aiActionMode: "direct" }).aiRunners.B.port.mode, undefined);
  assert.equal(AI_ACTION_TYPES.AI_LAUNCH_SCOUT, "ai_launch_scout");
}

export function runAiActionsSuite() {
  vocabularyCheck();
  portCheck();
  navigationReuseCheck();
  permissionCheck();
  runnerCheck();
}
