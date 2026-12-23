import assert from "node:assert/strict";
const {
  applyStatePatch,
  createStatePatch,
  quantizeNetworkState,
} = await import("../shared/network-patch.js");

const {
  MatchSimulation,
  TICK_DT,
} = await import("../shared/game-core.js");

function jsonRoundTrip(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

function basicStructureCheck() {
  const previous = {
    stable: { value: 1 },
    removed: true,
    list: [
      { id: 1, x: 10, nested: { hp: 5 } },
      { id: 2, x: 20, nested: { hp: 6 } },
    ],
    plain: [1, 2, 3],
  };
  const next = {
    stable: { value: 1 },
    added: "新字段",
    list: [
      { id: 2, x: 21, nested: { hp: 6 } },
      { id: 3, x: 30, nested: { hp: 7 } },
    ],
    plain: [1, 4],
  };
  const patch = jsonRoundTrip(createStatePatch(previous, next));
  const restored = applyStatePatch(previous, patch);
  assert.deepEqual(restored, next, "对象增删、普通数组或实体数组的差量还原不正确");
  assert.equal(restored.stable, previous.stable, "未变化分支没有复用旧对象");
}

function stableEntityOrderCheck() {
  const previous = [{ id: 1, x: 1 }, { id: 2, x: 2 }];
  const next = [{ id: 1, x: 3 }, previous[1]];
  const patch = createStatePatch(previous, next);
  assert.equal(patch![0], 1, "实体顺序稳定时使用更紧凑的位置差量");
  assert.deepEqual(applyStatePatch(previous, jsonRoundTrip(patch)), next);
  const reordered = [next[1], next[0]];
  const reorderPatch = createStatePatch(next, reordered);
  assert.equal(reorderPatch![0], 4, "实体顺序变化时仍按 ID 复用");
  assert.deepEqual(applyStatePatch(next, jsonRoundTrip(reorderPatch)), reordered);

  const mixed = [{ id: 1, x: 1 }, { id: "1", x: 2 }];
  const swapped = [mixed[1], { id: 1, x: 3 }];
  const mixedPatch = jsonRoundTrip(createStatePatch(mixed, swapped));
  assert.equal(mixedPatch[0], 4, "数字和同名字符串必须是两个独立实体");
  const restored = applyStatePatch(mixed, mixedPatch);
  assert.deepEqual(restored, swapped);
  assert.equal(restored[0], mixed[1], "未变化的字符串 ID 实体应保留引用");
}

function noChangeCheck() {
  const state = { value: 1, rows: [{ id: "a", x: 2 }] };
  assert.equal(createStatePatch(state, state), null, "完全相同状态应返回空差量");
  assert.equal(applyStatePatch(state, null), state, "空差量应直接复用上一帧");
}

function malformedPatchCheck() {
  assert.throws(
    // @ts-expect-error 拒绝未知补丁类型。
    () => applyStatePatch({}, ["未知类型"]),
    /格式错误/,
    "错误差量未被拒绝",
  );
  assert.throws(
    () => applyStatePatch([], [1, 1, { 2: [2, "越界"] }]),
    /下标越界/,
    "越界数组差量未被拒绝",
  );
}

function quantizationCheck() {
  const source = {
    integer: 12,
    positive: 1.23456,
    negative: -8.76549,
    nested: [{ value: 0.0004 }],
  };
  const quantized = quantizeNetworkState(source);
  assert.deepEqual(
    quantized,
    {
      integer: 12,
      positive: 1.235,
      negative: -8.765,
      nested: [{ value: 0 }],
    },
    "网络浮点量化结果错误",
  );
  assert.notEqual(quantized, source, "网络量化不应改写权威状态对象");
  assert.equal(source.positive, 1.23456, "网络量化意外修改了权威数值");
}

function createNetworkState(simulation: InstanceType<typeof MatchSimulation>) {
  const state = simulation.serializeState();
  delete (state as { bots?: object }).bots;
  return quantizeNetworkState({
    ...state,
    selectedShips: {
      A: "main",
      B: "main",
    },
  });
}

function battleSequenceCheck() {
  const simulation = new MatchSimulation({ mode: "pvp", worldSize: 1440 });
  simulation.applyActionForSeat("A", {
    type: "set_route",
    shipKey: "main",
    endX: 680,
    endY: 720,
    throttle: 1.4,
  });
  simulation.applyActionForSeat("B", {
    type: "set_route",
    shipKey: "main",
    endX: 760,
    endY: 720,
    throttle: 1.4,
  });
  simulation.applyActionForSeat("A", {
    type: "configure_auto_scout",
    enabled: true,
    zoneId: 5,
  });
  simulation.applyActionForSeat("B", {
    type: "configure_auto_scout",
    enabled: true,
    zoneId: 5,
  });

  let previous = createNetworkState(simulation);
  let fullBytes = 0;
  let patchBytes = 0;
  let patchCount = 0;

  for (let tick = 0; tick < 30 * 45; tick += 1) {
    simulation.update(TICK_DT);
    if (tick % 2 === 0) {
      continue;
    }
    const next = createNetworkState(simulation);
    const patch = jsonRoundTrip(createStatePatch(previous, next));
    const restored = applyStatePatch(previous, patch);
    assert.deepEqual(restored, next, `战斗第 ${tick + 1} tick 的差量还原不正确`);
    fullBytes += Buffer.byteLength(JSON.stringify(next));
    patchBytes += Buffer.byteLength(JSON.stringify(patch));
    patchCount += 1;
    previous = restored;
  }

  const ratio = patchBytes / Math.max(1, fullBytes);
  assert(ratio < 0.7, `战斗差量体积收益不足：${(ratio * 100).toFixed(1)}%`);
  console.log(
    `网络状态差量校验通过：${patchCount} 帧，差量原始体积为全量的 ${(ratio * 100).toFixed(1)}%。`,
  );
}

basicStructureCheck();
stableEntityOrderCheck();
noChangeCheck();
malformedPatchCheck();
quantizationCheck();
battleSequenceCheck();
