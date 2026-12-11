// Mock split: react-i18next is the real instance, where the main file returns keys with values
/**
 * Scenario: an out-and-back section on its card, each direction with its own best and average
 * from the engine's read.
 *
 * Expected behaviour: one line under the stats reads each direction's best beside its average,
 * forward then reverse, with its direction cue. The stats line carries no best of its own, so
 * the reverse best is stated and no best is stated twice.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { i18n, initialiseI18n } from '@/i18n';
import { SectionHeader } from '@/features/routes/components/section/SectionHeader';
import type { FrequentSection } from '@/types';
import { typography } from '@/theme';
import type { FfiDirectionLine } from 'veloqrs';

jest.mock('@/features/routes/components/SectionMapView', () => ({
  SectionMapView: () => null,
}));
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useMetricSystem: () => true,
}));

beforeAll(async () => {
  await initialiseI18n('en-AU');
  await i18n.changeLanguage('en-AU');
});

const SECTION: FrequentSection = {
  id: 's1',
  sectionType: 'auto',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1400,
  activityIds: ['a1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
};

const line = (best: number, avg: number, record: boolean): FfiDirectionLine => ({
  bestTimeSecs: best,
  bestEstimated: false,
  bestIsRecord: record,
  avgTimeSecs: avg,
});

function header(props: Record<string, unknown>) {
  return render(
    <SectionHeader
      section={SECTION}
      activityColor="#000000"
      iconName="bike"
      activityCount={26}
      customName={null}
      onSaveName={jest.fn()}
      basis="time"
      {...props}
    />
  );
}

describe('section card direction line', () => {
  it("states each direction's own best and average, and the stats line states no best", async () => {
    const { getByTestId } = await header({
      forwardLine: line(409, 432, true),
      reverseLine: line(418, 450, false),
    });

    expect(getByTestId('section-direction-line-forward')).toHaveTextContent('PR 6:49 · 7:12 avg');
    expect(getByTestId('section-direction-line-reverse')).toHaveTextContent('6:58 best · 7:30 avg');
    expect(getByTestId('section-direction-line-forward-cue')).toBeTruthy();
    expect(getByTestId('section-detail-stats')).not.toHaveTextContent(/6:49|6:58|PR|best/);
  });

  it('names a record outside the range as a press that shows its ride', async () => {
    const onShowRecord = jest.fn();
    const { getByTestId, getByLabelText } = await header({
      forwardLine: { ...line(430, 440, false), recordTimeSecs: 409, recordActivityId: 'old-ride' },
      reverseLine: null,
      onShowRecord,
    });

    expect(getByTestId('section-direction-line-forward')).toHaveTextContent('7:10 best');
    expect(getByTestId('section-direction-record-forward')).toHaveTextContent('PR 6:49');
    fireEvent.press(getByLabelText('PR 6:49, show the ride'));
    expect(onShowRecord).toHaveBeenCalledWith('old-ride', 'forward');
  });

  vaultIt("sets the record press and the average in the line's own type", async () => {
    const { getByTestId, getByText } = await header({
      forwardLine: null,
      reverseLine: { ...line(430, 440, false), recordTimeSecs: 409, recordActivityId: 'old-ride' },
      onShowRecord: jest.fn(),
    });

    expect(getByTestId('section-direction-record-reverse-label')).toHaveTextContent('PR 6:49');
    expect(getByTestId('section-direction-record-reverse-label')).toHaveStyle(typography.bodyBold);
    expect(getByText(/avg/)).toHaveStyle(typography.bodyBold);
  });

  vaultIt('draws one direction when only one has attempts', async () => {
    const { getByTestId, queryByTestId } = await header({
      forwardLine: null,
      reverseLine: line(418, 450, true),
    });

    expect(getByTestId('section-direction-line-reverse')).toHaveTextContent('PR 6:58 · 7:30 avg');
    expect(queryByTestId('section-direction-line-forward')).toBeNull();
  });

  vaultIt('draws no line until the attempts are read', async () => {
    const { queryByTestId } = await header({ forwardLine: null, reverseLine: null });

    expect(queryByTestId('section-direction-lines')).toBeNull();
  });
});
