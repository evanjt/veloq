import * as sections from '../../../modules/veloqrs/src/delegates/sections/mutations';
import {
  createSectionFromIndices,
  setSectionName,
} from '../../../modules/veloqrs/src/delegates/sections/mutations';
import type { DelegateHost } from '../../../modules/veloqrs/src/delegates/host';

function closedHost() {
  const notify = jest.fn();
  const host = {
    ready: false,
    get engine(): never {
      throw new TypeError("Cannot read property 'sections' of null");
    },
    timed: <T>(_name: string, run: () => T) => run(),
    notify,
  } as unknown as DelegateHost;
  return { host, notify };
}

function openHost(acceptAll: () => number) {
  const notify = jest.fn();
  const host = {
    ready: true,
    engine: { sections: () => ({ acceptAll }) },
    timed: <T>(_name: string, run: () => T) => run(),
    notify,
  } as unknown as DelegateHost;
  return { host, notify };
}

function readyHost(runSectionCreate: jest.Mock) {
  return {
    ready: true,
    engine: { sections: () => ({ runSectionCreate }) },
    timedAsync: (_label: string, run: () => Promise<string>) => run(),
    notify: jest.fn(),
  } as unknown as Parameters<typeof createSectionFromIndices>[0];
}

/**
 * Scenario: Accept all is confirmed while the engine is closed, as it is during
 * a restore or a quarantine reopen, and then again once the engine is open.
 *
 * Expected behaviour: with the engine closed the delegate answers null, which
 * no count can be mistaken for, and never reaches the engine handle. With the
 * engine open it answers the number the write accepted and notifies sections.
 */

describe('accepting every auto section', () => {
  it('answers null with the engine closed, without a count', () => {
    const { host, notify } = closedHost();

    expect(sections.acceptAllSections(host)).toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });

  it('answers the accepted count and notifies sections with the engine open', () => {
    const { host, notify } = openHost(() => 3);

    expect(sections.acceptAllSections(host)).toBe(3);
    expect(notify).toHaveBeenCalledWith('sections');
  });
});

describe('sectionMutationsCreationErrors', () => {
  describe('section creation', () => {
    it('matches the library off the JS thread, through the async export, and announces the new section', async () => {
      const create = jest.fn(async () => 's1');
      const host = readyHost(create);

      await expect(createSectionFromIndices(host, 'a1', 2, 5, 'Ride', 'Col')).resolves.toBe('s1');

      expect(create).toHaveBeenCalledWith('Ride', 'Col', 'a1', 2, 5);
      expect(host.notify).toHaveBeenCalledWith('sections');
      expect(host.notify).toHaveBeenCalledWith('groups');
    });

    it('sends an empty name as none', async () => {
      const create = jest.fn(async () => 's1');

      await createSectionFromIndices(readyHost(create), 'a1', 0, 1, 'Ride', '');

      expect(create).toHaveBeenCalledWith('Ride', undefined, 'a1', 0, 1);
    });

    it('lets an engine refusal through and creates on the next call', async () => {
      const create = jest
        .fn()
        .mockRejectedValueOnce(new Error('Parse error: Section must have at least 2 points'))
        .mockResolvedValueOnce('s2');
      const host = readyHost(create);

      await expect(createSectionFromIndices(host, 'a1', 3, 3, 'Ride', undefined)).rejects.toThrow(
        'at least 2 points'
      );
      expect(host.notify).not.toHaveBeenCalled();
      await expect(createSectionFromIndices(host, 'a1', 3, 4, 'Ride', undefined)).resolves.toBe(
        's2'
      );
    });

    it('does nothing before the engine is ready', async () => {
      const create = jest.fn();
      const host = { ...readyHost(create), ready: false } as ReturnType<typeof readyHost>;

      await expect(createSectionFromIndices(host, 'a1', 0, 1, 'Ride', undefined)).resolves.toBe('');
      expect(create).not.toHaveBeenCalled();
    });
  });

  describe('section rename outcome', () => {
    function renameHost(setName: () => void) {
      return {
        ready: true,
        engine: { sections: () => ({ setName }) },
        timed: (_label: string, run: () => void) => run(),
        notify: jest.fn(),
      } as unknown as Parameters<typeof setSectionName>[0];
    }

    beforeEach(() => jest.spyOn(console, 'error').mockImplementation(() => {}));
    afterEach(() => jest.restoreAllMocks());

    it('reports a name another section shows as taken', () => {
      const host = renameHost(() => {
        throw Object.assign(new Error('VeloqError.NameTaken'), { tag: 'NameTaken' });
      });
      expect(setSectionName(host, 's1', 'Col')).toBe('nameTaken');
    });

    it('reports any other engine failure as failed, and a write as saved', () => {
      const failing = renameHost(() => {
        throw new Error('Database error: disk full');
      });
      expect(setSectionName(failing, 's1', 'Col')).toBe('failed');
      expect(
        setSectionName(
          renameHost(() => {}),
          's1',
          'Col'
        )
      ).toBe('saved');
    });
  });
});
