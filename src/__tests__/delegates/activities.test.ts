import {
  saveProvisionalActivity,
  removeActivity,
  setActivityLabels,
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

  /**
   * Scenario: the engine refuses a label change, a label too long or a ride it does not hold.
   * Expected behaviour: the caller gets the engine's sentence, not the variant's name, and no
   * reader is told the activities changed.
   */
  vaultIt("carries the engine's sentence for a refusal and does not notify", () => {
    const h = labelHost(() => {
      throw Object.assign(new Error('Database'), {
        tag: 'Database',
        inner: { msg: 'a label is at most 40 characters' },
      });
    });
    expect(setActivityLabels(h, ['i1'], ['x'.repeat(41)], [])).toEqual({
      ok: false,
      reason: 'a label is at most 40 characters',
    });
    expect(h.notifyAll).not.toHaveBeenCalled();
  });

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
