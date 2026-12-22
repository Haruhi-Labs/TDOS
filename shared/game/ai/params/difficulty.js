// 以下决策覆盖仅用于教程和显式规则策略对照。游戏四档使用舰队模型，节奏见 policy/fleet/pace.js。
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

// 仅简单档降低舰船血量和伤害，所有档位沿用玩家自动火控。
const fair = Object.freeze({ statMult: 1, focusLowHp: false });
export const AI_HANDICAPS = Object.freeze({
  easy: Object.freeze({ statMult: 0.8, focusLowHp: false }),
  normal: fair,
  hard: fair,
  master: fair,
});

export const DEFAULT_AI_DIFFICULTY = "master";

export const AI_DIFFICULTY_IDS = Object.freeze(Object.keys(AI_HANDICAPS));

export function isValidAiDifficulty(level) {
  return typeof level === "string" && Object.hasOwn(AI_DIFFICULTY_OVERLAYS, level);
}

export function normalizeAiDifficulty(level) {
  return isValidAiDifficulty(level) ? level : DEFAULT_AI_DIFFICULTY;
}

export function aiHandicapFor(level) {
  return AI_HANDICAPS[normalizeAiDifficulty(level)];
}
