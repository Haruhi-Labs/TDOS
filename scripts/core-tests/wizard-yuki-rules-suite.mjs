import assert from "node:assert/strict";
import { WIZARD_YUKI_CONFIG as C } from "../../shared/game/characters/wizard-yuki/config.js";
import {
  resolveReplicatedFlagshipMeta,
  computeDivinationContact,
  planInfernoBeat,
  advanceInfernoBeat,
  infernoShockState,
  infernoShockSpeedFactor,
  infernoPulseDamageRatio,
  dueInfernoPulseIndices,
} from "../../shared/game/characters/wizard-yuki/rules.js";
import { CHARACTER_ORDER, CHARACTER_DEFS } from "../../shared/game/characters/catalog.js";

function assertNear(actual, expected, tolerance = 1e-12, message = "") {
  assert.ok(
    Math.abs(actual - expected) < tolerance,
    `${message} 期望接近 ${expected}，实际 ${actual}（误差 ${Math.abs(actual - expected)}）`,
  );
}

function assertDeeplyFrozen(value, path = "WIZARD_YUKI_CONFIG") {
  assert.equal(Object.isFrozen(value), true, `${path} 必须处于冻结状态`);
  for (const key of Object.keys(value)) {
    const child = value[key];
    if (child && typeof child === "object") {
      assertDeeplyFrozen(child, `${path}.${key}`);
    }
  }
}

function testConfigImmutability() {
  assertDeeplyFrozen(C);
  const originalHp = C.baseStats.hp;
  const originalPulse = C.inferno.laser.pulseDamageRatios.single;
  const originalSolo = [...C.flagship.soloRequiredSubIds];

  assert.throws(() => {
    C.characterId = "other";
  }, TypeError);
  assert.throws(() => {
    C.extraField = true;
  }, TypeError);
  assert.throws(() => {
    C.baseStats.hp = 999;
  }, TypeError);
  assert.throws(() => {
    C.flagship.soloRequiredSubIds.push("haruhi");
  }, TypeError);
  assert.throws(() => {
    C.flagship.guitarEncore.multipliers.damage = 2;
  }, TypeError);
  assert.throws(() => {
    C.inferno.laser.pulseDamageRatios.single = 0.2;
  }, TypeError);

  assert.equal(C.baseStats.hp, originalHp);
  assert.equal(C.inferno.laser.pulseDamageRatios.single, originalPulse);
  assert.deepEqual(C.flagship.soloRequiredSubIds, originalSolo);
}

function testReplicatedFlagshipMeta() {
  const replicableIds = CHARACTER_ORDER.filter((id) => id !== C.characterId);
  assert.equal(replicableIds.length, 9);
  for (const characterId of replicableIds) {
    const subSkill = CHARACTER_DEFS[characterId].subSkill;
    const meta = resolveReplicatedFlagshipMeta(characterId, subSkill);
    assert.equal(Object.isFrozen(meta), true);
    assert.equal(meta.sourceCharacterId, characterId);
    assert.equal(meta.type, "active");

    if (characterId === "bunny_haruhi") {
      assert.equal(meta.replicatedId, "guitar_encore");
      assert.equal(meta.target, "none");
      assert.equal(meta.cooldown, 27);
      assert.equal(meta.cost, 48);
      assert.equal(meta.requiresSoloMain, false);
      assert.equal(meta.mode, "guitar_encore");
      continue;
    }

    assert.equal(meta.replicatedId, subSkill.id);
    assert.equal(meta.target, subSkill.target);
    assert.equal(meta.cooldown, Math.round(subSkill.cooldown * 0.9 * 10) / 10);
    assert.equal(meta.cost, Math.round(subSkill.cost * 0.8));
    assert.equal(meta.requiresSoloMain, characterId === "koizumi" || characterId === "asakura");
    assert.equal(meta.mode, "direct");
  }

  assert.throws(
    () => resolveReplicatedFlagshipMeta("wizard_yuki", { id: "starring_inferno", cooldown: 12, cost: 56, target: "point" }),
    RangeError,
  );
  assert.throws(
    () => resolveReplicatedFlagshipMeta("unknown_character", { id: "x", cooldown: 10, cost: 20, target: "none" }),
    RangeError,
  );
  assert.throws(() => resolveReplicatedFlagshipMeta("haruhi", null), TypeError);
}

