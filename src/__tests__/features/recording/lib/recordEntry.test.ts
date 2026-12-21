import {
  entryGpsState,
  recordingEntryHref,
  resolveEntryGps,
} from '@/features/recording/lib/recordEntry';
import { planRecordingStart } from '@/features/recording/lib/armCountdown';
import { locationGrant } from '@/shared/app/permissions/locationGrant';
import type { LocationPermissionResponse } from 'expo-location';

describe('the route a Start takes', () => {
  it('starts the recording on arrival', () => {
    const href = recordingEntryHref('Ride');
    expect(href).toBe('/recording/Ride?from=entry');
    const from = new URLSearchParams(href.split('?')[1]).get('from') ?? undefined;
    expect(planRecordingStart({ canRecord: true, status: 'idle', from })).toBe('start');
  });

  it('carries a followed workout', () => {
    expect(recordingEntryHref('Run', 77)).toBe('/recording/Run?from=entry&pairedEventId=77');
  });
});

describe('GPS state before a ride', () => {
  const granted = {
    servicesEnabled: true,
    permission: 'granted',
    fix: null,
    timedOut: false,
    precision: 'precise',
    rejectThreshold: 30,
  } as const;

  it('names the device switch at once when location is off', () => {
    expect(resolveEntryGps({ ...granted, servicesEnabled: false })).toBe('servicesOff');
  });

  it('is checking while the switch has not been read yet', () => {
    expect(resolveEntryGps({ ...granted, servicesEnabled: null })).toBe('checking');
  });

  it('is denied when the switch is on and the permission is refused', () => {
    expect(resolveEntryGps({ ...granted, permission: 'denied' })).toBe('none');
  });

  it('names an approximate grant before the first fix rather than waiting it out', () => {
    expect(resolveEntryGps({ ...granted, precision: 'approximate' })).toBe('approximate');
  });

  it('names an approximate grant over a coarse fix', () => {
    expect(resolveEntryGps({ ...granted, precision: 'approximate', fix: { accuracy: 500 } })).toBe(
      'approximate'
    );
  });

  it('names the switch over an approximate grant', () => {
    expect(resolveEntryGps({ ...granted, servicesEnabled: false, precision: 'approximate' })).toBe(
      'servicesOff'
    );
  });
});

describe('GPS readiness under an approximate location grant', () => {
  const coarse = {
    status: 'granted',
    granted: true,
    canAskAgain: true,
    expires: 'never',
    android: { accuracy: 'coarse' },
  } as LocationPermissionResponse;

  it('reads a granted coarse response with a 500 m fix as approximate, not weak', () => {
    expect(entryGpsState(500, 30, locationGrant(coarse).precision)).toBe('approximate');
  });

  it('is approximate before the first fix, since no fix will be tight enough', () => {
    expect(entryGpsState(null, 30, 'approximate')).toBe('approximate');
  });

  it('keeps a precise grant on the fix alone', () => {
    expect(entryGpsState(500, 30, 'precise')).toBe('weak');
    expect(entryGpsState(8, 30, 'precise')).toBe('ready');
  });
});
