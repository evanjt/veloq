/**
 * Scenario: a linked browser's hello said whether it keeps a copy of the
 * library on its computer.
 *
 * Expected behaviour: the detail names a kept copy, names no copy, and shows
 * nothing when the hello did not say.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import { LinkedDeviceDetail } from '@/features/settings/components/LinkedDeviceDetail';
import type { FfiLinkedConnection, FfiLinkedDevice } from 'veloqrs';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

const device = {
  id: '7',
  name: 'Firefox on Linux',
  kind: 'browser',
  createdAt: 1_700_000_000,
  expiresAt: null,
  scope: [],
} as unknown as FfiLinkedDevice;

function connectionWith(keepsCopy: boolean | null | undefined): FfiLinkedConnection {
  return {
    deviceId: '7',
    startedAt: 1_700_000_100,
    endedAt: null,
    endReason: null,
    remoteAddress: '192.0.2.42',
    thisNetwork: true,
    country: null,
    client: { kind: 'browser', browser: 'Firefox', os: 'Linux', keepsCopy },
  } as unknown as FfiLinkedConnection;
}

function detail(connections: FfiLinkedConnection[]) {
  return render(
    <LinkedDeviceDetail
      device={device}
      writes={[]}
      connections={connections}
      onRename={jest.fn()}
      onSetScope={jest.fn()}
      onDisconnect={jest.fn()}
      onRemove={jest.fn()}
    />
  );
}

describe('the copy line of a linked browser', () => {
  it('names the copy a browser keeps', () => {
    const { getByText } = detail([connectionWith(true)]);
    expect(getByText('remoteLink.copyKept')).toBeTruthy();
  });

  it('names that a browser keeps none', () => {
    const { getByText, queryByText } = detail([connectionWith(false)]);
    expect(getByText('remoteLink.copyNotKept')).toBeTruthy();
    expect(queryByText('remoteLink.copyKept')).toBeNull();
  });

  it.each([null, undefined])('shows no line when the hello did not say (%s)', (unknown) => {
    const { queryByText } = detail([connectionWith(unknown)]);
    expect(queryByText('remoteLink.copyKept')).toBeNull();
    expect(queryByText('remoteLink.copyNotKept')).toBeNull();
  });

  it('shows no line before any connection', () => {
    const { queryByText } = detail([]);
    expect(queryByText('remoteLink.copyKept')).toBeNull();
  });
});
