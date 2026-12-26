/**
 * Scenario: the "Where it is" sheet of a paired lift, read from the engine's places answer.
 *
 * Expected behaviour: it says the two sources are linked as one activity, offers Unpair when the
 * pair can be parted and says why when it cannot, says intervals.icu lists it twice only with two
 * copies, and names no heart rate source when none was stamped. Its Changes group says none have
 * been recorded when it has none, and names a figure's old and new values with its cause and day.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import {
  FfiPlaceStatus,
  FfiSourceKind,
  type FfiActivityChange,
  type FfiActivityPlaces,
} from 'veloqrs';

import { initialiseI18n } from '@/i18n';
import { ActivityPlacesList } from '@/features/activity/components/ActivityPlaces';

const mockPlaces = jest.fn();
const mockPartLift = jest.fn();

jest.mock('veloqrs', () => {
  const stub = require('@/__tests__/__shared__/veloqrsStub');
  return stub.withOverrides({
    activities: {
      ...stub.activities,
      activityPlaces: (...args: unknown[]) => mockPlaces(...args),
      partLift: (...args: unknown[]) => mockPartLift(...args),
    },
  });
});
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/features/settings/light', () => ({ useGarminAccountShown: () => true }));
jest.mock('@/shared/app/source/useSource', () => ({ useSource: () => null }));

function liftPlaces(
  liftCanPart: boolean,
  copies: number,
  changes: FfiActivityChange[] = []
): FfiActivityPlaces {
  return {
    summary: { heldAt: [FfiSourceKind.Intervals] },
    here: { originalFrom: FfiSourceKind.Phone, recordedHere: true, gave: ['strength'] },
    originalKept: false,
    places: [
      {
        kind: FfiSourceKind.Intervals,
        status: FfiPlaceStatus.Listed,
        day: 1_766_620_800,
        gave: ['laps'],
        copies,
        withheld: false,
        canUpload: false,
        canConnect: false,
      },
    ],
    linkedSources: 2,
    garminUnresolved: false,
    liftCanPart,
    changes,
    scoredAgainst: [],
  } as FfiActivityPlaces;
}

describe('ActivityPlacesList', () => {
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });
  beforeEach(() => jest.clearAllMocks());

  it('links the pair, parts it on Unpair and names no heart rate source', async () => {
    mockPlaces.mockResolvedValue(liftPlaces(true, 1));
    mockPartLift.mockResolvedValue({ ok: true, key: 'lift-1' });
    const onUnpaired = jest.fn();
    render(<ActivityPlacesList activityId="lift-1" onUnpaired={onUnpaired} />);

    expect(await screen.findByText('2 sources, linked as one activity')).toBeTruthy();
    expect(screen.queryByText(/heart rate/i)).toBeNull();
    expect(screen.queryByText('On intervals.icu twice.')).toBeNull();
    fireEvent.press(screen.getByTestId('lift-unpair'));
    await waitFor(() => expect(onUnpaired).toHaveBeenCalledWith('lift-1'));
    expect(mockPartLift).toHaveBeenCalledTimes(1);
  });

  it('says why a pair cannot be parted, and that intervals.icu lists it twice', async () => {
    mockPlaces.mockResolvedValue(liftPlaces(false, 2));
    render(<ActivityPlacesList activityId="lift-1" onUnpaired={jest.fn()} />);

    expect(await screen.findByTestId('lift-cannot-unpair')).toBeTruthy();
    expect(screen.queryByTestId('lift-unpair')).toBeNull();
    expect(screen.getByText('On intervals.icu twice.')).toBeTruthy();
  });

  it('says no changes have been recorded, not that nothing ever changed', async () => {
    mockPlaces.mockResolvedValue(liftPlaces(false, 1));
    render(<ActivityPlacesList activityId="lift-1" onUnpaired={jest.fn()} />);

    expect(await screen.findByText('No changes have been recorded.')).toBeTruthy();
  });

  it('lists a figure change with both values, its cause and its day, and a departure', async () => {
    mockPlaces.mockResolvedValue(
      liftPlaces(false, 1, [
        {
          day: 1_777_798_800,
          event: 'left_source',
          source: FfiSourceKind.Intervals,
          cause: 'section_drawn_from',
        },
        {
          day: 1_776_672_000,
          event: 'figure_changed',
          field: 'moving_time',
          before: '2520',
          after: '2280',
          unit: 's',
          cause: 'source_sent',
        },
      ] as FfiActivityChange[])
    );
    render(<ActivityPlacesList activityId="lift-1" onUnpaired={jest.fn()} />);

    expect(
      await screen.findByText('Left intervals.icu. Kept because a section is drawn from it.')
    ).toBeTruthy();
    expect(
      screen.getByText('Moving time 42:00, now 38:00. intervals.icu sent a new value.')
    ).toBeTruthy();
    expect(screen.queryByTestId('activity-changes-none')).toBeNull();
  });
});
