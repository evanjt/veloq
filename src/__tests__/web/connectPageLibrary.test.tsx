/**
 * Scenario: the athlete opens the Library page in the browser against a phone that holds a sync
 * state and a backup.
 *
 * Expected behaviour: the section list holds six sections with the shown one marked; each section
 * draws the pane that was a Settings section (status, sources, import, export, backup);
 * Recordings renders inside the same frame at its own address.
 */

import { act, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { LibraryPage } from '../../../web/connect/pages/Library';
import { LibraryFrame } from '../../../web/connect/pages/LibraryFrame';
import { IMPORT_EXPORT_HREF, LIBRARY_SECTIONS } from '../../../web/connect/library';
import { installWindowStandIn, removeWindowStandIn } from '../__shared__/connectWindowStandIn';
import { fakePhone } from '../__shared__/connectPhone';
import { createWithKit as create } from '../__shared__/connectKit';

// The counts are asserted on the values a translation is given, so `t` answers the key and them.
// The hook keeps the real `i18n`, which the period picker reads beside `t`.
jest.mock('react-i18next', () => {
  const actual = jest.requireActual('react-i18next');
  return {
    ...actual,
    useTranslation: (...args: unknown[]) => ({
      ...actual.useTranslation(...args),
      t: (key: string, values?: object) => (values ? `${key}:${JSON.stringify(values)}` : key),
    }),
  };
});

beforeEach(installWindowStandIn);
afterEach(removeWindowStandIn);

const EMPTY_ROW = {
  year: null,
  source: null,
  activities: 0,
  withTrack: 0,
  withStreams: 0,
  withOriginal: 0,
  streamBytes: 0,
  originalBytes: 0,
  firstStart: 0,
  lastStart: 0,
};

const NO_BACKUP = {
  homeLat: null,
  homeLng: null,
  radiusM: null,
  suggestion: null,
  notRestored: 0,
  namesNotRestored: 0,
  recordBackupRun: null,
  lastBackupAt: null,
  destinations: [],
  sealed: false,
  ridesTotal: 0,
  ridesBackedUp: 0,
  monthsPending: 0,
};

function answer(method: string, backup: object = NO_BACKUP) {
  switch (method) {
    case 'settings.get':
      return { values: [] };
    case 'settings.profile':
      return { name: 'Sam', measurementPreference: 'meters', weightKg: 70 };
    case 'status.sync':
      return { state: 'idle' };
    case 'status.backup':
      return backup;
    case 'status.coverage':
      return { upstream: 10, fetched: 9, tracksUpstream: 10, tracksStored: 8 };
    case 'status.cache':
      return { streamStoreBytes: 2_000_000 };
    case 'status.library': {
      const sourceRow = (source: string, activities: number, lastStart: number) => ({
        ...EMPTY_ROW,
        source,
        activities,
        lastStart,
      });
      return {
        rows: [],
        byYear: [],
        bySource: [sourceRow('garmin', 40, 1_700_000_000), sourceRow('file', 3, 1_710_000_000)],
        total: { ...EMPTY_ROW, activities: 43 },
        check: null,
      };
    }
    case 'status.backgroundJobs':
      return { runs: [], detectionAwaiting: null };
    case 'garmin.state':
      return { status: 'keyNeeded', account: null, pull: null };
    case 'status.linkedDevices':
      return {
        devices: [
          {
            id: 'b1',
            name: 'Workbench',
            kind: 'browser',
            scope: ['read', 'import'],
            createdAt: 1,
            lastSeenAt: null,
            expiresAt: null,
            connectedSince: 2,
          },
        ],
        thisBrowser: 'b1',
      };
    default:
      return {};
  }
}

const session = { importArchive: async () => undefined } as never;
const snapshot = { upload: null, libraryExport: null, writeNotice: null } as never;

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function render(
  id: string | null,
  query: [string, string][] = [],
  phoneAnswer: (method: string) => unknown = (method) => answer(method),
  methods?: readonly string[]
) {
  const phone = fakePhone(phoneAnswer, methods);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phone.wrap(
        <LibraryPage
          session={session}
          snapshot={snapshot}
          route={{ screen: 'library', id, query }}
        />
      )
    );
  });
  await settle();
  return root;
}

const has = (root: ReactTestRenderer, id: string) =>
  root.root.findAll((n) => n.props.id === id && typeof n.type === 'string').length > 0;
const ancestors = (node: ReactTestInstance): ReactTestInstance[] =>
  node.parent ? [node.parent, ...ancestors(node.parent)] : [];
const textOf = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');

