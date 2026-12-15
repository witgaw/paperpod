import en from "./en.json";
import pl from "./pl.json";

export type Lang = "en" | "pl";
export type MessageKey = keyof typeof en;

export const messages: Record<Lang, Record<MessageKey, string>> = { en, pl };

/** Polish for any BCP 47 tag whose primary language subtag is "pl", English otherwise. */
export function pickLanguage(tag: string | undefined): Lang {
  const primary = tag?.split(/[-_]/, 1)[0]?.toLowerCase();
  return primary === "pl" ? "pl" : "en";
}

export function translator(lang: Lang): (key: MessageKey) => string {
  return (key) => messages[lang][key];
}
