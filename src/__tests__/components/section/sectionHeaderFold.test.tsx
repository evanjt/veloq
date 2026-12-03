import React from 'react';
import { render, within } from '@testing-library/react-native';
import { SectionHeader } from '@/features/routes/components/section/SectionHeader';
import { sectionActionChips } from '@/features/routes/lib/sectionActionChips';
import type { FrequentSection } from '@/types';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('@/features/routes/components/SectionMapView', () => ({
  SectionMapView: () => null,
}));
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useMetricSystem: () => true,
}));

/**
 * Scenario: a climbing section that is pinned, partly excluded and flagged as lift ground.
 * Expected behaviour: the grades join the stats line, and the kept state and the lift flag are
 * words beside the date line. None of them is a block of its own under the numbers.
 */
const CLIMB: FrequentSection = {
  id: 's1',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
  elevationGainM: 90,
  avgGradePercent: 7.5,
  maxGradePercent: 12,
  klass: 'climb',
  isLift: true,
};

function renderHeader(partlyExcluded: boolean) {
  const chips = sectionActionChips({
    sectionType: 'auto',
    isUserDefined: false,
    pinnedVersion: 2,
  });
  return render(
    <SectionHeader
      section={CLIMB}
      activityColor="#000000"
      iconName="bike"
      activityCount={3}
      customName={null}
      onSaveName={jest.fn()}
      chips={chips}
      partlyExcluded={partlyExcluded}
    />
  );
}

describe('section header folds its extra rows into the peek lines', () => {
  vaultIt('draws no grades row, status line or lift badge block', async () => {
    const tree = await renderHeader(true);

    expect(tree.queryByTestId('section-detail-grades')).toBeNull();
    expect(tree.queryByTestId('section-status-line')).toBeNull();
    expect(tree.queryByTestId('section-lift-badge')).toBeNull();
  });

  it('states the grades in the stats line', async () => {
    const tree = await renderHeader(false);
    const stats = within(tree.getByTestId('section-detail-stats'));

    expect(stats.getByText(/7\.5/)).toBeTruthy();
    expect(stats.getByText(/maxGradeValue/)).toBeTruthy();
  });

  it('states the kept state and the lift flag as words beside the date line', async () => {
    const tree = await renderHeader(true);

    expect(tree.getByTestId('section-pinned-version')).toBeTruthy();
    expect(tree.getByTestId('section-partly-excluded')).toBeTruthy();
    expect(tree.getByTestId('section-lift-state')).toBeTruthy();
    expect(tree.queryByTestId('section-accepted')).toBeNull();
  });
});
