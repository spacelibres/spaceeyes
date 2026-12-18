import messages from "./messages.json" with { type: "json" };
import palettes from "./palettes.json" with { type: "json" };

// VI v1.5.34 palette-tokens.json and vi.spacelibre.cn i18n-data.js (scheme names).
export { messages, palettes };
export type Language = keyof typeof messages;
export const languages = Object.keys(messages) as Language[];
export function resolveLanguage(tags: readonly string[]): Language {
  for (const tag of tags) {
    const normalized = tag.toLowerCase().replaceAll("_", "-");
    const base = normalized.split("-")[0];
    if (base === "zh")
      return /-(hant|tw|hk|mo)\b/.test(normalized) ? "zh-TW" : "zh-CN";
    if (languages.includes(base as Language)) return base as Language;
  }
  return "en";
}
export function direction(language: Language) {
  return ["ar", "he", "fa"].includes(language) ? "rtl" : "ltr";
}
export function paletteIndex(value: string | null) {
  const index = Number(value);
  return Number.isInteger(index) && index >= 0 && index < palettes.length
    ? index
    : 0;
}
