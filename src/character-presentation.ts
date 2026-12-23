import { CHARACTER_DEFS, characterDefinition } from "../shared/game/characters/catalog.js";
import { characterText, getLocale, skillText, type SkillMode } from "./i18n.js";

import type { CharacterId } from "./i18n/catalog.js";
import type { CharacterCopy, CharacterField } from "./i18n/character-text.js";

export type SkillPresentation = Readonly<{
  id: string;
  name: string;
  description: string;
  type: "active" | "passive";
  cost?: number;
  cooldown?: number;
  duration?: number;
  target?: "point" | "zone" | "none";
}>;

export type CharacterPresentation = Readonly<Pick<CharacterCopy, CharacterField> & {
  id: CharacterId;
  stats: Readonly<Record<"hp" | "energy" | "speed" | "turnRate" | "vision" | "range" | "damage" | "fireRate", number>>;
  flagshipSkill: SkillPresentation;
  subSkill: SkillPresentation;
}>;

const localized = new Map<string, CharacterPresentation>();

// 语言只属于展示投影；共享规则和正在运行的舰船都不随界面语言改写。
export function characterPresentation(id: CharacterId): CharacterPresentation;
export function characterPresentation(id: string): CharacterPresentation | undefined;
export function characterPresentation(id: string) {
  const definition: CharacterPresentation | undefined = CHARACTER_DEFS[id as keyof typeof CHARACTER_DEFS];
  if (!definition) return undefined;
  const key = `${getLocale()}:${id}`;
  if (!localized.has(key)) {
    const skill = (mode: SkillMode, source: SkillPresentation) => Object.freeze({
      ...source,
      name: skillText(id, mode) || source.name,
      description: skillText(id, mode, "description") || source.description,
    });
    localized.set(key, Object.freeze({
      ...definition,
      name: characterText(id, "name") || definition.name,
      shortName: characterText(id, "shortName") || definition.shortName,
      title: characterText(id, "title") || definition.title,
      flavor: characterText(id, "flavor") || definition.flavor,
      flagshipSkill: skill("flagship", definition.flagshipSkill),
      subSkill: skill("sub", definition.subSkill),
    }));
  }
  return localized.get(key);
}

export function skillPresentation(id: string, mode: SkillMode = "flagship") {
  const character = characterPresentation(characterDefinition(id).id as CharacterId);
  return mode === "sub" ? character.subSkill : character.flagshipSkill;
}
