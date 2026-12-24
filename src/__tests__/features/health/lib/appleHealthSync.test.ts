/**
 * Scenario: the native module returns a page of changes since an anchor: each
 * session as JSON text, the ids of deleted workouts, the next anchor and
 * whether more wait.
 *
 * Expected behaviour: every session text reaches the engine unchanged, under
 * the Apple Health source; each deleted id is removed; the anchor is saved
 * only after its page is stored, and a page that fails to store leaves the
 * anchor at the last good page.
 *
 * A route or series written after its workout was read is no change to the
 * workout, so the engine names the workouts stored in the last two days and
 * each not delivered by this read's pages is read again by its id.
 */
import { FfiSourceKind } from 'veloqrs';
import {
  APPLE_HEALTH_PAGE_SIZE,
  APPLE_HEALTH_SOURCE,
  syncAppleHealth,
  type AppleNativePage,
  type AppleNativePlatform,
} from '@/features/health/lib/appleHealthSync';

function session(recordId: string): string {
  return JSON.stringify({ recordId, kind: 'Biking', startUnix: 1000, samples: [], laps: [] });
}

function page(extra: Partial<AppleNativePage> = {}): AppleNativePage {
  return { sessions: [], deleted: [], anchor: 'a1', more: false, ...extra };
}

function fixture(pages: AppleNativePage[], anchor: string | null = null) {
  const log: string[] = [];
  const stored: { source: FfiSourceKind; text: string }[] = [];
  const removed: { source: FfiSourceKind; id: string }[] = [];
  const engine = {
    storeHealthSessions: jest.fn(async (source: FfiSourceKind, texts: string[]) => {
      const outcomes: unknown[] = [];
      for (const text of texts) outcomes.push(await engine.storeHealthSession(source, text));
      return outcomes;
    }),
    recentHealthSessions: jest.fn(async (_source: FfiSourceKind, _now: number) => [] as string[]),
    storeHealthSession: jest.fn(async (source: FfiSourceKind, text: string) => {
      log.push('store');
      stored.push({ source, text });
    }),
    removeHealthSession: jest.fn(async (source: FfiSourceKind, id: string) => {
      log.push('remove');
      removed.push({ source, id });
    }),
  };
  let memory = anchor;
  const store = {
    load: jest.fn(async () => memory),
    save: jest.fn(async (next: string) => {
      log.push('save');
      memory = next;
    }),
  };
  const queue = [...pages];
  const platform = {
    readPage: jest.fn(async () => queue.shift() ?? page()),
    readWorkouts: jest.fn(async (_uuids: string[]) => [] as string[]),
  } satisfies AppleNativePlatform;
  return { log, stored, removed, engine, store, platform, anchor: () => memory };
}

