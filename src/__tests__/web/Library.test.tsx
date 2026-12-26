import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';
import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { LibraryPage } from '../../../web/connect/pages/Library';
import { VARIABLE_LABELS } from '../../../web/connect/pages/DetailPanels';
import { reasonKey } from '../../../web/connect/libraryStatus';
import { BACKGROUND_JOB_TOKENS } from '../../shared/native/backgroundJobTokens.generated';
import { GARMIN_KEY_PAGE } from '../../shared/net/garminKeyPage';
import { fakePhone } from '../__shared__/connectPhone';
import { installWindowStandIn, removeWindowStandIn } from '../__shared__/connectWindowStandIn';
import { createWithKit as createConnectPageLibrary } from '../__shared__/connectKit';
import { BACKUP_CAPTURES, NEVER_BACKUP } from '../__shared__/connectBackupAnswers';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import namespaces from '../../../web/connect/namespaces.json';
import enGB from '../../i18n/locales/en-GB.json';

jest.mock('@mantine/core', () =>
  require('../__shared__/moduleVariants').variants('@mantine/core', [
    () => require('../__shared__/connectKitModal').withInlineModal(),
    () => jest.requireActual('@mantine/core'),
  ])
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => {
        const actual = jest.requireActual('react-i18next');
        return {
          ...actual,
          useTranslation: (...args: unknown[]) => ({
            ...actual.useTranslation(...args),
            t: (key: string, values?: object) =>
              values ? `${key}:${JSON.stringify(values)}` : key,
          }),
        };
      },
    ],
    1
  )
);

const KEY = 'tkn-0123456789-abcdef';

const session = { importArchive: async () => undefined } as never;

const snapshot = { upload: null, libraryExport: null, writeNotice: null };

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const REMOVAL = {
  shared: [],
  onlyHere: 40,
  forgetsProfile: false,
  stops: [],
  hiddenPlanned: 0,
  waitingUploads: 0,
};

function phoneThat(
  onKey: (key: string) => { status: string; account: string | null; replaced?: number },
  removal: typeof REMOVAL | null = REMOVAL
) {
  let standing: { status: string; account: string | null; removal?: typeof REMOVAL | null } = {
    status: 'off',
    account: null,
  };
  return fakePhone((method, params) => {
    if (method === 'garmin.state') return standing;
    if (method === 'garmin.connectKey') {
      const answer = onKey((params as { key: string }).key);
      if (answer.status === 'connected') standing = { ...answer, removal };
      return answer;
    }
    if (method === 'garmin.disconnect') {
      standing = { status: 'off', account: null };
      return standing;
    }
    return {};
  });
}

async function open(phone: ReturnType<typeof fakePhone>) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phone.wrap(
        <LibraryPage
          session={session}
          snapshot={snapshot as never}
          route={{ id: 'sources', query: [['selected', 'garmin']] } as never}
        />
      )
    );
  });
  await settle();
  return root;
}

async function paste(root: ReactTestRenderer, text: string) {
  await act(async () => {
    root.root.findByProps({ id: 'garmin-key' }).props.onChange(text);
  });
}

async function connect(root: ReactTestRenderer) {
  await act(async () => {
    root.root.findByProps({ id: 'garmin-connect' }).props.onClick();
  });
  await settle();
}

const shown = (root: ReactTestRenderer) => JSON.stringify(root.toJSON());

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

function answer(method: string, backup: object = NEVER_BACKUP) {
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
        bySource: [sourceRow('garmin', 40, 1_700_000_000), sourceRow('files', 3, 1_710_000_000)],
        total: { ...EMPTY_ROW, activities: 43 },
        check: null,
        sources: [],
        state: {
          running: false,
          resumesAtMs: null,
          resumesKind: null,
          failed: [],
          capabilities: [],
        },
      };
    }
    case 'status.jobsList':
      return { rows: [], dailyLimit: null, history: [], stagedHistory: null };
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

