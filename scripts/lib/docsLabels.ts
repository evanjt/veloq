/**
 * The app labels the docs name, and the check that each one resolves.
 *
 * A docs page names an app label by its locale key, `{{label KEY}}`, so the wording the app shows
 * is the one the page shows, and a renamed key is found by the check rather than read by a
 * reader. A key resolves to the first string the page's locale holds, following the locale's
 * fallback chain in src/i18n/types.ts, which always ends at English. A key that resolves in no
 * bundle of that chain, or names a group of labels rather than one, is a problem naming the page.
 *
 * The docs pages are the ones checkDocLabels reads, under PAGES_DIR, and the bundles are the app's
 * own files under LOCALES_DIR.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { LOCALE_FALLBACKS, type SupportedLocale } from '../../src/i18n/types';
import { PAGES_DIR } from './docsFacts';

/** How a page names a label. The word and the key are parted by a space, as for a fact. */
export const LABEL_TOKEN = /\{\{label ([^}\s]+)\}\}/g;

/** The app's locale bundles, one JSON file per locale tag. */
export const LOCALES_DIR = 'src/i18n/locales';

/** The locale the root docs pages are in, and the one every chain ends at. */
const REFERENCE: SupportedLocale = 'en-GB';

/**
 * The language folders under PAGES_DIR and the app locale each one's labels come from. The keys
 * are the folder names, which mirror DOCS_LOCALES in site/astro.config.mjs. A page outside a
 * folder is in English.
 */
export const DOCS_LABEL_LOCALE: Record<string, SupportedLocale> = {
  da: 'da',
  de: 'de-DE',
  es: 'es',
  fr: 'fr',
  it: 'it',
  nl: 'nl',
  pl: 'pl',
  pt: 'pt-BR',
  ja: 'ja',
  zh: 'zh-Hans',
};

/** A docs page: its path from the repository root, and its text. */
export interface DocPage {
  path: string;
  body: string;
}

/** Each locale tag's bundle, as the JSON it is read from. */
export type LabelBundles = Record<string, unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** The app locale a page's labels come from, from the folder the page sits in. */
export function pageLocale(path: string): SupportedLocale {
  const within = path.startsWith(`${PAGES_DIR}/`) ? path.slice(PAGES_DIR.length + 1) : path;
  const parts = within.split('/');
  if (parts.length < 2) return REFERENCE;
  return DOCS_LABEL_LOCALE[parts[0] ?? ''] ?? REFERENCE;
}

/** The bundles to read for a locale, most specific first, ending at English. */
export function labelChain(locale: SupportedLocale): string[] {
  return [...(LOCALE_FALLBACKS[locale] ?? [locale, REFERENCE])];
}

/** The string a dotted key names in one bundle, or undefined when it names none or a group. */
function stringAt(bundle: unknown, key: string): string | undefined {
  const value = key
    .split('.')
    .reduce<unknown>((at, part) => (isRecord(at) ? at[part] : undefined), bundle);
  return typeof value === 'string' ? value : undefined;
}

/** The label a key resolves to in a locale, following its fallback chain. */
export function resolveLabel(
  key: string,
  locale: SupportedLocale,
  bundles: LabelBundles
): string | undefined {
  for (const tag of labelChain(locale)) {
    const label = stringAt(bundles[tag], key);
    if (label !== undefined) return label;
  }
  return undefined;
}

/**
 * The text of the page at `path` with every `{{label KEY}}` replaced by the label in the page's
 * language. A key that resolves in no bundle of its chain throws, naming the page, as the check does.
 */
export function substituteLabels(text: string, path: string, bundles: LabelBundles): string {
  const locale = pageLocale(path);
  return text.replace(LABEL_TOKEN, (_, key: string) => {
    const label = resolveLabel(key, locale, bundles);
    if (label === undefined) {
      throw new Error(
        `${path}: {{label ${key}}} names no label in ${locale} or the locales it falls back to`
      );
    }
    return label;
  });
}

/** Every label key a page names that does not resolve, once per page and key. */
export function labelProblems(pages: DocPage[], bundles: LabelBundles): string[] {
  const problems: string[] = [];
  for (const page of pages) {
    const locale = pageLocale(page.path);
    const keys = new Set([...page.body.matchAll(LABEL_TOKEN)].map(([, key = '']) => key));
    for (const key of keys) {
      if (resolveLabel(key, locale, bundles) === undefined) {
        problems.push(
          `${page.path}: {{label ${key}}} names no label in ${locale} or the locales it falls back to`
        );
      }
    }
  }
  return problems;
}

/** Every Markdown page under PAGES_DIR, with its path from the root. */
export function readPages(root: string): DocPage[] {
  const out: DocPage[] = [];
  const visit = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir).sort()) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) visit(path);
      else if (/\.mdx?$/.test(entry)) {
        out.push({
          path: relative(root, path).split(sep).join('/'),
          body: readFileSync(path, 'utf8'),
        });
      }
    }
  };
  visit(join(root, PAGES_DIR));
  return out;
}

/** Every bundle under LOCALES_DIR, keyed by its locale tag. */
export function readBundles(root: string): LabelBundles {
  const dir = join(root, LOCALES_DIR);
  if (!existsSync(dir)) return {};
  return Object.fromEntries(
    readdirSync(dir)
      .filter((entry) => entry.endsWith('.json'))
      .sort()
      .map((entry) => [
        entry.slice(0, -'.json'.length),
        JSON.parse(readFileSync(join(dir, entry), 'utf8')) as unknown,
      ])
  );
}

/** Everything wrong between the docs' label keys and the app's bundles, read from `root`. */
export function checkDocLabels(root: string): string[] {
  return labelProblems(readPages(root), readBundles(root));
}
