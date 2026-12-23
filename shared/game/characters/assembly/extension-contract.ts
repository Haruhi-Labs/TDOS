import type { CharacterExtension, ActiveSkills, BattlePart, Meta, Phase, FlagshipPort, SubPort } from "./types.js";
type Callback = (...args: never[]) => unknown;
type HookPart = { hooks?: Record<string, readonly [number, Callback][] | undefined> };
type HookEntry = { order: number; run: (...args: unknown[]) => unknown };

/**
 * 声明是普通对象，不持有可写世界状态；仅填写实际需要的扩展点。
 * timedAttributes: [[顺序, {until: 截止字段, multipliers: 属性倍率表}]]，仅数据。
 * statusEffects: [[顺序, (ship, {add, timed}) => void]]，只读投影。
 * ship.hooks / createTeam().hooks: [[顺序, 函数]]，消费语义见 ship-effects.js。
 * createBattle().operations: {名称: {phases: {阶段: 顺序}, run(dt)}}。
 * activeSkills / rules / queries / projectShip / projectTeam 见角色导航。
 * 顺序只用于同一钩子或阶段内排序，冲突立即拒绝；不依赖注册数组次序。
 */
// 阶段语义固定；角色只声明阶段内的确定顺序，不拥有调度器或其他角色实例。
export const BATTLE_PHASES = Object.freeze(["beforeAi", "afterTeams", "afterHull", "beforeVisibility", "beforeBeams", "afterVisuals"] as const);
export const SHIP_HOOKS = Object.freeze(["initialize", "clearControl", "clearPositive", "hasNegative", "clearNegative", "expireMarks", "registerClawHit", "advanceMovement", "prepareShotDamage", "onProjectileHit", "castExclusiveSubSkill", "consumeBarrierRam"]);
export const TEAM_HOOKS = Object.freeze(["initializeMembers", "clearPositive", "afterMovement"]);

export function compileHooks(parts: readonly HookPart[], allowed: readonly string[]) {
  const hooks: Record<string, HookEntry[]> = Object.fromEntries(allowed.map((key) => [key, []]));
  for (const part of parts) for (const [name, entries] of Object.entries(part.hooks || {})) {
    if (!Object.hasOwn(hooks, name)) throw new Error(`未声明的角色钩子：${name}`);
    for (const [order, run] of entries!) {
      if (!Number.isFinite(order) || typeof run !== "function" || hooks[name].some((entry) => entry.order === order)) throw new Error(`角色钩子顺序冲突：${name}`);
      hooks[name].push({ order, run } as HookEntry);
    }
  }
  for (const entries of Object.values(hooks)) { entries.sort((a, b) => a.order - b.order); Object.freeze(entries); }
  return Object.freeze({
    all: (name: string, ...args: unknown[]) => hooks[name].map(({ run }) => run(...args)),
    some: (name: string, ...args: unknown[]) => hooks[name].some(({ run }) => run(...args)),
    first<Result>(name: string, fallback: Result, ...args: unknown[]): Result {
      for (const { run } of hooks[name]) { const result = run(...args); if (result !== null && result !== undefined) return result as Result; }
      return fallback;
    },
    reduce(name: string, value: number, ...args: unknown[]): number { for (const { run } of hooks[name]) value = run(value, ...args) as number; return value; },
  });
}

// 普通定时属性只声明数据；在既有定时增益阶段按明确顺序相乘，不执行角色回调。
export function compileTimedAttributes(extensions: readonly CharacterExtension[]) {
  const entries = extensions.flatMap((extension) => extension.timedAttributes || []);
  const orders = new Set<number>();
  const keys = new Set(["speed", "turnRate", "accel", "range", "vision", "damage", "fireRate"]);
  return Object.freeze(entries.map(([order, { until, multipliers }]) => {
    if (!Number.isFinite(order) || orders.has(order)) throw new Error("定时属性顺序冲突");
    orders.add(order);
    if (typeof until !== "string" || !until || !multipliers || typeof multipliers !== "object") throw new Error("定时属性需要截止字段与倍率表");
    for (const [key, value] of Object.entries(multipliers)) {
      if (!keys.has(key) || !Number.isFinite(value) || value <= 0) throw new Error(`无效的定时属性倍率：${key}`);
    }
    return Object.freeze({ order, until, multipliers: Object.freeze({ ...multipliers }) });
  }).sort((a, b) => a.order - b.order));
}