describe('syncAppleHealth', () => {
  it('reads from the whole history when the store now holds an older workout than any read', async () => {
    const f = fixture([page({ anchor: 'a9' })], 'a2');
    let oldest: number | null = 5000;
    const store = {
      ...f.store,
      loadOldest: jest.fn(async () => oldest),
      saveOldest: jest.fn(async (unix: number) => void (oldest = unix)),
    };
    const platform = { ...f.platform, oldestWorkoutUnix: jest.fn(async () => 1000) };
    await syncAppleHealth(platform, f.engine, store);
    expect(f.platform.readPage).toHaveBeenCalledWith({
      anchor: null,
      limit: APPLE_HEALTH_PAGE_SIZE,
    });
    expect(oldest).toBe(1000);

    // The next read, with nothing older, follows the anchor again.
    await syncAppleHealth(platform, f.engine, store);
    expect(f.platform.readPage).toHaveBeenLastCalledWith({
      anchor: 'a9',
      limit: APPLE_HEALTH_PAGE_SIZE,
    });
  });

  it('reads the whole history once when no oldest workout was kept, and none when the store holds none', async () => {
    const f = fixture([page()], 'a2');
    const store = { ...f.store, loadOldest: async () => null, saveOldest: jest.fn() };
    await syncAppleHealth({ ...f.platform, oldestWorkoutUnix: async () => 1000 }, f.engine, store);
    expect(f.platform.readPage).toHaveBeenCalledWith({
      anchor: null,
      limit: APPLE_HEALTH_PAGE_SIZE,
    });
    expect(store.saveOldest).toHaveBeenCalledWith(1000);

    const g = fixture([page()], 'a2');
    const empty = { ...g.store, loadOldest: async () => null, saveOldest: jest.fn() };
    await syncAppleHealth({ ...g.platform, oldestWorkoutUnix: async () => null }, g.engine, empty);
    expect(g.platform.readPage).toHaveBeenCalledWith({
      anchor: 'a2',
      limit: APPLE_HEALTH_PAGE_SIZE,
    });
    expect(empty.saveOldest).not.toHaveBeenCalled();
  });

  it('sends a page after an anchor with the ids it deleted, and a first read or re-read without', async () => {
    const f = fixture([page({ sessions: [session('d')], deleted: ['old'], anchor: 'a9' })], 'a2');
    await syncAppleHealth(f.platform, f.engine, f.store);
    expect(JSON.parse(f.stored[0]!.text)).toMatchObject({ recordId: 'd', changed: ['old'] });

    const g = fixture([page({ sessions: [session('d')], anchor: 'a9' })], 'a2');
    await syncAppleHealth(g.platform, g.engine, g.store);
    expect(JSON.parse(g.stored[0]!.text)).toMatchObject({ changed: [] });

    const first = fixture([page({ sessions: [session('d')], anchor: 'a9' })]);
    await syncAppleHealth(first.platform, first.engine, first.store);
    expect(JSON.parse(first.stored[0]!.text)).not.toHaveProperty('changed');

    const r = fixture([page({ anchor: 'a9' })], 'a2');
    r.engine.recentHealthSessions.mockResolvedValueOnce(['w']);
    r.platform.readWorkouts.mockResolvedValueOnce([session('w')]);
    await syncAppleHealth(r.platform, r.engine, r.store);
    expect(JSON.parse(r.stored[0]!.text)).not.toHaveProperty('changed');
  });

  it('hands each session text to the engine as it is, one page at a time', async () => {
    const texts = [session('a'), session('b'), session('c')];
    const f = fixture([
      page({ sessions: [texts[0]!, texts[1]!], anchor: 'a1', more: true }),
      page({ sessions: [texts[2]!], anchor: 'a2' }),
    ]);
    await syncAppleHealth(f.platform, f.engine, f.store);
    expect(f.stored.map((s) => s.text)).toEqual(texts);
    expect(f.stored.every((s) => s.source === APPLE_HEALTH_SOURCE)).toBe(true);
    expect(f.platform.readPage).toHaveBeenNthCalledWith(1, {
      anchor: null,
      limit: APPLE_HEALTH_PAGE_SIZE,
    });
    expect(f.platform.readPage).toHaveBeenNthCalledWith(2, {
      anchor: 'a1',
      limit: APPLE_HEALTH_PAGE_SIZE,
    });
    expect(f.anchor()).toBe('a2');
  });

  it('reports a first read that found no workout, and not one that found one or followed an anchor', async () => {
    const empty = fixture([page()]);
    expect(await syncAppleHealth(empty.platform, empty.engine, empty.store)).toBe(true);
    const found = fixture([page({ sessions: [session('a')] })]);
    expect(await syncAppleHealth(found.platform, found.engine, found.store)).toBe(false);
    const later = fixture([page()], 'a2');
    expect(await syncAppleHealth(later.platform, later.engine, later.store)).toBe(false);
  });

  it('starts at the stored anchor', async () => {
    const f = fixture([page({ sessions: [session('d')], anchor: 'a9' })], 'a2');
    await syncAppleHealth(f.platform, f.engine, f.store);
    expect(f.platform.readPage).toHaveBeenCalledWith({
      anchor: 'a2',
      limit: APPLE_HEALTH_PAGE_SIZE,
    });
    expect(f.anchor()).toBe('a9');
  });

  it('removes each deleted id', async () => {
    const f = fixture([page({ deleted: ['gone', 'also-gone'], anchor: 'a3' })], 'a2');
    await syncAppleHealth(f.platform, f.engine, f.store);
    expect(f.removed).toEqual([
      { source: APPLE_HEALTH_SOURCE, id: 'gone' },
      { source: APPLE_HEALTH_SOURCE, id: 'also-gone' },
    ]);
    expect(f.anchor()).toBe('a3');
  });

  it('steps past a deletion the engine refuses and still saves the anchor', async () => {
    const f = fixture([page({ deleted: ['stuck', 'after'], anchor: 'a3' })], 'a2');
    f.engine.removeHealthSession.mockRejectedValueOnce(new Error('storage failure'));
    await syncAppleHealth(f.platform, f.engine, f.store);
    expect(f.removed).toEqual([{ source: APPLE_HEALTH_SOURCE, id: 'after' }]);
    expect(f.anchor()).toBe('a3');
  });

  it('skips a session whose text is not JSON, stores the rest and still saves the anchor', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const f = fixture([page({ sessions: ['{not json', session('ok')], anchor: 'a3' })], 'a2');
    await syncAppleHealth(f.platform, f.engine, f.store);
    expect(f.stored.map((s) => JSON.parse(s.text).recordId)).toEqual(['ok']);
    expect(f.anchor()).toBe('a3');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('saves the anchor only after the page is stored and its deletions applied', async () => {
    const f = fixture([page({ sessions: [session('a')], deleted: ['x'], anchor: 'a1' })]);
    await syncAppleHealth(f.platform, f.engine, f.store);
    expect(f.log).toEqual(['store', 'remove', 'save']);
  });

  it('keeps the anchor of the last stored page when a later page fails', async () => {
    const f = fixture([
      page({ sessions: [session('a')], anchor: 'a1', more: true }),
      page({ sessions: [session('b')], anchor: 'a2' }),
    ]);
    f.engine.storeHealthSession.mockImplementation(async (_s: FfiSourceKind, text: string) => {
      if (JSON.parse(text).recordId === 'b') throw new Error('disk full');
    });
    await expect(syncAppleHealth(f.platform, f.engine, f.store)).rejects.toThrow('disk full');
    expect(f.anchor()).toBe('a1');
  });

  it('saves the anchor of an empty page and stops', async () => {
    const f = fixture([page({ anchor: 'a5' })]);
    await syncAppleHealth(f.platform, f.engine, f.store);
    expect(f.platform.readPage).toHaveBeenCalledTimes(1);
    expect(f.anchor()).toBe('a5');
  });

  describe('workouts stored in the last two days', () => {
    it('reads each again by id after the last page and hands it over with its route', async () => {
      const withRoute = JSON.stringify({ recordId: 'a', route: [{ timeMs: 1, lat: 1, lon: 2 }] });
      const f = fixture([page({ anchor: 'a2' })], 'a1');
      f.engine.recentHealthSessions.mockResolvedValue(['a']);
      f.platform.readWorkouts.mockResolvedValue([withRoute]);
      await syncAppleHealth(f.platform, f.engine, f.store);
      expect(f.engine.recentHealthSessions).toHaveBeenCalledWith(
        APPLE_HEALTH_SOURCE,
        expect.any(Number)
      );
      expect(f.platform.readWorkouts).toHaveBeenCalledWith(['a']);
      expect(f.stored.map((s) => s.text)).toEqual([withRoute]);
      expect(f.anchor()).toBe('a2');
    });

    it('does not read a workout again that a page of this read delivered', async () => {
      const f = fixture([page({ sessions: [session('a')], anchor: 'a2' })], 'a1');
      f.engine.recentHealthSessions.mockResolvedValue(['a', 'b']);
      await syncAppleHealth(f.platform, f.engine, f.store);
      expect(f.platform.readWorkouts).toHaveBeenCalledWith(['b']);
    });

    it('asks for no workouts when every recent one was delivered', async () => {
      const f = fixture([page({ sessions: [session('a')], anchor: 'a2' })], 'a1');
      f.engine.recentHealthSessions.mockResolvedValue(['a']);
      await syncAppleHealth(f.platform, f.engine, f.store);
      expect(f.platform.readWorkouts).not.toHaveBeenCalled();
    });

    it('passes over a workout the store no longer holds', async () => {
      const f = fixture([page({ anchor: 'a2' })], 'a1');
      f.engine.recentHealthSessions.mockResolvedValue(['gone', 'b']);
      f.platform.readWorkouts.mockResolvedValue([session('b')]);
      await syncAppleHealth(f.platform, f.engine, f.store);
      expect(f.stored.map((s) => JSON.parse(s.text).recordId)).toEqual(['b']);
    });

    it('saves the anchor before the read, and rejects when the read fails', async () => {
      const f = fixture([page({ anchor: 'a2' })], 'a1');
      f.engine.recentHealthSessions.mockResolvedValue(['a']);
      f.platform.readWorkouts.mockRejectedValue(new Error('store locked'));
      await expect(syncAppleHealth(f.platform, f.engine, f.store)).rejects.toThrow('store locked');
      expect(f.anchor()).toBe('a2');
    });
  });
});
