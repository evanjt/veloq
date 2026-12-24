/**
 * Scenario: the English label guards judge a label by its words. A clause written in lower case is
 * a phrase inside a sentence and is not a title; a proper noun or screen name of two words is
 * written as its owner writes it; an acronym such as PIN is not a title-case word in Japanese or
 * Chinese. A capitalised question word, a title-case label and an unlisted acronym still fail.
 */
import { join } from 'node:path';
import { removeTrees, runScript, writeTree } from '../__shared__/scriptFixture';

const questionTitles = join(__dirname, '../../../scripts/lint-question-titles.mjs');
const sentenceCase = join(__dirname, '../../../scripts/lint-sentence-case.mjs');
const localeCapitals = join(__dirname, '../../../scripts/lint-locale-capitals.mjs');

/** A tree holding one locale bundle with `value` as its contents. */
function bundle(value: unknown, locale = 'en-GB'): string {
  return writeTree(
    { [`src/i18n/locales/${locale}.json`]: JSON.stringify(value) },
    { prefix: 'english-label-' }
  );
}

afterAll(removeTrees);

describe('question-word titles', () => {
  it('fails a capitalised question word used as a title', () => {
    const root = bundle({ settings: { order: 'Which source comes first' } });
    const { status, output } = runScript(questionTitles, ['--root', root]);
    expect(status).toBe(1);
    expect(output).toMatch(/settings\.order/);
  });

  it('passes a lower-case clause, which is a phrase in a sentence and not a title', () => {
    const root = bundle({ login: { selfReport: 'how you felt' } });
    expect(runScript(questionTitles, ['--root', root]).status).toBe(0);
  });
});

describe('sentence case', () => {
  it('passes a proper noun or screen name of two words', () => {
    const root = bundle({
      wellness: { battery: 'Body Battery' },
      garminWatch: { nearby: 'Allow Nearby devices' },
      mapScreen: { filter: 'Show the heatmap in Map layers to apply the filter to it' },
      garminWatchSteps: { title: 'Add the screens to Strength' },
    });
    const { status, output } = runScript(sentenceCase, ['--root', root]);
    expect(output).not.toMatch(/Battery|Nearby|Map|Strength/);
    expect(status).toBe(0);
  });

  it('fails a title-case label', () => {
    const root = bundle({ actions: { edit: 'Edit Bounds' } });
    expect(runScript(sentenceCase, ['--root', root]).status).toBe(1);
  });
});

describe('acronyms in a capitalised script', () => {
  it('passes PIN and RMSSD inside a Japanese sentence and a Chinese label', () => {
    const japanese = bundle({ lock: 'パスコード、PIN、パターンのいずれかを設定' }, 'ja');
    expect(runScript(localeCapitals, ['--root', japanese]).status).toBe(0);
    const chinese = bundle({ fitness: { rmssd: 'HRV，RMSSD 方法' } }, 'zh-Hans');
    expect(runScript(localeCapitals, ['--root', chinese]).status).toBe(0);
  });

  it('still fails an unlisted acronym written in capitals', () => {
    const root = bundle({ lock: 'パスコード、XYZ、パターン' }, 'ja');
    expect(runScript(localeCapitals, ['--root', root]).status).toBe(1);
  });
});
