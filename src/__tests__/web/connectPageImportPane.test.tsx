/**
 * Scenario: the athlete opens the import centre on the connect page, queues files, presses Start,
 * and the session sends them to the phone.
 *
 * Expected behaviour: chosen and dropped files wait in the queue, counted and sized, until Start
 * calls `importArchive` once; each upload phase draws its progress line (bytes sent against size,
 * a resumed-link wording while waiting); the finished job's stored activities are linked rows and
 * its failures carry the phone's reason; a refused write shows its notice; a browser without the
 * import right is told so. A strength document alone shows what the phone read and two choices,
 * neither chosen, and Import sends the chosen one.
 */

import {
  act,
  create as createBare,
  type ReactTestInstance,
  type ReactTestRenderer,
} from 'react-test-renderer';

import { ImportPane } from '../../../web/connect/ImportPane';
import * as importFiles from '../../../web/connect/importFiles';
import { READABLE_ACCEPT, bundleSize, type DroppedEntry } from '../../../web/connect/importFiles';
import {
  EMPTY_QUEUE,
  importQueue,
  queueFiles,
  queueWorkoutFiles,
  setImportQueue,
} from '../../../web/connect/importQueue';
import type { ImportSummary, Upload } from '../../../web/connect/session';
import { TransferBusy } from '../../../web/connect/upload';
import { createWithKit as create } from '../__shared__/connectKit';
import { fakePhone } from '../__shared__/connectPhone';

beforeEach(() => setImportQueue(EMPTY_QUEUE));

const JOB = {
  state: 'done',
  stopped: null,
  detail: null,
  seen: 9,
  stored: 5,
  alreadyStored: 3,
  failed: 1,
  otherFormat: 0,
  skipped: 0,
  ambiguous: 0,
  current: null,
  failures: [{ name: 'broken.fit', key: null, reason: 'unreadable' }],
  runId: null,
} as NonNullable<Upload['job']>;

const upload = (patch: Partial<Upload>): Upload => ({
  name: 'rides.zip',
  size: 4_000_000,
  done: 1_000_000,
  phase: 'sending',
  job: null,
  error: null,
  ...patch,
});

function textOf(node: ReactTestInstance | string): string {
  return typeof node === 'string' ? node : node.children.map(textOf).join('');
}

async function mount(element: React.ReactElement) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(element);
  });
  return root;
}

const start = async (root: ReactTestRenderer) => {
  await act(async () => {
    await root.root.findByProps({ id: 'import-start' }).props.onClick();
  });
};

const progress = (root: ReactTestRenderer) =>
  root.root.findAll((n) => n.props.id === 'import-progress' && typeof n.type === 'string')[0];

