import {
  saveProvisionalActivity,
  removeActivity,
  setActivityLabels,
  pairLift,
  partLift,
  settleUnseenHealthSessions,
} from '../../../modules/veloqrs/src/delegates/activities';
import type { DelegateHost } from '../../../modules/veloqrs/src/delegates/host';
import type { FfiActivityBody } from '../../../modules/veloqrs/src/generated/veloqrs';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('../../../modules/veloqrs/src/conversions', () =>
  require('../__shared__/moduleVariants').variants('../../../modules/veloqrs/src/conversions', [
    () => ({ validateId: jest.fn() }),
    () => jest.requireActual('../../../modules/veloqrs/src/conversions'),
  ])
);

const BODY: FfiActivityBody = { activityId: 'local-test', date: 1000, raw: '{}' };

function fixture(ready = true) {
  const save = jest.fn();
  const notify = jest.fn();
  const host = {
    ready,
    engine: { activities: () => ({ saveProvisional: save }) },
    timed: <T>(_name: string, run: () => T) => run(),
    notifyAll: notify,
  } as unknown as DelegateHost;
  return { host, save, notify };
}

type Host = Parameters<typeof removeActivity>[0];

function host(remove: (id: string) => void, ready = true): Host {
  return {
    ready,
    timed: <T>(_label: string, fn: () => T) => fn(),
    notifyAll: jest.fn(),
    engine: { activities: () => ({ remove }) },
  } as unknown as Host;
}

afterAll(settleVariants);

describe('provisionalActivityWrite', () => {
  beforeAll(() => {
    useVariant('../../../modules/veloqrs/src/conversions', 0);
  });

  it('waits for the native commit before notifying activity readers', async () => {
    const { host, save, notify } = fixture();
    let commit!: (key: string) => void;
    save.mockReturnValue(
      new Promise<string>((resolve) => {
        commit = resolve;
      })
    );
    const pending = saveProvisionalActivity(host, 'local-test', 'file:///recordings/r.fit', BODY);
    expect(notify).not.toHaveBeenCalled();
    commit('local-test');
    expect(await pending).toBe('local-test');
    expect(save).toHaveBeenCalledWith('local-test', 'file:///recordings/r.fit', BODY);
    expect(notify).toHaveBeenCalledWith('activities', 'groups');
  });

  it('does not notify readers when the native transaction rejects', async () => {
    const { host, save, notify } = fixture();
    save.mockRejectedValue(new Error('disk full'));
    await expect(saveProvisionalActivity(host, 'local-test', undefined, BODY)).rejects.toThrow(
      'disk full'
    );
    expect(notify).not.toHaveBeenCalled();
  });

  it('answers null without reaching Rust when the engine is closed', async () => {
    const { host, save, notify } = fixture(false);
    expect(await saveProvisionalActivity(host, 'local-test', undefined, BODY)).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });
});

describe('removeActivityGuard', () => {
  beforeAll(() => {
    useVariant('../../../modules/veloqrs/src/conversions', 1);
  });

  /**
   * Scenario: an activity a section is cut from cannot be deleted.
   * Expected behaviour: the delegate returns the engine's refusal reason
   * instead of a bare false, so the caller can name the sections.
   */

  describe('removeActivity', () => {
    it('reports success and notifies once the engine accepts the delete', () => {
      const h = host(() => undefined);
      expect(removeActivity(h, 'plain')).toEqual({ ok: true });
      expect(h.notifyAll).toHaveBeenCalledWith('activities', 'groups', 'sections');
    });

    it('carries the refusal reason back and does not notify', () => {
      const h = host(() => {
        throw new Error('Reference activity: auto_1,auto_2');
      });
      expect(removeActivity(h, 'rep')).toEqual({
        ok: false,
        reason: 'Reference activity: auto_1,auto_2',
      });
      expect(h.notifyAll).not.toHaveBeenCalled();
    });

    it('refuses before the engine is ready', () => {
      const remove = jest.fn();
      expect(removeActivity(host(remove, false), 'plain')).toEqual({
        ok: false,
        reason: 'engine not ready',
      });
      expect(remove).not.toHaveBeenCalled();
    });
  });
});

describe('setActivityLabels', () => {
  function labelHost(setActivityLabels: (...args: unknown[]) => unknown, ready = true): Host {
    return {
      ready,
      timed: <T>(_label: string, fn: () => T) => fn(),
      notifyAll: jest.fn(),
      engine: { activities: () => ({ setActivityLabels }) },
    } as unknown as Host;
  }

  it('answers what changed and notifies activity readers', () => {
    const changes = [{ label: 'Gravel', added: true, activityIds: ['i1', 'i2'] }];
    const set = jest.fn(() => changes);
    const h = labelHost(set);
    expect(setActivityLabels(h, ['i1', 'i2'], ['Gravel'], [])).toEqual({
      ok: true,
      value: changes,
    });
    expect(set).toHaveBeenCalledWith(['i1', 'i2'], ['Gravel'], []);
    expect(h.notifyAll).toHaveBeenCalledWith('activities');
  });
});

describe('the announcements of a lift pairing and a settle', () => {
  function announcing(activities: Record<string, unknown>) {
    const announce = jest.fn();
    const host = {
      ready: true,
      timed: <T>(_label: string, fn: () => T) => fn(),
      timedAsync: async <T>(_label: string, fn: () => Promise<T>) => fn(),
      notifyAll: jest.fn(),
      announce,
      engine: { activities: () => activities },
    } as unknown as Host;
    return { host, announce };
  }

  beforeAll(() => {
    useVariant('../../../modules/veloqrs/src/conversions', 0);
  });

  it('announces both keys as parsed, and the store, when two recordings are paired', async () => {
    const { host, announce } = announcing({ pairLift: () => 'watch-1' });

    expect(await pairLift(host, 'phone-1', 'watch-1')).toEqual({ ok: true, key: 'watch-1' });

    expect(announce.mock.calls).toEqual([
      ['fitParsed', 'phone-1'],
      ['fitParsed', 'watch-1'],
      ['activitiesStored'],
    ]);
  });

  it('announces the key that left, and the store, when a pair is parted', async () => {
    const { host, announce } = announcing({ partLift: () => 'phone-1' });

    expect(await partLift(host, 'watch-1')).toEqual({ ok: true, key: 'phone-1' });

    expect(announce.mock.calls).toEqual([
      ['fitParsed', 'watch-1'],
      ['fitParsed', 'phone-1'],
      ['activitiesStored'],
    ]);
  });

  it('announces nothing when the pairing is refused', async () => {
    const { host, announce } = announcing({
      pairLift: () => {
        throw new Error('refused');
      },
    });

    expect((await pairLift(host, 'phone-1', 'watch-1')).ok).toBe(false);
    expect(announce).not.toHaveBeenCalled();
  });

  it('announces the store, the groups and the detection when a settle removed a row', async () => {
    const { host, announce } = announcing({ settleUnseenHealthSessions: () => 1 });

    expect(await settleUnseenHealthSessions(host, 'healthConnect' as never, [], 0, 10)).toBe(1);

    expect(announce.mock.calls.map(([event]) => event)).toEqual([
      'activitiesStored',
      'groupsChanged',
      'detectionApplied',
    ]);
  });

  it('announces nothing when a settle removed nothing', async () => {
    const { host, announce } = announcing({ settleUnseenHealthSessions: () => 0 });

    expect(await settleUnseenHealthSessions(host, 'healthConnect' as never, [], 0, 10)).toBe(0);
    expect(announce).not.toHaveBeenCalled();
  });
});
