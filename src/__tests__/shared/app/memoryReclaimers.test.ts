/**
 * Expected behaviour: each registered reclaimer gives back only what it can rebuild,
 * and gives back more the closer the level is to the kill.
 */
import { AppState, Platform } from 'react-native';

import { registerMapSurfaceReclaimer } from '@/features/maps/lib/mapMemoryReclaimer';
import { dispatchMemoryPressure, TRIM_COMPLETE, TRIM_MODERATE } from '@/shared/app/memoryPressure';

jest.mock('@/features/maps/lib/mapSurfaceRegistry', () => ({
  releaseMountedSurfaces: jest.fn(() => 0),
  rebuildReleasedSurfaces: jest.fn(() => 0),
}));

jest.mock('@/shared/app/memoryPressure', () => ({
  ...jest.requireActual('@/shared/app/memoryPressure'),
  clearNativeImageCache: jest.fn(),
}));

jest.mock('@/shared/native/engineMemory', () => ({
  releaseEngineMemory: jest.fn(),
}));

const { releaseMountedSurfaces, rebuildReleasedSurfaces } = jest.requireMock(
  '@/features/maps/lib/mapSurfaceRegistry'
);

function setAppState(state: string): void {
  Object.defineProperty(AppState, 'currentState', { value: state, configurable: true });
}

describe('map surface reclaimer', () => {
  const originalOs = Platform.OS;
  let off: () => void;
  const handlers: ((state: string) => void)[] = [];

  beforeEach(() => {
    handlers.length = 0;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((event, handler) => {
      if (event === 'change') handlers.push(handler as (state: string) => void);
      return { remove: jest.fn() } as never;
    });
    releaseMountedSurfaces.mockClear();
    rebuildReleasedSurfaces.mockClear();
    off = registerMapSurfaceReclaimer();
  });

  afterEach(() => {
    off();
    jest.restoreAllMocks();
    Platform.OS = originalOs;
  });

  it('releases every mounted surface from TRIM_MEMORY_MODERATE in the background', () => {
    Platform.OS = 'ios';
    setAppState('background');
    dispatchMemoryPressure(TRIM_MODERATE);
    expect(releaseMountedSurfaces).toHaveBeenCalledTimes(1);
  });

  it("never tears down a map the athlete is looking at, which is iOS's warning", () => {
    setAppState('active');
    dispatchMemoryPressure(TRIM_COMPLETE);
    expect(releaseMountedSurfaces).not.toHaveBeenCalled();
  });

  it('rebuilds on the next foreground and not before', () => {
    setAppState('background');
    dispatchMemoryPressure(TRIM_COMPLETE);
    expect(handlers).toHaveLength(1);

    handlers[0]?.('inactive');
    expect(rebuildReleasedSurfaces).not.toHaveBeenCalled();

    handlers[0]?.('active');
    expect(rebuildReleasedSurfaces).toHaveBeenCalledTimes(1);
  });
});

// Every feature step that sign-out, the library wipe and the storage figures run, by the
// name its feature registers it under. A step missing here is a feature that leaves
// something behind, or leaves it out of a figure, and the name says which.
const EXPECTED_STEPS: Record<string, string[]> = {
  'session.holdOutgoing': ['recording-outgoing-queue'],
  'session.holdIncoming': ['recording-incoming-queue'],
  'session.clearPendingSignIn': ['auth-pending-key'],
  'session.resetUploadPermission': ['recording-upload-permission'],
  'session.disablePush': ['settings-notification-switch'],
  'session.releasePush': ['settings-push-token'],
  'session.registerPush': ['settings-push-token'],
  'session.discardHeldImport': ['settings-held-import'],
  'session.disconnectGarmin': ['settings-garmin'],
  'session.removeAppleHealth': ['health-apple-health'],
  'wipe.beforeEngine': ['recording-ownerless-adoptions'],
  'wipe.parallel': [
    'maps-terrain-previews',
    'maps-camera-overrides',
    'maps-camera-state',
    'sensors-known-sensors',
    'routes-track-fetch-notice',
    'insights-task-runs',
    'insights-fingerprint',
    'auth-pending-key',
    'health-apple-anchor',
    'health-apple-wellness',
    'health-connect-sync',
    'settings-local-state',
  ],
  'wipe.afterwards': [
    'insights-activity-pushes',
    'shared-image-disk-cache',
    'settings-notifications',
    'home-widget-snapshot',
    'settings-after-engine',
    'shared-import-folder',
    'recording-upload-permission',
    'insights-store',
    'shared-unit-preference',
  ],
  'size.buckets': ['maps-heatmap-tiles', 'maps-terrain-previews'],
  'size.athleteFiles': ['settings-library-copies'],
};

