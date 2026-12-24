/**
 * Scenario: the test flows open the development build's links to seed a
 * library of intervals.icu and Garmin and then reject its session, which demo
 * mode cannot reach because it holds no source and no credential.
 *
 * Expected behaviour: only the development build reads either link. The seed
 * connects the sources it names, both when it names none, and signs in by API
 * key only when intervals.icu is among them and the engine took the seed. A
 * word that is no source seeds nothing. The rejection parks the sync service
 * and touches nothing else.
 */

import { FfiSourceKind, sync } from 'veloqrs';

import {
  SEED_ATHLETE_ID,
  devSourcesAction,
  runDevSourcesAction,
} from '@/features/settings/lib/devSources';
import { useAuthStore } from '@/shared/app/AuthStore';

const setCredentials = jest.fn(async (_apiKey: string, _athleteId: string) => undefined);

beforeEach(() => {
  jest.mocked(sync.debugSeedSources).mockClear();
  jest.mocked(sync.debugRejectSession).mockClear();
  setCredentials.mockClear();
  useAuthStore.setState({ setCredentials } as never);
});

describe('the development action a link asks for', () => {
  it('reads the seed link with the sources it names, in its order', () => {
    expect(devSourcesAction('veloq://dev-seed-sources?sources=garmin,intervals', true)).toEqual({
      kind: 'seed',
      sources: [FfiSourceKind.Garmin, FfiSourceKind.Intervals],
    });
  });

  it('seeds intervals.icu alone when the link names it alone', () => {
    expect(devSourcesAction('veloq://dev-seed-sources?sources=intervals', true)).toEqual({
      kind: 'seed',
      sources: [FfiSourceKind.Intervals],
    });
  });

  it.each([
    'veloq://dev-seed-sources',
    'veloq://dev-seed-sources?sources=',
    'veloq:///dev-seed-sources/',
  ])('seeds intervals.icu and Garmin when %s names no source', (link) => {
    expect(devSourcesAction(link, true)).toEqual({
      kind: 'seed',
      sources: [FfiSourceKind.Intervals, FfiSourceKind.Garmin],
    });
  });

  it('names a source once however often the link repeats it', () => {
    expect(
      devSourcesAction('veloq://dev-seed-sources?sources=intervals,intervals,garmin', true)
    ).toEqual({ kind: 'seed', sources: [FfiSourceKind.Intervals, FfiSourceKind.Garmin] });
  });

  it('seeds nothing from a link that names a word that is no source', () => {
    expect(devSourcesAction('veloq://dev-seed-sources?sources=intervals,garmn', true)).toEqual({
      kind: 'seed',
      sources: null,
    });
  });

  it('reads the rejection link', () => {
    expect(devSourcesAction('veloq://dev-reject-session', true)).toEqual({ kind: 'reject' });
  });

  it.each(['veloq://dev-seed-sources?sources=intervals,garmin', 'veloq://dev-reject-session'])(
    'reads nothing from %s outside the development build',
    (link) => {
      expect(devSourcesAction(link, false)).toBeNull();
    }
  );

  it.each(['veloq://debug', 'veloq://settings', 'veloq://dev-seed-sources-extra'])(
    'reads nothing from %s, which is another link',
    (link) => {
      expect(devSourcesAction(link, true)).toBeNull();
    }
  );
});

describe('carrying out a development action', () => {
  it('seeds both sources and signs the seeded athlete in by API key', async () => {
    await runDevSourcesAction({
      kind: 'seed',
      sources: [FfiSourceKind.Intervals, FfiSourceKind.Garmin],
    });

    expect(sync.debugSeedSources).toHaveBeenCalledWith(
      [FfiSourceKind.Intervals, FfiSourceKind.Garmin],
      SEED_ATHLETE_ID
    );
    expect(setCredentials).toHaveBeenCalledTimes(1);
    expect(setCredentials.mock.calls[0][1]).toBe(SEED_ATHLETE_ID);
    // The seed runs first: the engine points the transport at nothing before a
    // credential exists to send.
    expect(jest.mocked(sync.debugSeedSources).mock.invocationCallOrder[0]).toBeLessThan(
      setCredentials.mock.invocationCallOrder[0]
    );
  });

  it('signs nobody in when the seed holds no intervals.icu source', async () => {
    await runDevSourcesAction({ kind: 'seed', sources: [FfiSourceKind.Garmin] });

    expect(sync.debugSeedSources).toHaveBeenCalledWith([FfiSourceKind.Garmin], SEED_ATHLETE_ID);
    expect(setCredentials).not.toHaveBeenCalled();
  });

  it('signs nobody in when the engine refuses the seed', async () => {
    jest.mocked(sync.debugSeedSources).mockImplementationOnce(() => {
      throw new Error('engine not ready');
    });

    await expect(
      runDevSourcesAction({ kind: 'seed', sources: [FfiSourceKind.Intervals] })
    ).resolves.toBeUndefined();

    expect(setCredentials).not.toHaveBeenCalled();
  });

  it('seeds nothing for a link that named a word that is no source', async () => {
    await runDevSourcesAction({ kind: 'seed', sources: null });

    expect(sync.debugSeedSources).not.toHaveBeenCalled();
    expect(setCredentials).not.toHaveBeenCalled();
  });

  it('parks the sync service on a rejection and seeds nothing', async () => {
    await runDevSourcesAction({ kind: 'reject' });

    expect(sync.debugRejectSession).toHaveBeenCalledTimes(1);
    expect(sync.debugSeedSources).not.toHaveBeenCalled();
    expect(setCredentials).not.toHaveBeenCalled();
  });
});
