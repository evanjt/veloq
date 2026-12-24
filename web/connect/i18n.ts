// The page's language: the browser's language list resolved through the app's
// own fallback chains, one chunk fetched for the one locale chosen, and
// i18next started over it.

import { createInstance, type i18n, type Resource } from 'i18next';
import { initReactI18next } from 'react-i18next';

import { resolveLocaleChain } from '../../src/i18n/resolveLocale';
import type { SupportedLocale } from '../../src/i18n/types';
import { setNumberLocale } from './format';
import { readStored, STORAGE_KEYS, writeStored } from './storage';
import namespaces from './namespaces.json';

/** The namespaces a chunk holds; the build writes the same list into each. */
export const NAMESPACES: readonly string[] = namespaces;

/** What the page needs from the browser, so it runs without one. */
export type LocaleEnv = {
  languages: readonly string[];
  /** The chunk path for each supported tag, as the build wrote it into the page. */
  chunks: Readonly<Record<string, string>>;
  /** The chunk for the namespaces a page reads once it draws, fetched after the first open. */
  deferredChunks?: Readonly<Record<string, string>>;
  fetchJson: (path: string) => Promise<Record<string, never>>;
  setLanguage: (tag: string) => void;
  /** The tag the athlete chose on an earlier visit, if any. */
  stored: () => string | null;
  /** Keeps the athlete's choice for the next visit. */
  store: (tag: string) => void;
};

/** The storage key the athlete's choice is kept under. */
const LANGUAGE_KEY = STORAGE_KEYS.language.key;

/** Every locale the app ships, each by its own name. */
export const LANGUAGE_NAMES: Readonly<Record<SupportedLocale, string>> = {
  da: 'Dansk',
  'de-CH': 'Deutsch (CH)',
  'de-DE': 'Deutsch (DE)',
  'en-AU': 'English (AU)',
  'en-GB': 'English (GB)',
  'en-US': 'English (US)',
  'es-419': 'Español (Latinoamérica)',
  'es-ES': 'Español (España)',
  es: 'Español',
  fr: 'Français',
  it: 'Italiano',
  ja: '日本語',
  nl: 'Nederlands',
  pl: 'Polski',
  'pt-BR': 'Português (Brasil)',
  pt: 'Português',
  'zh-Hans': '简体中文',
};

const ROOT = 'en-GB' as const;

/** Marks a locale whose deferred namespaces are in, so a switch back does not fetch them twice. */
const DEFERRED_BUNDLE = 'deferred';

function chunkFor(env: LocaleEnv, tag: string): string {
  const path = env.chunks[tag];
  if (!path) throw new Error(`the page carries no chunk for ${tag}`);
  return path;
}

let deferredReady: Promise<void> = Promise.resolve();

/**
 * Resolves once the deferred namespaces of the running locale are in the instance. A page draws
 * after it, so no page shows a raw key. A chunk that will not load resolves too: the keys show,
 * but the page works.
 */
export function whenDeferredNamespaces(): Promise<void> {
  return deferredReady;
}

function loadDeferred(env: LocaleEnv, instance: i18n, tag: string): Promise<void> {
  const path = env.deferredChunks?.[tag];
  if (!path || instance.hasResourceBundle(tag, DEFERRED_BUNDLE)) return Promise.resolve();
  return env.fetchJson(path).then(
    (resources) => {
      instance.addResourceBundle(tag, 'translation', resources, true, false);
      instance.addResourceBundle(tag, DEFERRED_BUNDLE, {}, true, false);
    },
    () => undefined
  );
}

/** The locale the page speaks, and the instance holding its strings. */
export async function startI18n(env: LocaleEnv): Promise<{ locale: string; i18n: i18n }> {
  const kept = env.stored();
  // A kept tag the page has no chunk for is ignored, so the browser's list decides.
  const [wanted = ROOT] =
    kept && Object.hasOwn(env.chunks, kept) ? [kept] : resolveLocaleChain(env.languages);
  let locale: string = wanted;
  let resources: Record<string, never>;
  try {
    resources = await env.fetchJson(chunkFor(env, wanted));
  } catch (error) {
    // A chunk that will not load leaves the root locale, which every chain ends at.
    if (wanted === ROOT) throw error;
    locale = ROOT;
    resources = await env.fetchJson(chunkFor(env, ROOT));
  }
  const instance = createInstance();
  await instance.use(initReactI18next).init({
    lng: locale,
    // The app keeps every namespace as a top-level key of one `translation` resource.
    resources: { [locale]: { translation: resources } } as Resource,
    interpolation: { escapeValue: false },
    initAsync: false,
  });
  deferredReady = loadDeferred(env, instance, locale);
  env.setLanguage(locale);
  return { locale, i18n: instance };
}

/** Switches the running page to a locale it carries a chunk for, and keeps the choice. */
export async function changeLanguage(env: LocaleEnv, instance: i18n, tag: string): Promise<void> {
  if (!instance.hasResourceBundle(tag, 'translation')) {
    const resources = await env.fetchJson(chunkFor(env, tag));
    instance.addResourceBundle(tag, 'translation', resources, true, true);
  }
  // Both chunks are in before the switch redraws, so the page it redraws reads no raw key. A
  // deferred chunk that fails resolves all the same, so it cannot hold the switch.
  const deferred = loadDeferred(env, instance, tag);
  deferredReady = Promise.all([deferredReady, deferred]).then(() => undefined);
  await deferred;
  await instance.changeLanguage(tag);
  env.setLanguage(tag);
  env.store(tag);
}

/** Switches the page to a locale, keeps the choice, and draws numbers in it. The one switch of the language. */
export function chooseLanguage(instance: i18n, tag: string): Promise<void> {
  return changeLanguage(browserLocaleEnv(), instance, tag).then(() => setNumberLocale(tag));
}

export function browserLocaleEnv(): LocaleEnv {
  const block = document.getElementById('locale-chunks');
  return {
    languages: navigator.languages?.length ? navigator.languages : [navigator.language],
    chunks: JSON.parse(block?.textContent || '{}'),
    deferredChunks: JSON.parse(
      document.getElementById('deferred-locale-chunks')?.textContent || '{}'
    ),
    fetchJson: async (path) => {
      const response = await fetch(path);
      if (!response.ok) throw new Error(`${path}: ${response.status}`);
      return response.json();
    },
    setLanguage: (tag) => {
      document.documentElement.lang = tag;
    },
    stored: () => {
      try {
        return readStored(LANGUAGE_KEY);
      } catch {
        return null;
      }
    },
    store: (tag) => {
      try {
        writeStored(LANGUAGE_KEY, tag);
      } catch {
        // Storage that is blocked leaves the choice for this visit only.
      }
    },
  };
}
