import { render, fireEvent } from '@testing-library/react-native';
import { initialiseI18n } from '@/i18n';
import { FitnessChartCard } from '@/features/fitness/components/sections/FitnessChartCard';
import { statedForm } from '../__shared__/statedForm';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('@/shared/app/source/useSource', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/source/useSource', [
    () => ({ useSource: () => mockSource }),
    () => jest.requireActual('@/shared/app/source/useSource'),
  ])
);

let mockSource: { id: string } | null = null;

const mockOpenExplainer = jest.fn();
jest.mock('@/shared/app/explainer', () => ({
  openExplainer: (...a: unknown[]) => mockOpenExplainer(...a),
}));

function card(
  days: { fitnessDays?: number | null; fatigueDays?: number | null } = {},
  servedRides = 0
) {
  return (
    <FitnessChartCard
      timeRange="1m"
      wellness={statedForm([{ id: '2026-04-01', ctl: 40, atl: 48 }])}
      wellnessCoverage={'Fetched' as never}
      eftpChanges={[]}
      selectedDate={null}
      sharedSelectedIdx={{ value: -1 } as never}
      onDateSelect={() => {}}
      onInteractionChange={() => {}}
      servedRides={servedRides}
      {...days}
    />
  );
}

afterAll(settleVariants);

describe('fitnessChartCard', () => {
  beforeAll(() => {
    useVariant('@/shared/app/source/useSource', 0);
  });

  /**
   * Scenario: the chart card draws fitness, fatigue and form that intervals.icu serves.
   *
   * Expected behaviour: the card carries no line about figures worked out on this phone, and its
   * explanation names intervals.icu as the source of the loads, never Veloq.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    mockSource = null;
  });

  it('draws no provenance or imports line', async () => {
    const tree = await render(card({}, 3));
    expect(tree.queryByTestId('fitness-provenance')).toBeNull();
    expect(tree.queryByTestId('fitness-imports')).toBeNull();
  });

  it('names intervals.icu as the source of the loads in the explanation, and not Veloq', async () => {
    const tree = await render(card({ fitnessDays: 28, fatigueDays: 5 }, 3));
    fireEvent.press(tree.getByTestId('fitness-about-button'));

    const request = mockOpenExplainer.mock.calls.at(-1)?.[0] as {
      explanation: { rows: { key: string; text: string }[] };
    };
    const method = request.explanation.rows.find((row) => row.key === 'method');
    expect(method?.text).toMatch(/^intervals\.icu works out/);
    expect(method?.text).not.toMatch(/Veloq/);
  });

  it('states no method when no ride was served', async () => {
    const tree = await render(card({ fitnessDays: 28, fatigueDays: 5 }, 0));
    fireEvent.press(tree.getByTestId('fitness-about-button'));

    const request = mockOpenExplainer.mock.calls.at(-1)?.[0] as {
      explanation: { rows: { key: string }[] };
    };
    expect(request.explanation.rows.map((row) => row.key)).not.toContain('method');
  });

  it('opens the explanation from the header button with the days in effect', async () => {
    const tree = await render(card({ fitnessDays: 28, fatigueDays: 5 }));
    fireEvent.press(tree.getByTestId('fitness-about-button'));

    const request = mockOpenExplainer.mock.calls.at(-1)?.[0] as {
      title: string;
      explanation: { rows: { key: string; text: string }[] };
    };
    expect(request.explanation.rows.map((row) => row.key)).toEqual(['fitness', 'fatigue', 'form']);
    expect(request.explanation.rows[0]?.text).toMatch(/28-day/);
    expect(request.explanation.rows[1]?.text).toMatch(/5-day/);
  });

  it('keeps the button when the wellness read failed', async () => {
    const tree = await render(
      <FitnessChartCard
        timeRange="1m"
        wellness={[]}
        wellnessCoverage={'Fetched' as never}
        eftpChanges={[]}
        selectedDate={null}
        sharedSelectedIdx={{ value: -1 } as never}
        onDateSelect={() => {}}
        onInteractionChange={() => {}}
        readError={new Error('read failed')}
        onRetry={() => {}}
      />
    );
    expect(tree.getByTestId('fitness-about-button')).toBeTruthy();
  });
});
