/**
 * Scenario: the "Where it is" sheet of a paired lift, read from the engine's places answer.
 *
 * Expected behaviour: it says the two sources are linked as one activity, offers Unpair when the
 * pair can be parted and says why when it cannot, says intervals.icu lists it twice only with two
 * copies, and names no heart rate source when none was stamped.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { FfiPlaceStatus, FfiSourceKind, type FfiActivityPlaces } from 'veloqrs';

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

function liftPlaces(liftCanPart: boolean, copies: number): FfiActivityPlaces {
  return {
    summary: { heldAt: [FfiSourceKind.Intervals] },
    here: { originalFrom: FfiSourceKind.Phone, recordedHere: true, gave: ['strength'] },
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
});
