type Pairs = readonly (readonly [string, string])[];
type Target = Readonly<{ id: number }>;
export interface PurgePort {
  hostilePairs?(): Pairs;
  friendlyPairs?(): Pairs;
  targets(sourceSeat: string, targetSeat: string): readonly Target[];
  clearNegative(target: Target): boolean;
  clearPositive(seat: string, target: Target): boolean;
  present(target: Target, friendly: boolean): void;
}

const LEGACY_HOSTILE_PAIRS = Object.freeze([
  Object.freeze(["A", "B"] as const),
  Object.freeze(["B", "A"] as const),
]);
const LEGACY_FRIENDLY_PAIRS = Object.freeze([
  Object.freeze(["A", "A"] as const),
  Object.freeze(["B", "B"] as const),
]);

// 波带阶段只消费目标查询与效果操作，不持有对局、舰队或可写角色组件。
export function resolveVisionWavePurges(port: PurgePort) {
  const hostilePairs = typeof port.hostilePairs === "function" ? port.hostilePairs() : LEGACY_HOSTILE_PAIRS;
  const friendlyPairs = typeof port.friendlyPairs === "function" ? port.friendlyPairs() : LEGACY_FRIENDLY_PAIRS;

  // 必须在任何净化前固定全部命中；清掉一方波带不能抹掉它本帧已扫到的目标。
  const hostileSamples = hostilePairs.map(([sourceSeat, targetSeat]) => ({
    targetSeat,
    targets: port.targets(sourceSeat, targetSeat),
  }));
  const friendlySamples = friendlyPairs.map(([sourceSeat, targetSeat]) => port.targets(sourceSeat, targetSeat));

  for (const targets of friendlySamples) {
    for (const target of targets) {
      if (port.clearNegative(target)) port.present(target, true);
    }
  }
  for (const { targetSeat, targets } of hostileSamples) {
    for (const target of targets) {
      if (port.clearPositive(targetSeat, target)) port.present(target, false);
    }
  }
}
