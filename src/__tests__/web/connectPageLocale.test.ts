/**
 * Scenario: the page's locale arrives in two chunks, the namespaces the first open reads and the
 * ones a page reads once it draws.
 *
 * Expected behaviour: the first open starts on the first chunk alone, and a page waits on
 * `whenDeferredNamespaces`, after which its keys resolve. A deferred chunk that will not load
 * still lets the page draw. A switch of language brings in both chunks before it redraws, so the
 * page it redraws reads no key.
 */

import {
  changeLanguage,
  startI18n,
  whenDeferredNamespaces,
  type LocaleEnv,
} from '../../../web/connect/i18n';

function environment(failDeferred = false) {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const env: LocaleEnv = {
    languages: ['en-GB'],
    chunks: { 'en-GB': 'first.json', 'de-DE': 'first-de.json' },
    deferredChunks: { 'en-GB': 'later.json', 'de-DE': 'later-de.json' },
    fetchJson: jest.fn(async (path: string) => {
      if (path.startsWith('later')) {
        await gate;
        if (failDeferred) throw new Error('offline');
        return { sources: { title: `${path} title` } } as never;
      }
      return { common: { or: path } } as never;
    }),
    setLanguage: jest.fn(),
    stored: () => null,
    store: jest.fn(),
  };
  return { env, release };
}

describe('the connect page locale chunks', () => {
  it('starts on the first chunk and holds a page until the deferred namespaces are in', async () => {
    const { env, release } = environment();
    const { i18n } = await startI18n(env);
    expect(i18n.t('common.or')).toBe('first.json');
    expect(i18n.t('sources.title')).toBe('sources.title');
    release();
    await whenDeferredNamespaces();
    expect(i18n.t('sources.title')).toBe('later.json title');
    expect(i18n.t('common.or')).toBe('first.json');
  });

  it('fetches the deferred chunk of a language the athlete switches to', async () => {
    const { env, release } = environment();
    release();
    const { i18n } = await startI18n(env);
    await changeLanguage(env, i18n, 'de-DE');
    await whenDeferredNamespaces();
    expect(i18n.t('sources.title')).toBe('later-de.json title');
  });

  it('has the deferred words in before the switch redraws, so no key shows on the page it redraws', async () => {
    // The deferred chunk arrives a macrotask after the first one, as a slower fetch would.
    const env: LocaleEnv = {
      languages: ['en-GB'],
      chunks: { 'en-GB': 'first.json', 'de-DE': 'first-de.json' },
      deferredChunks: { 'en-GB': 'later.json', 'de-DE': 'later-de.json' },
      fetchJson: jest.fn(async (path: string) => {
        if (path.startsWith('later')) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          return { sources: { title: `${path} title` } } as never;
        }
        return { common: { or: path } } as never;
      }),
      setLanguage: jest.fn(),
      stored: () => null,
      store: jest.fn(),
    };
    const { i18n } = await startI18n(env);
    await whenDeferredNamespaces();
    const seenOnRedraw: string[] = [];
    i18n.on('languageChanged', () => seenOnRedraw.push(i18n.t('sources.title')));
    await changeLanguage(env, i18n, 'de-DE');
    expect(seenOnRedraw).toEqual(['later-de.json title']);
  });

  it('lets the page draw when the deferred chunk will not load', async () => {
    const { env, release } = environment(true);
    const { i18n } = await startI18n(env);
    release();
    await expect(whenDeferredNamespaces()).resolves.toBeUndefined();
    expect(i18n.t('common.or')).toBe('first.json');
  });
});
