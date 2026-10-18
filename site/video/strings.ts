// The site's strings (site/src/i18n), merged over English as site/build.mjs does.
import en from "../src/i18n/en.mjs";
import es from "../src/i18n/es.mjs";
import ja from "../src/i18n/ja.mjs";
import ko from "../src/i18n/ko.mjs";
import zh from "../src/i18n/zh.mjs";
import type { Locale } from "@/lib/i18n";

const all = { en, es, ja, ko, zh } as Record<Locale, unknown>;

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
function merge(base: unknown, over: unknown): unknown {
  if (over === undefined) return base;
  if (Array.isArray(base) && Array.isArray(over)) return over.map((item, i) => merge(base[i], item));
  if (isObject(base) && isObject(over)) return Object.fromEntries(Object.keys(base).map((k) => [k, merge(base[k], over[k])]));
  return over;
}

export type Strings = typeof en;

export function strings(locale: Locale): Strings {
  return merge(en, all[locale]) as Strings;
}
