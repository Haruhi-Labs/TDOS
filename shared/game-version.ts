import release from "./release.json" with { type: "json" };

export type GameVersion = `v${number}.${number}` | `v${number}.${number}.${number}`;
export type GameVersionLabels = Readonly<Record<"zh" | "en" | "ja", string>>;

// 公开版本由正式发版改变；热更新只改变部署构建标识。
export const GAME_VERSION = release.version as GameVersion;
export const PUBLISHED_GAME_VERSIONS = Object.freeze([GAME_VERSION, ...(release.previousVersions || []) as GameVersion[]]);
export const GAME_VERSION_LABELS: GameVersionLabels = Object.freeze(release.labels);
export const UNVERSIONED_GAME_VERSION = "unversioned";

export function normalizeGameVersion(value: unknown): GameVersion | typeof UNVERSIONED_GAME_VERSION {
  return typeof value === "string" && /^v\d+\.\d+(?:\.\d+)?$/.test(value) && value.length <= 40
    ? value as GameVersion : UNVERSIONED_GAME_VERSION;
}