async function render(
  id: string | null,
  query: [string, string][] = [],
  phoneAnswer: (method: string) => unknown = (method) => answer(method),
  methods?: readonly string[],
  transfer: object = snapshot
) {
  const phone = fakePhone(phoneAnswer, methods);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = createConnectPageLibrary(
      phone.wrap(
        <LibraryPage
          session={session}
          snapshot={transfer as never}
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

const textOf = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');

afterAll(settleVariants);

describe('connectPageGarmin', () => {
  beforeAll(() => {
    useVariant('@mantine/core', 0);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: the athlete opens the Garmin pane in the browser, pastes the key
   * from Garmin's site and presses Connect; the phone asks its owner to allow it.
   *
   * Expected behaviour: the key is sent once in `garmin.connectKey` and then held
   * nowhere on the page; the pane shows the connected state the phone answers;
   * a refusal or a Garmin rejection says why at the field and shows nothing as
   * connected; Disconnect is `garmin.disconnect`.
   */

  describe('the Garmin pane', () => {
    it('sends a pasted key once, clears the field and shows the connected account', async () => {
      const phone = phoneThat(() => ({ status: 'connected', account: 'Sam R' }));
      const root = await open(phone);
      await paste(root, ` ${KEY} `);
      await connect(root);
      expect(phone.callsOf('garmin.connectKey')).toEqual([
        { method: 'garmin.connectKey', params: { key: ` ${KEY} ` } },
      ]);
      expect(root.root.findAllByProps({ id: 'garmin-key' })).toHaveLength(0);
      await act(async () => {
        root.root.findByProps({ id: 'garmin-replace' }).props.onClick();
      });
      expect(root.root.findByProps({ id: 'garmin-key' }).props.value).toBe('');
      expect(shown(root)).toContain('connectPage.settings.garmin.connectedAs');
      expect(shown(root)).not.toContain(KEY);
      expect(
        phone.calls
          .filter((call) => call.method !== 'garmin.connectKey')
          .map((call) => JSON.stringify(call))
      ).not.toContain(expect.stringContaining(KEY));
      root.unmount();
    });

    it('names rides another account left behind, and says nothing otherwise', async () => {
      const phone = phoneThat(() => ({ status: 'connected', account: 'Sam R', replaced: 7 }));
      const root = await open(phone);
      await paste(root, KEY);
      await connect(root);
      const notice = root.root.findByProps({ id: 'garmin-replaced' });
      expect(notice).toBeTruthy();
      expect(shown(root)).toContain('Library kept from another account');
      expect(shown(root)).toContain('alerts.garminAccountReplacedMessage');
      root.unmount();

      const plain = phoneThat(() => ({ status: 'connected', account: 'Sam R' }));
      const other = await open(plain);
      await paste(other, KEY);
      await connect(other);
      expect(other.root.findAllByProps({ id: 'garmin-replaced' })).toHaveLength(0);
      other.unmount();
    });

    it('keeps nothing shown as connected when the phone refuses, and says so at the field', async () => {
      const phone = phoneThat(() => ({ status: 'refused', account: null }));
      const root = await open(phone);
      await paste(root, KEY);
      await connect(root);
      expect(shown(root)).toContain('connectPage.settings.garmin.result.refused');
      expect(shown(root)).toContain('connectPage.settings.garmin.off');
      expect(shown(root)).not.toContain('connectedAs');
      expect(root.root.findAllByProps({ id: 'garmin-disconnect' })).toHaveLength(0);
      expect(shown(root)).not.toContain(KEY);
      root.unmount();
    });

    it('disconnects through garmin.disconnect and reads the state again', async () => {
      const phone = phoneThat(() => ({ status: 'connected', account: 'Sam R' }));
      const root = await open(phone);
      await paste(root, KEY);
      await connect(root);
      await act(async () => {
        root.root.findByProps({ id: 'garmin-disconnect' }).props.onClick();
      });
      await settle();
      expect(phone.callsOf('garmin.disconnect')).toHaveLength(0);
      await act(async () => {
        root.root
          .findAll(
            (n) =>
              n.type === 'button' &&
              n.findAll((c) => c.children.includes('connectPage.settings.garmin.remove')).length > 0
          )
          .at(-1)!
          .props.onClick({});
      });
      await settle();
      expect(phone.callsOf('garmin.disconnect')).toHaveLength(1);
      expect(shown(root)).toContain('connectPage.settings.garmin.off');
      root.unmount();
    });

    it('says in the disconnect dialog that activities stay, and names profile details only when the phone says there are some', async () => {
      const dialogAfterConnect = async (removal: typeof REMOVAL | null) => {
        const phone = phoneThat(() => ({ status: 'connected', account: 'Sam R' }), removal);
        const root = await open(phone);
        await paste(root, KEY);
        await connect(root);
        await act(async () => {
          root.root.findByProps({ id: 'garmin-disconnect' }).props.onClick();
        });
        await settle();
        const text = shown(root);
        root.unmount();
        return text;
      };
      const plain = await dialogAfterConnect(REMOVAL);
      expect(plain).toContain('sources.removeMessage');
      expect(plain).toContain('sources.removeOnlyHere');
      expect(plain).toContain('garmin.removeKey');
      expect(plain).not.toContain('sources.removeProfile');
      const withProfile = await dialogAfterConnect({ ...REMOVAL, forgetsProfile: true });
      expect(withProfile).toContain('sources.removeProfile');
      const unknown = await dialogAfterConnect(null);
      expect(unknown).toContain('sources.removeMessage');
      expect(unknown).not.toContain('sources.removeProfile');
    });

    it("opens Garmin's key page from a link", async () => {
      const root = await open(phoneThat(() => ({ status: 'off', account: null })));
      const link = root.root.findAll(
        (node) => node.type === 'a' && node.props.href === GARMIN_KEY_PAGE
      );
      expect(link.length).toBeGreaterThan(0);
      root.unmount();
    });
  });
});

describe('connectPageLibrary', () => {
  beforeAll(() => {
    useVariant('@mantine/core', 1);
    useVariant('react-i18next', 1);
  });

  /**
   * Scenario: the athlete opens the Library page in the browser against a phone that holds a sync
   * state and a backup.
   *
   * Expected behaviour: the section list holds six sections with the shown one marked; each section
   * draws the pane that was a Settings section (status, sources, import, export, backup);
   * Recordings renders inside the same frame at its own address.
   */

  // The counts are asserted on the values a translation is given, so `t` answers the key and them.
  // The hook keeps the real `i18n`, which the period picker reads beside `t`.

  beforeEach(installWindowStandIn);

  afterEach(removeWindowStandIn);

  describe('the library page', () => {
    it('reads each row from its own source, not from the intervals.icu sync', async () => {
      const entry = (kind: string, over: object = {}) => ({
        kind,
        scheme: null,
        accountRef: null,
        enabled: true,
        addedAt: 1,
        removedAt: null,
        lastSuccessAt: null,
        lastError: null,
        lastErrorReason: null,
        run: 'idle',
        ...over,
      });
      const root = await render('sources', [], (method) =>
        method === 'status.library'
          ? {
              ...(answer('status.library') as object),
              sources: [
                entry('intervals', { run: 'running' }),
                entry('garmin', { lastError: 'key_rejected', lastErrorReason: 'unauthorized' }),
              ],
            }
          : method === 'status.sync'
            ? { state: 'syncing' }
            : answer(method)
      );
      const textOf = (node: ReactTestInstance | string): string =>
        typeof node === 'string' ? node : node.children.map(textOf).join('');
      const text = (id: string) => textOf(root.root.findByProps({ id: `source-row-${id}` }));
      expect(text('garmin')).toContain('unauthorized');
      expect(text('garmin')).not.toContain('syncing');
      expect(text('intervals')).toContain('syncing');
      expect(text('intervals')).not.toContain('unauthorized');
      expect(text('files')).not.toContain('syncing');
      expect(shown(root)).not.toContain('key_rejected');
      root.unmount();
    });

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
      expect(hrefs).toContain('#/library/sources?selected=files');
      expect(hrefs).toContain('#/library/sources');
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
        rows: [row(2023, 'garmin', 5), row(2023, 'files', 1), row(2024, 'garmin', 7)],
        byYear: [row(2023, null, 6), row(2024, null, 7)],
        bySource: [row(null, 'garmin', 12), row(null, 'files', 1)],
        total: row(null, null, 13, 3_000_000),
        check: null,
        sources: [],
        state: {
          running: false,
          resumesAtMs: null,
          resumesKind: null,
          failed: [],
          capabilities: [],
        },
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
      const jobRow = (job: string, over: object = {}) => ({
        job,
        units: {
          handled: 'activities',
          added: 'activities',
          changed: 'activities',
          retired: null,
          failed: 'activities',
        },
        group: 'syncAndDownloads',
        place: 'resting',
        needs: null,
        state: 'idle',
        done: 0,
        total: 0,
        owed: 0,
        waitsOn: 'none',
        untilMs: null,
        lastRun: null,
        controls: [],
        notStoppable: false,
        quiet: false,
        failedActivities: 0,
        failedDestinations: [],
        ...over,
      });
      const jobs = {
        rows: [
          jobRow('detection', {
            owed: 2,
            lastRun: {
              job: 'detection',
              finishedAt: 1_800_000_000_000,
              outcome: 'complete',
              handled: 9,
              added: 4,
              changed: 0,
              retired: 0,
              failed: 1,
            },
          }),
          jobRow('streamBackfill', {
            state: 'waiting',
            waitsOn: 'upstream',
            untilMs: 1_800_000_600_000,
          }),
          jobRow('elevationBackfill'),
        ],
        dailyLimit: null,
        history: [],
        stagedHistory: null,
      };
      const statusAnswer = (method: string) => {
        switch (method) {
          case 'status.library':
            return library;
          case 'status.sync':
            return failing;
          case 'status.jobsList':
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

      describe('the failure line, translated as the page translates it', () => {
        const bundle = Object.fromEntries(
          namespaces
            .filter((name) => name in enGB)
            .map((name) => [name, enGB[name as keyof typeof enGB]])
        );
        const i18n = createInstance();

        beforeAll(async () => {
          useVariant('react-i18next', 0);
          await i18n.use(initReactI18next).init({
            lng: 'en-GB',
            resources: { 'en-GB': { translation: bundle } } as never,
            interpolation: { escapeValue: false },
            initAsync: false,
          });
        });

        afterAll(() => {
          useVariant('react-i18next', 1);
        });

        it('names the source the failure is about, and no placeholder', async () => {
          const offline = { ...failing, lastErrorReason: 'network' };
          const root = await render('status', [], (method) =>
            method === 'status.sync' ? offline : statusAnswer(method)
          );
          const line = textOf(root.root.findByProps({ id: 'sync-failure' }));
          expect(line).toContain('Could not reach intervals.icu');
          expect(line).not.toMatch(/\{\{/);
          root.unmount();
        });
      });

      const everyJob = {
        rows: BACKGROUND_JOB_TOKENS.map((token) => jobRow(token, { state: 'idle' })),
        dailyLimit: null,
        history: [],
        stagedHistory: null,
      };
      const withJobs =
        (answered: object, scope = ['read', 'edit']) =>
        (method: string) => {
          if (method === 'status.jobsList') return answered;
          if (method === 'status.linkedDevices') {
            const devices = answer(method) as { devices: { scope: string[] }[] };
            return { ...devices, devices: [{ ...devices.devices[0], scope }] };
          }
          return statusAnswer(method);
        };
      const rowOf = (root: ReactTestRenderer, token: string) =>
        root.root.findByProps({ id: `job-row-${token}` });
      const titleOf = (root: ReactTestRenderer, token: string) =>
        textOf(rowOf(root, token).findByType('th'));

      it('lists every job the engine runs, by the phone title and never by its token', async () => {
        const root = await render('status', [], withJobs(everyJob));
        for (const token of BACKGROUND_JOB_TOKENS) {
          expect(titleOf(root, token)).toMatch(/^backgroundJobs\.jobTitle\./);
          expect(titleOf(root, token)).not.toBe(token);
        }
        root.unmount();
      });

      it('lists a job that has never run, under the heading of its group', async () => {
        const root = await render('status', [], statusAnswer);
        expect(has(root, 'job-row-detection')).toBe(true);
        expect(has(root, 'job-row-elevationBackfill')).toBe(true);
        expect(textOf(root.root.findByProps({ id: 'job-group-syncAndDownloads' }))).toBe(
          'backgroundJobs.group.syncAndDownloads'
        );
        root.unmount();
      });

      it('words a title the page does not know as a generic job, never as the token', async () => {
        const rows = { ...everyJob, rows: [jobRow('brandNewJob')] };
        const root = await render('status', [], withJobs(rows));
        expect(titleOf(root, 'brandNewJob')).toBe('backgroundJobs.jobTitle.unknown');
        root.unmount();
      });

      describe('the state and the controls of a job', () => {
        const running = {
          ...everyJob,
          rows: [
            jobRow('streamBackfill', {
              state: 'running',
              done: 120,
              total: 480,
              controls: [
                { control: 'pause', enabled: true, reason: null },
                { control: 'runNow', enabled: false, reason: 'alreadyRunning' },
                { control: 'openSource', enabled: true, reason: null },
              ],
            }),
            jobRow('garminPull', {
              state: 'paused',
              waitsOn: 'athlete',
              controls: [{ control: 'resume', enabled: true, reason: null }],
            }),
            jobRow('backup', {
              state: 'running',
              controls: [{ control: 'cancelRun', enabled: true, reason: null }],
            }),
          ],
        };
        const click = async (root: ReactTestRenderer, id: string) => {
          await act(async () => {
            root.root.findByProps({ id }).props.onClick();
          });
          await settle();
        };

        it('draws the state word, the count so far and the wait the engine names', async () => {
          const root = await render('status', [], withJobs(running));
          const streams = textOf(rowOf(root, 'streamBackfill'));
          expect(streams).toContain('backgroundJobs.row.running');
          expect(streams).toContain('backgroundJobs.progressCount');
          expect(textOf(rowOf(root, 'garminPull'))).toContain('backgroundJobs.row.paused');
          expect(textOf(rowOf(root, 'garminPull'))).toContain('backgroundJobs.row.waitAthlete');
          root.unmount();
        });

        it('offers the controls the row lists to a link that may edit, and says why one is off', async () => {
          const root = await render('status', [], withJobs(running));
          expect(has(root, 'job-control-streamBackfill-pause')).toBe(true);
          expect(has(root, 'job-control-streamBackfill-openSource')).toBe(false);
          const off = root.root.findByProps({ id: 'job-control-streamBackfill-runNow' });
          expect(off.props.disabledReason).toBe('backgroundJobs.controls.reason.alreadyRunning');
          expect(textOf(rowOf(root, 'streamBackfill'))).toContain(
            'backgroundJobs.controls.reason.alreadyRunning'
          );
          root.unmount();
        });

        it('draws no button for a link that may only read', async () => {
          const root = await render('status', [], withJobs(running, ['read']));
          expect(titleOf(root, 'streamBackfill')).toMatch(/^backgroundJobs/);
          expect(
            root.root.findAll((n) => String(n.props.id ?? '').startsWith('job-control-'))
          ).toHaveLength(0);
          root.unmount();
        });

        it('sends the command and reads the list again', async () => {
          const calls: { method: string; params: unknown }[] = [];
          const phone = fakePhone((method, params) => {
            calls.push({ method, params });
            if (method === 'jobs.command') return { done: true, reason: null };
            return withJobs(running)(method);
          });
          let root!: ReactTestRenderer;
          await act(async () => {
            root = createConnectPageLibrary(
              phone.wrap(
                <LibraryPage
                  session={session}
                  snapshot={snapshot as never}
                  route={{ screen: 'library', id: 'status', query: [] }}
                />
              )
            );
          });
          await settle();
          await click(root, 'job-control-streamBackfill-pause');
          expect(calls.filter((call) => call.method === 'jobs.command')).toEqual([
            { method: 'jobs.command', params: { job: 'streamBackfill', control: 'pause' } },
          ]);
          root.unmount();
        });

        describe('with the dialog drawn in place', () => {
          beforeAll(() => useVariant('@mantine/core', 0));
          afterAll(() => useVariant('@mantine/core', 1));

          it('asks before cancelling a backup, and cancels nothing until it is confirmed', async () => {
            const sent: unknown[] = [];
            const phone = fakePhone((method, params) => {
              if (method === 'jobs.command') {
                sent.push(params);
                return { done: true, reason: null };
              }
              return withJobs(running)(method);
            });
            let root!: ReactTestRenderer;
            await act(async () => {
              root = createConnectPageLibrary(
                phone.wrap(
                  <LibraryPage
                    session={session}
                    snapshot={snapshot as never}
                    route={{ screen: 'library', id: 'status', query: [] }}
                  />
                )
              );
            });
            await settle();
            await click(root, 'job-control-backup-cancelRun');
            expect(sent).toEqual([]);
            expect(shown(root)).toContain('backgroundJobs.controls.confirm.backup');
            const confirm = root.root.find(
              (node) =>
                typeof node.type === 'string' &&
                node.type === 'button' &&
                textOf(node) === 'backgroundJobs.controls.confirm.cancelRun'
            );
            await act(async () => {
              confirm.props.onClick();
            });
            await settle();
            expect(sent).toEqual([{ job: 'backup', control: 'cancelRun' }]);
            root.unmount();
          });
        });
      });

      it('shows what detection owes and when a hold on the downloads ends, and why', async () => {
        const root = await render('status', [], statusAnswer);
        const facts = textOf(root.root.findByProps({ id: 'settings-status' }));
        expect(facts).toContain('connectPage.libraryStatus.detectionAwaiting');
        expect(facts).toContain('2');
        expect(facts).toContain('connectPage.libraryStatus.hold.upstream');
        root.unmount();
      });

      it('keeps the totals and shows the one-line update notice on a phone without the table', async () => {
        const methods = ['status.sync', 'status.coverage', 'status.cache', 'status.jobsList'];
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

    it('lists each destination that took a backup with its time and the activities it holds', async () => {
      const root = await render('backup', [], (method) =>
        answer(method, {
          ...NEVER_BACKUP,
          lastBackupAt: 1_765_000_000_000,
          destinations: [
            { id: 'folder', lastAt: 1_765_000_000_000, ridesBackedUp: 120 },
            { id: 'webdav', lastAt: 1_764_000_000_000, ridesBackedUp: 96 },
          ],
          sealed: true,
          ridesTotal: 120,
          ridesBackedUp: 96,
        })
      );
      expect(stateOf(root)).toBe('current');
      const row = (id: string) => textOf(root.root.findByProps({ id: `backup-destination-${id}` }));
      expect(row('folder')).toContain('destinationHolding');
      expect(row('folder')).toContain('"backedUp":120');
      expect(row('folder')).toContain('"total":120');
      expect(row('webdav')).toContain('"backedUp":96');
      expect(row('webdav')).toContain('"total":120');
      const counts = textOf(root.root.findByProps({ id: 'settings-backup-activities' }));
      expect(counts).toContain('"backedUp":96');
      expect(counts).toContain('"total":120');
      root.unmount();
    });

    it('draws the destinations as a table with a row and a held chip each, under a coverage bar', async () => {
      const root = await render('backup', [], (method) =>
        answer(method, {
          ...NEVER_BACKUP,
          lastBackupAt: 1_765_000_000_000,
          destinations: [
            { id: 'folder', lastAt: 1_765_000_000_000, ridesBackedUp: 120, behind: false },
            { id: 'webdav', lastAt: 1_764_000_000_000, ridesBackedUp: 96, behind: true },
          ],
          sealed: true,
          ridesTotal: 120,
          ridesBackedUp: 96,
          monthsPending: 3,
        })
      );
      const section = root.root.findByProps({ id: 'settings-backup' });
      const table = section.findByProps({ id: 'settings-backup-destinations' });
      expect(table.type).toBe('table');
      expect(table.findAllByType('tr').filter((r) => r.parent?.type === 'tbody')).toHaveLength(2);
      const bar = section.findByProps({ id: 'settings-backup-coverage' });
      expect(bar.props.value).toBe(96);
      expect(bar.props.max).toBe(120);
      const chip = (id: string) =>
        root.root.findByProps({ id: `backup-destination-${id}` }).findByProps({
          'data-held': true,
        });
      expect(chip('folder').props['data-state']).toBe('current');
      expect(chip('webdav').props['data-state']).toBe('behind');
      root.unmount();
    });

    it('gives each destination its own held state from the engine, whatever the library still owes', async () => {
      const root = await render('backup', [], (method) =>
        answer(method, {
          ...NEVER_BACKUP,
          lastBackupAt: 1_765_000_000_000,
          destinations: [
            { id: 'folder', lastAt: 1_765_000_000_000, ridesBackedUp: 120, behind: false },
            { id: 'webdav', lastAt: 1_764_000_000_000, ridesBackedUp: 96, behind: true },
          ],
          sealed: true,
          ridesTotal: 120,
          ridesBackedUp: 96,
          monthsPending: 3,
        })
      );
      expect(stateOf(root)).toBe('behind');
      const chip = (id: string) =>
        root.root.findByProps({ id: `backup-destination-${id}` }).findByProps({
          'data-held': true,
        });
      expect(chip('folder').props['data-state']).toBe('current');
      expect(textOf(chip('folder'))).toContain('held.current');
      expect(chip('webdav').props['data-state']).toBe('behind');
      expect(textOf(chip('webdav'))).toContain('held.lagging');
      root.unmount();
    });

    it('draws no coverage bar while the library has no activities', async () => {
      const root = await render('backup');
      expect(has(root, 'settings-backup-coverage')).toBe(false);
      root.unmount();
    });

    it('reads a library with months not yet backed up as behind', async () => {
      const root = await render('backup', [], (method) =>
        answer(method, {
          ...NEVER_BACKUP,
          lastBackupAt: 1_765_000_000_000,
          destinations: [
            { id: 'folder', lastAt: 1_765_000_000_000, ridesBackedUp: 0, behind: false },
          ],
          monthsPending: 3,
        })
      );
      expect(stateOf(root)).toBe('behind');
      root.unmount();
    });

    it('draws a banner and a tile for each thing the last restore left out, with its count', async () => {
      const root = await render('backup', [], (method) =>
        answer(method, {
          ...NEVER_BACKUP,
          lastBackupAt: 1_765_000_000_000,
          destinations: [
            { id: 'device', lastAt: 1_765_000_000_000, ridesBackedUp: 0, behind: false },
          ],
          notRestored: 14,
          namesNotRestored: 3,
        })
      );
      expect(has(root, 'settings-backup-left-out-banner')).toBe(true);
      const tiles = root.root.findByProps({ id: 'settings-backup-left-out' });
      const values = tiles
        .findAll((n) => n.props['data-kit'] === 'stat-value')
        .map((value) => textOf(value));
      expect(values).toEqual(['14', '3']);
      const labels = tiles
        .findAll((n) => n.props['data-kit'] === 'stat-label')
        .map((label) => textOf(label));
      expect(labels).toEqual([
        'connectPage.settings.backupBoard.historyTile',
        'connectPage.settings.backupBoard.namesTile',
      ]);
      root.unmount();
    });

    it('draws only the tile whose count is above zero', async () => {
      const root = await render('backup', [], (method) =>
        answer(method, {
          ...NEVER_BACKUP,
          lastBackupAt: 1_765_000_000_000,
          destinations: [
            { id: 'device', lastAt: 1_765_000_000_000, ridesBackedUp: 0, behind: false },
          ],
          notRestored: 5,
        })
      );
      expect(has(root, 'settings-backup-left-out-banner')).toBe(true);
      const tiles = root.root.findByProps({ id: 'settings-backup-left-out' });
      expect(
        tiles.findAll((n) => n.props['data-kit'] === 'stat-value').map((value) => textOf(value))
      ).toEqual(['5']);
      root.unmount();
    });

    it('draws no banner and no tile when the last restore left nothing out', async () => {
      const root = await render('backup', [], (method) =>
        answer(method, {
          ...NEVER_BACKUP,
          lastBackupAt: 1_765_000_000_000,
          destinations: [
            { id: 'device', lastAt: 1_765_000_000_000, ridesBackedUp: 0, behind: false },
          ],
        })
      );
      expect(has(root, 'settings-backup-left-out-banner')).toBe(false);
      expect(has(root, 'settings-backup-left-out')).toBe(false);
      root.unmount();
    });

    it('says a backup is running while one is', async () => {
      const root = await render('backup', [], (method) =>
        answer(method, { ...NEVER_BACKUP, recordBackupRun: 7 })
      );
      expect(has(root, 'settings-backup-running')).toBe(true);
      root.unmount();
    });
  });

  describe('the backup captures the screenshot run takes', () => {
    it.each([
      ['library-backup', 'never', NEVER_BACKUP, null],
      ['library-backup-current', 'current', BACKUP_CAPTURES.current, null],
      ['library-backup-behind', 'behind', BACKUP_CAPTURES.behind, null],
      ['library-backup-running', 'current', BACKUP_CAPTURES.running, 'settings-backup-running'],
      ['library-backup-left-out', 'current', BACKUP_CAPTURES.leftOut, 'settings-backup-left-out'],
    ])('%s draws the %s state and its line', async (_name, state, backup, line) => {
      const root = await render('backup', [], (method) => answer(method, backup));
      const drawn = root.root.findByProps({ id: 'settings-backup-state' }).props['data-state'];
      expect(drawn).toBe(state);
      if (line) expect(has(root, line)).toBe(true);
      root.unmount();
    });
  });

  describe('the destination names on the backup board, translated as the page translates them', () => {
    // The chunk the page loads: the namespaces its list names, each as the reference locale has it.
    const bundle = Object.fromEntries(
      namespaces
        .filter((name) => name in enGB)
        .map((name) => [name, enGB[name as keyof typeof enGB]])
    );
    const i18n = createInstance();

    beforeAll(async () => {
      useVariant('react-i18next', 0);
      await i18n.use(initReactI18next).init({
        lng: 'en-GB',
        resources: { 'en-GB': { translation: bundle } } as never,
        interpolation: { escapeValue: false },
        initAsync: false,
      });
    });

    afterAll(() => {
      useVariant('react-i18next', 1);
    });

    it('names each destination the phone names, and no dotted key', async () => {
      const root = await render('backup', [], (method) =>
        answer(method, {
          ...NEVER_BACKUP,
          lastBackupAt: 1_765_000_000_000,
          destinations: [
            { id: 'device', lastAt: 1_765_000_000_000 },
            { id: 'webdav', lastAt: 1_764_000_000_000 },
          ],
        })
      );
      const device = textOf(root.root.findByProps({ id: 'backup-destination-device' }));
      const webdav = textOf(root.root.findByProps({ id: 'backup-destination-webdav' }));
      expect(device).toContain('this device');
      expect(webdav).toContain('WebDAV / Nextcloud');
      expect(`${device} ${webdav}`).not.toMatch(/\bbackup\./);
      root.unmount();
    });

    it('words every sync failure reason, and no dotted key', () => {
      const reasons = [
        'unauthorized',
        'rateLimited',
        'server',
        'network',
        'storage',
        'notConfigured',
        'internal',
        'engineClosed',
        'storageFull',
      ] as const;
      for (const reason of reasons) {
        const key = reasonKey(reason);
        expect(i18n.t(key as never)).not.toBe(key);
      }
    });

    it('labels every correlation variable the page names, and no dotted key', () => {
      for (const key of Object.values(VARIABLE_LABELS)) {
        expect(i18n.t(key as never)).not.toBe(key);
      }
    });
  });

  describe('the export pane, translated as the page translates it', () => {
    const bundle = Object.fromEntries(
      namespaces
        .filter((name) => name in enGB)
        .map((name) => [name, enGB[name as keyof typeof enGB]])
    );
    const i18n = createInstance();

    beforeAll(async () => {
      useVariant('react-i18next', 0);
      await i18n.use(initReactI18next).init({
        lng: 'en-GB',
        resources: { 'en-GB': { translation: bundle } } as never,
        interpolation: { escapeValue: false },
        initAsync: false,
      });
    });

    afterAll(() => {
      useVariant('react-i18next', 1);
    });

    it('names the activities a building export has written, and no placeholder', async () => {
      const root = await render('export', [], undefined, undefined, {
        ...snapshot,
        libraryExport: {
          phase: 'building',
          rides: 10,
          ridesDone: 3,
          written: 0,
          bytes: 0,
          unreadableOriginals: [],
          error: null,
        },
      });
      const line = textOf(root.root.findByProps({ id: 'export-status' }));
      expect(line).toBe('The phone is writing the archive: 3 of 10 activities');
      expect(line).not.toMatch(/\{\{/);
      root.unmount();
    });
  });
});