describe('lifecycle steps', () => {
  it('registers every feature step once the composition module has loaded', () => {
    jest.isolateModules(() => {
      require('@/composition/lifecycleRegistrations');
      require('@/shared/storage/libraryWipe');
      const names = (
        require('@/shared/app/lifecycleSteps') as typeof import('@/shared/app/lifecycleSteps')
      ).registeredStepNames();
      // The parallel steps run together, so their order is not part of what is kept.
      const sorted = (all: Record<string, string[]>) => ({
        ...all,
        'wipe.parallel': [...all['wipe.parallel']].sort(),
      });
      expect(sorted(names)).toEqual(sorted(EXPECTED_STEPS));
    });
  });

  it('refuses a step name registered twice', () => {
    jest.isolateModules(() => {
      const { StepPhase } =
        require('@/shared/app/lifecycleSteps') as typeof import('@/shared/app/lifecycleSteps');
      const phase = new StepPhase('probe');
      phase.register('one', () => {});
      expect(() => phase.register('one', () => {})).toThrow(/already registered/);
    });
  });

  it('runs steps by order then registration, and a settled run survives a throw', async () => {
    const { StepPhase } =
      require('@/shared/app/lifecycleSteps') as typeof import('@/shared/app/lifecycleSteps');
    const phase = new StepPhase('probe');
    const ran: string[] = [];
    phase.register('late', () => ran.push('late'), 20);
    phase.register(
      'boom',
      () => {
        throw new Error('boom');
      },
      10
    );
    phase.register('early', () => ran.push('early'), 10);
    expect(phase.names()).toEqual(['boom', 'early', 'late']);
    await phase.settleInOrder();
    expect(ran).toEqual(['early', 'late']);
    ran.length = 0;
    await expect(phase.run()).rejects.toThrow('boom');
    expect(ran).toEqual([]);
  });

  it('runs the sign-out steps once and in order, and the wipe runs on past one that throws', async () => {
    const calls: string[] = [];
    let wipe: typeof import('@/shared/storage/libraryWipe');
    let steps: typeof import('@/shared/app/lifecycleSteps');
    jest.isolateModules(() => {
      steps = require('@/shared/app/lifecycleSteps');
      wipe = require('@/shared/storage/libraryWipe');
    });
    const { wipe: phases } = steps!.lifecycle;
    phases.beforeEngine.register('first', () => calls.push('beforeEngine'));
    phases.parallel.register('throws', () => {
      throw new Error('one step fails');
    });
    phases.parallel.register('survives', () => calls.push('parallel'));
    phases.afterwards.register('a', () => calls.push('a'), 1);
    phases.afterwards.register('b', () => calls.push('b'), 2);
    await wipe!.wipeLibrary();
    expect(calls).toEqual(['beforeEngine', 'parallel', 'a', 'b']);
  });

  it('signs out through each registered step once, in the order the store runs them', async () => {
    const calls: string[] = [];
    let store: typeof import('@/shared/app/AuthStore');
    let steps: typeof import('@/shared/app/lifecycleSteps');
    jest.isolateModules(() => {
      steps = require('@/shared/app/lifecycleSteps');
      store = require('@/shared/app/AuthStore');
    });
    const { session } = steps!.lifecycle;
    session.holdOutgoing.register('probe', (athleteId) => calls.push(`holdOutgoing:${athleteId}`));
    session.releasePush.register('probe', () => calls.push('releasePush'));
    session.disconnectGarmin.register('probe', () => calls.push('disconnectGarmin'));
    session.clearPendingSignIn.register('probe', () => calls.push('clearPendingSignIn'));
    store!.useAuthStore.setState({
      athleteId: 'g_probe',
      isAuthenticated: true,
      authMethod: 'garmin',
    });
    await store!.useAuthStore.getState().clearCredentials();
    expect(calls).toEqual(['holdOutgoing:g_probe', 'disconnectGarmin', 'clearPendingSignIn']);
  });
});
