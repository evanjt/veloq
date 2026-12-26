/**
 * Scenario: a section change whose reason counts the activities behind it ("11 of 15") reaches the
 * athlete through i18next's real en-GB bundle. The reason sentences name that count under the
 * placeholder the bundle holds, `{{activities}}`. A call that passes it under any other name leaves
 * the braces in the words, and the copy then reads `({{activities}} of 15)` on the section screen.
 * Expected behaviour: every reason kind the copy words, in each part it can move, and the fork split
 * headline, read their count and hold no raw placeholder.
 */

import { createInstance, type TFunction } from 'i18next';
import type { FfiChangeReason, FfiSectionChangeSummary, FfiSectionLink } from 'veloqrs';
import { changeCopy, sectionEndLine } from '@/shared/ledger/sectionChangeCopy';
import { resolvedLocale } from '../../i18n/resolvedLocale';

const COUNTED_KINDS = ['usage_change', 'fork', 'traffic_cliff', 'terminus'];
const PARTS = ['start', 'end', 'both'] as const;
type Part = (typeof PARTS)[number];
const CASES: [string, Part][] = COUNTED_KINDS.flatMap((kind) =>
  PARTS.map((part): [string, Part] => [kind, part])
);

async function translator(): Promise<TFunction> {
  const instance = createInstance();
  await instance.init({
    lng: 'en-GB',
    resources: { 'en-GB': { translation: resolvedLocale('en-GB') } },
    interpolation: { escapeValue: false },
  });
  return instance.t.bind(instance) as unknown as TFunction;
}

function countedReason(kind: string): FfiChangeReason {
  return { kind, count: 11, of: 15 };
}

function recut(kind: string, moved: Part) {
  const summary: FfiSectionChangeSummary = {
    lengthBefore: 1000,
    lengthAfter: 1400,
    moved,
    records: [],
    reason: countedReason(kind),
  };
  return { kind: 'recut', summary };
}

describe('the reason sentence for a counted change', () => {
  it.each(CASES)(
    'words the %s reason for the %s end with its count and no raw placeholder',
    async (kind, part) => {
      const t = await translator();

      const copy = changeCopy(t, recut(kind, part), true);

      expect(copy.reason).not.toBeNull();
      expect(copy.reason).toContain('(11 of 15)');
      expect(copy.reason).not.toContain('{{');
    }
  );

  it('reads the usage-change start in the approved wording', async () => {
    const t = await translator();

    const copy = changeCopy(t, recut('usage_change', 'start'), true);

    expect(copy.reason).toBe(
      'The start now begins where most of your activities (11 of 15) turn back or loop.'
    );
  });

  it('words the fork split headline with its count and no raw placeholder', async () => {
    const t = await translator();
    const summary: FfiSectionChangeSummary = {
      moved: 'split',
      atMetres: 1200,
      records: [],
      reason: countedReason('fork'),
    };
    const split = { kind: 'split', summary };

    const copy = changeCopy(t, split, true);

    expect(copy.headline).toContain('(11 of 15)');
    expect(copy.headline).not.toContain('{{');
  });

  it('draws no reason when the count is absent, rather than a sentence with a hole in it', async () => {
    const t = await translator();
    const summary: FfiSectionChangeSummary = {
      lengthBefore: 1000,
      lengthAfter: 1400,
      moved: 'end',
      records: [],
      reason: { kind: 'usage_change' },
    };

    const copy = changeCopy(t, { kind: 'recut', summary }, true);

    expect(copy.reason).toBeNull();
  });
});

describe('the headline for a section whose activities changed sport', () => {
  it("names both sports in the athlete's words, and draws nothing when one is missing", async () => {
    const t = await translator();
    const sport = (sportFrom?: string, sportTo?: string) =>
      changeCopy(t, { kind: 'sport_changed', sportFrom, sportTo }, true).headline;

    expect(sport('Ride', 'Run')).toBe(
      `Sport changed from ${t('activityTypes.Ride' as never)} to ${t('activityTypes.Run' as never)}`
    );
    expect(sport('Ride', undefined)).toBeNull();
  });
});

describe('the headline for a section that handed over to or from another', () => {
  const link = (name: string | undefined): FfiSectionLink => ({
    id: 'other',
    available: true,
    ...(name === undefined ? {} : { name }),
  });
  const headlineOf = async (kind: string, role: string, name: string | undefined) => {
    const t = await translator();
    const summary: FfiSectionChangeSummary = { records: [], role, other: link(name) };
    return changeCopy(t, { kind, summary }, true).headline;
  };

  it('reads the two sides of a replacement differently, each naming the other section', async () => {
    expect(await headlineOf('superseded', 'took_over', 'Hill climb')).toBe(
      'Took over from Hill climb'
    );
    expect(await headlineOf('superseded', 'replaced', 'Hill climb long')).toBe(
      'Replaced by Hill climb long'
    );
  });

  it('words a merge from both sides and falls back to the unnamed label', async () => {
    expect(await headlineOf('merged', 'merged_into', 'Hill climb')).toBe('Merged into Hill climb');
    expect(await headlineOf('absorbed', 'absorbed', 'Hill climb')).toBe(
      'Hill climb merged into this section'
    );
    expect(await headlineOf('merged', 'merged_into', undefined)).toBe(
      'Merged into Unnamed section'
    );
  });

  it('words a split from the engine piece count when the caller passes none', async () => {
    const t = await translator();
    const summary: FfiSectionChangeSummary = { records: [], pieceCount: 3 };

    expect(changeCopy(t, { kind: 'split', summary }, true).headline).toBe('Split into 3 sections');
  });
});

describe('the line a section page draws for one end', () => {
  it('says how many rides stop at the end and how many carry on, with the section beyond', async () => {
    const t = await translator();
    const reason: FfiChangeReason = {
      kind: 'terminus',
      count: 15,
      of: 40,
      neighbour: { id: 's_next', name: 'Loop Road, upper', available: true },
    };

    const line = sectionEndLine(t, 'end', reason);

    expect(line).toEqual({
      label: 'End',
      text: '15 of 55 stop here, 40 carry on',
      next: { id: 's_next', name: 'Loop Road, upper' },
    });
  });

  it('says how many rides begin at the start, and names no section beyond when there is none', async () => {
    const t = await translator();

    const line = sectionEndLine(t, 'start', { kind: 'terminus', count: 15, of: 40 });

    expect(line).toEqual({ label: 'Start', text: '15 of 55 begin here', next: null });
  });

  it.each([undefined, null, { kind: 'terminus' }, { kind: 'trim', metres: 30 }])(
    'draws no line for %j',
    async (reason) => {
      const t = await translator();

      expect(sectionEndLine(t, 'end', reason as FfiChangeReason | null | undefined)).toBeNull();
    }
  );
});