export function composeCapabilities<Capabilities extends object>(parts: readonly { capabilities?: object }[]): Readonly<Capabilities> {
  const result: Capabilities = Object.create(null);
  for (const part of parts) for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(part.capabilities || {}))) {
    if (Object.hasOwn(result, key)) throw new Error(`角色能力重复：${key}`);
    Object.defineProperty(result, key, descriptor);
  }
  return Object.freeze(result);
}

export function compileBattle(parts: readonly BattlePart[]) {
  const operations: Record<string, (dt?: number) => void> = Object.create(null);
  const phases: Record<string, {name: string; order: number}[]> = Object.fromEntries(BATTLE_PHASES.map((name) => [name, []]));
  for (const part of parts) for (const [name, operation] of Object.entries(part.operations || {})) {
    if (Object.hasOwn(operations, name)) throw new Error(`角色操作重复：${name}`);
    operations[name] = operation.run as (dt?: number) => void;
    for (const [phase, order] of Object.entries(operation.phases)) {
      if (!Object.hasOwn(phases, phase)) throw new Error(`未声明的角色阶段：${phase}`);
      if (!Number.isFinite(order) || phases[phase].some((entry) => entry.order === order)) throw new Error(`角色阶段顺序冲突：${phase}`);
      phases[phase].push({ name, order });
    }
  }
  const schedule = Object.freeze(Object.fromEntries(Object.entries(phases).map(([phase, entries]) => [phase, Object.freeze(entries.sort((a, b) => a.order - b.order).map((entry) => entry.name))])));
  const initialize = compileHooks(parts.map((part) => ({ hooks: part.initialize ? { initialize: part.initialize } : {} })), ["initialize"]);
  return Object.freeze({
    schedule,
    initialize: () => initialize.all("initialize"),
    advance(phase: Phase, dt: number) {
      if (!Object.hasOwn(schedule, phase)) throw new Error(`未声明的角色阶段：${phase}`);
      for (const name of schedule[phase]) operations[name](dt);
    },
    run(name: string) {
      if (!Object.hasOwn(operations, name)) throw new Error(`未声明的角色操作：${name}`);
      return operations[name]();
    },
  });
}

export function projectExtensions<Key extends "projectShip" | "projectTeam" | "effects">(extensions: readonly Partial<Record<Key, (entity: never) => object>>[], kind: Key, entity?: object) {
  const fields: Record<string, unknown> = {};
  for (const extension of extensions) {
    const project = extension[kind];
    if (!project) continue;
    for (const [key, value] of Object.entries(project(entity as never))) {
      if (Object.hasOwn(fields, key)) throw new Error(`角色投影字段重复：${key}`);
      fields[key] = value;
    }
  }
  return fields;
}

export function compileActiveSkills(extensions: readonly CharacterExtension[]) {
  const entries = new Map<string, ActiveSkills>();
  for (const extension of extensions) {
    if (entries.has(extension.id)) throw new Error(`角色编号重复：${extension.id}`);
    const skills = extension.activeSkills || {};
    for (const [slot, execute] of Object.entries(skills)) {
      if (!["flagship", "sub"].includes(slot) || typeof execute !== "function") throw new Error(`未声明的主动技能槽位：${slot}`);
    }
    entries.set(extension.id, Object.freeze({ ...skills }));
  }
  return Object.freeze({
    execute<Slot extends keyof ActiveSkills>(slot: Slot, id: string, port: {flagship: FlagshipPort; sub: SubPort}[Slot], meta: Meta): boolean {
      if (!["flagship", "sub"].includes(slot)) throw new Error(`未声明的主动技能槽位：${slot}`);
      const execute = entries.get(id)?.[slot];
      return execute ? execute(port as FlagshipPort & SubPort, meta) : false;
    },
  });
}