describe('the import pane', () => {
  it('draws the empty state as a drop panel and a table of what can be dropped', async () => {
    const root = await mount(
      <ImportPane
        upload={null}
        notice={null}
        importArchive={jest.fn()}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    expect(textOf(root.root.findByProps({ id: 'import-drop' }))).toContain(
      'connectPage.import.dropPanel'
    );
    const rows = root.root.findAll(
      (n) => n.type === 'tr' && n.parent?.parent?.props.id === 'import-kinds'
    );
    expect(rows).toHaveLength(4);
    expect(root.root.findAll((n) => n.type === 'h2')).toHaveLength(0);
    expect(root.root.findByProps({ id: 'import-file-choose' }).props.variant).toBe('primary');
    expect(root.root.findByProps({ id: 'import-folder-choose' }).props.variant).toBe('secondary');
  });

  it('calls importArchive once with the chosen file on Start', async () => {
    const importArchive = jest.fn(async () => undefined);
    const root = await mount(
      <ImportPane
        upload={null}
        notice={null}
        importArchive={importArchive}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    const file = { name: 'rides.zip', size: 10 } as File;
    const input = root.root.find((n) => n.type === 'input' && n.props.id === 'import-file');
    expect(input.props.accept).toBe(READABLE_ACCEPT);
    await act(async () => {
      input.props.onChange({ currentTarget: { files: [file], value: 'x' } });
    });
    expect(importArchive).not.toHaveBeenCalled();
    await start(root);
    expect(importArchive).toHaveBeenCalledTimes(1);
    expect(importArchive).toHaveBeenCalledWith(file);
  });

  it.each([
    ['hashing', 'connectPage.import.hashing'],
    ['sending', 'connectPage.import.sending'],
    ['waiting', 'connectPage.import.waiting'],
  ] as const)('draws bytes against size while %s', async (phase, key) => {
    const root = await mount(
      <ImportPane
        upload={upload({ phase })}
        notice={null}
        importArchive={jest.fn()}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    const line = progress(root);
    expect(line.props.value).toBe(1_000_000);
    expect(line.props.max).toBe(4_000_000);
    expect(textOf(root.root.findByProps({ id: 'import-status' }))).toBe(key);
  });

  it.each([
    ['unreadable', 'connectPage.import.stoppedUnreadable'],
    ['unstorable', 'connectPage.import.stoppedUnstorable'],
  ] as const)('names the reason when the phone stopped the import as %s', async (stopped, key) => {
    const root = await mount(
      <ImportPane
        upload={upload({
          phase: 'stopped',
          done: 4_000_000,
          job: { ...JOB, state: 'stopped', stopped, stored: 0, alreadyStored: 0, failed: 0 },
        })}
        notice={null}
        importArchive={jest.fn()}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    const line = textOf(root.root.findByProps({ id: 'import-status' }));
    expect(line).toBe(key);
    expect(line).not.toBe('connectPage.import.finished');
    expect(textOf(root.root.findByProps({ id: 'import-counts' }))).toContain('0');
  });

  it.each([
    ['unreadable', 'connectPage.import.stoppedUnreadable'],
    ['unstorable', 'connectPage.import.stoppedUnstorable'],
  ])('names the reason when the phone stopped the import as %s', async (stopped, words) => {
    const root = await mount(
      <ImportPane
        upload={upload({
          phase: 'stopped',
          job: { ...JOB, state: 'stopped', stopped, stored: 0, alreadyStored: 0, failed: 0 },
        })}
        notice={null}
        importArchive={jest.fn()}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    expect(textOf(root.root.findByProps({ id: 'import-status' }))).toBe(words);
  });

  describe('the previewed state', () => {
    const totals = {
      new: 1204,
      enhances: 37,
      held: 2,
      notActivity: 3,
      unsupported: 5,
      unreadable: 0,
    };
    const year = (y: number) => ({
      year: y,
      counts: { new: 100 + (y - 2016), enhances: 4, held: 0 },
      months: [
        { month: 12, counts: { new: 60, enhances: 3, held: 0 } },
        { month: 1, counts: { new: 40, enhances: 1, held: 0 } },
      ],
    });
    const summary = {
      runId: 4,
      confirmed: false,
      totals,
      possibleDuplicates: 6,
      firstStart: 1_451_606_400,
      lastStart: 1_700_000_000,
      distance: 51_200_000,
      elapsed: 7_200_000,
      sports: [{ sport: 'Ride', count: 1204 }],
      years: [2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017, 2016].map(year),
      undated: { new: 0, enhances: 0, held: 0 },
      refusals: [
        { kind: 'unsupported', reason: null, count: 5, names: ['a.csv'] },
        { kind: 'notActivity', reason: 'route', count: 3, names: ['b.gpx'] },
      ],
    };
    const entries = [
      {
        index: 3,
        kind: 'enhances',
        name: 'morning.fit',
        path: 'rides/morning.fit',
        startLocal: 1_700_000_000,
        sport: 'Ride',
        distance: 42_500,
        elapsed: 5_400,
        adds: ['series'],
        reason: null,
        matched: { id: 'i77', name: 'Lunch spin', start: 1_700_000_000, sport: 'Ride' },
        rivals: [],
      },
    ];
    const phone = (sum: typeof summary = summary) =>
      fakePhone((method, params) => {
        if (method === 'import.summary') return { summary: sum };
        if (method === 'import.entries') {
          const { filter } = params as { filter: { kind: string } };
          const held = filter.kind === 'enhances' ? entries : [];
          return {
            page: { runId: 4, count: held.length, months: [], undated: 0, entries: held },
          };
        }
        return null;
      });
    async function mountPreview(confirmImport = jest.fn(), sum: typeof summary = summary) {
      const stand = phone(sum);
      let root!: ReactTestRenderer;
      await act(async () => {
        root = createBare(
          stand.wrap(
            <ImportPane
              upload={upload({
                phase: 'previewed',
                done: 4_000_000,
                importId: 9,
                summary: sum as unknown as ImportSummary,
              })}
              notice={null}
              importArchive={jest.fn()}
              stopImport={jest.fn()}
              confirmImport={confirmImport}
            />
          )
        );
      });
      return { root, stand, confirmImport };
    }

    it('draws the headline, the years newest first and the refusals from import.summary', async () => {
      const { root, stand } = await mountPreview();
      expect(stand.callsOf('import.summary')).toEqual([
        { method: 'import.summary', params: { importId: 9 } },
      ]);
      expect(root.root.findByProps({ id: 'import-summary-headline' })).toBeTruthy();
      const years = root.root.findAll(
        (n) => n.type === 'tr' && String(n.props.id ?? '').startsWith('import-year-')
      );
      expect(years.map((n) => n.props.id)).toEqual(
        [2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017, 2016].map((y) => `import-year-${y}`)
      );
      const reasons = root.root.findAll(
        (n) => n.type === 'li' && n.props.className === 'import-refusal'
      );
      expect(reasons).toHaveLength(2);
      expect(textOf(reasons[0]!)).toContain('connectPage.import.refusalNoReason');
      expect(textOf(reasons[1]!)).toContain('importReasons.route');
    });

    it('says a file fills in only the parts it supplies, where the preview adds to rides', async () => {
      const { root } = await mountPreview();
      expect(textOf(root.root.findByProps({ id: 'import-fills-in-only' }))).toContain(
        'connectPage.import.fillsInOnly'
      );
    });

    it('says nothing of filling in when no file would add to a ride in the library', async () => {
      const { root } = await mountPreview(jest.fn(), {
        ...summary,
        totals: { ...totals, enhances: 0 },
      });
      expect(root.root.findAllByProps({ id: 'import-fills-in-only' })).toHaveLength(0);
    });

    it('expands a year to its months, newest first', async () => {
      const { root } = await mountPreview();
      await act(async () => {
        root.root.findByProps({ id: 'import-year-toggle-2024' }).props.onClick();
      });
      const months = root.root.findAll(
        (n) => n.type === 'tr' && String(n.props.id ?? '').startsWith('import-month-2024-')
      );
      expect(months.map((n) => n.props.id)).toEqual([
        'import-month-2024-12',
        'import-month-2024-1',
      ]);
    });

    it('opens the fills-in count as a table read with that filter, linking the held ride', async () => {
      const { root, stand } = await mountPreview();
      expect(stand.callsOf('import.entries')).toHaveLength(0);
      await act(async () => {
        root.root.findByProps({ id: 'import-count-enhances' }).props.onClick();
      });
      expect(stand.callsOf('import.entries')[0]?.params).toMatchObject({
        importId: 9,
        filter: { kind: 'enhances', reason: null },
        offset: 0,
      });
      const link = root.root.find(
        (n) => n.type === 'a' && n.props.className === 'import-held-ride'
      );
      expect(link.props.href).toBe('#/activity/i77');
      const table = textOf(root.root.findByProps({ id: 'import-entries' }));
      expect(table).toContain('morning.fit');
      expect(table).toContain('42.5 km');
      expect(table).toContain('1 h 30 min');
      expect(textOf(link)).toContain('Lunch spin');
    });

    it('confirms only on the button', async () => {
      const { root, confirmImport } = await mountPreview();
      expect(confirmImport).not.toHaveBeenCalled();
      await act(async () => {
        root.root.findByProps({ id: 'import-confirm' }).props.onClick();
      });
      expect(confirmImport).toHaveBeenCalledTimes(1);
    });
  });

  const dropOn = async (root: ReactTestRenderer, name: string) => {
    const file = { name, size: 10 } as File;
    const target = root.root.findByProps({ id: 'import' });
    const preventDefault = jest.fn();
    await act(async () => {
      target.props.onDrop({ preventDefault, dataTransfer: { files: [file] } });
    });
    return { file, preventDefault };
  };

  it('starts the same upload for a dropped .fit file as for a chosen one', async () => {
    const importArchive = jest.fn(async () => undefined);
    const root = await mount(
      <ImportPane
        upload={null}
        notice={null}
        importArchive={importArchive}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    const { file } = await dropOn(root, 'ride.fit');
    await start(root);
    expect(importArchive).toHaveBeenCalledTimes(1);
    expect(importArchive).toHaveBeenCalledWith(file);
  });

  it('refuses a dropped file of another type with the pane notice', async () => {
    const importArchive = jest.fn(async () => undefined);
    const root = await mount(
      <ImportPane
        upload={null}
        notice={null}
        importArchive={importArchive}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    const { preventDefault } = await dropOn(root, 'notes.txt');
    expect(preventDefault).toHaveBeenCalled();
    expect(importArchive).not.toHaveBeenCalled();
    expect(textOf(root.root.findByProps({ id: 'import-notice' }))).toBe(
      'connectPage.import.refusedType'
    );
    expect(root.root.findAllByProps({ id: 'import-start' })).toHaveLength(0);
  });

  const fileOf = (name: string, bytes: number) => new File([new Uint8Array(bytes)], name);

  const dropMany = async (root: ReactTestRenderer, files: File[]) => {
    await act(async () => {
      await root.root
        .findByProps({ id: 'import' })
        .props.onDrop({ preventDefault: jest.fn(), dataTransfer: { files } });
    });
  };

  it('queues three dropped files and sends them as one archive of the layout size on Start', async () => {
    const importArchive = jest.fn(async (_file: File) => undefined);
    const root = await mount(
      <ImportPane
        upload={null}
        notice={null}
        importArchive={importArchive}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    const files = [fileOf('a.fit', 300), fileOf('b.fit', 200), fileOf('c.gpx', 100)];
    await dropMany(root, files);
    expect(importArchive).not.toHaveBeenCalled();
    expect(root.root.findByProps({ id: 'import-queue-files' }).findAllByType('tr')).toHaveLength(3);
    await start(root);
    expect(importArchive).toHaveBeenCalledTimes(1);
    const sent = importArchive.mock.calls[0][0];
    const entries: DroppedEntry[] = files.map((file) => ({ path: file.name, file }));
    expect(sent.size).toBe(bundleSize(entries));
    expect((await sent.arrayBuffer()).byteLength).toBe(bundleSize(entries));
    expect(root.root.findAllByProps({ id: 'import-queue' })).toHaveLength(0);
  });

  it('sends a lone ride.gpx when the phone reads one on its own', async () => {
    const importArchive = jest.fn(async (_file: File) => undefined);
    const root = await mount(
      <ImportPane
        upload={null}
        notice={null}
        importArchive={importArchive}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
        takesLoneTracks
      />
    );
    const gpx = fileOf('ride.gpx', 40);
    await dropMany(root, [gpx]);
    expect(root.root.findAllByProps({ id: 'import-notice' })).toHaveLength(0);
    await start(root);
    expect(importArchive).toHaveBeenCalledWith(gpx);
  });

  it('refuses a lone ride.gpx with the pane words when the phone does not read one', async () => {
    const importArchive = jest.fn(async (_file: File) => undefined);
    const root = await mount(
      <ImportPane
        upload={null}
        notice={null}
        importArchive={importArchive}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
        takesLoneTracks={false}
      />
    );
    await dropMany(root, [fileOf('ride.gpx', 40)]);
    expect(textOf(root.root.findByProps({ id: 'import-notice' }))).toBe(
      'connectPage.import.loneTrack'
    );
    const startButton = root.root.find((n) => n.type === 'button' && n.props.id === 'import-start');
    expect(startButton.props.disabled).toBe(true);
    expect(importArchive).not.toHaveBeenCalled();
  });

  it('tells a browser without the import right so, and offers no folder or Start', async () => {
    const root = await mount(
      <ImportPane
        upload={null}
        notice={null}
        importArchive={jest.fn()}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
        canImport={false}
      />
    );
    expect(textOf(root.root.findByProps({ id: 'import-no-right' }))).toContain(
      'connectPage.import.noRight'
    );
    expect(root.root.findAll((n) => n.props.id === 'import-folder')).toHaveLength(0);
    expect(root.root.findAll((n) => n.props.id === 'import-start')).toHaveLength(0);
  });

  it('draws a browser without the import right as a card with a way to the devices and a disabled picker', async () => {
    const root = await mount(
      <ImportPane
        upload={null}
        notice={null}
        importArchive={jest.fn()}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
        canImport={false}
      />
    );
    const card = root.root.findByProps({ id: 'import-no-right' });
    expect(textOf(card.findByType('h3'))).toBe('connectPage.import.noRightTitle');
    const devices = root.root.find((n) => n.type === 'a' && n.props.id === 'import-open-devices');
    expect(devices.props.href).toBe('#/settings/linked-devices');
    const choose = root.root.find(
      (n) => n.type === 'button' && n.props.id === 'import-file-choose'
    );
    expect(choose.props.disabled).toBe(true);
    expect(textOf(root.root.findByProps({ id: 'import-no-right-drop' }))).toBe(
      'connectPage.import.noRightDrop'
    );
  });

  it('lists the queue as a table with its totals, a before-you-start panel and the actions on top', async () => {
    const root = await mount(
      <ImportPane
        upload={null}
        notice={null}
        importArchive={jest.fn()}
        stopImport={jest.fn()}
        confirmImport={jest.fn()}
      />
    );
    await dropMany(root, [fileOf('a.fit', 300), fileOf('b.fit', 200)]);
    const table = root.root.findByProps({ id: 'import-queue-table' });
    expect(table.findAllByType('tr')).toHaveLength(3);
    expect(textOf(root.root.findByProps({ id: 'import-before-start' }))).toContain(
      'connectPage.import.beforeStartTitle'
    );
    const queue = root.root.findByProps({ id: 'import-queue' });
    const order = queue
      .findAll((n) => typeof n.props.id === 'string' && typeof n.type === 'string')
      .map((n) => n.props.id as string);
    const tableAt = order.indexOf('import-queue-table');
    for (const id of ['import-remove-all', 'import-add-more', 'import-start']) {
      expect(order.indexOf(id)).toBeGreaterThanOrEqual(0);
      expect(order.indexOf(id)).toBeLessThan(tableAt);
    }
    await act(async () => {
      root.root.findByProps({ id: 'import-remove-all' }).props.onClick();
    });
    expect(root.root.findAllByProps({ id: 'import-queue' })).toHaveLength(0);
  });

  describe('the result', () => {
    const result = {
      runId: 7,
      state: 'done',
      halt: null,
      stored: 700,
      firstStart: 1_600_000_000,
      lastStart: 1_700_000_000,
      distance: 51_200_000,
      elapsed: 7_200_000,
      sports: [{ sport: 'Ride', count: 700 }],
      linked: 20,
      held: 5,
      possibleDuplicates: 2,
      failed: 403,
      failures: [
        { reason: 'didNotDecode', count: 400, names: ['a.fit', 'b.fit', 'c.fit'] },
        { reason: 'unreadable', count: 3, names: ['d.fit'] },
      ],
      notActivity: 6,
      copies: 0,
      skipped: 0,
    };
    const stored = (n: number) => ({
      index: n,
      name: `ride-${n}.fit`,
      rideId: `i${n}`,
      // The engine answers the stored rides newest start first.
      start: 1_700_000_000 - n * 86_400,
      reason: null,
      detail: null,
      rivals: n < 2 ? [`held-${n}`] : [],
    });
    const failedFile = (reason: string | null, n: number) => ({
      index: n,
      name: `${reason === null ? 'none' : 'f'}-${n}.fit`,
      rideId: null,
      start: null,
      reason,
      detail: null,
      rivals: [],
    });
    /** Answers the pages the way the phone does: a slice of 700 stored and of each failed reason. */
    const phone = () =>
      fakePhone((method, params) => {
        if (method === 'import.result') return { result };
        if (method !== 'import.resultPage') return null;
        const ask = params as {
          filter: string;
          reason: string | null;
          offset: number;
          limit: number;
        };
        const all =
          ask.filter === 'stored'
            ? Array.from({ length: 700 }, (_, n) => stored(n))
            : ask.filter === 'possibleDuplicate'
              ? [stored(0), stored(1)]
              : ask.filter === 'failed'
                ? result.failures
                    .filter((group) => ask.reason === null || group.reason === ask.reason)
                    .flatMap((group) =>
                      Array.from({ length: group.count }, (_, n) => failedFile(group.reason, n))
                    )
                : [];
        return { entries: all.slice(ask.offset, ask.offset + ask.limit) };
      });

    async function mountResult(stand = phone()) {
      let root!: ReactTestRenderer;
      await act(async () => {
        root = createBare(
          stand.wrap(
            <ImportPane
              upload={upload({ phase: 'finished', done: 4_000_000, importId: 9, job: JOB })}
              notice={null}
              importArchive={jest.fn()}
              stopImport={jest.fn()}
              confirmImport={jest.fn()}
            />
          )
        );
      });
      return { root, stand };
    }

    const links = (root: ReactTestRenderer) =>
      root.root.findAll((n) => n.type === 'a' && n.props.className === 'import-activity');
    const press = async (root: ReactTestRenderer, id: string) => {
      await act(async () => {
        root.root.findByProps({ id }).props.onClick();
      });
    };

    it('reads the result of the import and draws its headline from it', async () => {
      const { root, stand } = await mountResult();
      expect(stand.callsOf('import.result')[0]?.params).toEqual({ importId: 9, runId: null });
      const headline = textOf(root.root.findByProps({ id: 'import-result-headline' }));
      expect(headline).toBe('connectPage.import.headline');
      expect(textOf(root.root.findByProps({ id: 'import-possible-duplicates' }))).toBe(
        'connectPage.import.possibleDuplicates'
      );
    });

    it('opens the rides the import added in the activity list narrowed to its run', async () => {
      const { root } = await mountResult();
      expect(root.root.findByProps({ id: 'import-open-added' }).props.href).toBe(
        '#/activities?importRun=7'
      );
    });

    it('offers no list to open when nothing was stored', async () => {
      const stand = fakePhone((method) =>
        method === 'import.result' ? { result: { ...result, stored: 0 } } : { entries: [] }
      );
      const { root } = await mountResult(stand);
      expect(root.root.findAllByProps({ id: 'import-open-added' })).toHaveLength(0);
      expect(textOf(root.root.findByProps({ id: 'import-result-headline' }))).toBe(
        'connectPage.import.headlineNone'
      );
    });

    it('draws nothing of the result until the phone has answered one', async () => {
      const stand = fakePhone(() => ({ result: null }));
      const { root } = await mountResult(stand);
      expect(root.root.findAllByProps({ id: 'import-result' })).toHaveLength(0);
    });

    it('counts each outcome on its filter chip from the result', async () => {
      const { root } = await mountResult();
      const segments = root.root
        .findAll((n) => n.type === 'button' && n.props.role === 'radio')
        .map(textOf);
      expect(segments).toEqual([
        'connectPage.import.outcomeStored 700',
        'connectPage.import.outcomeDuplicate 2',
        'connectPage.import.classEnhances 20',
        'connectPage.import.classHeld 5',
        'connectPage.import.classNotActivity 6',
        'connectPage.import.outcomeFailed 403',
      ]);
    });

    it('pages the stored table past the 500 the status used to carry', async () => {
      const { root, stand } = await mountResult();
      expect(links(root)).toHaveLength(100);
      for (let page = 0; page < 5; page += 1) await press(root, 'import-entries-more');
      expect(links(root)).toHaveLength(600);
      expect(links(root).map(textOf).includes('ride-500.fit')).toBe(true);
      const offsets = stand
        .callsOf('import.resultPage')
        .map((call) => (call.params as { offset: number }).offset);
      expect(offsets).toContain(500);
    });

    it('sorts the rows read by name, and by start again, from the column headers', async () => {
      const { root } = await mountResult();
      await press(root, 'import-sort-name');
      expect(links(root).map(textOf).slice(0, 3)).toEqual([
        'ride-0.fit',
        'ride-1.fit',
        'ride-10.fit',
      ]);
      await press(root, 'import-sort-date');
      expect(links(root).map(textOf)[0]).toBe('ride-99.fit');
    });

    it('links a possible duplicate to the rides it could be', async () => {
      const { root } = await mountResult();
      const chip = root.root.find(
        (n) =>
          n.type === 'button' &&
          n.props.role === 'radio' &&
          textOf(n).startsWith('connectPage.import.outcomeDuplicate')
      );
      await act(async () => {
        chip.props.onClick();
      });
      const rivals = root.root.findAll(
        (n) => n.type === 'a' && n.props.className === 'import-rival'
      );
      expect(rivals.map((link) => link.props.href)).toEqual([
        '#/activity/held-0',
        '#/activity/held-1',
      ]);
    });

    it('lists the failures as one row per reason with its count', async () => {
      const { root } = await mountResult();
      const panel = textOf(root.root.findByProps({ id: 'import-failed-panel' }));
      expect(panel).toContain('importReasons.didNotDecode');
      expect(panel).toContain('importReasons.unreadable');
      expect(
        root.root.findAll((n) => n.type === 'li' && n.props.className === 'import-failure-group')
      ).toHaveLength(2);
    });

    it('opens the files of one reason from its row', async () => {
      const { root, stand } = await mountResult();
      const toggle = root.root.findAll(
        (n) => n.type === 'button' && n.props.className?.includes('import-failure-toggle')
      )[1];
      await act(async () => {
        toggle.props.onClick();
      });
      const asked = stand
        .callsOf('import.resultPage')
        .map((call) => call.params as { filter: string; reason: string | null });
      expect(asked).toContainEqual(
        expect.objectContaining({ filter: 'failed', reason: 'unreadable' })
      );
      expect(
        root.root.findAllByProps({ className: 'import-result-entries' }).length
      ).toBeGreaterThan(1);
    });

    it('draws no failed panel when nothing failed', async () => {
      const stand = fakePhone((method) =>
        method === 'import.result'
          ? { result: { ...result, failed: 0, failures: [] } }
          : { entries: [] }
      );
      const { root } = await mountResult(stand);
      expect(root.root.findAllByProps({ id: 'import-failed-panel' })).toHaveLength(0);
      expect(root.root.findAllByProps({ id: 'import-copy-failures' })).toHaveLength(0);
    });

    it('copies every reason with its count and its files, read page by page', async () => {
      const writeText = jest.fn(async () => undefined);
      const navigator = globalThis.navigator as unknown;
      Object.defineProperty(globalThis, 'navigator', {
        value: { clipboard: { writeText } },
        configurable: true,
      });
      try {
        const { root } = await mountResult();
        await press(root, 'import-copy-failures');
        const text = (writeText.mock.calls as unknown as string[][])[0][0];
        const lines = text.split('\n');
        expect(lines[0]).toBe('importReasons.didNotDecode\t400');
        expect(lines).toContain('importReasons.unreadable\t3');
        // 400 + 3 files, a line each, and a header per reason.
        expect(lines).toHaveLength(403 + 2);
      } finally {
        Object.defineProperty(globalThis, 'navigator', { value: navigator, configurable: true });
      }
    });
  });

  describe('a begin the phone refused', () => {
    const refused = (error: string) =>
      mount(
        <ImportPane
          upload={upload({ phase: 'failed', error })}
          notice={null}
          importArchive={jest.fn()}
          stopImport={jest.fn()}
          confirmImport={jest.fn()}
        />
      );

    it('says there is no room on the phone, with the bytes free', async () => {
      const root = await refused('no room on the phone: 150000000 bytes free');
      const line = root.root.findByProps({ id: 'import-no-room' });
      expect(textOf(line)).toBe('connectPage.import.noRoom');
      expect(line.props.role).toBe('status');
    });

    it('draws any other failure as the plain failed line', async () => {
      const root = await refused('the phone went away');
      expect(root.root.findAllByProps({ id: 'import-no-room' })).toHaveLength(0);
      expect(textOf(root.root.findByProps({ id: 'import-status' }))).toBe(
        'connectPage.import.failed'
      );
    });
  });

  describe('a Start pressed while the files are read', () => {
    /** Holds the bundle's read open until `finish` runs, as a folder of many files takes a while. */
    const holdBundle = (bundle: File) => {
      const reads: (() => void)[] = [];
      const spy = jest
        .spyOn(importFiles, 'importableFrom')
        .mockImplementation(
          () => new Promise<File | null>((resolve) => reads.push(() => resolve(bundle)))
        );
      return { spy, finish: () => reads.forEach((resolve) => resolve()) };
    };

    it('holds Start, sends one bundle, and keeps a file dropped while it is read', async () => {
      const bundle = fileOf('import.zip', 10);
      const importArchive = jest.fn(async (_file: File) => undefined);
      const root = await mount(
        <ImportPane
          upload={null}
          notice={null}
          importArchive={importArchive}
          stopImport={jest.fn()}
          confirmImport={jest.fn()}
        />
      );
      await dropMany(root, [fileOf('a.fit', 300), fileOf('b.fit', 200)]);
      const { spy, finish } = holdBundle(bundle);
      try {
        await start(root);
        expect(root.root.findByProps({ id: 'import-start' }).props.disabled).toBe(true);
        expect(textOf(root.root.findByProps({ id: 'import-preparing' }))).toBe(
          'connectPage.import.preparing'
        );
        await start(root);
        expect(spy).toHaveBeenCalledTimes(1);
        await act(async () => {
          queueFiles([{ path: 'c.gpx', file: fileOf('c.gpx', 100) }]);
        });
        await act(async () => {
          finish();
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
        expect(importArchive).toHaveBeenCalledTimes(1);
        expect(importArchive).toHaveBeenCalledWith(bundle);
        expect(importQueue().entries.map((entry) => entry.path)).toEqual(['c.gpx']);
        expect(root.root.findAllByProps({ id: 'import-preparing' })).toHaveLength(0);
      } finally {
        spy.mockRestore();
      }
    });

    it('puts the files back in the queue when the phone is already taking an import', async () => {
      const importArchive = jest.fn(async (_file: File) => {
        throw new TransferBusy();
      });
      const root = await mount(
        <ImportPane
          upload={null}
          notice={null}
          importArchive={importArchive}
          stopImport={jest.fn()}
          confirmImport={jest.fn()}
        />
      );
      await dropMany(root, [fileOf('a.fit', 300), fileOf('b.fit', 200)]);
      await start(root);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(importArchive).toHaveBeenCalledTimes(1);
      expect(importQueue().entries.map((entry) => entry.path)).toEqual(['a.fit', 'b.fit']);
    });
  });
});

describe('a strength document', () => {
  const PREVIEW = {
    outcome: 'read',
    preview: {
      start: 1_767_592_800,
      sport: null,
      exerciseCount: 1,
      setCount: 3,
      exerciseNames: ['Bench press'],
      unmatched: [],
      leftOutSetCount: 0,
      isPlan: false,
    },
    refusal: null,
    needsStart: false,
    needsLength: false,
    keptReason: null,
  };

  // A panel left mounted would clear the next test's queue when its document is replaced.
  let mounted: ReactTestRenderer | null = null;
  afterEach(() => act(() => mounted?.unmount()));

  async function openDocument(
    read: unknown = PREVIEW,
    queue: () => void = () =>
      queueFiles([{ path: 'monday.csv', file: new File(['rows'], 'monday.csv') }])
  ) {
    const phone = fakePhone((method, params) =>
      method === 'strength.readSession'
        ? read
        : {
            outcome: (params as { as: string }).as === 'workout' ? 'saved' : 'imported',
            workoutId: 'w1',
            activityId: 'a1',
            keptReason: null,
            refusal: null,
          }
    );
    queue();
    let root!: ReactTestRenderer;
    await act(async () => {
      root = createBare(
        phone.wrap(
          <ImportPane
            upload={null}
            notice={null}
            importArchive={jest.fn()}
            stopImport={jest.fn()}
            confirmImport={jest.fn()}
            takesStrength
          />
        )
      );
    });
    mounted = root;
    // The file is read before it is sent, which takes more than one turn for a FIT file's bytes.
    const drawn = () =>
      root.root.findAll((n) => ['strength-preview', 'strength-unmatched'].includes(n.props.id))
        .length > 0;
    for (let turn = 0; turn < 50 && !drawn(); turn++) {
      await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    }
    return { phone, root };
  }

  const hosts = (root: ReactTestRenderer, match: (props: Record<string, unknown>) => boolean) =>
    root.root.findAll((n) => typeof n.type === 'string' && match(n.props));
  const importButton = (root: ReactTestRenderer) =>
    hosts(root, (props) => props.id === 'strength-import')[0]!;
  const choices = (root: ReactTestRenderer) => hosts(root, (props) => props.role === 'radio');

  it.each([
    ['workout', 0],
    ['finished', 1],
  ])('imports as %s only once it is chosen', async (as, at) => {
    const { phone, root } = await openDocument();
    expect(choices(root).map((choice) => choice.props['aria-checked'])).toEqual([false, false]);
    expect(importButton(root).props.disabled).toBe(true);
    expect(phone.callsOf('strength.importSession')).toHaveLength(0);

    await act(async () => choices(root)[at]!.props.onClick());
    await act(async () => importButton(root).props.onClick());

    expect(phone.callsOf('strength.importSession').map((call) => call.params)).toEqual([
      expect.objectContaining({ as, text: 'rows', fileName: 'monday.csv' }),
    ]);
  });

  it('offers no choice for a plan, and saves a FIT file of one as a workout', async () => {
    const plan = { ...PREVIEW, preview: { ...PREVIEW.preview, start: null, isPlan: true } };
    const { phone, root } = await openDocument(plan, () =>
      queueWorkoutFiles([{ path: 'monday.fit', file: new File(['rows'], 'monday.fit') }])
    );
    expect(choices(root)).toHaveLength(0);
    expect(hosts(root, (props) => props.id === 'strength-plan')).toHaveLength(1);

    await act(async () => importButton(root).props.onClick());

    expect(phone.callsOf('strength.importSession').map((call) => call.params)).toEqual([
      expect.objectContaining({
        as: 'workout',
        text: '',
        bytes: 'cm93cw==',
        fileName: 'monday.fit',
      }),
    ]);
  });

  it('names the unmatched exercises and offers no import', async () => {
    const { phone, root } = await openDocument({
      ...PREVIEW,
      preview: {
        ...PREVIEW.preview,
        exerciseNames: ['Hammer Thing', 'Sled Drag'],
        unmatched: [
          { name: 'Hammer Thing', hits: [] },
          { name: 'Sled Drag', hits: [] },
        ],
      },
    });

    const alert = root.root.findByProps({ id: 'strength-unmatched' });
    expect(textOf(alert)).toContain('connectPage.import.strength.unmatchedNames');
    expect(hosts(root, (props) => props.id === 'strength-import')).toHaveLength(0);
    expect(choices(root)).toHaveLength(0);
    expect(phone.callsOf('strength.importSession')).toHaveLength(0);
  });
});