describe('the library page', () => {
  vaultIt('lists six sections, marks the one shown and opens on Status', async () => {
    const root = await render(null);
    const nav = root.root.find((n) => n.type === 'nav' && n.props.id === 'library-list');
    const links = nav.findAll((n) => n.type === 'a');
    expect(links.map((link) => link.props.href)).toEqual(LIBRARY_SECTIONS.map((s) => s.href));
    expect(links).toHaveLength(6);
    const current = links.filter((link) => link.props['aria-current'] === 'page');
    expect(current.map((link) => link.props.href)).toEqual(['#/library/status']);
    expect(has(root, 'settings-status')).toBe(true);
    root.unmount();
  });

  vaultIt(
    'draws one row a source with its count, and none for a source with no activities',
    async () => {
      const root = await render('sources');
      expect(has(root, 'source-row-garmin')).toBe(true);
      expect(has(root, 'source-row-file')).toBe(true);
      expect(has(root, 'source-row-recording')).toBe(false);
      const garmin = root.root.findByProps({ id: 'source-count-garmin' });
      expect(garmin.children).toContain('40');
      expect(root.root.findByProps({ id: 'source-count-file' }).children).toContain('3');
      expect(has(root, 'garmin-pane')).toBe(false);
      root.unmount();
    }
  );

  it('opens the Garmin panel with its key field from the address', async () => {
    const root = await render('sources', [['selected', 'garmin']]);
    expect(has(root, 'garmin-pane')).toBe(true);
    expect(has(root, 'garmin-key')).toBe(true);
    expect(has(root, 'settings-profile')).toBe(false);
    root.unmount();
  });

  it('opens the intervals.icu panel with the profile table', async () => {
    const root = await render('sources', [['selected', 'intervals']]);
    expect(has(root, 'settings-profile')).toBe(true);
    expect(has(root, 'garmin-pane')).toBe(false);
    root.unmount();
  });

  it('links each row to its panel and the panel to the bare table', async () => {
    const root = await render('sources', [['selected', 'garmin']]);
    const hrefs = root.root.findAll((n) => n.type === 'a').map((n) => n.props.href);
    expect(hrefs).toContain('#/library/sources?selected=file');
    expect(hrefs).toContain('#/library/sources');
    root.unmount();
  });

  vaultIt('draws only the import half in Import and only the export half in Export', async () => {
    const imported = await render('import');
    expect(has(imported, 'import-file-choose')).toBe(true);
    expect(has(imported, 'export-start')).toBe(false);
    imported.unmount();
    const exported = await render('export');
    expect(has(exported, 'export-start')).toBe(true);
    expect(has(exported, 'import-file-choose')).toBe(false);
    exported.unmount();
  });

  vaultIt('draws the backup status with a link to the export section', async () => {
    const root = await render('backup');
    expect(has(root, 'settings-backup')).toBe(true);
    const links = root.root.findAll(
      (n) => n.type === 'a' && n.props.href === '#/library/export' && ancestors(n).length > 0
    );
    expect(links.length).toBeGreaterThan(0);
    expect(IMPORT_EXPORT_HREF).toBe('#/library/import');
    root.unmount();
  });

  vaultIt('marks Recordings in the frame when another page renders inside it', async () => {
    const phone = fakePhone(answer);
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(phone.wrap(<LibraryFrame current="#/recordings">body</LibraryFrame>));
    });
    const current = root.root.findAll((n) => n.type === 'a' && n.props['aria-current'] === 'page');
    expect(current.map((link) => link.props.href)).toEqual(['#/recordings']);
    root.unmount();
  });

  describe('the status section', () => {
    const row = (year: number | null, source: string | null, activities: number, bytes = 0) => ({
      year,
      source,
      activities,
      withTrack: activities,
      withStreams: activities,
      withOriginal: 0,
      streamBytes: bytes,
      originalBytes: bytes * 2,
      firstStart: 1,
      lastStart: 2,
    });
    const library = {
      rows: [row(2023, 'garmin', 5), row(2023, 'file', 1), row(2024, 'garmin', 7)],
      byYear: [row(2023, null, 6), row(2024, null, 7)],
      bySource: [row(null, 'garmin', 12), row(null, 'file', 1)],
      total: row(null, null, 13, 3_000_000),
      check: null,
    };
    const failing = {
      state: 'idle',
      inFlight: 0,
      completed: 0,
      total: 0,
      stepItemsDone: 0,
      stepItemsTotal: 0,
      step: null,
      lastError: 'HTTP 401 token expired for athlete',
      lastErrorReason: 'unauthorized',
      lastSuccessAt: '2026-12-01T08:00:00.000Z',
      retryAtMs: 1_800_000_000_000,
      tracks: null,
      heldBackInLastDownload: 0,
    };
    const jobs = {
      runs: [
        {
          job: 'detection',
          finishedAt: 1_800_000_000_000,
          outcome: 'complete',
          handled: 9,
          added: 4,
          changed: 0,
          retired: 0,
          failed: 1,
        },
      ],
      detectionAwaiting: 2,
      streamDaysToFinish: 3,
      downloadsHeldUntilMs: null,
      downloadsHeldCause: null,
    };
    const statusAnswer = (method: string) => {
      switch (method) {
        case 'status.library':
          return library;
        case 'status.sync':
          return failing;
        case 'status.backgroundJobs':
          return jobs;
        default:
          return answer(method);
      }
    };
    const textOf = (node: ReactTestInstance): string =>
      node.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('');

    it('draws a row a year, the totals row as answered and a link narrowing Activities to the year', async () => {
      const root = await render('status', [], statusAnswer);
      expect(has(root, 'library-year-2023')).toBe(true);
      expect(has(root, 'library-year-2024')).toBe(true);
      expect(has(root, 'library-year-2022')).toBe(false);
      const total = root.root.findByProps({ id: 'library-total' });
      expect(textOf(total)).toContain('13');
      const hrefs = root.root.findAll((n) => n.type === 'a').map((n) => n.props.href);
      expect(hrefs).toContain('#/activities?from=2023-01-01&to=2023-12-31');
      expect(hrefs).toContain('#/activities?from=2024-01-01&to=2024-12-31');
      const cell = root.root.findByProps({ id: 'library-cell-2023-garmin' });
      expect(textOf(cell)).toBe('5');
      root.unmount();
    });

    it('writes the failure as its translated reason and never the engine message', async () => {
      const root = await render('status', [], statusAnswer);
      const reason = root.root.findByProps({ id: 'sync-failure' });
      expect(textOf(reason)).toContain('emptyState.syncError.reason.unauthorized');
      expect(JSON.stringify(root.toJSON())).not.toContain('token expired');
      root.unmount();
    });

    it('draws the last run of each background job', async () => {
      const root = await render('status', [], statusAnswer);
      expect(has(root, 'job-row-detection')).toBe(true);
      root.unmount();
    });

    it('keeps the totals and shows the one-line update notice on a phone without the table', async () => {
      const methods = ['status.sync', 'status.coverage', 'status.cache', 'status.backgroundJobs'];
      const root = await render('status', [], statusAnswer, methods);
      expect(has(root, 'settings-status')).toBe(true);
      expect(has(root, 'library-total')).toBe(false);
      expect(
        root.root.findAll((n) => n.props['data-read-error'] === 'unsupported').length
      ).toBeGreaterThan(0);
      root.unmount();
    });
  });
});

