/**
 * Scenario: a docs page names an app label by its locale key, `{{label KEY}}`, and the label is the
 * app's own string for that key in the page's language, through the locale's fallback chain.
 *
 * Expected behaviour: the check passes when every key a page uses resolves, and fails naming the
 * page and the key when one does not resolve in the page's language or the locales it falls back
 * to.
 */
import { labelProblems } from '../../../scripts/lib/docsLabels';

const ENGLISH = 'site/src/content/docs/index.md';
const GERMAN = 'site/src/content/docs/de/index.md';

const bundles = {
  'en-GB': { common: { done: 'Done', cancel: 'Cancel' }, onlyEnglish: 'Only English' },
  'de-DE': { common: { done: 'Fertig' }, onlyGerman: 'Nur Deutsch' },
};

describe('the docs label guard', () => {
  it('passes when a key the page uses is in the reference bundle', () => {
    const pages = [{ path: ENGLISH, body: 'Press {{label common.done}} when finished.' }];

    expect(labelProblems(pages, bundles)).toEqual([]);
  });

  it('passes a German page on a key only the English bundle holds, through the fallback chain', () => {
    const pages = [{ path: GERMAN, body: 'Press {{label common.cancel}}.' }];

    expect(labelProblems(pages, bundles)).toEqual([]);
  });

  it('fails naming the page and the key when the key is removed from the bundle', () => {
    const pages = [{ path: ENGLISH, body: 'Press {{label common.retry}}.' }];

    const problems = labelProblems(pages, bundles);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(ENGLISH);
    expect(problems[0]).toContain('common.retry');
  });

  it('fails a key only the German bundle holds on an English page, since the chain ends at English', () => {
    const body = 'Press {{label onlyGerman}}.';

    expect(labelProblems([{ path: ENGLISH, body }], bundles)).toHaveLength(1);
    expect(labelProblems([{ path: GERMAN, body }], bundles)).toEqual([]);
  });

  it('checks a key written inside inline code as well as in prose', () => {
    const pages = [{ path: ENGLISH, body: 'Tap `{{label common.retry}}` to continue.' }];

    expect(labelProblems(pages, bundles)).toHaveLength(1);
  });

  it('fails a key that names a group of labels rather than one label', () => {
    const pages = [{ path: ENGLISH, body: 'Press {{label common}}.' }];

    const problems = labelProblems(pages, bundles);

    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain('common');
  });

  it('reports a missing key once on a page that uses it more than once', () => {
    const pages = [
      { path: ENGLISH, body: '{{label common.retry}} then {{label common.retry}} again.' },
    ];

    expect(labelProblems(pages, bundles)).toHaveLength(1);
  });

  it('takes a language with no bundle of its own from English', () => {
    const pages = [{ path: 'site/src/content/docs/fr/index.md', body: '{{label common.done}}' }];

    expect(labelProblems(pages, bundles)).toEqual([]);
  });

  it('passes a page that uses no label', () => {
    const pages = [{ path: ENGLISH, body: 'Plain text, and a {{fact hosts.relay}} fact.' }];

    expect(labelProblems(pages, bundles)).toEqual([]);
  });
});
