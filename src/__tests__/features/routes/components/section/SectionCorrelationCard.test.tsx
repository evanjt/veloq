import { fireEvent, render, within } from '@testing-library/react-native';
import { SectionCorrelationCard } from '@/features/routes/components/section/SectionCorrelationCard';
import type { FfiCorrelation, FfiSectionCorrelation } from 'veloqrs';
import { openExplainer } from '@/shared/app/explainer';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    FfiCorrelation_Tags: {
      TooFew: 'TooFew',
      Undefined: 'Undefined',
      Inconclusive: 'Inconclusive',
      Mover: 'Mover',
    },
  })
);

jest.mock('@/shared/app/explainer', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/explainer', [
    () => ({
      openExplainer: jest.fn(),
    }),
    () => jest.requireActual('@/shared/app/explainer'),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, params?: Record<string, unknown>) =>
          params ? `${key}|${JSON.stringify(params)}` : key,
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string) => key }),
    }),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app',
    [
      () => jest.requireActual('@/shared/app'),
      () => ({
        ...jest.requireActual('@/shared/app'),
        useTheme: () => ({ isDark: mockIsDark }),
      }),
      () => ({
        ...jest.requireActual('@/shared/app'),
        useTheme: () => ({ isDark: true }),
      }),
    ],
    1
  )
);

function rowText(node: Parameters<typeof within>[0]): string {
  return JSON.stringify(
    within(node)
      .queryAllByText(/.*/)
      .map((n) => n.props.children)
  );
}

function row(
  direction: string,
  variable: string,
  result: unknown,
  familySize = 1,
  tokens: Partial<
    Pick<
      FfiSectionCorrelation,
      'strength' | 'fasterWhen' | 'largestN' | 'reading' | 'attemptsNeeded' | 'demoted'
    >
  > = {}
): FfiSectionCorrelation {
  return {
    direction,
    variable,
    result: result as FfiCorrelation,
    familySize,
    strength: 'none',
    largestN: 0,
    reading: 'none',
    demoted: false,
    hrvSources: [],
    ...tokens,
  };
}

const mover = (r: number, n: number, low: number, high: number) => ({
  tag: 'Mover',
  inner: { r, n, low, high },
});

const inconclusive = (r: number, n: number, low: number, high: number) => ({
  tag: 'Inconclusive',
  inner: { r, n, low, high },
});

const tooFew = (n: number) => ({ tag: 'TooFew', inner: { n } });

const undef = (n: number) => ({ tag: 'Undefined', inner: { n } });

let mockIsDark = false;

afterAll(settleVariants);