describe('the backup board', () => {
  const stateOf = (root: ReactTestRenderer) =>
    root.root.findByProps({ id: 'settings-backup-state' }).props['data-state'];

  it('reads a library that has never backed up as never, with no destination listed', async () => {
    const root = await render('backup');
    expect(stateOf(root)).toBe('never');
    expect(has(root, 'settings-backup-destinations')).toBe(false);
    root.unmount();
  });

  it('lists each destination that took a backup with its time', async () => {
    const root = await render('backup', [], (method) =>
      answer(method, {
        ...NO_BACKUP,
        lastBackupAt: 1_765_000_000_000,
        destinations: [
          { id: 'device', lastAt: 1_765_000_000_000 },
          { id: 'webdav', lastAt: 1_764_000_000_000 },
        ],
        ridesTotal: 120,
        ridesBackedUp: 96,
      })
    );
    expect(stateOf(root)).toBe('current');
    expect(has(root, 'backup-destination-device')).toBe(true);
    expect(has(root, 'backup-destination-webdav')).toBe(true);
    const counts = textOf(root.root.findByProps({ id: 'settings-backup-activities' }));
    expect(counts).toContain('"backedUp":96');
    expect(counts).toContain('"total":120');
    root.unmount();
  });

  it('reads a library with months not yet backed up as behind', async () => {
    const root = await render('backup', [], (method) =>
      answer(method, {
        ...NO_BACKUP,
        lastBackupAt: 1_765_000_000_000,
        destinations: [{ id: 'folder', lastAt: 1_765_000_000_000 }],
        monthsPending: 3,
      })
    );
    expect(stateOf(root)).toBe('behind');
    root.unmount();
  });

  it('draws the history rows the last restore left out', async () => {
    const root = await render('backup', [], (method) =>
      answer(method, {
        ...NO_BACKUP,
        lastBackupAt: 1_765_000_000_000,
        destinations: [{ id: 'device', lastAt: 1_765_000_000_000 }],
        notRestored: 5,
      })
    );
    expect(textOf(root.root.findByProps({ id: 'settings-backup-left-out' }))).toContain(
      '"count":5'
    );
    root.unmount();
  });

  it('says a backup is running while one is', async () => {
    const root = await render('backup', [], (method) =>
      answer(method, { ...NO_BACKUP, recordBackupRun: 7 })
    );
    expect(has(root, 'settings-backup-running')).toBe(true);
    root.unmount();
  });
});
