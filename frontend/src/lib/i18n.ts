import kk from "./locales/kk.json";
import ru from "./locales/ru.json";
import contentKk from "./locales/content.kk.json";
import contentRu from "./locales/content.ru.json";
import tracksKk from "./locales/tracks.kk.json";
import tracksRu from "./locales/tracks.ru.json";

export const UI_LANGUAGES = { en: "English", kk: "Қазақша", ru: "Русский" };
export type UiLanguage = keyof typeof UI_LANGUAGES;
const KEY = "worldofcodes-ui-language";
const dictionaries: Record<string, Record<string, string>> = {
  kk: { ...tracksKk, ...contentKk, ...kk },
  ru: { ...tracksRu, ...contentRu, ...ru },
};

function stored(): UiLanguage {
  try {
    const value = globalThis.localStorage?.getItem(KEY);
    return value === "kk" || value === "ru" ? value : "en";
  } catch {
    return "en";
  }
}

export const uiLanguage = stored();
if (typeof document !== "undefined") document.documentElement.lang = uiLanguage;

/** English text is the key; a missing translation falls back to it. */
export function t(text: string, ...values: unknown[]): string {
  const translated = dictionaries[uiLanguage]?.[text] ?? text;
  if (!values.length) return translated;
  return translated.replace(/\{(\d+)\}/g, (_, index) => String(values[Number(index)] ?? ""));
}

// Reloading keeps module-level labels (routes, error tables) in the chosen language.
export function setUiLanguage(language: UiLanguage) {
  try {
    globalThis.localStorage?.setItem(KEY, language);
  } catch {
    return;
  }
  location.reload();
}
