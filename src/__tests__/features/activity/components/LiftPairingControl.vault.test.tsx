/**
 * Scenario: a lift this phone recorded can be paired with a recording from elsewhere on its day.
 *
 * Expected behaviour: pressing a candidate only selects it, Pair pairs once, a pair is always
 * described with its source, a pair that cannot be parted still says why, and a refusal is shown
 * as translated text rather than the engine's sentence.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { initialiseI18n } from '@/i18n';
import { LiftPairingControl } from '@/features/activity/components/LiftPairingControl';

const mockPairLift = jest.fn();
const mockPartLift = jest.fn();
const mockInform = jest.fn();

jest.mock('veloqrs', () => {
  const stub = require('@/__tests__/__shared__/veloqrsStub');
  return stub.withOverrides({
    activities: {
      ...stub.activities,
      pairLift: (...args: unknown[]) => mockPairLift(...args),
      partLift: (...args: unknown[]) => mockPartLift(...args),
    },
  });
});
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/ui/dialog', () => ({ inform: (args: unknown) => mockInform(args) }));

const partner = {
  activityId: 'i1',
  name: 'Morning lift',
  sport: 'WeightTraining',
  startLocal: BigInt(1_700_000_000),
  elapsedSecs: BigInt(3000),
  source: 'sources.kind.garmin',
};

function open(pairing: unknown, onChanged = jest.fn()) {
  render(
    <LiftPairingControl activityId="phone-1" pairing={pairing as never} onChanged={onChanged} />
  );
  return onChanged;
}

describe('LiftPairingControl', () => {
  beforeAll(async () => {
    await initialiseI18n('en-GB');
  });
  beforeEach(() => jest.clearAllMocks());

  it('selects a candidate on press and pairs once on Pair', async () => {
    mockPairLift.mockResolvedValue({ ok: true, key: 'i1' });
    const onChanged = open({ paired: false, canPart: false, partners: [partner] });
    fireEvent.press(screen.getByTestId('lift-pair'));
    fireEvent.press(screen.getByTestId('lift-partner-i1'));
    expect(mockPairLift).not.toHaveBeenCalled();
    expect(screen.getByText(/These become one activity.*from Garmin/)).toBeTruthy();
    fireEvent.press(screen.getByTestId('lift-pair-confirm'));
    expect(mockPairLift).toHaveBeenCalledTimes(1);
    expect(mockPairLift).toHaveBeenCalledWith('phone-1', 'i1');
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith('i1'));
  });

  it('names the source of a pair and why it cannot be parted', () => {
    open({ paired: true, canPart: false, partners: [], source: 'sources.kind.garmin' });
    expect(screen.getByTestId('lift-pair-note').props.children).toBe(
      'Recorded on this phone and by Garmin. Your sets are from the phone. Heart rate is from Garmin.'
    );
    expect(screen.getByTestId('lift-cannot-unpair')).toBeTruthy();
    expect(screen.queryByTestId('lift-unpair')).toBeNull();
  });

  it('shows a refusal as translated text', async () => {
    mockPairLift.mockResolvedValue({
      ok: false,
      reason: 'notPartner',
      detail: 'the lift cannot be paired with that activity',
    });
    open({ paired: false, canPart: false, partners: [partner] });
    fireEvent.press(screen.getByTestId('lift-pair'));
    fireEvent.press(screen.getByTestId('lift-partner-i1'));
    fireEvent.press(screen.getByTestId('lift-pair-confirm'));
    await waitFor(() =>
      expect(mockInform).toHaveBeenCalledWith({
        title: "Couldn't pair these recordings",
        message: 'These two recordings cannot be paired.',
      })
    );
  });

  it('says intervals.icu holds the workout twice only when the pair holds two copies', () => {
    const { unmount } = render(
      <LiftPairingControl
        activityId="phone-1"
        pairing={
          {
            paired: true,
            canPart: true,
            partners: [],
            source: 'sources.kind.garmin',
            intervalsCopies: 2,
          } as never
        }
        onChanged={jest.fn()}
      />
    );
    expect(screen.getByTestId('lift-intervals-twice')).toBeTruthy();
    unmount();
    open({
      paired: true,
      canPart: true,
      partners: [],
      source: 'sources.kind.garmin',
      intervalsCopies: 1,
    });
    expect(screen.queryByTestId('lift-intervals-twice')).toBeNull();
  });
});
