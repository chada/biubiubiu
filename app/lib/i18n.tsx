import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { en, type MessageKey } from "@/locales/en";
import { es } from "@/locales/es";
import { ja } from "@/locales/ja";
import { ko } from "@/locales/ko";
import { zh } from "@/locales/zh";
import { idbSet } from "./idb";

export type { MessageKey };

export const LOCALES = ["en", "zh", "ja", "ko", "es"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

/** Native names, shown in the language picker. */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: "English",
  zh: "简体中文",
  ja: "日本語",
  ko: "한국어",
  es: "Español",
};
/** BCP 47 tags for <html lang> and Intl formatters. */
export const LOCALE_TAGS: Record<Locale, string> = {
  en: "en",
  zh: "zh-CN",
  ja: "ja",
  ko: "ko",
  es: "es",
};

const DICTIONARIES: Record<Locale, Record<MessageKey, string>> = { en, zh, ja, ko, es };
const COOKIE = "lang";

type Params = Record<string, string | number>;
export type Translate = (key: MessageKey, params?: Params) => string;

function isLocale(value: string | null | undefined): value is Locale {
  return !!value && (LOCALES as readonly string[]).includes(value);
}

function matchLocale(tag: string): Locale | null {
  const base = tag.trim().toLowerCase().split("-")[0];
  return isLocale(base) ? base : null;
}

/** Picks the locale from the `lang` cookie, then Accept-Language. Runs on the server. */
export function resolveLocale(request: Request): Locale {
  const cookie = request.headers.get("Cookie") ?? "";
  const fromCookie = cookie.match(/(?:^|;\s*)lang=([^;]+)/)?.[1];
  if (isLocale(fromCookie)) return fromCookie;

  const accepted = (request.headers.get("Accept-Language") ?? "")
    .split(",")
    .map((part) => {
      const [tag, q] = part.split(";q=");
      return { tag, q: q ? Number(q) : 1 };
    })
    .sort((a, b) => b.q - a.q);
  for (const { tag } of accepted) {
    const match = matchLocale(tag);
    if (match) return match;
  }
  return DEFAULT_LOCALE;
}

export function createTranslator(locale: Locale): Translate {
  const dict = DICTIONARIES[locale];
  return (key, params) => {
    const template = dict[key] ?? en[key] ?? key;
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
      name in params ? String(params[name]) : whole
    );
  };
}

/**
 * An error whose message is a translation key, so library code can throw
 * without knowing the active locale. Render it with `t.error()`.
 */
export class I18nError extends Error {
  constructor(
    readonly key: MessageKey,
    readonly params?: Params
  ) {
    super(createTranslator(DEFAULT_LOCALE)(key, params));
    this.name = "I18nError";
  }
}

interface I18nValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  t: Translate & {
    /** Message for a caught error, translating I18nErrors and falling back to `fallback`. */
    error: (err: unknown, fallback: MessageKey) => string;
  };
}

function buildValue(locale: Locale, setLocale: (locale: Locale) => void): I18nValue {
  const translate = createTranslator(locale);
  const t = Object.assign(translate, {
    error: (err: unknown, fallback: MessageKey) => {
      if (err instanceof I18nError) return translate(err.key, err.params);
      return err instanceof Error && err.message ? err.message : translate(fallback);
    },
  });
  return { locale, setLocale, t };
}

const I18nContext = createContext<I18nValue>(buildValue(DEFAULT_LOCALE, () => {}));

export function I18nProvider({ initialLocale, children }: { initialLocale: Locale; children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(initialLocale);

  useEffect(() => {
    setLocaleState(initialLocale);
  }, [initialLocale]);

  useEffect(() => {
    document.documentElement.lang = LOCALE_TAGS[locale];
    // The service worker cannot read cookies; mirror the locale for its fallback texts.
    idbSet("locale", locale).catch(() => {});
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    document.cookie = `${COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
    setLocaleState(next);
  }, []);

  const value = useMemo(() => buildValue(locale, setLocale), [locale, setLocale]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}

/** Translator for route `meta` functions, which run outside React. */
export function metaTranslator(matches: ReadonlyArray<{ id: string; loaderData?: unknown } | undefined>): Translate {
  const data = matches.find((m) => m?.id === "root")?.loaderData as { locale?: string } | undefined;
  return createTranslator(isLocale(data?.locale) ? data.locale : DEFAULT_LOCALE);
}