function testDivinationContact() {
  const worldSize = 1440;
  const source = { x: 720, y: 720 };
  const context = { worldSize, tick: 120, now: 4, scanSequence: 3 };

  const nearTarget = { id: 10, x: 840, y: 720, angle: 0, speed: 32, characterId: "haruhi" };
  const nearContact = computeDivinationContact(context, source, nearTarget);
  assert.ok(nearContact);
  assert.equal(nearContact.kind, "afterimage");
  assert.equal(nearContact.characterId, "haruhi");
  assert.equal(nearContact.horizonSeconds, 2.5);
  assert.equal(nearContact.detectedAt, 4);
  assertNear(nearContact.expiresAt, 6.4, 1e-12);

  // 附加私有 route 属性时不得改变预测输出。
  const nearWithRoute = {
    ...nearTarget,
    route: {
      p0: { x: 840, y: 720 },
      p1: { x: 100, y: 100 },
      p2: { x: 1300, y: 1300 },
    },
  };
  assert.deepEqual(computeDivinationContact(context, source, nearWithRoute), nearContact);

  // 相同种子与采样重复调用保持逐字段确定。
  assert.deepEqual(computeDivinationContact(context, source, nearTarget), nearContact);

  const exactIdentifyBoundary = computeDivinationContact(
    context,
    source,
    { id: 11, x: 960, y: 720, angle: Math.PI / 2, speed: 20, characterId: "kyon" },
  );
  assert.ok(exactIdentifyBoundary);
  assert.equal(exactIdentifyBoundary.kind, "afterimage");
  assert.equal(exactIdentifyBoundary.characterId, "kyon");

  const midTarget = { id: 12, x: 1080, y: 720, angle: Math.PI, speed: 30, characterId: "tsuruya" };
  const midContact = computeDivinationContact(context, source, midTarget);
  assert.ok(midContact);
  assert.equal(midContact.kind, "prophecy");
  assert.equal(midContact.characterId, null);

  const exactMaxBoundary = computeDivinationContact(
    context,
    source,
    { id: 13, x: 1200, y: 720, angle: 0, speed: 0, characterId: "yuki" },
  );
  assert.ok(exactMaxBoundary);
  assert.equal(exactMaxBoundary.kind, "prophecy");
  assert.equal(exactMaxBoundary.characterId, null);

  const outOfRange = computeDivinationContact(
    context,
    source,
    { id: 14, x: 1200.1, y: 720, angle: 0, speed: 30, characterId: "asakura" },
  );
  assert.equal(outOfRange, null);

  // 靠近地图边缘时起落点均被钳制到 [8, worldSize - 8]。
  const edgeContact = computeDivinationContact(
    context,
    { x: 10, y: 10 },
    { id: 15, x: 12, y: 12, angle: Math.PI * 1.25, speed: 120, characterId: "shamisen" },
  );
  assert.ok(edgeContact);
  assert.ok(edgeContact.x >= 8 && edgeContact.x <= worldSize - 8);
  assert.ok(edgeContact.y >= 8 && edgeContact.y <= worldSize - 8);
  assert.ok(edgeContact.predictedX >= 8 && edgeContact.predictedX <= worldSize - 8);
  assert.ok(edgeContact.predictedY >= 8 && edgeContact.predictedY <= worldSize - 8);
}

function testInfernoBeatCycle() {
  let count = 0;
  const expectedModes = [
    "lightning", "lightning", "laser",
    "lightning", "lightning", "laser",
    "lightning", "lightning", "laser",
    "lightning",
  ];
  const expectedBeats = [1, 2, 3, 1, 2, 3, 1, 2, 3, 1];
  for (let i = 0; i < 10; i += 1) {
    const planned = planInfernoBeat(count);
    const next = advanceInfernoBeat(count);
    assert.equal(planned.mode, expectedModes[i]);
    assert.equal(planned.beat, expectedBeats[i]);
    assert.equal(next.mode, expectedModes[i]);
    assert.equal(next.beat, expectedBeats[i]);
    assert.equal(next.enhanced, expectedModes[i] === "laser");
    assert.equal(next.castCount, i + 1);
    count = next.castCount;
  }

  assert.throws(() => planInfernoBeat(-1), RangeError);
  assert.throws(() => advanceInfernoBeat(1.5), RangeError);
}

