/**
 * Scenario: a library that syncs the server holds imported rides the server
 * does not serve. Those scored on the phone count in fitness with Veloq's
 * loads; those with no load are left out. The chart card is the place the
 * athlete reads those figures.
 *
 * Expected behaviour: the card says how many imported rides the figures
 * include, worked out on this phone, and names the ones left out in a second
 * clause only while there are any. The Garmin provenance line stays its own.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import { initialiseI18n } from '@/i18n';
import { FitnessChartCard } from '@/features/fitness/components/sections/FitnessChartCard';
import { statedForm } from '../__shared__/statedForm';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

let mockSource: { id: string } | null = null;
jest.mock('@/shared/app/source/useSource', () => ({ useSource: () => mockSource }));

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

beforeEach(() => {
  mockSource = null;
});

function card(countedImports: number, uncountedImports: number) {
  return (
    <FitnessChartCard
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
    />
  );
}

it('says the figures include the rides worked out on this phone, and not that they are left out', async () => {
  const tree = await render(card(2, 0));
  const line = tree.getByTestId('fitness-imports');
  expect(line).toHaveTextContent(/include 2 imported rides/);
  expect(line).toHaveTextContent(/worked out on this phone/);
  expect(line).not.toHaveTextContent(/left out/);
});

it('uses the singular form for one included ride', async () => {
  const tree = await render(card(1, 0));
  expect(tree.getByTestId('fitness-imports')).toHaveTextContent(/include 1 imported ride /);
});

it('names the rides still left out in the same line', async () => {
  const tree = await render(card(2, 1));
  const line = tree.getByTestId('fitness-imports');
  expect(line).toHaveTextContent(/include 2 imported rides/);
  expect(line).toHaveTextContent(/1 imported ride is shown as a ride and left out/);
});

it('says only what is left out when no ride is included', async () => {
  const tree = await render(card(0, 2));
  const line = tree.getByTestId('fitness-imports');
  expect(line).toHaveTextContent(/^2 imported rides are shown as rides and left out/);
  expect(line).not.toHaveTextContent(/include/);
});

it('draws nothing when no import is included or left out', async () => {
  const tree = await render(card(0, 0));
  expect(tree.queryByTestId('fitness-imports')).toBeNull();
});

it('leaves a Garmin library with only its own provenance line', async () => {
  mockSource = { id: 'garmin' };
  const tree = await render(card(0, 0));
  expect(tree.getByTestId('fitness-provenance')).toBeTruthy();
  expect(tree.queryByTestId('fitness-imports')).toBeNull();
});
