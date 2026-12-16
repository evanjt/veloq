/**
 * Scenario: a library is filled from several sources, and the athlete removes
 * one of them. The keychain keeps what the remaining sources need and the
 * engine lists the sources the library still has.
 *
 * Expected behaviour: the session lives while any source, or the library
 * itself, remains. Removing intervals.icu from a library that also has a
 * Garmin key leaves the Garmin session, not the login screen.
 */

import { FfiSourceKind } from 'veloqrs';

import { resolveStoredSession } from '@/shared/app/storedSession';

const none = { apiKey: null, accessToken: null, athleteId: null, garminKey: null };

describe('resolveStoredSession with the library the engine holds', () => {
  it('keeps a Garmin session once intervals.icu is removed beside a Garmin key', () => {
    const stored = { ...none, athleteId: 'i4242', garminKey: 'key' };
    expect(
      resolveStoredSession(stored, { connected: [FfiSourceKind.Garmin, FfiSourceKind.Phone] })
    ).toEqual({
      authMethod: 'garmin',
      isAuthenticated: true,
    });
  });

  it('keeps the library as the session once every source is removed', () => {
    expect(resolveStoredSession({ ...none, athleteId: 'i4242' }, { connected: [] })).toEqual({
      authMethod: 'files',
      isAuthenticated: true,
    });
  });

  it('reads a Garmin source whose key is missing as the library alone', () => {
    expect(resolveStoredSession(none, { connected: [FfiSourceKind.Garmin] })).toEqual({
      authMethod: 'files',
      isAuthenticated: true,
    });
  });

  it('leaves a Garmin key the library no longer lists out of the session', () => {
    const stored = { ...none, athleteId: 'i4242', garminKey: 'key' };
    expect(resolveStoredSession(stored, { connected: [FfiSourceKind.Files] })).toEqual({
      authMethod: 'files',
      isAuthenticated: true,
    });
  });

  it('lets an intervals.icu credential decide first', () => {
    const stored = { ...none, athleteId: 'i4242', apiKey: 'k', garminKey: 'key' };
    expect(
      resolveStoredSession(stored, { connected: [FfiSourceKind.Intervals, FfiSourceKind.Garmin] })
    ).toEqual({
      authMethod: 'apiKey',
      isAuthenticated: true,
    });
  });

  it('opens a kept library at launch, before the engine can say which sources it has', () => {
    const stored = { ...none, athleteId: 'i4242', garminKey: 'key' };
    expect(resolveStoredSession(stored)).toEqual({ authMethod: null, isAuthenticated: false });
    const launch = resolveStoredSession({ ...stored, filesSource: true });
    expect(launch).toEqual({ authMethod: 'files', isAuthenticated: true });
    expect(resolveStoredSession(stored, { connected: [FfiSourceKind.Garmin] }).authMethod).toBe(
      'garmin'
    );
  });
});