function testInfernoShockCurve() {
  const locked = infernoShockState(10, 10.4);
  assert.equal(locked.active, true);
  assert.equal(locked.locked, true);
  assert.equal(locked.recovering, false);
  assert.equal(locked.stopsFlight, true);
  assert.equal(locked.speedFactor, 0);
  assert.equal(infernoShockSpeedFactor(locked, 10.4, false), 0);
  assert.equal(infernoShockSpeedFactor(locked, 10.4, true), 1);

  const midRecovery = infernoShockState(10, 12.25);
  assert.equal(midRecovery.active, true);
  assert.equal(midRecovery.locked, false);
  assert.equal(midRecovery.recovering, true);
  assert.equal(midRecovery.stopsFlight, false);
  assertNear(midRecovery.speedFactor, 0.5, 1e-12);
  assertNear(infernoShockSpeedFactor(midRecovery, 12.25, false), 0.5, 1e-12);
  assert.equal(infernoShockSpeedFactor(midRecovery, 12.25, true), 1);

  const expired = infernoShockState(10, 13.5);
  assert.equal(expired.active, false);
  assert.equal(expired.speedFactor, 1);
  assert.equal(infernoShockSpeedFactor(expired, 13.5, false), 1);
}

function collectPulsesWithDeltas(deltas) {
  let elapsed = 0;
  const collected = [];
  for (const dt of deltas) {
    const next = elapsed + dt;
    collected.push(...dueInfernoPulseIndices(elapsed, next));
    elapsed = next;
  }
  return collected;
}

function testInfernoLaserPulsesAndRatios() {
  assert.equal(infernoPulseDamageRatio(0), 0);
  assert.equal(infernoPulseDamageRatio(1), 0.045);
  assert.equal(infernoPulseDamageRatio(2), 0.038);
  assert.equal(infernoPulseDamageRatio(3), 0.032);
  assert.equal(infernoPulseDamageRatio(5), 0.032);

  assertNear(infernoPulseDamageRatio(1) * 6, 0.27, 1e-12, "单舰6跳总伤害比例");
  assertNear(infernoPulseDamageRatio(2) * 6, 0.228, 1e-12, "双舰6跳总伤害比例");
  assertNear(infernoPulseDamageRatio(3) * 6, 0.192, 1e-12, "三舰及以上6跳总伤害比例");

  // 30Hz 逐帧推进 3.0s。
  const frameDeltas = Array.from({ length: 90 }, () => 1 / 30);
  assert.deepEqual(collectPulsesWithDeltas(frameDeltas), [0, 1, 2, 3, 4, 5]);

  // 确定性随机合法分片推进 3.0s。
  let seed = 42;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x1_0000_0000;
  };
  const irregularDeltas = [];
  let sum = 0;
  while (sum < 3.0 - 1e-12) {
    const step = Math.min(3.0 - sum, 0.01 + nextRand() * 0.45);
    irregularDeltas.push(step);
    sum += step;
  }
  assert.deepEqual(collectPulsesWithDeltas(irregularDeltas), [0, 1, 2, 3, 4, 5]);

  // 单次跨满区间与空区间检查。
  assert.deepEqual(dueInfernoPulseIndices(0, 3.0), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(dueInfernoPulseIndices(0.5, 0.5), []);
  assert.deepEqual(dueInfernoPulseIndices(1.0, 0.5), []);
}

export function runWizardYukiRulesSuite() {
  testConfigImmutability();
  testReplicatedFlagshipMeta();
  testDivinationContact();
  testInfernoBeatCycle();
  testInfernoShockCurve();
  testInfernoLaserPulsesAndRatios();
}
