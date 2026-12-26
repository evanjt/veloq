import { handExerciseLabels } from '@/i18n/exerciseLabels';
import { initialiseI18n, changeLanguage, i18n } from '@/i18n';
import { loadableLocales, loadLocale } from '@/i18n/localeBundles';
import { strength } from 'veloqrs';

const setExerciseLabels = strength.setExerciseLabels as unknown as jest.Mock;

/** Every catalogue label key any bundle carries, so a key only one locale has is checked too. */
function everyLabelKey(): string[] {
  const keys = new Set<string>();
  for (const locale of loadableLocales()) {
    const labels = loadLocale(locale).exerciseLabels as Record<string, unknown> | undefined;
    for (const key of Object.keys(labels ?? {})) keys.add(key);
  }
  return [...keys];
}

function lastTableHanded(): Map<string, string> {
  const calls = setExerciseLabels.mock.calls;
  return calls[calls.length - 1][0] as Map<string, string>;
}

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

describe('the exercise label table handed to the engine', () => {
  it.each(loadableLocales())(
    '%s holds exactly the label i18n.t resolves for each key',
    async (locale) => {
      await changeLanguage(locale);
      handExerciseLabels();
      const translate = i18n.t as unknown as (key: string) => string;
      const expected = new Map<string, string>();
      for (const key of everyLabelKey()) {
        const path = `exerciseLabels.${key}`;
        const text = translate(path);
        if (text !== path) expected.set(key, text);
      }
      expect(lastTableHanded()).toEqual(expected);
    }
  );

  it('makes no translator lookup, so the cost does not grow with the labels', async () => {
    await changeLanguage('de-DE');
    const translate = jest.spyOn(i18n, 't');
    handExerciseLabels();
    expect(translate).not.toHaveBeenCalled();
    translate.mockRestore();
  });
});
