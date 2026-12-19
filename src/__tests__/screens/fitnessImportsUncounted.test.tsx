import React from 'react';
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
  countedImports: number,
  uncountedImports: number,
  days: { fitnessDays?: number | null; fatigueDays?: number | null } = {},
  veloqScoredRides = 0
) {
  return (
    <FitnessChartCard
      timeRange="1m"
      wellness={statedForm([{ id: '2026-04-01', ctl: 40, atl: 48 }])}
      wellnessCoverage={'Fetched' as never}
      loadDots={[]}
      dailyLoads={[]}
      eftpChanges={[]}
      selectedDate={null}
      sharedSelectedIdx={{ value: -1 } as never}
      onDateSelect={() => {}}
      onInteractionChange={() => {}}
      countedImports={countedImports}
      uncountedImports={uncountedImports}
      veloqScoredRides={veloqScoredRides}
      {...days}
    />
  );
}

afterAll(settleVariants);

describe('fitnessImportsUncounted', () => {
  beforeAll(() => {
    useVariant('@/shared/app/source/useSource', 0);
  });

  /**
   * Scenario: a library that syncs the server holds imported rides the server
   * does not serve. Those scored on the phone count in fitness with Veloq's
   * loads; those with no load are left out. The chart card is the place the
   * athlete reads those figures.
   *
   * Expected behaviour: the card says how many imported rides the figures
   * include, worked out on this phone, and names the ones left out in a second
   * clause only while there are any. The Veloq provenance line stays its own and
   * follows the count of rides Veloq scored.
   */

  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });

  beforeEach(() => {
    mockSource = null;
  });

  it('says the figures include the rides worked out on this phone, and not that they are left out', async () => {
    const tree = await render(card(2, 0));
    const line = tree.getByTestId('fitness-imports');
    expect(line).toHaveTextContent(/include 2 imported activities/);
    expect(line).toHaveTextContent(/worked out on this phone/);
    expect(line).not.toHaveTextContent(/left out/);
  });

  it('uses the singular form for one included ride', async () => {
    const tree = await render(card(1, 0));
    expect(tree.getByTestId('fitness-imports')).toHaveTextContent(/include 1 imported activity /);
  });

  it('names the rides still left out in the same line', async () => {
    const tree = await render(card(2, 1));
    const line = tree.getByTestId('fitness-imports');
    expect(line).toHaveTextContent(/include 2 imported activities/);
    expect(line).toHaveTextContent(/1 imported activity is shown as an activity and left out/);
  });

  it('says only what is left out when no ride is included', async () => {
    const tree = await render(card(0, 2));
    const line = tree.getByTestId('fitness-imports');
    expect(line).toHaveTextContent(/^2 imported activities are shown as activities and left out/);
    expect(line).not.toHaveTextContent(/include/);
  });

  it('draws nothing when no import is included or left out', async () => {
    const tree = await render(card(0, 0));
    expect(tree.queryByTestId('fitness-imports')).toBeNull();
  });

  vaultIt('shows the Veloq line in an intervals.icu library with rides Veloq scored', async () => {
    mockSource = { id: 'oauth' };
    const tree = await render(card(0, 0, {}, 3));
    expect(tree.getByTestId('fitness-provenance')).toBeTruthy();
    expect(tree.queryByTestId('fitness-imports')).toBeNull();
  });

  vaultIt('shows no Veloq line when Veloq scored no ride, whatever the sign-in', async () => {
    mockSource = { id: 'oauth' };
    expect((await render(card(0, 0))).queryByTestId('fitness-provenance')).toBeNull();
    mockSource = { id: 'garmin' };
    expect((await render(card(0, 0))).queryByTestId('fitness-provenance')).toBeNull();
  });

  it('opens the explanation from the header button with the days in effect', async () => {
    const tree = await render(card(0, 0, { fitnessDays: 28, fatigueDays: 5 }));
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
        loadDots={[]}
        dailyLoads={[]}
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
