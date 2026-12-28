import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import * as SecureStore from "expo-secure-store";
import { en, type StringKey, type Strings } from "./en";
import { hi } from "./hi";
import { kn } from "./kn";
import { te } from "./te";

/**
 * F5.4: app language (English, Kannada, Hindi, Telugu) behind a setting on the Profile tab.
 *
 * No library: typed dictionaries and a lookup. `Strings` forces every language to have
 * every key, so tsc fails on a missing translation. Gig titles, chats and names the server
 * sends stay as people wrote them; only Gigssy's own words change.
 *
 * Screens use `useT()` (re-renders on change). Code outside React (error messages) uses
 * `translate()`, which reads the language the provider last set.
 */
export type Lang = "en" | "kn" | "hi" | "te";
export type { StringKey } from "./en";

export const LANGUAGES: { code: Lang; native: string; english: string }[] = [
  { code: "en", native: "English", english: "English" },
  { code: "kn", native: "ಕನ್ನಡ", english: "Kannada" },
  { code: "hi", native: "हिन्दी", english: "Hindi" },
  { code: "te", native: "తెలుగు", english: "Telugu" },
];

const DICTS: Record<Lang, Strings> = { en, kn, hi, te };
const KEY = "gigssy.language";

export type Vars = Record<string, string | number>;

/** Pure lookup: unknown language -> English; `{name}` filled from vars; a missing var stays visible. */
export function translateIn(lang: Lang, key: StringKey, vars?: Vars): string {
  const text = (DICTS[lang] ?? en)[key] ?? en[key];
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}

export const isLang = (v: unknown): v is Lang => v === "en" || v === "kn" || v === "hi" || v === "te";

let current: Lang = "en";
/** For code outside React (friendlyMessage). Screens should prefer useT(). */
export const translate = (key: StringKey, vars?: Vars) => translateIn(current, key, vars);

/** Kannada and Hindi vowel signs sit above and below the line: give them more room. */
export const LINE_HEIGHT_SCALE: Record<Lang, number> = { en: 1, kn: 1.3, hi: 1.25, te: 1.3 };

interface LanguageValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  /** Nothing saved on this phone yet: ask once, before sign-in. Null while the phone is being read. */
  mustChoose: boolean | null;
  t: (key: StringKey, vars?: Vars) => string;
}

const LanguageContext = createContext<LanguageValue | null>(null);

export function LanguageProvider({ children, initial }: { children: React.ReactNode; initial?: Lang }) {
  const [lang, setLangState] = useState<Lang>(initial ?? "en");
  const [mustChoose, setMustChoose] = useState<boolean | null>(initial ? false : null);
  current = lang;

  useEffect(() => {
    if (initial) return;
    SecureStore.getItemAsync(KEY)
      .then((saved) => {
        if (isLang(saved)) setLangState(saved);
        setMustChoose(!isLang(saved));
      })
      .catch(() => setMustChoose(false)); // can't read it: English, the safe default
  }, [initial]);

  const setLang = useCallback((next: Lang) => {
    current = next;
    setLangState(next);
    setMustChoose(false);
    void SecureStore.setItemAsync(KEY, next).catch(() => undefined);
  }, []);

  const value = useMemo<LanguageValue>(
    () => ({ lang, setLang, mustChoose, t: (key, vars) => translateIn(lang, key, vars) }),
    [lang, setLang, mustChoose],
  );
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

const FALLBACK: LanguageValue = { lang: "en", setLang: () => undefined, mustChoose: false, t: (key, vars) => translateIn("en", key, vars) };

/** Outside a provider (a unit test of one component) this is English and changes nothing. */
export function useT(): LanguageValue {
  return useContext(LanguageContext) ?? FALLBACK;
}
