// 单人难度由两部分组成：
//  1. AI 决策参数的覆盖层——只影响 AI 怎么想：
//     reactionMult 放大感知延迟，AI 看到并响应玩家动作更慢；
//     replanMult   放大改航间隔，AI 调整走位更不勤；
//     advancedCounterplay 困难以上才启用针对技能的高级反制（破盾编组、躲避视野波净化等）。
//  2. 对局级让分——属于规则层，由 MatchSimulation 写入 AI 所控舰队，与决策无关：
//     statMult    舰队数值缩放（血量与伤害）；
//     focusLowHp  仅历史规则回放使用的集火开关。可选难度均与玩家同样取最近目标。
// 极限由强化学习控制，master 的规则参数只供调试对照和离线训练使用。

// 反应约 0.37 秒，改航约 2.3 到 3.7 秒。
const normalOverlay = Object.freeze({
  difficulty: Object.freeze({ reactionMult: 4.5, replanMult: 1.7 }),
  features: Object.freeze({ advancedCounterplay: false }),
});

export const AI_DIFFICULTY_OVERLAYS = Object.freeze({
  // 反应约 0.75 秒、峰值约 1.4 秒，改航约 3.2 到 5.2 秒：迟钝
  easy: Object.freeze({
    difficulty: Object.freeze({ reactionMult: 9.0, replanMult: 2.4 }),
    features: Object.freeze({ advancedCounterplay: false }),
  }),
  normal: normalOverlay,
  // 反应约 0.18 秒
  hard: Object.freeze({
    difficulty: Object.freeze({ reactionMult: 2.2, replanMult: 1.25 }),
    features: Object.freeze({ advancedCounterplay: true }),
  }),
  // 满状态 AI：反应最快
  master: Object.freeze({
    difficulty: Object.freeze({ reactionMult: 1.0, replanMult: 1.0 }),
    features: Object.freeze({ advancedCounterplay: true }),
  }),
});

export const AI_HANDICAPS = Object.freeze({
  easy: Object.freeze({ statMult: 0.8, focusLowHp: false }), // 数值×0.8：脆
  normal: Object.freeze({ statMult: 1.0, focusLowHp: false }),
  hard: Object.freeze({ statMult: 1.2, focusLowHp: false }), // 数值×1.2：更肉更痛
  master: Object.freeze({ statMult: 1.0, focusLowHp: false }),
});

export type AiDifficulty = keyof typeof AI_DIFFICULTY_OVERLAYS;

export const DEFAULT_AI_DIFFICULTY = "master";

export const AI_DIFFICULTY_IDS = Object.freeze(Object.keys(AI_HANDICAPS) as AiDifficulty[]);

export function isValidAiDifficulty(level: unknown): level is AiDifficulty {
  return typeof level === "string" && Object.hasOwn(AI_DIFFICULTY_OVERLAYS, level);
}

export function normalizeAiDifficulty(level: unknown) {
  return isValidAiDifficulty(level) ? level : DEFAULT_AI_DIFFICULTY;
}

export function aiHandicapFor(level: unknown) {
  return AI_HANDICAPS[normalizeAiDifficulty(level)];
}
