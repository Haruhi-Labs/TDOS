import { CHARACTER_TEXT as BASE_CHARACTER_TEXT, type CharacterCopy } from "./character-text.js";
import { BUNNY_CHARACTER_TEXT } from "./bunny-haruhi-text.js";
import { EN_MESSAGES } from "./messages-en.js";
import { JA_MESSAGES } from "./messages-ja.js";

type CatalogLocale = keyof typeof BASE_CHARACTER_TEXT;
export type CharacterId = keyof typeof BASE_CHARACTER_TEXT.zh | "bunny_haruhi";
type CharacterCatalog = Record<CharacterId, CharacterCopy> & Record<string, CharacterCopy | undefined>;

export const CHARACTER_TEXT = Object.fromEntries(Object.entries(BASE_CHARACTER_TEXT)
  .map(([locale, characters]) => [locale, { ...characters, bunny_haruhi: BUNNY_CHARACTER_TEXT[locale as CatalogLocale] }])) as Record<CatalogLocale, CharacterCatalog>;

type LiteralKeys<Dictionary> = keyof {
  [Key in keyof Dictionary as string extends Key ? never : Key]: Dictionary[Key];
};
export type MessageKey = LiteralKeys<typeof EN_MESSAGES> | LiteralKeys<typeof JA_MESSAGES>;
type Messages = Partial<Record<MessageKey, string>> & Record<string, string | undefined>;
export const MESSAGES: Record<Exclude<CatalogLocale, "zh">, Messages> = {
  ja: JA_MESSAGES,
  en: EN_MESSAGES,
};
