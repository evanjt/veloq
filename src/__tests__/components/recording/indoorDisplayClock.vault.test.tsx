/**
 * Scenario: an indoor ride is recording with the header clock at 5:03.
 * Expected behaviour: the picture under the header draws the sport, and
 * no clock repeats the header's reading.
 */

import React from 'react';
import { render, screen } from '@testing-library/react-native';

import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { IndoorDisplay } from '@/features/recording/components/IndoorDisplay';

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());

// The shared app barrel reaches the engine and the billing module through it.
jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides({}));
jest.mock('react-native-iap', () => ({
  useIAP: () => ({
    connected: false,
    products: [],
    fetchProducts: jest.fn(),
    requestPurchase: jest.fn(),
    finishTransaction: jest.fn(),
  }),
  ErrorCode: { UserCancelled: 'user-cancelled' },
}));

describe('the indoor picture', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useRecordingStore.getState().reset();
    useRecordingStore.setState({
      status: 'recording',
      startTime: Date.now() - 303000,
      pausedDuration: 0,
      laps: [],
    } as never);
  });

  afterEach(() => {
    jest.useRealTimers();
    useRecordingStore.getState().reset();
  });

  it('shows no clock, so the header is the only place elapsed time reads', async () => {
    await render(
      <IndoorDisplay activityType={'VirtualRide' as never} surface="#fff" border="#ccc" />
    );

    expect(screen.queryByText('5:03')).toBeNull();
    expect(screen.queryByText('05:03')).toBeNull();
  });
});
