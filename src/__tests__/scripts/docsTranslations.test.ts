/**
 * Scenario: the docs are translated page by page, a translation sits in its language's folder
 * beside the English page it came from, and a page not yet translated is shown in English with a
 * notice saying so.
 *
 * Expected behaviour: every basic page has a German page, so no basic page shows the notice; each
 * translation records the English text it was made from and is listed as behind once that text
 * changes; a translation keeps every fact, label, picture and chart the English page names; and a
 * link from a translated page to a page that has no translation yet still reaches it.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { readDiagrams } from '../../../scripts/lib/docsDiagrams';
import { readPages } from '../../../scripts/lib/docsLabels';
import {
  behindTranslations,
  englishBlobHash,
  missingTranslations,
  translationProblems,
} from '../../../scripts/lib/docsTranslations';
import { docsAddresses, linkProblems } from '../../../scripts/lib/docsLinks';

const ROOT = `${__dirname}/../../..`;
const PAGES = 'site/src/content/docs';

/** A tree holding the given pages, each path under the docs folder. */
function tree(pages: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'docs-translations-'));
  for (const [path, text] of Object.entries(pages)) {
    const file = join(root, PAGES, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return root;
}

const ENGLISH = [
  '---',
  'title: Trails',
  'description: How trails work.',
  'claims: []',
  '---',
  '',
  'Open **{{label settings.trails}}**. A trail is {{fact trails.minMetres}} metres at least.',
  '',
  '{{walk trails-list}}',
  '',
  '{{diagram trail-found}}',
  '',
].join('\n');

function german(from: string, body = ENGLISH.split('---\n').slice(2).join('---\n')): string {
  return [
    '---',
    'title: Pfade',
    'description: So funktionieren Pfade.',
    `translatedFrom: ${from}`,
    'claims: []',
    '---',
    '',
    body,
  ].join('\n');
}

describe('a basic page with no German page', () => {
  it('is listed, and an advanced page is not', () => {
    const root = tree({
      'trails/index.md': ENGLISH,
      'trails/advanced/arithmetic.md': ENGLISH,
      'trails/in-five-minutes.md': ENGLISH,
      'de/trails/index.md': german(englishBlobHash(ENGLISH)),
    });
    expect(missingTranslations(root, 'de')).toEqual([`${PAGES}/trails/in-five-minutes.md`]);
  });

  it('does not exist in the real tree: every basic page is translated into German', () => {
    expect(missingTranslations(ROOT, 'de')).toEqual([]);
  });

  it('does not exist in the real tree: every basic page is translated into Dutch', () => {
    expect(missingTranslations(ROOT, 'nl')).toEqual([]);
  });

  it('does not exist in the real tree: every basic page is translated into Portuguese', () => {
    expect(missingTranslations(ROOT, 'pt')).toEqual([]);
  });

  it('does not exist in the real tree: every basic page is translated into Danish', () => {
    expect(missingTranslations(ROOT, 'da')).toEqual([]);
  });

  it('does not exist in the real tree: every basic page is translated into Italian', () => {
    expect(missingTranslations(ROOT, 'it')).toEqual([]);
  });

  it('does not exist in the real tree: every basic page is translated into French', () => {
    expect(missingTranslations(ROOT, 'fr')).toEqual([]);
  });

  it('does not exist in the real tree: every basic page is translated into Spanish', () => {
    expect(missingTranslations(ROOT, 'es')).toEqual([]);
  });

  it('does not exist in the real tree: every basic page is translated into Japanese', () => {
    expect(missingTranslations(ROOT, 'ja')).toEqual([]);
  });

  it('does not exist in the real tree: every basic page is translated into Simplified Chinese', () => {
    expect(missingTranslations(ROOT, 'zh')).toEqual([]);
  });
});

describe('a basic page with no Polish page', () => {
  it('does not exist in the real tree: every basic page is translated into Polish', () => {
    expect(missingTranslations(ROOT, 'pl')).toEqual([]);
  });

  it('records the real tree: every Polish page names the English it was made from', () => {
    const polish = readPages(ROOT).filter((page) => page.path.startsWith(`${PAGES}/pl/`));
    expect(polish.length).toBeGreaterThan(0);
    expect(translationProblems(ROOT).filter((problem) => problem.includes('/pl/'))).toEqual([]);
    expect(behindTranslations(ROOT).filter((path) => path.includes('/pl/'))).toEqual([]);
  });
});

describe('an advanced page with no German page', () => {
  it('is listed when asked for advanced pages, and a basic page is not', () => {
    const root = tree({
      'trails/index.md': ENGLISH,
      'trails/advanced/arithmetic.md': ENGLISH,
      'trails/advanced/tuning.md': ENGLISH,
      'de/trails/advanced/tuning.md': german(englishBlobHash(ENGLISH)),
    });
    expect(missingTranslations(root, 'de', true)).toEqual([
      `${PAGES}/trails/advanced/arithmetic.md`,
    ]);
    expect(missingTranslations(root, 'de')).toEqual([`${PAGES}/trails/index.md`]);
  });

  it('does not exist in the real tree: every advanced page is translated into German, Dutch, Portuguese and Polish', () => {
    expect(missingTranslations(ROOT, 'de', true)).toEqual([]);
    expect(missingTranslations(ROOT, 'nl', true)).toEqual([]);
    expect(missingTranslations(ROOT, 'pt', true)).toEqual([]);
    expect(missingTranslations(ROOT, 'pl', true)).toEqual([]);
  });

  it('does not exist in the real tree: every advanced page is translated into French', () => {
    expect(missingTranslations(ROOT, 'fr', true)).toEqual([]);
  });

  it('does not exist in the real tree: every advanced page is translated into Danish', () => {
    expect(missingTranslations(ROOT, 'da', true)).toEqual([]);
  });
});

describe('the record of the English a page was translated from', () => {
  it('is the hash of the English file, and the page is behind once that file changes', () => {
    const root = tree({
      'trails/index.md': ENGLISH,
      'de/trails/index.md': german(englishBlobHash(ENGLISH)),
    });
    expect(behindTranslations(root)).toEqual([]);
    writeFileSync(join(root, PAGES, 'trails/index.md'), `${ENGLISH}A new paragraph.\n`);
    expect(behindTranslations(root)).toEqual([`${PAGES}/de/trails/index.md`]);
  });

  it('matches git, so the record can be written with git hash-object', () => {
    // git hash-object of the three bytes "hi\n"
    expect(englishBlobHash('hi\n')).toBe('45b983be36b73c0788dc9cbcb76cbb80fc7bb057');
  });

  it('is missing from a translation that records none, and that is a problem', () => {
    const root = tree({
      'trails/index.md': ENGLISH,
      'de/trails/index.md': german('').replace('translatedFrom: \n', ''),
    });
    expect(translationProblems(root)).toEqual([
      `${PAGES}/de/trails/index.md: records no translatedFrom, the hash of the English page it was made from`,
    ]);
  });

  it('records the real tree: every Dutch page names the English it was made from', () => {
    const dutch = readPages(ROOT).filter((page) => page.path.startsWith(`${PAGES}/nl/`));
    expect(dutch.length).toBeGreaterThan(0);
    expect(translationProblems(ROOT).filter((problem) => problem.includes('/nl/'))).toEqual([]);
    expect(behindTranslations(ROOT).filter((path) => path.includes('/nl/'))).toEqual([]);
  });

  it('records the real tree: every French page names the English it was made from', () => {
    const french = readPages(ROOT).filter((page) => page.path.startsWith(`${PAGES}/fr/`));
    expect(french.length).toBeGreaterThan(0);
    expect(translationProblems(ROOT).filter((problem) => problem.includes('/fr/'))).toEqual([]);
    expect(behindTranslations(ROOT).filter((path) => path.includes('/fr/'))).toEqual([]);
  });

  it('records the real tree: every Portuguese page names the English it was made from', () => {
    const portuguese = readPages(ROOT).filter((page) => page.path.startsWith(`${PAGES}/pt/`));
    expect(portuguese.length).toBeGreaterThan(0);
    expect(translationProblems(ROOT).filter((problem) => problem.includes('/pt/'))).toEqual([]);
    expect(behindTranslations(ROOT).filter((path) => path.includes('/pt/'))).toEqual([]);
  });

  it('records the real tree: every Danish page names the English it was made from', () => {
    const danish = readPages(ROOT).filter((page) => page.path.startsWith(`${PAGES}/da/`));
    expect(danish.length).toBeGreaterThan(0);
    expect(translationProblems(ROOT).filter((problem) => problem.includes('/da/'))).toEqual([]);
    expect(behindTranslations(ROOT).filter((path) => path.includes('/da/'))).toEqual([]);
  });

  it('records the real tree: every Japanese page names the English it was made from', () => {
    const japanese = readPages(ROOT).filter((page) => page.path.startsWith(`${PAGES}/ja/`));
    expect(japanese.length).toBeGreaterThan(0);
    expect(translationProblems(ROOT).filter((problem) => problem.includes('/ja/'))).toEqual([]);
    expect(behindTranslations(ROOT).filter((path) => path.includes('/ja/'))).toEqual([]);
  });

  it('records the real tree: every Italian page names the English it was made from', () => {
    const italian = readPages(ROOT).filter((page) => page.path.startsWith(`${PAGES}/it/`));
    expect(italian.length).toBeGreaterThan(0);
    expect(translationProblems(ROOT).filter((problem) => problem.includes('/it/'))).toEqual([]);
    expect(behindTranslations(ROOT).filter((path) => path.includes('/it/'))).toEqual([]);
  });

  it('records the real tree: every Spanish page names the English it was made from', () => {
    const spanish = readPages(ROOT).filter((page) => page.path.startsWith(`${PAGES}/es/`));
    expect(spanish.length).toBeGreaterThan(0);
    expect(translationProblems(ROOT).filter((problem) => problem.includes('/es/'))).toEqual([]);
    expect(behindTranslations(ROOT).filter((path) => path.includes('/es/'))).toEqual([]);
  });

  it('records the real tree: every Chinese page names the English it was made from', () => {
    const chinese = readPages(ROOT).filter((page) => page.path.startsWith(`${PAGES}/zh/`));
    expect(chinese.length).toBeGreaterThan(0);
    expect(translationProblems(ROOT).filter((problem) => problem.includes('/zh/'))).toEqual([]);
    expect(behindTranslations(ROOT).filter((path) => path.includes('/zh/'))).toEqual([]);
  });

  it('records the real tree: every German page names the English it was made from', () => {
    expect(translationProblems(ROOT)).toEqual([]);
    expect(behindTranslations(ROOT)).toEqual([]);
  });
});

describe('what a translation must keep', () => {
  it('is clean when facts, labels, walks and charts are those of the English page', () => {
    const root = tree({
      'trails/index.md': ENGLISH,
      'de/trails/index.md': german(englishBlobHash(ENGLISH)),
    });
    expect(translationProblems(root)).toEqual([]);
  });

  it('names a page that dropped a token, or typed a label out in words', () => {
    const body = 'Öffne **Pfade**. Ein Pfad ist {{fact trails.minMetres}} Meter lang.\n';
    const root = tree({
      'trails/index.md': ENGLISH,
      'de/trails/index.md': german(englishBlobHash(ENGLISH), body),
    });
    const problems = translationProblems(root);
    expect(problems).toContain(`${PAGES}/de/trails/index.md: lacks {{label settings.trails}}`);
    expect(problems).toContain(`${PAGES}/de/trails/index.md: lacks {{walk trails-list}}`);
    expect(problems).toContain(`${PAGES}/de/trails/index.md: lacks {{diagram trail-found}}`);
  });

  it('names a translation whose English page is gone', () => {
    const root = tree({ 'de/trails/index.md': german(englishBlobHash(ENGLISH)) });
    expect(translationProblems(root)).toEqual([
      `${PAGES}/de/trails/index.md: has no English page at ${PAGES}/trails/index.md`,
    ]);
  });

  it('names a translation whose claims differ from the English page', () => {
    const english = ENGLISH.replace(
      'claims: []',
      'claims:\n  - says: A trail is long.\n    proof: package.json'
    );
    const root = tree({
      'trails/index.md': english,
      'de/trails/index.md': german(englishBlobHash(english)),
    });
    expect(translationProblems(root)).toEqual([
      `${PAGES}/de/trails/index.md: its claims are not the English page's`,
    ]);
  });
});

describe('a link from a German page to an advanced page', () => {
  const pages = (list: Record<string, string>) =>
    Object.entries(list).map(([path, body]) => ({ path: `${PAGES}/${path}`, body }));

  it('reaches the English page the site shows in its place', () => {
    const list = pages({
      'trails/index.md': 'x',
      'trails/advanced/tuning.md': 'x',
      'de/trails/index.md': 'Mehr in [Feinabstimmung](advanced/tuning/).',
    });
    expect(linkProblems(list, docsAddresses(list), () => false)).toEqual([]);
  });

  it('still refuses a link to a page that exists in no language', () => {
    const list = pages({
      'trails/index.md': 'x',
      'de/trails/index.md': 'Mehr in [Feinabstimmung](advanced/nowhere/).',
    });
    expect(linkProblems(list, docsAddresses(list), () => false)).toHaveLength(1);
  });
});

describe('the German diagram text', () => {
  it('holds a string for every chart any page shows', () => {
    const { texts } = readDiagrams(ROOT);
    const used = new Set(
      readPages(ROOT)
        .filter((page) => !/docs\/[a-z]{2}\//.test(page.path))
        .flatMap((page) => [...page.body.matchAll(/\{\{diagram ([^}\s]+)\}\}/g)].map((m) => m[1]))
    );
    const missing = [...used].flatMap((id) =>
      Object.keys(texts.en ?? {}).filter(
        (key) => key.startsWith(`${id}.`) && texts.de?.[key] === undefined
      )
    );
    expect(missing).toEqual([]);
  });
});

describe('the French diagram text for every chart', () => {
  it('holds a string for every chart any page shows', () => {
    const { texts } = readDiagrams(ROOT);
    const used = new Set(
      readPages(ROOT)
        .filter((page) => !/docs\/[a-z]{2}\//.test(page.path))
        .flatMap((page) => [...page.body.matchAll(/\{\{diagram ([^}\s]+)\}\}/g)].map((m) => m[1]))
    );
    const missing = [...used].flatMap((id) =>
      Object.keys(texts.en ?? {}).filter(
        (key) => key.startsWith(`${id}.`) && texts.fr?.[key] === undefined
      )
    );
    expect(missing).toEqual([]);
  });
});

describe('the Dutch diagram text', () => {
  it('holds a string for every chart any page shows', () => {
    const { texts } = readDiagrams(ROOT);
    const used = new Set(
      readPages(ROOT)
        .filter((page) => !/docs\/[a-z]{2}\//.test(page.path))
        .flatMap((page) => [...page.body.matchAll(/\{\{diagram ([^}\s]+)\}\}/g)].map((m) => m[1]))
    );
    expect(used.size).toBeGreaterThan(0);
    const missing = [...used].flatMap((id) =>
      Object.keys(texts.en ?? {}).filter(
        (key) => key.startsWith(`${id}.`) && texts.nl?.[key] === undefined
      )
    );
    expect(missing).toEqual([]);
  });

  it('is read from the file the docs build reads', () => {
    const file = readFileSync(join(ROOT, 'site/src/diagram-text/nl.json'), 'utf8');
    expect(JSON.parse(file)).toBeInstanceOf(Object);
  });
});

describe('the Portuguese diagram text', () => {
  it('holds a string for every chart any page shows', () => {
    const { texts } = readDiagrams(ROOT);
    const used = new Set(
      readPages(ROOT)
        .filter((page) => !/docs\/[a-z]{2}\//.test(page.path))
        .flatMap((page) => [...page.body.matchAll(/\{\{diagram ([^}\s]+)\}\}/g)].map((m) => m[1]))
    );
    expect(used.size).toBeGreaterThan(0);
    const missing = [...used].flatMap((id) =>
      Object.keys(texts.en ?? {}).filter(
        (key) => key.startsWith(`${id}.`) && texts.pt?.[key] === undefined
      )
    );
    expect(missing).toEqual([]);
  });

  it('is read from the file the docs build reads', () => {
    const file = readFileSync(join(ROOT, 'site/src/diagram-text/pt.json'), 'utf8');
    expect(JSON.parse(file)).toBeInstanceOf(Object);
  });
});

describe('the Danish diagram text', () => {
  it('holds a string for every chart any page shows', () => {
    const { texts } = readDiagrams(ROOT);
    const used = new Set(
      readPages(ROOT)
        .filter((page) => !/docs\/[a-z]{2}\//.test(page.path))
        .flatMap((page) => [...page.body.matchAll(/\{\{diagram ([^}\s]+)\}\}/g)].map((m) => m[1]))
    );
    expect(used.size).toBeGreaterThan(0);
    const missing = [...used].flatMap((id) =>
      Object.keys(texts.en ?? {}).filter(
        (key) => key.startsWith(`${id}.`) && texts.da?.[key] === undefined
      )
    );
    expect(missing).toEqual([]);
  });

  it('is read from the file the docs build reads', () => {
    const file = readFileSync(join(ROOT, 'site/src/diagram-text/da.json'), 'utf8');
    expect(JSON.parse(file)).toBeInstanceOf(Object);
  });
});

describe('the French diagram text', () => {
  it('holds a string for every chart a basic page shows', () => {
    const { texts } = readDiagrams(ROOT);
    const used = new Set(
      readPages(ROOT)
        .filter((page) => !page.path.includes('/advanced/') && !/docs\/[a-z]{2}\//.test(page.path))
        .flatMap((page) => [...page.body.matchAll(/\{\{diagram ([^}\s]+)\}\}/g)].map((m) => m[1]))
    );
    expect(used.size).toBeGreaterThan(0);
    const missing = [...used].flatMap((id) =>
      Object.keys(texts.en ?? {}).filter(
        (key) => key.startsWith(`${id}.`) && texts.fr?.[key] === undefined
      )
    );
    expect(missing).toEqual([]);
  });

  it('is read from the file the docs build reads', () => {
    const file = readFileSync(join(ROOT, 'site/src/diagram-text/fr.json'), 'utf8');
    expect(JSON.parse(file)).toBeInstanceOf(Object);
  });
});

describe('the German diagram text', () => {
  it('holds a string for every chart any page shows', () => {
    const { diagrams, texts } = readDiagrams(ROOT);
    const used = new Set(
      readPages(ROOT)
        .filter((page) => !/docs\/[a-z]{2}\//.test(page.path))
        .flatMap((page) => [...page.body.matchAll(/\{\{diagram ([^}\s]+)\}\}/g)].map((m) => m[1]))
    );
    expect(used.size).toBeGreaterThan(0);
    const missing = [...used].flatMap((id) =>
      Object.keys(texts.en ?? {}).filter(
        (key) => key.startsWith(`${id}.`) && texts.de?.[key] === undefined
      )
    );
    expect(Object.keys(diagrams).length).toBeGreaterThan(0);
    expect(missing).toEqual([]);
  });

  it('is read from the file the docs build reads', () => {
    const file = readFileSync(join(ROOT, 'site/src/diagram-text/de.json'), 'utf8');
    expect(JSON.parse(file)).toBeInstanceOf(Object);
  });
});

describe('the Polish diagram text', () => {
  it('holds a string for every chart any page shows', () => {
    const { texts } = readDiagrams(ROOT);
    const used = new Set(
      readPages(ROOT)
        .filter((page) => !/docs\/[a-z]{2}\//.test(page.path))
        .flatMap((page) => [...page.body.matchAll(/\{\{diagram ([^}\s]+)\}\}/g)].map((m) => m[1]))
    );
    expect(used.size).toBeGreaterThan(0);
    const missing = [...used].flatMap((id) =>
      Object.keys(texts.en ?? {}).filter(
        (key) => key.startsWith(`${id}.`) && texts.pl?.[key] === undefined
      )
    );
    expect(missing).toEqual([]);
  });

  it('is read from the file the docs build reads', () => {
    const file = readFileSync(join(ROOT, 'site/src/diagram-text/pl.json'), 'utf8');
    expect(JSON.parse(file)).toBeInstanceOf(Object);
  });
});

describe('the Simplified Chinese diagram text', () => {
  it('holds a string for every chart a basic page shows', () => {
    const { texts } = readDiagrams(ROOT);
    const used = new Set(
      readPages(ROOT)
        .filter((page) => !page.path.includes('/advanced/') && !/docs\/[a-z]{2}\//.test(page.path))
        .flatMap((page) => [...page.body.matchAll(/\{\{diagram ([^}\s]+)\}\}/g)].map((m) => m[1]))
    );
    expect(used.size).toBeGreaterThan(0);
    const missing = [...used].flatMap((id) =>
      Object.keys(texts.en ?? {}).filter(
        (key) => key.startsWith(`${id}.`) && texts.zh?.[key] === undefined
      )
    );
    expect(missing).toEqual([]);
  });
});
