/**
 * Scenario: a computer unlinks itself while the phone shows a screen other than
 * Linked devices. Its day-after notice must not outlive the link.
 *
 * Expected behaviour: the notices are reconciled when the engine is open, and
 * again on each `remoteConnections` announcement, from the devices the engine
 * still lists.
 */

import { act, render } from '@testing-library/react-native';

import { useLinkNoticesFollowEngine } from '@/features/settings/hooks/useLinkNoticesFollowEngine';

const mockKeep = jest.fn(async (_listed: readonly string[]) => undefined);
jest.mock('@/features/settings/lib/notifications/notificationService', () => ({
  keepLinkNotices: (listed: readonly string[]) => mockKeep(listed),
}));

let mockListed: string[] = [];
jest.mock('veloqrs', () => {
  const stub = require('@/__tests__/__shared__/veloqrsStub');
  return stub.withOverrides({
    remote: {
      ...stub.remote,
      linkedDevicesScreen: () => ({ browsers: mockListed.map((id) => ({ device: { id } })) }),
    },
  });
});

const listeners: Record<string, (() => void)[]> = {};
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({
    subscribe: (event: string, cb: () => void) => {
      (listeners[event] ||= []).push(cb);
      return () => {
        listeners[event] = (listeners[event] || []).filter((l) => l !== cb);
      };
    },
  }),
}));
jest.mock('@/shared/native/useEngineReady', () => ({ useEngineReady: () => true }));

function Probe() {
  useLinkNoticesFollowEngine();
  return null;
}

describe('useLinkNoticesFollowEngine', () => {
  beforeEach(() => {
    mockKeep.mockClear();
    mockListed = ['7', '8'];
  });

  it('keeps the listed devices once the engine is open', () => {
    render(<Probe />);
    expect(mockKeep).toHaveBeenLastCalledWith(['7', '8']);
  });

  it('drops the notice of a device that unlinked itself, with no screen mounted', () => {
    render(<Probe />);
    mockListed = ['8'];
    act(() => listeners.remoteConnections?.forEach((l) => l()));
    expect(mockKeep).toHaveBeenLastCalledWith(['8']);
  });
});
