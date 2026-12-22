/**
 * Scenario: the native module returns a page of changes since an anchor: each
 * session as JSON text, the ids of deleted workouts, the next anchor and
 * whether more wait.
 *
 * Expected behaviour: every session text reaches the engine unchanged, under
 * the Apple Health source; each deleted id is removed; the anchor is saved
 * only after its page is stored, and a page that fails to store leaves the
 * anchor at the last good page.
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
  const platform: AppleNativePlatform = {
    readPage: jest.fn(async () => queue.shift() ?? page()),
  };
  return { log, stored, removed, engine, store, platform, anchor: () => memory };
}

describe('syncAppleHealth', () => {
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
});