describe('SectionCorrelationCard', () => {
  beforeAll(() => {
    useVariant('@/shared/app/explainer', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: the engine hands over one correlation per direction and wellness variable, each a
   * mover, inconclusive, too few attempts or undefined, with the size of the family its direction's
   * mover labels were adjusted across.
   * Expected behaviour: the card draws the figures the engine gave and nothing it did not. A state
   * without a coefficient shows no digit that could be read as one.
   */

  /** Every string the row renders, in order. */

  describe('SectionCorrelationCard', () => {
    it('renders nothing for an empty list', async () => {
      const { queryByTestId } = await render(
        <SectionCorrelationCard correlations={[]} floor={10} isDark={false} />
      );
      expect(queryByTestId('section-correlation-card')).toBeNull();
    });

    it('titles the card as a heading', async () => {
      const { getByRole } = await render(
        <SectionCorrelationCard
          correlations={[row('same', 'hrv', mover(0.4321, 31, 0.1234, 0.6789))]}
          floor={10}
          isDark={false}
        />
      );
      expect(getByRole('header', { name: 'sections.correlationTitle' })).toBeTruthy();
    });

    it('draws a mover as a strength word, a direction and n, with no raw figure', async () => {
      const { getByTestId } = await render(
        <SectionCorrelationCard
          correlations={[
            row('same', 'hrv', mover(0.4321, 31, 0.1234, 0.6789), 1, {
              strength: 'moderate',
              fasterWhen: 'higher',
            }),
          ]}
          floor={10}
          isDark={false}
        />
      );
      const text = rowText(getByTestId('section-correlation-row-same-hrv'));
      expect(text).toContain('31');
      expect(text).toContain('sections.correlationStrengthModerate');
      expect(text).toContain('sections.correlationFasterWhenHigher');
      expect(text).not.toContain('sections.correlationNoClearLink');
      expect(text).not.toContain('0.43');
    });

    it('shows r and the interval only after the raw switch is on', async () => {
      const { getByTestId, queryByTestId } = await render(
        <SectionCorrelationCard
          correlations={[row('same', 'hrv', mover(0.4321, 31, 0.1234, 0.6789))]}
          floor={10}
          isDark={false}
        />
      );
      expect(queryByTestId('section-correlation-raw-same-hrv')).toBeNull();
      await fireEvent(getByTestId('section-correlation-raw-switch'), 'valueChange', true);
      const raw = JSON.stringify(getByTestId('section-correlation-raw-same-hrv').props.children);
      expect(raw).toContain('0.43');
      expect(raw).toContain('0.12');
      expect(raw).toContain('0.68');
      await fireEvent(getByTestId('section-correlation-raw-switch'), 'valueChange', false);
      expect(queryByTestId('section-correlation-raw-same-hrv')).toBeNull();
    });

    it("shows the engine's count of attempts still needed on a too-few-to-tell row", async () => {
      const { getByTestId } = await render(
        <SectionCorrelationCard
          correlations={[
            row('same', 'hrv', inconclusive(0.38, 13, -0.22, 0.77), 7, {
              reading: 'too_few_to_tell',
              attemptsNeeded: 66,
            }),
          ]}
          floor={10}
          isDark={false}
        />
      );
      const text = rowText(getByTestId('section-correlation-row-same-hrv'));
      expect(text).toContain('sections.correlationTooFewToTell');
      expect(text).toMatch(/\\"n\\":66\b/);
      expect(text).not.toContain('sections.correlationNoClearLink');
    });

    it('says a demoted row did not hold after adjusting, in its raw line only', async () => {
      const { getByTestId } = await render(
        <SectionCorrelationCard
          correlations={[
            row('same', 'hrv', inconclusive(-0.4, 43, -0.62, -0.11), 7, {
              reading: 'no_clear_link',
              demoted: true,
            }),
          ]}
          floor={10}
          isDark={false}
        />
      );
      const text = rowText(getByTestId('section-correlation-row-same-hrv'));
      expect(text).toContain('sections.correlationNoClearLink');
      await fireEvent(getByTestId('section-correlation-raw-switch'), 'valueChange', true);
      const raw = JSON.stringify(getByTestId('section-correlation-raw-same-hrv').props.children);
      expect(raw).toContain('sections.correlationNotHeldAfterAdjustment');
    });

    it('reads a negative mover as faster when lower', async () => {
      const { getByTestId } = await render(
        <SectionCorrelationCard
          correlations={[
            row('same', 'resting_hr', mover(-0.65, 40, -0.8, -0.4), 1, {
              strength: 'strong',
              fasterWhen: 'lower',
            }),
          ]}
          floor={10}
          isDark={false}
        />
      );
      const text = rowText(getByTestId('section-correlation-row-same-resting_hr'));
      expect(text).toContain('sections.correlationFasterWhenLower');
      expect(text).toContain('sections.correlationStrengthStrong');
    });

    it("draws the engine's strength token and side unchanged, whatever r is", async () => {
      const { getByTestId } = await render(
        <SectionCorrelationCard
          correlations={[
            row('same', 'hrv', mover(0.95, 40, 0.9, 0.98), 1, {
              strength: 'moderate',
              fasterWhen: 'lower',
            }),
          ]}
          floor={10}
          isDark={false}
        />
      );
      const text = rowText(getByTestId('section-correlation-row-same-hrv'));
      expect(text).toContain('sections.correlationStrengthModerate');
      expect(text).toContain('sections.correlationFasterWhenLower');
      expect(text).not.toContain('sections.correlationStrengthVeryStrong');
    });

    it('draws an inconclusive row as no clear link with no direction', async () => {
      const { getByTestId } = await render(
        <SectionCorrelationCard
          correlations={[row('same', 'weight', inconclusive(-0.05, 22, -0.45, 0.37))]}
          floor={10}
          isDark={false}
        />
      );
      const text = rowText(getByTestId('section-correlation-row-same-weight'));
      expect(text).toContain('22');
      expect(text).not.toContain('-0.05');
      expect(text).not.toContain('sections.correlationFasterWhen');
      expect(text).toContain('sections.correlationNoClearLink');
    });

    it('draws too few as not enough data with n and no coefficient', async () => {
      const { getByTestId, getAllByText } = await render(
        <SectionCorrelationCard
          correlations={[
            row('same', 'hrv', tooFew(7)),
            row('same', 'weight', mover(0.5, 30, 0.2, 0.7)),
          ]}
          floor={10}
          isDark={false}
        />
      );
      const text = rowText(getByTestId('section-correlation-row-same-hrv'));
      expect(text).toContain('sections.correlationNotEnoughData');
      expect(text).toContain('7');
      expect(text).not.toMatch(/\d\.\d/);
      expect(getAllByText(/correlationNotEnoughData/).length).toBeGreaterThan(0);
    });

    it('draws undefined with no coefficient', async () => {
      const { getByTestId } = await render(
        <SectionCorrelationCard
          correlations={[
            row('same', 'weight', undef(15)),
            row('same', 'hrv', mover(0.5, 30, 0.2, 0.7)),
          ]}
          floor={10}
          isDark={false}
        />
      );
      const text = rowText(getByTestId('section-correlation-row-same-weight'));
      expect(text).toContain('sections.correlationNotEnoughData');
      expect(text).not.toMatch(/\d\.\d/);
    });

    it('collapses a direction of only too-few and undefined rows to one line with the largest n', async () => {
      const { queryByTestId, getByTestId } = await render(
        <SectionCorrelationCard
          correlations={[
            row('same', 'hrv', tooFew(3), 0, { largestN: 8 }),
            row('same', 'weight', tooFew(8), 0, { largestN: 8 }),
            row('same', 'ctl', undef(5), 0, { largestN: 8 }),
          ]}
          floor={10}
          isDark={false}
        />
      );
      expect(queryByTestId('section-correlation-row-same-hrv')).toBeNull();
      expect(queryByTestId('section-correlation-row-same-weight')).toBeNull();
      const text = JSON.stringify(getByTestId('section-correlation-collapsed-same').props.children);
      expect(text).toContain('8');
      expect(text).toMatch(/\\"n\\":8\b/);
      expect(text).not.toMatch(/\\"n\\":3\b/);
    });

    it('states the floor the engine applied, not one of its own', async () => {
      const { getByTestId } = await render(
        <SectionCorrelationCard
          correlations={[
            row('same', 'hrv', tooFew(7)),
            row('same', 'weight', mover(0.5, 30, 0.2, 0.7)),
            row('reverse', 'hrv', tooFew(11), 1, { largestN: 11 }),
          ]}
          floor={14}
          isDark={false}
        />
      );
      const tooFewRow = rowText(getByTestId('section-correlation-row-same-hrv'));
      expect(tooFewRow).toMatch(/\\"floor\\":14\b/);
      const collapsed = JSON.stringify(
        getByTestId('section-correlation-collapsed-reverse').props.children
      );
      expect(collapsed).toMatch(/\\"n\\":11\b/);
      expect(collapsed).toMatch(/\\"floor\\":14\b/);
    });

    it("names each direction's family size, as the engine gave it", async () => {
      const { getByTestId, queryByTestId } = await render(
        <SectionCorrelationCard
          correlations={[
            row('same', 'hrv', mover(0.6, 30, 0.3, 0.8), 6),
            row('same', 'weight', inconclusive(0.01, 30, -0.4, 0.4), 6),
            row('reverse', 'hrv', inconclusive(0.2, 20, -0.2, 0.6), 2),
            row('reverse', 'weight', tooFew(5), 2),
          ]}
          floor={10}
          isDark={false}
        />
      );
      const same = JSON.stringify(getByTestId('section-correlation-family-same').props.children);
      expect(same).toContain('sections.correlationFamily');
      expect(same).toMatch(/\\"count\\":6\b/);
      const reverse = JSON.stringify(
        getByTestId('section-correlation-family-reverse').props.children
      );
      expect(reverse).toMatch(/\\"count\\":2\b/);
      expect(queryByTestId('section-correlation-family-other')).toBeNull();
    });

    it('names no family for a direction with no coefficient to adjust', async () => {
      const { queryByTestId } = await render(
        <SectionCorrelationCard
          correlations={[row('same', 'hrv', tooFew(3), 0), row('same', 'ctl', undef(5), 0)]}
          floor={10}
          isDark={false}
        />
      );
      expect(queryByTestId('section-correlation-family-same')).toBeNull();
    });

    it('draws an inconclusive row whose own interval misses zero as no clear link', async () => {
      const { getByTestId } = await render(
        <SectionCorrelationCard
          correlations={[row('same', 'sleep_secs', inconclusive(0.45, 20, 0.01, 0.74), 12)]}
          floor={10}
          isDark={false}
        />
      );
      const text = rowText(getByTestId('section-correlation-row-same-sleep_secs'));
      expect(text).toContain('sections.correlationNoClearLink');
      expect(text).not.toContain('sections.correlationFasterWhen');
    });

    it('keeps the engine order within a direction', async () => {
      const { getAllByTestId } = await render(
        <SectionCorrelationCard
          correlations={[
            row('same', 'weight', inconclusive(0.01, 20, -0.4, 0.4)),
            row('same', 'hrv', mover(0.6, 20, 0.2, 0.8)),
          ]}
          floor={10}
          isDark={false}
        />
      );
      const ids = getAllByTestId(/^section-correlation-row-same-/).map((n) => n.props.testID);
      expect(ids).toEqual([
        'section-correlation-row-same-weight',
        'section-correlation-row-same-hrv',
      ]);
    });

    it('holds the statistics behind an info button on the title', async () => {
      const { getByTestId, queryByText } = await render(
        <SectionCorrelationCard
          correlations={[row('same', 'hrv', mover(0.4321, 31, 0.1234, 0.6789))]}
          floor={10}
          isDark={false}
        />
      );
      expect(queryByText('sections.correlationStatistics')).toBeNull();
      await fireEvent.press(getByTestId('section-correlation-info'));
      expect(openExplainer).toHaveBeenCalledWith(
        expect.objectContaining({ body: 'sections.correlationStatistics' })
      );
    });

    it('states the attempt floor the engine applied in the method line', async () => {
      const { queryByText } = await render(
        <SectionCorrelationCard
          correlations={[row('same', 'hrv', mover(0.4321, 31, 0.1234, 0.6789))]}
          floor={7}
          isDark={false}
        />
      );
      expect(queryByText('sections.correlationMethod|{"floor":7}')).toBeTruthy();
    });
  });
});
