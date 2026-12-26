/**
 * Scenario: a section was re-cut where most of the athlete's activities turn back, and one record
 * moved with it. The activity screen lists the change through i18next's real en-GB bundle.
 * Expected behaviour: the row says why and which record moved, speaks all of it, and a press opens
 * that section's history at the row's own entry.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import type { ActivityLedgerChange } from 'veloqrs';
import { ActivityLedgerChanges } from '@/features/activity/components/ActivityLedgerChanges';
import { resolvedLocale } from '../../../i18n/resolvedLocale';

const mockOpenDetail = jest.fn();
jest.mock('@/shared/app/MapSheetCards', () => ({
  useOpenDetail: () => mockOpenDetail,
}));
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useMetricSystem: () => true,
}));

const recut = (relation: string): ActivityLedgerChange =>
  ({
    eventId: 41,
    sectionId: 'hill-climb',
    sectionName: 'Hill climb',
    sectionType: 'auto',
    at: '2026-09-12 08:15:00',
    kind: 'recut',
    relation,
    available: true,
    summary: {
      lengthBefore: 3000,
      lengthAfter: 1500,
      moved: 'end',
      reason: { kind: 'traffic_cliff', count: 11, of: 15 },
      records: [{ from: 482, to: 251 }],
    },
  }) as unknown as ActivityLedgerChange;

async function renderChanges(changes: ActivityLedgerChange[]) {
  const i18n = createInstance();
  await i18n.init({
    lng: 'en-GB',
    resources: { 'en-GB': { translation: resolvedLocale('en-GB') } },
    interpolation: { escapeValue: false },
  });
  return render(
    <I18nextProvider i18n={i18n}>
      <ActivityLedgerChanges changes={changes} isDark={false} />
    </I18nextProvider>
  );
}

describe('ActivityLedgerChanges', () => {
  beforeEach(() => mockOpenDetail.mockClear());

  it('draws the reason and the moved record, and speaks both', async () => {
    const screen = await renderChanges([recut('record_gained')]);
    expect(screen.getByText(/most of your activities \(11 of 15\)/)).toBeTruthy();
    expect(screen.getByText('Record 8:02 to 4:11')).toBeTruthy();
    expect(screen.getByText('This activity set the new record.')).toBeTruthy();
    const label = screen.getByTestId('activity-ledger-change-41').props.accessibilityLabel;
    expect(label).toContain('11 of 15');
    expect(label).toContain('Record 8:02 to 4:11');
    expect(label).toContain('This activity set the new record.');
  });

  it('opens the section history at the row entry', async () => {
    const screen = await renderChanges([recut('around')]);
    fireEvent.press(screen.getByTestId('activity-ledger-change-41'));
    expect(mockOpenDetail).toHaveBeenCalledWith({
      kind: 'section-history',
      id: 'hill-climb',
      params: { event: '41' },
    });
  });
});
