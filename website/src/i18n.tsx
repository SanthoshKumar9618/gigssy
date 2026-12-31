import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import { CATEGORY_LINES } from "./categoryLines";
import { CATEGORY_NAMES, WORDS } from "./words";
import { HELP_WORDS } from "./wordsHelp";

export const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "hi", name: "हिन्दी" },
  { code: "kn", name: "ಕನ್ನಡ" },
  { code: "te", name: "తెలుగు" },
] as const;

export type Lang = (typeof LANGUAGES)[number]["code"];
export type Text = keyof typeof WORDS | keyof typeof HELP_WORDS;
type Vars = Record<string, string | number>;

const COLUMN = { hi: 0, kn: 1, te: 2 } as const;
const TABLE: Record<Text, readonly [string, string, string]> = { ...WORDS, ...HELP_WORDS };
const KEY = "gigssy.language";
const FONTS = { hi: "Anek+Devanagari", kn: "Anek+Kannada", te: "Anek+Telugu" } as const;

export function translate(lang: Lang, text: Text, vars: Vars = {}): string {
  const words: string = lang === "en" ? text : TABLE[text][COLUMN[lang]];
  return words.replace(/\{(\w+)\}/g, (whole, name: string) => (name in vars ? String(vars[name]) : whole));
}

const isLang = (value: unknown): value is Lang => LANGUAGES.some((l) => l.code === value);

/** A shared link (?lang=hi), then the last choice, then the browser's language, then English. */
function firstLang(): Lang {
  const asked = new URLSearchParams(window.location.search).get("lang");
  if (isLang(asked)) return asked;
  try {
    const saved = localStorage.getItem(KEY);
    if (isLang(saved)) return saved;
  } catch {
    // storage is switched off: go on without it
  }
  return navigator.languages.map((l) => l.slice(0, 2)).find(isLang) ?? "en";
}

interface Language {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (text: Text, vars?: Vars) => string;
}

const LanguageContext = createContext<Language | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setState] = useState<Lang>(firstLang);
  const setLang = useCallback((next: Lang) => {
    setState(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // not kept for the next visit
    }
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
    if (lang === "en" || document.getElementById(`font-${lang}`)) return;
    const font = document.createElement("link");
    font.id = `font-${lang}`;
    font.rel = "stylesheet";
    font.href = `https://fonts.googleapis.com/css2?family=${FONTS[lang]}:wght@400;600;700&display=swap`;
    document.head.append(font);
  }, [lang]);
  const value = useMemo<Language>(
    () => ({ lang, setLang, t: (text, vars) => translate(lang, text, vars) }),
    [lang, setLang]
  );
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage(): Language {
  const value = useContext(LanguageContext);
  if (!value) throw new Error("LanguageProvider is missing");
  return value;
}

/** A sentence whose [marked] words are a link. */
export function LinkText({ text, to }: { text: Text; to: string }) {
  const [before, label, after] = useLanguage().t(text).split(/[[\]]/);
  return (
    <>
      {before}
      {to.startsWith("/") ? <Link to={to}>{label}</Link> : <a href={to}>{label}</a>}
      {after}
    </>
  );
}

export function categoryText(lang: Lang, category: { code: string; name: string }) {
  const name = lang === "en" ? category.name : (CATEGORY_NAMES[category.code]?.[COLUMN[lang]] ?? category.name);
  return { name, line: CATEGORY_LINES[category.code]?.[lang === "en" ? 0 : COLUMN[lang] + 1] };
}
