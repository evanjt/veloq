import {
  EngineClient,
  type EngineClient as EngineClientEngineClientTyping,
} from '../../../modules/veloqrs/src/EngineClient';
import * as settingsDelegates from '../../../modules/veloqrs/src/delegates/settings';
import { bindDelegates } from '../../../modules/veloqrs/src/delegates/bind';
import * as heatmapDelegates from '../../../modules/veloqrs/src/delegates/heatmap';
import { engineErrorTag } from '@/shared/native/engineError';
import * as cutoverDelegates from '../../../modules/veloqrs/src/delegates/cutover';
import * as launchDelegates from '../../../modules/veloqrs/src/delegates/launch';
import * as routesStatusDelegates from '../../../modules/veloqrs/src/delegates/routesStatus';
import * as detectionDelegates from '../../../modules/veloqrs/src/delegates/detection';
import * as sectionDelegates from '../../../modules/veloqrs/src/delegates/sections';
import * as previewDelegates from '../../../modules/veloqrs/src/delegates/preview';
import * as activityDelegates from '../../../modules/veloqrs/src/delegates/activities';
import * as fitnessDelegates from '../../../modules/veloqrs/src/delegates/fitness';
import * as syncDelegates from '../../../modules/veloqrs/src/delegates/sync';
import { initialiseRouteSettings } from '@/features/routes/stores/RouteSettingsStore';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import {
  EngineLogLevel,
  type FfiArchiveImport,
  type FfiRecordRestoreResult,
  type FfiUnplacedRecord,
  type VeloqEngineLike,
} from '../../../modules/veloqrs/src/generated/veloqrs';

jest.mock('../../../modules/veloqrs/src/generated/veloqrs', () =>
  require('../__shared__/moduleVariants').variants(
    '../../../modules/veloqrs/src/generated/veloqrs',
    [
      () => jest.requireActual('../../../modules/veloqrs/src/generated/veloqrs'),
      () => ({
        __esModule: true,
        default: { initialize: jest.fn() },
        FfiInitOutcome: { Opened: 1, NotAttempted: 5, Failed: 6 },
        ...require('../__shared__/bindingMock').loadedEnums(),
        VeloqEngine: {
          create: (path: string) => mockCreate(path),
        },
      }),
      () => ({
        __esModule: true,
        default: mockGenerated,
        FfiInitOutcome: { Opened: 1, NotAttempted: 5, Failed: 6 },
        ...require('../__shared__/bindingMock').loadedEnums(),
        VeloqEngine: mockGenerated.VeloqEngine,
      }),
      () =>
        require('../__shared__/bindingMock').bindingMock({
          VeloqEngine: { create: () => mockNativeEngineEnginePreferSection },
        }),
      () => {
        const fail = () => {
          throw Object.assign(new Error('Database'), { tag: 'Database', inner: { msg: 'locked' } });
        };
        return {
          __esModule: true,
          default: { initialize: () => {} },
          FfiInitOutcome: { Opened: 1, NotAttempted: 5, Failed: 6 },
          ...require('../__shared__/bindingMock').loadedEnums(),
          FfiStartOutcome: { NotReady: 0, Failed: 1 },
          VeloqEngine: { create: () => mockNativeEngineEngineReadFailures },
          SectionPreview: class {
            centres = fail;
            progress = fail;
            take = fail;
          },
          takeQuarantineReport: fail,
          getCutoverDiff: fail,
          getRoutesStatusData: fail,
        };
      },
      () => ({
        __esModule: true,
        FfiInitOutcome: { Opened: 1, NotAttempted: 5, Failed: 6 },
        ...require('../__shared__/bindingMock').loadedEnums(),
        VeloqEngine: {
          create: () => mockNativeEngineObserverRegistration,
        },
        default: {
          initialize: () => {
            if (mockFlags.initialiseThrows) throw new Error('checksum mismatch');
          },
        },
      }),
      () => ({
        ...jest.requireActual('../../../modules/veloqrs/src/generated/veloqrs'),
        __esModule: true,
        VeloqEngine: {
          create: (path: string) => {
            mockCreateOpenWithPath(path);
            return mockNativeEngineOpenWithPath;
          },
        },
        default: { initialize: () => {} },
        startEngineOpen: (path: string) => mockStart(path),
        getEngineOpenProgress: () => mockProgress(),
      }),
      () =>
        require('../__shared__/bindingMock').bindingMock({
          VeloqEngine: { create: () => mockNativeEnginePendingWriteReplay },
        }),
      () => ({
        ...jest.requireActual('../../../modules/veloqrs/src/generated/veloqrs'),
        __esModule: true,
        VeloqEngine: { create: () => mockNativeEngineQuarantineReport },
        default: { initialize: () => {} },
        takeQuarantineReport: () => mockTake(),
      }),
      () => ({
        __esModule: true,
        FfiInitOutcome: { Opened: 1, NotAttempted: 5, Failed: 6 },
        ...require('../__shared__/bindingMock').loadedEnums(),
        VeloqEngine: {
          create: () => mockNativeEngineEngineEventDiagnostics,
        },
        default: {
          initialize: () => {
            if (mockFlagsEngineEventDiagnostics.initialiseThrows)
              throw new Error('checksum mismatch: get_stats');
          },
        },
      }),
      () => ({
        ...jest.requireActual('../../../modules/veloqrs/src/generated/veloqrs'),
        setEngineLogLevel: (...args: unknown[]) => mockSetEngineLogLevel(...args),
      }),
      () =>
        require('../__shared__/bindingMock').bindingMock({
          VeloqEngine: { create: () => mockNativeEngineEngineWriteFailures },
        }),
    ],
    1
  )
);

jest.mock('@/shared/native/engine', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/native/engine',
    [
      () => jest.requireActual('@/shared/native/engine'),
      () => ({
        isEngineReady: () => true,
        getEngine: () =>
          require('../../../modules/veloqrs/src/EngineClient').EngineClient.getInstance(),
      }),
    ],
    1
  )
);

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('../__shared__/veloqrsStub').withOverrides(),
      () =>
        require('../__shared__/veloqrsStub').withOverrides({
          settings: require('../../../modules/veloqrs/src/delegates/bind').bindDelegates(
            require('../../../modules/veloqrs/src/EngineClient').EngineClient.getInstance(),
            require('../../../modules/veloqrs/src/delegates/settings')
          ),
        }),
    ],
    1
  )
);

jest.mock('@/shared/storage', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/storage',
    [
      () => jest.requireActual('@/shared/storage'),
      () => ({
        getSetting: jest.fn(async () => JSON.stringify({ enabled: false })),
      }),
    ],
    1
  )
);

const client = EngineClient.getInstance();

const deliver = (event: string, payload?: unknown) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (client as any).deliver(event, payload);

const mockSettings = { getSetting: jest.fn(), setSetting: jest.fn() };

const mockHeatmap = { setTilesPath: jest.fn(), clearTilesPath: jest.fn() };

const mockNativeEngine = {
  isInitialized: () => true,
  initOutcome: () => 1,
  setObserver: jest.fn(),
  runClearAll: jest.fn(() => Promise.resolve()),
  destroy: jest.fn(),
  settings: () => mockSettings,
  heatmap: () => mockHeatmap,
};

const mockCreate = jest.fn((_dbPath: string) => mockNativeEngine);

const DB = '/data/routes.db';

function closedClient() {
  const client = EngineClient.getInstance();
  /* eslint-disable @typescript-eslint/no-explicit-any */
  (client as any).initialised = false;
  (client as any).dbPath = null;
  (client as any).engine = null;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  return client;
}

const mockGenerated = {
  initialize: jest.fn(),
  startEngineOpen: jest.fn(),
  VeloqEngine: {
    create: jest.fn(),
  },
};

const {
  EngineClient: EngineClientEngineClientObserverVtable,
} = require('../../../modules/veloqrs/src/EngineClient');

function freshClient() {
  EngineClientEngineClientObserverVtable.instance = null;
  return EngineClientEngineClientObserverVtable.getInstance();
}

function engineStub(calls: string[]) {
  return {
    isInitialized: () => true,
    initOutcome: () => 1,
    setObserver: () => calls.push('setObserver'),
  };
}

type Observer = Record<string, (...args: unknown[]) => void>;

type Client = ReturnType<typeof EngineClient.getInstance>;

function clientWithFakeEngine(): { client: Client; observer: Observer } {
  const client = EngineClient.getInstance();
  let registered: Observer | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (client as any).engine = {
    setObserver: (o: Observer) => {
      registered = o;
    },
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (client as any).engine.setObserver((client as any).observer());
  return { client, observer: registered! };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

function openClient() {
  const client = EngineClient.getInstance();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (client as any).initialised = false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (client as any).dbPath = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (client as any).engine = null;
  // A notification queued under fake timers never flushes and would hold the scheduler shut.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (client as any).notifyScheduled = false;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (client as any).pendingNotifications.clear();
  expect(client.initWithPath(DB)).toBe(true);
  return client;
}

const mockSections = { preferSection: jest.fn() };

const mockNativeEngineEnginePreferSection = {
  isInitialized: () => true,
  initOutcome: () => 1,
  setObserver: jest.fn(),
  sections: () => mockSections,
};

function openClientEnginePreferSection() {
  const client = EngineClient.getInstance();
  /* eslint-disable @typescript-eslint/no-explicit-any */
  (client as any).initialised = false;
  (client as any).dbPath = null;
  (client as any).engine = null;
  (client as any).pendingWrites = [];
  /* eslint-enable @typescript-eslint/no-explicit-any */
  expect(client.initWithPath('/data/routes.db')).toBe(true);
  return client;
}

function lockFailed(): Error {
  return Object.assign(new Error('Database'), {
    tag: 'Database',
    inner: { msg: 'another thread holds the lock' },
  });
}

const failing = () => {
  throw lockFailed();
};

const failingHandle = new Proxy({}, { get: () => failing });

const mockNativeEngineEngineReadFailures = new Proxy(
  {
    isInitialized: () => true,
    initOutcome: () => 1,
    setObserver: () => undefined,
    settings: () => failingHandle,
    sections: () => failingHandle,
    detection: () => failingHandle,
    heatmap: () => failingHandle,
  } as Record<string, unknown>,
  { get: (target, key: string) => (key in target ? target[key] : failing) }
);

function resetClient(): EngineClient {
  const client = EngineClient.getInstance();
  /* eslint-disable @typescript-eslint/no-explicit-any */
  (client as any).initialised = false;
  (client as any).dbPath = null;
  (client as any).engine = null;
  (client as any).pendingWrites = [];
  /* eslint-enable @typescript-eslint/no-explicit-any */
  return client;
}

function openClientEngineReadFailures(): EngineClient {
  const client = resetClient();
  expect(client.initWithPath('/data/routes.db')).toBe(true);
  return client;
}

const READS: [string, (client: EngineClient) => unknown][] = [
  ['takeQuarantineReport', (c) => c.takeQuarantineReport()],
  ['getStats', (c) => c.getStats()],
  ['dashboardData', (c) => c.dashboardData()],
  ['getActivitiesNeedingTimeStreams', (c) => c.getActivitiesNeedingTimeStreams()],
  ['getCutoverDiff', (c) => bindDelegates(c, cutoverDelegates).getCutoverDiff()],
  [
    'sectionDetectionAwaiting',
    (c) => bindDelegates(c, detectionDelegates).sectionDetectionAwaiting(),
  ],
  ['getHeatmapTileProgress', (c) => bindDelegates(c, heatmapDelegates).getHeatmapTileProgress()],
  [
    'launchData',
    (c) =>
      bindDelegates(c, launchDelegates).launchData({
        routeWord: 'Trail',
        sectionWord: 'Stretch',
        heatmapEnabled: false,
      }),
  ],
  ['getPreviewCentres', (c) => bindDelegates(c, previewDelegates).getPreviewCentres(5)],
  ['getPreviewProgress', (c) => bindDelegates(c, previewDelegates).getPreviewProgress()],
  ['takePreviewResult', (c) => bindDelegates(c, previewDelegates).takePreviewResult()],
  ['getRoutesStatusData', (c) => bindDelegates(c, routesStatusDelegates).getRoutesStatusData()],
  [
    'getSectionGeometryVersionPolyline',
    (c) => bindDelegates(c, sectionDelegates).getSectionGeometryVersionPolyline('sec-1', 2),
  ],
  ['acceptAllSections', (c) => bindDelegates(c, sectionDelegates).acceptAllSections()],
  [
    'getSectionExtensionTrack',
    (c) => bindDelegates(c, sectionDelegates).getSectionExtensionTrack('sec-1'),
  ],
  ['getAthleteProfile', (c) => bindDelegates(c, settingsDelegates).getAthleteProfile()],
  ['hrZoneFor', (c) => bindDelegates(c, settingsDelegates).hrZoneFor('Ride', 140)],
  [
    'exportPrivacyPreview',
    (c) => bindDelegates(c, settingsDelegates).exportPrivacyPreview(46.5, 6.6, 200),
  ],
  ['engineInstall', (c) => bindDelegates(c, settingsDelegates).engineInstall()],
];

const mockFlags = { initialiseThrows: false, setObserverThrows: false };

const mockNativeEngineObserverRegistration = {
  isInitialized: () => true,
  initOutcome: () => 1,
  setObserver: jest.fn(() => {
    if (mockFlags.setObserverThrows) throw new Error('observer refused');
  }),
  destroy: jest.fn(),
};

function closedClientObserverRegistration() {
  const client = EngineClient.getInstance();
  /* eslint-disable @typescript-eslint/no-explicit-any */
  (client as any).initialised = false;
  (client as any).dbPath = null;
  (client as any).engine = null;
  (client as any).bindingInitialised = false;
  (client as any).observerRegistered = false;
  (client as any).pendingWrites = [];
  /* eslint-enable @typescript-eslint/no-explicit-any */
  return client;
}

const OPENED = 1;

const BUSY = 2;

const RUNNING = 2;

const FINISHED = 3;

const mockCreateOpenWithPath = jest.fn();

const mockStart = jest.fn();

const mockProgress = jest.fn();

const mockNativeEngineOpenWithPath = {
  isInitialized: () => true,
  initOutcome: () => 1,
  setObserver: jest.fn(),
  destroy: jest.fn(),
};

function closedClientOpenWithPath() {
  const client = EngineClient.getInstance();
  /* eslint-disable @typescript-eslint/no-explicit-any */
  (client as any).initialised = false;
  (client as any).dbPath = null;
  (client as any).engine = null;
  (client as any).bindingInitialised = false;
  (client as any).pendingWrites = [];
  (client as any).lastInitOutcome = 5;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  return client;
}

const mockSync = {
  setCredentials: jest.fn(),
  clearCredentials: jest.fn(),
  cancel: jest.fn(),
};

const mockSettingsPendingWriteReplay = {
  setAthleteProfile: jest.fn(),
  setSportSettings: jest.fn(),
  setSetting: jest.fn(),
  setSettings: jest.fn(() => 2),
};

const mockFitness = { upsertWellness: jest.fn() };

const mockActivities = {
  setCurveBody: jest.fn(),
  setTimeStreams: jest.fn(),
  upsertActivityBodies: jest.fn(),
};

let initSucceeds = true;

const mockNativeEnginePendingWriteReplay = {
  isInitialized: () => initSucceeds,
  initOutcome: () => 1,
  setObserver: jest.fn(),
  destroy: jest.fn(),
  clear: jest.fn(),
  runClearAll: jest.fn(() => Promise.resolve()),
  sync: () => mockSync,
  settings: () => mockSettingsPendingWriteReplay,
  fitness: () => mockFitness,
  activities: () => mockActivities,
};

function closedClientPendingWriteReplay() {
  const client = EngineClient.getInstance();
  /* eslint-disable @typescript-eslint/no-explicit-any */
  (client as any).initialised = false;
  (client as any).dbPath = null;
  (client as any).engine = null;
  (client as any).pendingWrites = [];
  (client as any).droppedWrites = 0;
  /* eslint-enable @typescript-eslint/no-explicit-any */
  return client;
}

const mockTake = jest.fn();

const mockNativeEngineQuarantineReport = {
  isInitialized: () => true,
  initOutcome: () => 1,
  setObserver: jest.fn(),
  destroy: jest.fn(),
};

const REPORT = { history: 4, geometry: 3, pins: 2, sections: 1, intents: 5 };

function closedClientQuarantineReport() {
  const client = EngineClient.getInstance();
  /* eslint-disable @typescript-eslint/no-explicit-any */
  (client as any).initialised = false;
  (client as any).dbPath = null;
  (client as any).engine = null;
  (client as any).bindingInitialised = false;
  (client as any).pendingWrites = [];
  /* eslint-enable @typescript-eslint/no-explicit-any */
  return client;
}

type IsAny<T> = 0 extends 1 & T ? true : false;

type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

const engineIsNotAny: IsAny<EngineClientEngineClientTyping['engine']> extends false ? true : never =
  true;

const engineIsTheGeneratedHandle: Equals<
  EngineClientEngineClientTyping['engine'],
  VeloqEngineLike
> = true;

const importArchiveReturnsTheGeneratedResult: Equals<
  ReturnType<EngineClientEngineClientTyping['importArchive']>,
  Promise<FfiArchiveImport>
> = true;

const restoreJsonReturnsTheGeneratedResult: Equals<
  ReturnType<EngineClientEngineClientTyping['restoreRecordJson']>,
  Promise<FfiRecordRestoreResult>
> = true;

const unplacedRecordsAreTheGeneratedRecords: Equals<
  ReturnType<EngineClientEngineClientTyping['getUnplacedBackupRecords']>,
  Promise<FfiUnplacedRecord[]>
> = true;

function callsAMissingMethod(client: EngineClientEngineClientTyping) {
  // @ts-expect-error the generated handle exports no such method
  client.engine.runNoSuchExport();
}

const mockFlagsEngineEventDiagnostics = { initialiseThrows: false };

let registered: Observer | null = null;

const mockNativeEngineEngineEventDiagnostics = {
  isInitialized: () => true,
  initOutcome: () => 1,
  setObserver: jest.fn((observer: Observer) => {
    registered = observer;
  }),
  destroy: jest.fn(),
};

function closedClientEngineEventDiagnostics() {
  const client = EngineClient.getInstance();
  /* eslint-disable @typescript-eslint/no-explicit-any */
  (client as any).initialised = false;
  (client as any).dbPath = null;
  (client as any).engine = null;
  (client as any).bindingInitialised = false;
  (client as any).observerRegistered = false;
  (client as any).pendingWrites = [];
  (client as any).listeners = new Map();
  (client as any).received = new Map();
  (client as any).delivered = new Map();
  /* eslint-enable @typescript-eslint/no-explicit-any */
  return client;
}

const mockSetEngineLogLevel = jest.fn();

const mockSettingsEngineWriteFailures = {
  setAthleteProfile: jest.fn(),
  setSportSettings: jest.fn(),
};

const mockNativeEngineEngineWriteFailures = {
  isInitialized: () => true,
  initOutcome: () => 1,
  setObserver: jest.fn(),
  settings: () => mockSettingsEngineWriteFailures,
  markForRecomputation: jest.fn(),
};

function openClientEngineWriteFailures() {
  const client = EngineClient.getInstance();
  /* eslint-disable @typescript-eslint/no-explicit-any */
  (client as any).initialised = false;
  (client as any).dbPath = null;
  (client as any).engine = null;
  (client as any).pendingWrites = [];
  /* eslint-enable @typescript-eslint/no-explicit-any */
  expect(client.initWithPath('/data/routes.db')).toBe(true);
  return client;
}

afterAll(settleVariants);

describe('EngineClient', () => {
  beforeAll(() => {
    useVariant('../../../modules/veloqrs/src/generated/veloqrs', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('veloqrs', 1);
    useVariant('@/shared/storage', 1);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('EngineClient', () => {
    beforeAll(() => {
      useVariant('../../../modules/veloqrs/src/generated/veloqrs', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('veloqrs', 1);
      useVariant('@/shared/storage', 1);
    });

    describe('deliverIteratesACopy', () => {
      beforeAll(() => {
        useVariant('../../../modules/veloqrs/src/generated/veloqrs', 0);
        useVariant('@/shared/native/engine', 0);
        useVariant('veloqrs', 0);
        useVariant('@/shared/storage', 0);
      });

      afterAll(() => {
        jest.restoreAllMocks();
      });

      /**
       * Scenario: `deliver` walked the live listener Set, and `Set.forEach` visits
       * entries added during iteration. `requestSyncRefresh` unsubscribes inside its
       * own callback and re-subscribes when the outcome is retryable, which
       * `NotReady` is and which holds for the whole window between `destroy` and
       * `initWithPath`. Pull to refresh and then Clear and Sync span that window and
       * the JavaScript thread spun to an ANR.
       *
       * Expected behaviour: one delivery calls each listener once, whatever the
       * listener does to the set, and one listener that throws does not starve the
       * ones behind it.
       */

      describe('delivering an engine event', () => {
        // The unfixed loop is unbounded, so the listener stops re-subscribing after
        // a handful of calls. Without the cap this test hangs the run rather than
        // failing it, which is the defect exactly: on a device it is an ANR.
        const CAP = 8;

        function resubscribingListener(event: string) {
          const state = { calls: 0 };
          const listener = () => {
            state.calls += 1;
            off();
            if (state.calls < CAP) off = client.subscribe(event, listener);
          };
          let off = client.subscribe(event, listener);
          return { state, stop: () => off() };
        }

        it('calls a listener that re-subscribes exactly once', () => {
          const { state, stop } = resubscribingListener('syncSettled');

          deliver('syncSettled');

          expect(state.calls).toBe(1);
          stop();
        });

        it('still calls it once on the next delivery, so the re-subscribe took', () => {
          const { state, stop } = resubscribingListener('syncSettled');

          deliver('syncSettled');
          deliver('syncSettled');

          expect(state.calls).toBe(2);
          stop();
        });

        it('runs the listeners behind one that throws', () => {
          const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
          const seen: string[] = [];
          const offs = [
            client.subscribe('fitParsed', () => {
              seen.push('first');
              throw new Error('a listener fell over');
            }),
            client.subscribe('fitParsed', () => seen.push('second')),
          ];

          deliver('fitParsed');

          expect(seen).toEqual(['first', 'second']);
          offs.forEach((off) => off());
          warn.mockRestore();
        });

        it('does not call a listener that unsubscribed inside the same delivery', () => {
          const seen: string[] = [];
          const offSecond = () => offs[1]();
          const offs = [
            client.subscribe('tilesGenerated', () => {
              seen.push('first');
              offSecond();
            }),
            client.subscribe('tilesGenerated', () => seen.push('second')),
          ];

          deliver('tilesGenerated');

          expect(seen).toEqual(['first']);
          offs.forEach((off) => off());
        });

        it('delivers to nobody without throwing when the channel has no listeners', () => {
          expect(() => deliver('previewFinished')).not.toThrow();
        });
      });
    });

    describe('engineClientClearOnClosed', () => {
      beforeAll(() => {
        useVariant('../../../modules/veloqrs/src/generated/veloqrs', 1);
        useVariant('@/shared/native/engine', 0);
        useVariant('veloqrs', 0);
        useVariant('@/shared/storage', 0);
      });

      /**
       * Scenario: the login screen runs with the engine closed by design, and both
       * Try Demo and a sign-in to another account call `clearAccountData` from it.
       * On a closed handle the wipe call returned at once, its failure was
       * swallowed and the re-open was skipped for want of a path. Nothing on disk was touched and the call resolved as though it
       * had wiped, one tap after the athlete accepted "Continue and delete".
       *
       * Expected behaviour: a wipe asked for on a closed engine opens the database
       * and runs, and a wipe that could not run rejects rather than resolving. The
       * engine it opens has no heatmap path, since that is set only once the heatmap
       * turns on after sign-in, so the wipe is told where the tiles are.
       */

      /** The handle as the login screen holds it: constructed, never opened. */

      beforeEach(() => {
        jest.clearAllMocks();
        const store = new Map<string, string>();
        mockSettings.getSetting.mockImplementation((key: string) => store.get(key) ?? null);
        mockSettings.setSetting.mockImplementation((key: string, value: string) => {
          store.set(key, value);
        });
      });

      describe('a wipe asked for on a closed engine', () => {
        it('opens the database given to it and wipes the real file', async () => {
          const client = closedClient();
          expect(client.ready).toBe(false);

          await client.clear(DB);

          expect(mockCreate).toHaveBeenCalledWith(DB);
          expect(mockNativeEngine.runClearAll).toHaveBeenCalled();
        });

        it('names the heatmap tiles directory to the wipe, with the heatmap never turned on', async () => {
          const client = closedClient();
          client.heatmapTilesPath = null;

          await client.clear(DB);

          expect(mockHeatmap.setTilesPath).not.toHaveBeenCalled();
          expect(mockNativeEngine.runClearAll).toHaveBeenCalledWith('/cache/heatmap-tiles/');
        });

        it('leaves the engine open on that database afterwards, as a wipe on an open one does', async () => {
          const client = closedClient();

          await client.clear(DB);

          expect(client.ready).toBe(true);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          expect((client as any).dbPath).toBe(DB);
        });

        it('rejects rather than reporting a wipe it never ran', async () => {
          const client = closedClient();

          await expect(client.clear()).rejects.toThrow();
          expect(mockNativeEngine.runClearAll).not.toHaveBeenCalled();
        });

        it('rejects when the database it was given will not open', async () => {
          const client = closedClient();
          mockCreate.mockImplementationOnce(
            () => ({ ...mockNativeEngine, isInitialized: () => false }) as never
          );

          await expect(client.clear(DB)).rejects.toThrow();
        });

        it('still reports a wipe that started and then failed', async () => {
          const client = closedClient();
          mockNativeEngine.runClearAll.mockImplementationOnce(() =>
            Promise.reject(new Error('Clear thread died without a result'))
          );

          await expect(client.clear(DB)).rejects.toThrow();
        });
      });
    });

    describe('engineClientObserverVtable', () => {
      beforeAll(() => {
        useVariant('../../../modules/veloqrs/src/generated/veloqrs', 2);
        useVariant('@/shared/native/engine', 0);
        useVariant('veloqrs', 0);
        useVariant('@/shared/storage', 0);
      });

      /**
       * Scenario: the generated binding registers the `EngineObserver` vtable at the
       * end of its `initialise()`, and nothing ever called it. `setObserver` still
       * handed Rust a handle, so every notify from a Rust thread reached a null
       * vtable cell and panicked inside uniffi. Forty-five identical entries in the
       * device panic log, and every screen quietly back on its polling timer.
       *
       * Expected behaviour: the binding is initialised before the observer is
       * handed over, and if that initialisation fails the observer is withheld,
       * because a handle Rust cannot call through is worse than none.
       */

      describe('the engine observer vtable', () => {
        beforeEach(() => {
          mockGenerated.initialize.mockReset();
          mockGenerated.VeloqEngine.create.mockReset();
          mockGenerated.startEngineOpen.mockReset();
        });

        it('registers the binding before handing Rust the observer', () => {
          const calls: string[] = [];
          mockGenerated.initialize.mockImplementation(() => calls.push('initialise'));
          mockGenerated.VeloqEngine.create.mockReturnValue(engineStub(calls));

          expect(freshClient().initWithPath('/tmp/a.db')).toBe(true);
          expect(calls).toEqual(['initialise', 'setObserver']);
        });

        it('refuses to open when the binding will not initialise', () => {
          const calls: string[] = [];
          mockGenerated.initialize.mockImplementation(() => {
            calls.push('initialise');
            throw new Error('checksum mismatch');
          });
          mockGenerated.VeloqEngine.create.mockImplementation(() => {
            calls.push('create');
            return engineStub(calls);
          });

          const client = freshClient();
          expect(client.initWithPath('/tmp/b.db')).toBe(false);
          expect(calls).toEqual(['initialise']);
          expect(client.ready).toBe(false);
          expect(client.initOutcome()).toBe(6);
        });

        it('refuses the off-thread open when the binding will not initialise', async () => {
          mockGenerated.initialize.mockImplementation(() => {
            throw new Error('checksum mismatch');
          });

          const client = freshClient();
          await expect(client.openWithPath('/tmp/e.db')).resolves.toBe(false);
          expect(mockGenerated.startEngineOpen).not.toHaveBeenCalled();
          expect(mockGenerated.VeloqEngine.create).not.toHaveBeenCalled();
          expect(client.initOutcome()).toBe(6);
        });

        it('initialises once for a client that opens two databases', () => {
          mockGenerated.initialize.mockImplementation(() => {});
          mockGenerated.VeloqEngine.create.mockImplementation(() => engineStub([]));

          const client = freshClient();
          client.initWithPath('/tmp/c.db');
          client.initWithPath('/tmp/d.db');

          expect(mockGenerated.initialize).toHaveBeenCalledTimes(1);
        });
      });
    });

    describe('engineObserver', () => {
      beforeAll(() => {
        useVariant('../../../modules/veloqrs/src/generated/veloqrs', 0);
        useVariant('@/shared/native/engine', 0);
        useVariant('veloqrs', 0);
        useVariant('@/shared/storage', 0);
      });

      /**
       * Scenario: work that settles on a Rust thread had no way to reach the
       * TypeScript listener map, so every hook awaiting a result re-read on a timer.
       *
       * Expected behaviour: the engine registers one observer at init, each of its
       * methods lands on the matching channel, and none of them runs on the calling
       * Rust thread, which the binding blocks until the method returns.
       */

      it('routes every observer method onto its channel', async () => {
        const { client, observer } = clientWithFakeEngine();
        const seen: [string, unknown][] = [];
        const channels = [
          'syncProgress',
          'syncSettled',
          'bodyStored',
          'timeStreamsStored',
          'gpsTrackStored',
          'fitParsed',
          'detectionApplied',
          'tilesGenerated',
          'backfillPhase',
          'cutoverSettled',
          'previewFinished',
        ];
        const offs = channels.map((c) => client.subscribe(c, (payload) => seen.push([c, payload])));

        observer.syncProgress();
        observer.bodyStored('power_curve', 'a1');
        observer.timeStreamsStored(['a1', 'a2']);
        observer.gpsTrackStored('a3');
        observer.fitParsed('a4');
        observer.detectionApplied();
        observer.tilesGenerated();
        observer.backfillPhase('running');
        observer.cutoverSettled();
        observer.previewFinished();
        observer.syncSettled();
        await flush();

        expect(seen).toEqual([
          ['syncProgress', undefined],
          ['bodyStored', { kind: 'power_curve', activityId: 'a1' }],
          ['timeStreamsStored', { activityIds: ['a1', 'a2'] }],
          ['gpsTrackStored', { activityId: 'a3' }],
          ['fitParsed', { activityId: 'a4' }],
          ['detectionApplied', undefined],
          ['tilesGenerated', undefined],
          ['backfillPhase', { phase: 'running' }],
          ['cutoverSettled', undefined],
          ['previewFinished', undefined],
          ['syncSettled', undefined],
        ]);
        offs.forEach((off) => off());
      });

      vaultIt('fans the settle out on the coarse sync channel too', async () => {
        const { client, observer } = clientWithFakeEngine();
        const seen: string[] = [];
        const off = client.subscribe('sync', () => seen.push('sync'));

        observer.syncSettled();
        await flush();

        expect(seen).toEqual(['sync']);
        off();
      });

      it('returns to the calling thread before any listener runs', () => {
        const { client, observer } = clientWithFakeEngine();
        let ran = false;
        const off = client.subscribe('detectionApplied', () => {
          ran = true;
        });

        observer.detectionApplied();
        expect(ran).toBe(false);

        off();
      });

      it('delivers nothing to a listener that unsubscribed before the microtask', async () => {
        const { client, observer } = clientWithFakeEngine();
        let ran = false;
        const off = client.subscribe('tilesGenerated', () => {
          ran = true;
        });

        observer.tilesGenerated();
        off();
        await flush();

        expect(ran).toBe(false);
      });

      vaultIt('refreshes the sections channel when a detection run ends', async () => {
        const { client, observer } = clientWithFakeEngine();
        const seen: string[] = [];
        const off = client.subscribe('sections', () => seen.push('sections'));

        observer.detectionApplied();
        await flush();

        expect(seen).toEqual(['sections']);
        off();
      });

      vaultIt('announces a moved request count on its own channel', async () => {
        const { client, observer } = clientWithFakeEngine();
        const seen: string[] = [];
        const off = client.subscribe('requestBudgetChanged', () =>
          seen.push('requestBudgetChanged')
        );

        observer.requestBudgetChanged();
        await flush();

        expect(seen).toEqual(['requestBudgetChanged']);
        off();
      });

      vaultIt('refreshes the groups channel when a regroup is swapped in', async () => {
        const { client, observer } = clientWithFakeEngine();
        const seen: string[] = [];
        const off = client.subscribe('groups', () => seen.push('groups'));
        const heard: string[] = [];
        const offEvent = client.subscribe('groupsChanged', () => heard.push('groupsChanged'));

        observer.groupsChanged();
        await flush();

        expect(seen).toEqual(['groups']);
        expect(heard).toEqual(['groupsChanged']);
        off();
        offEvent();
      });

      vaultIt('refreshes activity reads when stored rows are announced', async () => {
        const { client, observer } = clientWithFakeEngine();
        const read = jest.fn();
        const off = client.subscribe('activities', read);

        observer.activitiesStored();
        await flush();

        expect(read).toHaveBeenCalledTimes(1);
        off();
      });

      it.each(['importArchive', 'restoreRecordJson'] as const)(
        'rereads mounted engine data after %s commits without a sync',
        async (method) => {
          const { client } = clientWithFakeEngine();
          let name = 'Old name';
          const read = jest.fn(() => name);
          const seen: string[] = [];
          const offs = ['activities', 'groups', 'sections', 'sync'].map((channel) =>
            client.subscribe(channel, () => seen.push(read()))
          );
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (client.engine as any)[method] = jest.fn().mockImplementation(async () => {
            name = 'Restored name';
            return { placed: 1, unplaced: 0, missingActivityIds: [] };
          });

          expect(read()).toBe('Old name');
          await client[method]('record');
          await flush();

          expect(seen).toContain('Restored name');
          expect(seen).toHaveLength(4);
          offs.forEach((off) => off());
        }
      );

      it('keeps mounted reads unchanged after a refused restore and refreshes on retry', async () => {
        const { client } = clientWithFakeEngine();
        const read = jest.fn();
        const off = client.subscribe('groups', read);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (client.engine as any).restoreRecordJson = jest
          .fn()
          .mockRejectedValueOnce(new Error('Invalid record'))
          .mockResolvedValueOnce({ placed: 1, unplaced: 0, missingActivityIds: [] });

        await expect(client.restoreRecordJson('invalid')).rejects.toThrow('Invalid record');
        await flush();
        expect(read).not.toHaveBeenCalled();

        await client.restoreRecordJson('valid');
        await flush();
        expect(read).toHaveBeenCalledTimes(1);
        off();
      });

      it('routes a browser write onto the channel of the fact it moved', async () => {
        const { client, observer } = clientWithFakeEngine();
        const seen: string[] = [];
        const offs = ['settings', 'sections', 'groups', 'activities'].map((channel) =>
          client.subscribe(channel, () => seen.push(channel))
        );

        observer.remoteWrote('settings');
        observer.remoteWrote('sections');
        observer.remoteWrote('a kind this build does not know');
        await flush();

        expect(seen.sort()).toEqual(['sections', 'settings']);
        offs.forEach((off) => off());
      });

      vaultIt(
        'announces a browser write on remoteWrote only for a fact this build knows',
        async () => {
          const { client, observer } = clientWithFakeEngine();
          const seen: string[] = [];
          const off = client.subscribe('remoteWrote', () => seen.push('remoteWrote'));

          observer.remoteWrote('sections');
          observer.remoteWrote('a kind this build does not know');
          await flush();

          expect(seen).toEqual(['remoteWrote']);
          off();
        }
      );
    });

    describe('engineClearReopen', () => {
      beforeAll(() => {
        useVariant('../../../modules/veloqrs/src/generated/veloqrs', 1);
        useVariant('@/shared/native/engine', 0);
        useVariant('veloqrs', 0);
        useVariant('@/shared/storage', 0);
      });

      /**
       * Scenario: three surfaces wipe the engine and carry on using it. The identity
       * write after "Clear & Sync" is the one that fails loudest, since the whole
       * branch exists to make it, and a no-op on a closed handle leaves the next
       * launch believing it holds the previous athlete's library.
       *
       * Expected behaviour: a clear leaves an open engine on the same database it
       * just wiped, so a write straight after it lands. The wipe is an async export,
       * so the re-open waits on its promise rather than racing it, and no wall-clock
       * ceiling of its own can cut the wait short.
       */

      // The default export carries the binding's own initialise, which installs the
      // EngineObserver vtable. The client withholds the observer without it.

      describe('EngineClient.clear', () => {
        beforeEach(() => {
          jest.clearAllMocks();
          const store = new Map<string, string>();
          mockSettings.getSetting.mockImplementation((key: string) => store.get(key) ?? null);
          mockSettings.setSetting.mockImplementation((key: string, value: string) => {
            store.set(key, value);
          });
        });

        it('leaves the engine open on the database it just wiped', async () => {
          const client = openClient();

          await client.clear();

          expect(client.ready).toBe(true);
          expect(mockNativeEngine.runClearAll).toHaveBeenCalledTimes(1);
          expect(mockCreate).toHaveBeenLastCalledWith(DB);
        });

        /** The re-open must follow the wipe, never race the thread running it. */
        it('does not re-open until the wipe promise settles', async () => {
          const client = openClient();
          let finish: () => void = () => {};
          mockNativeEngine.runClearAll.mockImplementationOnce(
            () => new Promise<void>((resolve) => (finish = resolve))
          );
          mockCreate.mockClear();

          const cleared = client.clear();
          await new Promise((resolve) => setTimeout(resolve, 0));
          await new Promise((resolve) => setTimeout(resolve, 0));
          expect(mockCreate).not.toHaveBeenCalled();
          expect(mockNativeEngine.destroy).not.toHaveBeenCalled();

          finish();
          await cleared;
          expect(mockCreate).toHaveBeenCalledTimes(1);
        });

        /**
         * Scenario: the app is suspended mid-wipe and comes back more than two
         * minutes later, with the wipe finishing just after. A wall-clock ceiling
         * reads that gap as a stuck wipe and fails Clear & Sync for a wipe that
         * succeeded.
         *
         * Expected behaviour: clear resolves, having waited for the wipe itself.
         */
        it('resolves for a wipe that finishes after the clock has moved past two minutes', async () => {
          jest.useFakeTimers();
          try {
            const client = openClient();
            let finish: () => void = () => {};
            mockNativeEngine.runClearAll.mockImplementationOnce(
              () => new Promise<void>((resolve) => (finish = resolve))
            );
            const cleared = client.clear();
            jest.advanceTimersByTime(3 * 60 * 1000);
            finish();
            await expect(cleared).resolves.toBeUndefined();
            expect(client.ready).toBe(true);
          } finally {
            jest.useRealTimers();
          }
        });

        /** A wipe that fails must still leave a usable engine, not a closed one. */
        // The re-open still happens, and the failure still reaches the caller: a
        // wipe that fails quietly is what let the login screen tell an athlete their
        // library was gone while it sat on disk.
        it('re-opens even when the wipe itself failed, and says the wipe failed', async () => {
          const client = openClient();
          // Rust refuses a second clear with its own variant, and the caller branches
          // on the tag rather than on the English message.
          const busy = Object.assign(new Error('A clear is already running'), {
            tag: 'Busy',
            inner: { msg: 'A clear is already running' },
          });
          mockNativeEngine.runClearAll.mockImplementationOnce(() => Promise.reject(busy));

          await expect(client.clear()).rejects.toMatchObject({ tag: 'Busy' });

          expect(client.ready).toBe(true);
          expect(mockCreate).toHaveBeenLastCalledWith(DB);
        });

        it('lands the demo marker write that follows a clear', async () => {
          const client = openClient();

          await client.clear();
          bindDelegates(client, settingsDelegates).setSetting('__demo_library', '1');

          expect(bindDelegates(client, settingsDelegates).getSetting('__demo_library')).toBe('1');
        });

        /**
         * Scenario: the tiles path lives only in the engine's memory, and a clear
         * destroys the engine and opens a new one. `enableHeatmapTiles` is called
         * from the layout's post-init block, which does not run again for a clear
         * mid-session, so afterwards the path was unset: `mark_heatmap_dirty`
         * returned early, generation did nothing, and the next launch reported the
         * previous library's tiles up to date and served them.
         *
         * Expected behaviour: the re-open re-applies whatever the athlete last chose,
         * so the engine that comes back is the one that went away.
         */
        it('re-applies the heatmap tiles path the athlete had enabled', async () => {
          const client = openClient();
          bindDelegates(client, heatmapDelegates).enableHeatmapTiles();
          const path = mockHeatmap.setTilesPath.mock.calls[0][0];
          mockHeatmap.setTilesPath.mockClear();

          await client.clear();

          expect(mockHeatmap.setTilesPath).toHaveBeenCalledWith(path);
        });

        /** And leaves it off for an athlete who turned it off. */
        it('does not turn the heatmap back on for an athlete who turned it off', async () => {
          const client = openClient();
          bindDelegates(client, heatmapDelegates).enableHeatmapTiles();
          bindDelegates(client, heatmapDelegates).disableHeatmapTiles();
          mockHeatmap.setTilesPath.mockClear();

          await client.clear();

          expect(mockHeatmap.setTilesPath).not.toHaveBeenCalled();
        });

        it('re-registers the observer, so the reopened engine still announces', async () => {
          const client = openClient();
          mockNativeEngine.setObserver.mockClear();

          await client.clear();

          expect(mockNativeEngine.setObserver).toHaveBeenCalledTimes(1);
        });

        it('reports a clear it could not reopen rather than claiming an engine', async () => {
          const client = openClient();
          mockCreate.mockImplementationOnce(() => {
            throw new Error('database is locked');
          });

          await client.clear();

          expect(client.ready).toBe(false);
          expect(
            bindDelegates(client, settingsDelegates).getSetting('__library_id')
          ).toBeUndefined();
        });

        // Was: resolves quietly having done nothing. That is the shape the login
        // screen hit, where the handle is closed by design and the athlete had just
        // accepted "Continue and delete".
        it('refuses rather than reporting a wipe when there is no database to open', async () => {
          const client = EngineClient.getInstance();
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (client as any).initialised = false;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (client as any).dbPath = null;
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (client as any).engine = null;
          mockCreate.mockClear();

          await expect(client.clear()).rejects.toThrow();

          expect(mockCreate).not.toHaveBeenCalled();
          expect(client.ready).toBe(false);
        });

        it('destroyEngine still leaves the engine closed, since a restore replaces the file', () => {
          const client = openClient();
          mockCreate.mockClear();

          client.destroyEngine();

          expect(mockCreate).not.toHaveBeenCalled();
          expect(client.ready).toBe(false);
        });
      });

      describe('EngineClient.runClearDerived', () => {
        const removed = { sectionsRemoved: 4, activitiesRemoved: 90, activitiesKept: 3 };

        beforeEach(() => {
          jest.clearAllMocks();
          mockSettings.getSetting.mockReturnValue(null);
        });

        afterEach(() => {
          delete (mockNativeEngine as Record<string, unknown>).runClearDerived;
        });

        it('announces activities, groups and sections once the clear resolves', async () => {
          const client = openClient();
          let finish: (counts: typeof removed) => void = () => {};
          (mockNativeEngine as Record<string, unknown>).runClearDerived = jest.fn(
            () => new Promise<typeof removed>((resolve) => (finish = resolve))
          );
          const heard: string[] = [];
          const unsubscribe = ['activities', 'groups', 'sections'].map((event) =>
            client.subscribe(event, () => heard.push(event))
          );

          const clearing = client.runClearDerived();
          expect(heard).toEqual([]);
          finish(removed);
          await expect(clearing).resolves.toEqual(removed);
          await new Promise((resolve) => setTimeout(resolve, 0));
          unsubscribe.forEach((off) => off());

          expect([...heard].sort()).toEqual(['activities', 'groups', 'sections']);
        });

        it('announces nothing when the clear fails', async () => {
          const client = openClient();
          (mockNativeEngine as Record<string, unknown>).runClearDerived = jest.fn(() =>
            Promise.reject(new Error('disk full'))
          );
          const heard = jest.fn();
          const off = client.subscribe('activities', heard);

          await expect(client.runClearDerived()).rejects.toThrow('disk full');
          await new Promise((resolve) => setTimeout(resolve, 0));
          off();

          expect(heard).not.toHaveBeenCalled();
        });
      });
    });

    describe('enginePreferSection', () => {
      beforeAll(() => {
        useVariant('../../../modules/veloqrs/src/generated/veloqrs', 3);
        useVariant('@/shared/native/engine', 0);
        useVariant('veloqrs', 0);
        useVariant('@/shared/storage', 0);
      });

      afterAll(() => {
        jest.restoreAllMocks();
      });

      /**
       * Scenario: the athlete prefers one of two sections on the same ground.
       *
       * Expected behaviour: the engine is asked once with the kept section first,
       * sections readers are told once it has ended, and a refusal resolves false
       * without telling anyone.
       */

      describe('preferSection', () => {
        let errorSpy: jest.SpyInstance;

        beforeEach(() => {
          jest.clearAllMocks();
          errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        });
        afterEach(() => errorSpy.mockRestore());

        it('notifies sections readers only once the engine has finished', async () => {
          const client = openClientEnginePreferSection();
          const notify = jest.spyOn(client, 'notifyAll');
          let finish: () => void = () => {};
          mockSections.preferSection.mockReturnValue(
            new Promise<void>((resolve) => (finish = resolve))
          );

          const pending = client.preferSection('kept-1', 'other-1');
          await Promise.resolve();
          expect(mockSections.preferSection).toHaveBeenCalledWith('kept-1', 'other-1');
          expect(notify).not.toHaveBeenCalled();

          finish();
          await expect(pending).resolves.toBe(true);
          expect(notify).toHaveBeenCalledWith('sections');
        });

        it('resolves false and notifies nobody when the engine refuses the pair', async () => {
          const client = openClientEnginePreferSection();
          const notify = jest.spyOn(client, 'notifyAll');
          mockSections.preferSection.mockRejectedValue(new Error('do not share ground'));

          await expect(client.preferSection('kept-1', 'other-1')).resolves.toBe(false);

          expect(notify).not.toHaveBeenCalled();
          expect(errorSpy).toHaveBeenCalled();
        });

        it('refuses an empty id before calling the engine', async () => {
          const client = openClientEnginePreferSection();

          await expect(client.preferSection('', 'other-1')).rejects.toThrow();

          expect(mockSections.preferSection).not.toHaveBeenCalled();
        });
      });
    });

    describe('engineReadFailures', () => {
      beforeAll(() => {
        useVariant('../../../modules/veloqrs/src/generated/veloqrs', 4);
        useVariant('@/shared/native/engine', 0);
        useVariant('veloqrs', 0);
        useVariant('@/shared/storage', 0);
      });

      afterAll(() => {
        jest.restoreAllMocks();
      });

      /**
       * Scenario: every engine read throws, as it does when another thread holds the
       * database lock.
       *
       * Expected behaviour: each client read hands the `VeloqError` to its caller
       * with its tag intact, rather than answering `[]`, `{}`, `''`, `0`, `null` or
       * `undefined`, which a caller reads as nothing there. A closed engine still
       * answers its empty value without calling anything.
       */

      /** The shape a `VeloqError` crosses the binding in. */

      // Every method on a sub-handle (`settings()`, `sections()`, ...) throws.

      describe('engine client reads', () => {
        let errorSpy: jest.SpyInstance;
        let warnSpy: jest.SpyInstance;

        beforeEach(() => {
          errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
          warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        });
        afterEach(() => {
          errorSpy.mockRestore();
          warnSpy.mockRestore();
        });

        it.each(READS)('%s hands the failure to its caller with its tag', (_name, read) => {
          const client = openClientEngineReadFailures();

          let thrown: unknown;
          try {
            read(client);
          } catch (e) {
            thrown = e;
          }

          expect(engineErrorTag(thrown)).toBe('Database');
        });

        // This one reads a process-wide value rather than the open library, so it
        // has no closed state to answer from.
        const PROCESS_WIDE = ['takeQuarantineReport'];

        it.each(READS.filter(([name]) => !PROCESS_WIDE.includes(name)))(
          '%s answers without calling the engine while it is closed',
          (_name, read) => {
            const client = resetClient();

            expect(() => read(client)).not.toThrow();
          }
        );
      });
    });

    describe('observerRegistration', () => {
      beforeAll(() => {
        useVariant('../../../modules/veloqrs/src/generated/veloqrs', 5);
        useVariant('@/shared/native/engine', 0);
        useVariant('veloqrs', 0);
        useVariant('@/shared/storage', 0);
      });

      /**
       * Scenario: the generated binding's checksum check throws, which is what a
       * Rust library out of step with its bindings does, so `setObserver` is
       * withheld and Rust announces nothing.
       *
       * Expected behaviour: the client says so. A caller with no polling fallback
       * needs to read that the event channel is dead, not infer it from a
       * `console.warn` that release strips.
       */

      describe('whether Rust can announce anything', () => {
        beforeEach(() => {
          jest.clearAllMocks();
          mockFlags.initialiseThrows = false;
          mockFlags.setObserverThrows = false;
          jest.spyOn(console, 'warn').mockImplementation(() => {});
        });

        afterEach(() => {
          jest.restoreAllMocks();
        });

        vaultIt('is not live before the engine opens', () => {
          expect(closedClientObserverRegistration().eventsAreLive()).toBe(false);
        });

        it('is live once the observer is registered', () => {
          const client = closedClientObserverRegistration();
          expect(client.initWithPath(DB)).toBe(true);
          expect(mockNativeEngineObserverRegistration.setObserver).toHaveBeenCalledTimes(1);
          expect(client.eventsAreLive()).toBe(true);
        });

        it('is not live when the checksum check throws', () => {
          mockFlags.initialiseThrows = true;
          const client = closedClientObserverRegistration();
          expect(client.initWithPath(DB)).toBe(false);
          expect(mockNativeEngineObserverRegistration.setObserver).not.toHaveBeenCalled();
          expect(client.eventsAreLive()).toBe(false);
        });

        it('is not live when the engine refuses the observer', () => {
          mockFlags.setObserverThrows = true;
          const client = closedClientObserverRegistration();
          expect(client.initWithPath(DB)).toBe(true);
          expect(client.eventsAreLive()).toBe(false);
        });
      });
    });

    describe('openWithPath', () => {
      beforeAll(() => {
        useVariant('../../../modules/veloqrs/src/generated/veloqrs', 6);
        useVariant('@/shared/native/engine', 0);
        useVariant('veloqrs', 0);
        useVariant('@/shared/storage', 0);
      });

      /**
       * Scenario: the first launch after an update opens a library whose schema is
       * older than the build's, so the open runs a migration chain.
       *
       * Expected behaviour: the client starts that open on a Rust thread and polls it
       * to a terminal state instead of calling the blocking constructor while the
       * upgrade runs. A library with nothing to upgrade keeps the one-call open. A
       * failed open leaves the engine closed with Rust's reason, and an upgrade that
       * outlasts the deadline is reported as failed without a blocking retry.
       */

      describe('openWithPath', () => {
        beforeEach(() => {
          jest.clearAllMocks();
          jest.spyOn(console, 'warn').mockImplementation(() => {});
        });

        afterEach(() => {
          jest.restoreAllMocks();
          jest.useRealTimers();
        });

        it('opens a library with nothing to upgrade with the one blocking call', async () => {
          mockStart.mockReturnValue(6);
          const client = closedClientOpenWithPath();

          await expect(client.openWithPath(DB)).resolves.toBe(true);

          expect(mockProgress).not.toHaveBeenCalled();
          expect(mockCreateOpenWithPath).toHaveBeenCalledTimes(1);
          expect(client.ready).toBe(true);
        });

        it('polls an upgrading open to its end and builds the handle only after it', async () => {
          jest.useFakeTimers();
          mockStart.mockReturnValue(1);
          mockProgress
            .mockReturnValueOnce({ phase: RUNNING })
            .mockReturnValueOnce({ phase: RUNNING })
            .mockReturnValue({ phase: FINISHED, outcome: OPENED, schemaVersion: 73 });
          const client = closedClientOpenWithPath();

          const opened = client.openWithPath(DB);
          await jest.advanceTimersByTimeAsync(0);
          expect(mockStart).toHaveBeenCalledWith(DB);
          expect(mockCreateOpenWithPath).not.toHaveBeenCalled();
          expect(client.ready).toBe(false);

          await jest.advanceTimersByTimeAsync(1_000);

          await expect(opened).resolves.toBe(true);
          expect(mockCreateOpenWithPath).toHaveBeenCalledTimes(1);
          expect(client.ready).toBe(true);
        });

        it('reports the reason and stays closed when the upgrade could not open the file', async () => {
          jest.useFakeTimers();
          mockStart.mockReturnValue(1);
          mockProgress.mockReturnValue({ phase: FINISHED, outcome: BUSY });
          const client = closedClientOpenWithPath();

          const opened = client.openWithPath(DB);
          await jest.advanceTimersByTimeAsync(1_000);

          await expect(opened).resolves.toBe(false);
          expect(client.initOutcome()).toBe(BUSY);
          expect(client.ready).toBe(false);
          expect(mockCreateOpenWithPath).not.toHaveBeenCalled();
        });

        it('gives up at the deadline without falling back to the blocking open', async () => {
          jest.useFakeTimers();
          mockStart.mockReturnValue(1);
          mockProgress.mockReturnValue({ phase: RUNNING });
          const client = closedClientOpenWithPath();

          const opened = client.openWithPath(DB);
          await jest.advanceTimersByTimeAsync(60 * 60 * 1_000);

          await expect(opened).resolves.toBe(false);
          expect(mockCreateOpenWithPath).not.toHaveBeenCalled();
          expect(client.ready).toBe(false);
        });

        it('keeps waiting when the clock jumps past the deadline in one tick, as a suspension does', async () => {
          jest.useFakeTimers();
          mockStart.mockReturnValue(1);
          mockProgress.mockReturnValue({ phase: RUNNING });
          const client = closedClientOpenWithPath();

          const opened = client.openWithPath(DB);
          await jest.advanceTimersByTimeAsync(200);
          jest.setSystemTime(Date.now() + 60 * 60 * 1_000);
          await jest.advanceTimersByTimeAsync(200);
          mockProgress.mockReturnValue({ phase: FINISHED, outcome: OPENED, schemaVersion: 73 });
          await jest.advanceTimersByTimeAsync(200);

          await expect(opened).resolves.toBe(true);
          expect(client.ready).toBe(true);
        });

        it('waits on an open already running rather than starting a second', async () => {
          jest.useFakeTimers();
          mockStart.mockReturnValue(2);
          mockProgress.mockReturnValue({ phase: FINISHED, outcome: OPENED });
          const client = closedClientOpenWithPath();

          const opened = client.openWithPath(DB);
          await jest.advanceTimersByTimeAsync(1_000);

          await expect(opened).resolves.toBe(true);
        });

        it('falls back to the blocking open when the start throws', async () => {
          mockStart.mockImplementation(() => {
            throw new Error('binding gone');
          });
          const client = closedClientOpenWithPath();

          await expect(client.openWithPath(DB)).resolves.toBe(true);
          expect(mockCreateOpenWithPath).toHaveBeenCalledTimes(1);
        });
      });
    });

    describe('pendingWriteReplay', () => {
      beforeAll(() => {
        useVariant('../../../modules/veloqrs/src/generated/veloqrs', 7);
        useVariant('@/shared/native/engine', 1);
        useVariant('veloqrs', 1);
        useVariant('@/shared/storage', 1);
      });

      afterAll(() => {
        jest.restoreAllMocks();
      });

      /**
       * Scenario: an athlete's write reaches a delegate before `initWithPath` has
       * opened the engine. Launch does this on every authenticated cold start, and
       * demo entry does it ten times over.
       *
       * Expected behaviour: a write is held in order and replayed once the engine
       * opens. A command that refers to work already in flight is not, because
       * replaying a cancel would cancel work the athlete did start.
       */

      describe('writes made before the engine opens', () => {
        beforeEach(() => {
          jest.clearAllMocks();
          initSucceeds = true;
        });

        it('replays the saved detection opt-out when the engine opens', async () => {
          const client = closedClientPendingWriteReplay();

          await initialiseRouteSettings();
          expect(mockSettingsPendingWriteReplay.setSetting).not.toHaveBeenCalled();

          expect(client.initWithPath(DB)).toBe(true);
          expect(mockSettingsPendingWriteReplay.setSetting).toHaveBeenCalledWith(
            '__detection_enabled',
            '0'
          );
        });

        it('replays a settings batch written before init, in order, once', () => {
          const client = closedClientPendingWriteReplay();
          const pairs = [
            { key: 'language', value: 'de' },
            { key: 'units', value: 'metric' },
          ];

          bindDelegates(client, settingsDelegates).setSettings(pairs);
          expect(mockSettingsPendingWriteReplay.setSettings).not.toHaveBeenCalled();

          expect(client.initWithPath(DB)).toBe(true);

          expect(mockSettingsPendingWriteReplay.setSettings).toHaveBeenCalledTimes(1);
          expect(mockSettingsPendingWriteReplay.setSettings).toHaveBeenCalledWith(pairs);
        });

        vaultIt('writes a settings batch straight away once the engine is open', () => {
          const client = closedClientPendingWriteReplay();
          client.initWithPath(DB);

          bindDelegates(client, settingsDelegates).setSettings([{ key: 'language', value: 'fr' }]);

          expect(mockSettingsPendingWriteReplay.setSettings).toHaveBeenCalledWith([
            { key: 'language', value: 'fr' },
          ]);
        });

        it('hands a refused settings batch to its writer', () => {
          const client = closedClientPendingWriteReplay();
          client.initWithPath(DB);
          mockSettingsPendingWriteReplay.setSettings.mockImplementationOnce(() => {
            throw new Error('database is locked');
          });

          expect(() =>
            bindDelegates(client, settingsDelegates).setSettings([{ key: 'language', value: 'fr' }])
          ).toThrow('database is locked');
        });

        it('hands a refused single setting to its writer', () => {
          const client = closedClientPendingWriteReplay();
          client.initWithPath(DB);
          mockSettingsPendingWriteReplay.setSetting.mockImplementationOnce(() => {
            throw new Error('database is locked');
          });

          expect(() =>
            bindDelegates(client, settingsDelegates).setSetting('language', 'fr')
          ).toThrow('database is locked');
        });

        it('replays a credential written before init, exactly once', () => {
          const client = closedClientPendingWriteReplay();

          syncDelegates.setSyncCredentials(client, 'oauth', 'secret-token', '12345');
          expect(mockSync.setCredentials).not.toHaveBeenCalled();

          expect(client.initWithPath(DB)).toBe(true);

          expect(mockSync.setCredentials).toHaveBeenCalledTimes(1);
          expect(mockSync.setCredentials).toHaveBeenCalledWith('oauth', 'secret-token', '12345');
        });

        it('replays set, clear and set in the order they were written', () => {
          const client = closedClientPendingWriteReplay();
          const order: string[] = [];
          mockSync.setCredentials.mockImplementation((_m, secret) => order.push(`set:${secret}`));
          mockSync.clearCredentials.mockImplementation(() => order.push('clear'));

          syncDelegates.setSyncCredentials(client, 'api_key', 'first', 'a1');
          syncDelegates.clearSyncCredentials(client);
          syncDelegates.setSyncCredentials(client, 'oauth', 'second', 'a2');

          client.initWithPath(DB);

          expect(order).toEqual(['set:first', 'clear', 'set:second']);
        });

        it('replays the demo seed writes in order across delegate files', () => {
          const client = closedClientPendingWriteReplay();
          const order: string[] = [];
          mockSettingsPendingWriteReplay.setAthleteProfile.mockImplementation(() =>
            order.push('athleteProfile')
          );
          mockSettingsPendingWriteReplay.setSportSettings.mockImplementation(() =>
            order.push('sportSettings')
          );
          mockSettingsPendingWriteReplay.setSetting.mockImplementation(() => order.push('setting'));
          mockActivities.setCurveBody.mockImplementation(() => order.push('curveBody'));

          bindDelegates(client, settingsDelegates).setAthleteProfile('{"id":"demo"}');
          bindDelegates(client, settingsDelegates).setSportSettings('{"Ride":{}}');
          bindDelegates(client, settingsDelegates).setSetting('units', 'metric');
          activityDelegates.setCurveBody(client, 'power', 'Ride', 90, false, '{}');

          expect(order).toEqual([]);

          client.initWithPath(DB);

          expect(order).toEqual(['athleteProfile', 'sportSettings', 'setting', 'curveBody']);
        });

        it('replays time streams written before init and skips empty batches', () => {
          const client = closedClientPendingWriteReplay();

          activityDelegates.setTimeStreams(client, [{ activityId: 'a1', times: [1, 2] }]);
          activityDelegates.setTimeStreams(client, []);
          activityDelegates.setTimeStreams(client, [{ activityId: 'a2', times: [3] }]);
          expect(mockActivities.setTimeStreams).not.toHaveBeenCalled();

          client.initWithPath(DB);

          expect(mockActivities.setTimeStreams.mock.calls).toEqual([
            [['a1'], [1, 2], [0, 2]],
            [['a2'], [3], [0, 1]],
          ]);
        });

        vaultIt('replays activity bodies written before init and skips empty batches', () => {
          const client = closedClientPendingWriteReplay();
          const first = { activityId: 'a1', date: 1, raw: '{"name":"first"}' };
          const second = { activityId: 'a2', date: 2, raw: '{"name":"second"}' };

          activityDelegates.upsertActivityBodies(client, [first]);
          activityDelegates.upsertActivityBodies(client, []);
          activityDelegates.upsertActivityBodies(client, [second]);
          expect(mockActivities.upsertActivityBodies).not.toHaveBeenCalled();

          client.initWithPath(DB);

          expect(mockActivities.upsertActivityBodies.mock.calls).toEqual([[[first]], [[second]]]);
        });

        vaultIt('replays wellness written before init and skips empty batches', () => {
          const client = closedClientPendingWriteReplay();
          const first = { date: '2026-01-01', ctl: 12 };
          const second = { date: '2026-01-02', hrv: 45 };

          fitnessDelegates.upsertWellness(client, [first]);
          fitnessDelegates.upsertWellness(client, []);
          fitnessDelegates.upsertWellness(client, [second]);
          expect(mockFitness.upsertWellness).not.toHaveBeenCalled();

          client.initWithPath(DB);

          expect(mockFitness.upsertWellness.mock.calls).toEqual([[[first]], [[second]]]);
        });

        vaultIt('writes straight through and holds nothing once the engine is open', () => {
          const client = closedClientPendingWriteReplay();
          client.initWithPath(DB);

          bindDelegates(client, settingsDelegates).setSetting('units', 'imperial');

          expect(mockSettingsPendingWriteReplay.setSetting).toHaveBeenCalledTimes(1);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          expect((client as any).pendingWrites).toHaveLength(0);
        });

        it('drops what it held when the engine is torn down before it opens', () => {
          const client = closedClientPendingWriteReplay();

          bindDelegates(client, settingsDelegates).setSetting('units', 'metric');
          client.destroyEngine();
          client.initWithPath(DB);

          expect(mockSettingsPendingWriteReplay.setSetting).not.toHaveBeenCalled();
        });

        it('does not replay a write held before clear(), once the wipe lands and the engine re-opens', async () => {
          const client = closedClientPendingWriteReplay();
          client.initWithPath(DB);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          (client as any).pendingWrites = [
            {
              name: 'setSetting',
              run: () => mockSettingsPendingWriteReplay.setSetting('stale', 'value'),
            },
          ];

          await client.clear();

          expect(mockNativeEnginePendingWriteReplay.runClearAll).toHaveBeenCalledTimes(1);
          expect(client.ready).toBe(true);
          client.initWithPath(DB);
          expect(mockSettingsPendingWriteReplay.setSetting).not.toHaveBeenCalled();
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          expect((client as any).pendingWrites).toHaveLength(0);
        });

        it('keeps the queue when init fails and replays once on the retry', () => {
          const client = closedClientPendingWriteReplay();
          initSucceeds = false;

          syncDelegates.setSyncCredentials(client, 'oauth', 'secret-token', '12345');
          expect(client.initWithPath(DB)).toBe(false);
          expect(mockSync.setCredentials).not.toHaveBeenCalled();

          initSucceeds = true;
          expect(client.initWithPath(DB)).toBe(true);

          expect(mockSync.setCredentials).toHaveBeenCalledTimes(1);
        });

        it('never replays a cancel issued before the engine opened', () => {
          const client = closedClientPendingWriteReplay();

          syncDelegates.cancelSync(client);
          client.initWithPath(DB);

          expect(mockSync.cancel).not.toHaveBeenCalled();
        });

        it('bounds the queue and keeps the newest writes', () => {
          const client = closedClientPendingWriteReplay();

          for (let i = 0; i < 300; i += 1) {
            bindDelegates(client, settingsDelegates).setSetting(`key-${i}`, String(i));
          }

          client.initWithPath(DB);

          expect(mockSettingsPendingWriteReplay.setSetting).toHaveBeenCalledTimes(256);
          expect(mockSettingsPendingWriteReplay.setSetting.mock.calls[0][0]).toBe('key-44');
          expect(mockSettingsPendingWriteReplay.setSetting.mock.calls[255][0]).toBe('key-299');
        });

        // The bound is right. Losing writes without a word is not: a cold start that
        // never opens the engine drops the athlete's oldest writes, and nothing said
        // so.
        vaultIt('says so when it drops a write, naming it', () => {
          const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
          const client = closedClientPendingWriteReplay();

          for (let i = 0; i < 258; i += 1) {
            bindDelegates(client, settingsDelegates).setSetting(`key-${i}`, String(i));
          }

          const dropped = warn.mock.calls.map(([message]) => String(message));
          expect(dropped).toHaveLength(2);
          expect(dropped[0]).toContain('setSetting');
          warn.mockRestore();
        });

        it('counts what it dropped, so a diagnostic can read it', () => {
          jest.spyOn(console, 'warn').mockImplementation(() => {});
          const client = closedClientPendingWriteReplay();

          for (let i = 0; i < 300; i += 1) {
            bindDelegates(client, settingsDelegates).setSetting(`key-${i}`, String(i));
          }

          expect(client.droppedPendingWrites).toBe(44);
        });

        vaultIt('reports the total once at replay, where the loss finally matters', () => {
          const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
          const client = closedClientPendingWriteReplay();
          for (let i = 0; i < 300; i += 1) {
            bindDelegates(client, settingsDelegates).setSetting(`key-${i}`, String(i));
          }
          warn.mockClear();

          client.initWithPath(DB);

          expect(warn.mock.calls.map(([message]) => String(message)).join('\n')).toContain('44');
          expect(client.droppedPendingWrites).toBe(0);
          warn.mockRestore();
        });

        vaultIt('says nothing when the queue never filled', () => {
          const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
          const client = closedClientPendingWriteReplay();

          bindDelegates(client, settingsDelegates).setSetting('units', 'metric');
          client.initWithPath(DB);

          const aboutDrops = warn.mock.calls
            .map(([message]) => String(message))
            .filter((message) => message.includes('drop'));
          expect(aboutDrops).toEqual([]);
          expect(client.droppedPendingWrites).toBe(0);
          warn.mockRestore();
        });

        it('replays the writes that follow one that throws', () => {
          const client = closedClientPendingWriteReplay();
          mockSettingsPendingWriteReplay.setAthleteProfile.mockImplementation(() => {
            throw new Error('engine refused the profile');
          });

          bindDelegates(client, settingsDelegates).setAthleteProfile('{"id":"demo"}');
          bindDelegates(client, settingsDelegates).setSetting('units', 'metric');

          client.initWithPath(DB);

          expect(mockSettingsPendingWriteReplay.setSetting).toHaveBeenCalledWith('units', 'metric');
        });
      });
    });

    describe('quarantineReport', () => {
      beforeAll(() => {
        useVariant('../../../modules/veloqrs/src/generated/veloqrs', 8);
        useVariant('@/shared/native/engine', 0);
        useVariant('veloqrs', 0);
        useVariant('@/shared/storage', 0);
      });

      /**
       * Scenario: a library that could not be opened is renamed aside and a fresh
       * one takes its place. Init then reports success, so nothing on the handle
       * says the library the athlete had is gone.
       *
       * Expected behaviour: the client passes Rust's report through, once, answers
       * null before the engine is open, and hands a failed take to the caller, which
       * keeps it from costing the launch. What the athlete is shown for it is a
       * separate decision and is not covered here.
       */

      describe('the quarantine report', () => {
        beforeEach(() => {
          jest.clearAllMocks();
          mockTake.mockReturnValue(undefined);
          jest.spyOn(console, 'warn').mockImplementation(() => {});
        });

        afterEach(() => {
          jest.restoreAllMocks();
        });

        it('is null before the engine is open, without calling Rust', () => {
          expect(closedClientQuarantineReport().takeQuarantineReport()).toBeNull();
          expect(mockTake).not.toHaveBeenCalled();
        });

        it('carries the counts through when there was one', () => {
          const client = closedClientQuarantineReport();
          expect(client.initWithPath(DB)).toBe(true);
          mockTake.mockReturnValue(REPORT);

          expect(client.takeQuarantineReport()).toEqual(REPORT);
        });

        it('is null on a launch that opened the file it was given', () => {
          const client = closedClientQuarantineReport();
          client.initWithPath(DB);

          expect(client.takeQuarantineReport()).toBeNull();
        });

        it('hands a failed take to the caller rather than reading it as no quarantine', () => {
          const client = closedClientQuarantineReport();
          client.initWithPath(DB);
          const failure = new Error('engine gone');
          mockTake.mockImplementation(() => {
            throw failure;
          });

          expect(() => client.takeQuarantineReport()).toThrow(failure);
        });
      });
    });
  });

  vaultDescribe('engineClientTyping', () => {
    beforeAll(() => {
      useVariant('../../../modules/veloqrs/src/generated/veloqrs', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('veloqrs', 0);
      useVariant('@/shared/storage', 0);
    });

    /**
     * Scenario: `EngineClient.engine` and the generated module were typed `any`, so
     * a call to a method the bindings no longer export compiled and failed on the
     * device.
     *
     * Expected behaviour: the engine handle is the generated `VeloqEngineLike`, so
     * `tsc` rejects a call the bindings do not export. The assertions are checked
     * by `tsc`; Jest only confirms the file loads.
     */

    it('types the engine handle against the generated bindings', () => {
      expect([
        engineIsNotAny,
        engineIsTheGeneratedHandle,
        importArchiveReturnsTheGeneratedResult,
        restoreJsonReturnsTheGeneratedResult,
        unplacedRecordsAreTheGeneratedRecords,
        callsAMissingMethod,
      ]).toBeDefined();
    });
  });
});

vaultDescribe('engineEventDiagnostics', () => {
  beforeAll(() => {
    useVariant('../../../modules/veloqrs/src/generated/veloqrs', 9);
    useVariant('@/shared/native/engine', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/storage', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the sync line sat on its first step through five refreshes and a
   * relaunch while Rust's announce thread kept waking, and nothing on any screen
   * could say where between the Rust callback and the listener the event went.
   *
   * Expected behaviour: the client counts every announcement the moment it lands
   * in JavaScript, counts every delivery that found a listener, and reports both
   * beside the listener counts and the reason registration failed, so a phone in
   * hand can read which side of the seam is silent.
   */

  describe('what the engine event seam reports', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockFlagsEngineEventDiagnostics.initialiseThrows = false;
      registered = null;
      jest.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('says nothing has arrived before the engine opens', () => {
      const report = closedClientEngineEventDiagnostics().engineEventDiagnostics();
      expect(report.live).toBe(false);
      expect(report.bindingInitError).toBeNull();
      expect(report.observerError).toBeNull();
      expect(report.received).toEqual({});
    });

    it('names the checksum failure that withheld the observer', () => {
      mockFlagsEngineEventDiagnostics.initialiseThrows = true;
      const client = closedClientEngineEventDiagnostics();
      client.initWithPath(DB);
      const report = client.engineEventDiagnostics();
      expect(report.live).toBe(false);
      expect(report.bindingInitError).toContain('checksum mismatch: get_stats');
    });

    it('counts arrivals, deliveries and listeners per channel', async () => {
      const client = closedClientEngineEventDiagnostics();
      client.initWithPath(DB);
      expect(registered).not.toBeNull();
      const off = client.subscribe('syncProgress', () => {});
      const offAgain = client.subscribe('syncProgress', () => {});

      registered!.syncProgress();
      registered!.syncProgress();
      registered!.bodyStored('power_curve', 'a1');
      await flush();

      const report = client.engineEventDiagnostics();
      expect(report.live).toBe(true);
      expect(report.received).toEqual({ syncProgress: 2, bodyStored: 1 });
      expect(report.delivered).toEqual({ syncProgress: 2 });
      expect(report.listeners).toEqual({ syncProgress: 2 });
      off();
      offAgain();
    });

    it('counts an arrival even when no listener is there to take it', async () => {
      const client = closedClientEngineEventDiagnostics();
      client.initWithPath(DB);

      registered!.tilesGenerated();
      await flush();

      const report = client.engineEventDiagnostics();
      expect(report.received).toEqual({ tilesGenerated: 1 });
      expect(report.delivered).toEqual({});
    });
  });
});

vaultDescribe('engineTimedPlace', () => {
  beforeAll(() => {
    useVariant('../../../modules/veloqrs/src/generated/veloqrs', 10);
    useVariant('@/shared/native/engine', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/storage', 0);
  });

  /**
   * Scenario: the FFI gate holds a call to the budget of the place it is made
   * from, and reads that place out of the ring entry's name.
   *
   * Expected behaviour: a tagged call is recorded as `name@place`, an untagged
   * call under its bare name, and nothing is recorded while debug is off.
   */

  describe('EngineClient.timed', () => {
    const recorded: string[] = [];

    beforeEach(() => {
      recorded.length = 0;
      mockSetEngineLogLevel.mockClear();
      EngineClient.setMetricRecorder((name) => recorded.push(name));
    });

    afterEach(() => {
      EngineClient.setDebugEnabled(false);
      EngineClient.setMetricRecorder(() => {});
    });

    it('records the place in the name and returns the result', () => {
      EngineClient.setDebugEnabled(true);
      const client = EngineClient.getInstance();
      expect(client.timed('readA', () => 7, 'mount')).toBe(7);
      expect(client.timed('readB', () => 8)).toBe(8);
      expect(recorded).toEqual(['readA@mount', 'readB']);
    });

    it('records nothing while debug is off', () => {
      const client = EngineClient.getInstance();
      expect(client.timed('readA', () => 1, 'gesture')).toBe(1);
      expect(recorded).toEqual([]);
    });

    it('raises the engine log level with debug and restores the boot level when disabled', () => {
      EngineClient.setDebugEnabled(true);
      EngineClient.setDebugEnabled(false);
      expect(mockSetEngineLogLevel.mock.calls).toEqual([
        [EngineLogLevel.Info],
        [EngineLogLevel.Boot],
      ]);
    });
  });

  describe('launch calls', () => {
    const recorded: string[] = [];

    beforeEach(() => {
      recorded.length = 0;
      EngineClient.setMetricRecorder((name) => recorded.push(name));
      EngineClient.setDebugEnabled(true);
    });

    afterEach(() => {
      EngineClient.setDebugEnabled(false);
      EngineClient.setMetricRecorder(() => {});
    });

    it('records launchData under the launch place', () => {
      const { launchData } = require('../../../modules/veloqrs/src/delegates/launch');
      const stats = { activityCount: 1 };
      const host = {
        ready: true,
        heatmapTilesPath: null,
        engine: { launchData: () => stats },
        timed: EngineClient.getInstance().timed.bind(EngineClient.getInstance()),
      };
      const input = { routeWord: 'r', sectionWord: 's', heatmapEnabled: false };
      expect(launchData(host, input)).toBe(stats);
      expect(recorded).toEqual(['launchData@launch']);
    });
  });

  describe('gesture-time calls', () => {
    const recorded: string[] = [];

    beforeEach(() => {
      recorded.length = 0;
      EngineClient.setMetricRecorder((name) => recorded.push(name));
      EngineClient.setDebugEnabled(true);
    });

    afterEach(() => {
      EngineClient.setDebugEnabled(false);
      EngineClient.setMetricRecorder(() => {});
    });

    const hostWith = (engine: object) => ({
      ready: true,
      engine,
      timed: EngineClient.getInstance().timed.bind(EngineClient.getInstance()),
    });

    it('records the first page of the routes read as a mount and every later page as a gesture', () => {
      const { getRoutesScreenData } = require('../../../modules/veloqrs/src/delegates/routes');
      const host = hostWith({ routes: () => ({ getScreenData: () => ({}) }) });
      const page = (groupOffset: number, sectionOffset: number) =>
        ({ groupOffset, sectionOffset }) as never;
      getRoutesScreenData(host, page(0, 0));
      getRoutesScreenData(host, page(20, 0));
      getRoutesScreenData(host, page(0, 20));
      expect(recorded).toEqual([
        'getRoutesScreenData@mount',
        'getRoutesScreenData@gesture',
        'getRoutesScreenData@gesture',
      ]);
    });
  });
});

vaultDescribe('engineWriteFailures', () => {
  beforeAll(() => {
    useVariant('../../../modules/veloqrs/src/generated/veloqrs', 11);
    useVariant('@/shared/native/engine', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/storage', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the engine rejects a profile write, a sport-settings write or a
   * recomputation request.
   *
   * Expected behaviour: each failure is logged with the export's name, and
   * `markForRecomputation` reports whether it applied.
   */

  describe('engine write failures', () => {
    let errorSpy: jest.SpyInstance;

    beforeEach(() => {
      jest.clearAllMocks();
      errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    });
    afterEach(() => errorSpy.mockRestore());

    it('logs a failed athlete profile write by name', () => {
      const client = openClientEngineWriteFailures();
      mockSettingsEngineWriteFailures.setAthleteProfile.mockImplementation(() => {
        throw new Error('database is locked');
      });

      bindDelegates(client, settingsDelegates).setAthleteProfile('{}');

      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('setAthleteProfile'),
        expect.any(Error)
      );
    });

    it('logs a failed sport settings write by name', () => {
      const client = openClientEngineWriteFailures();
      mockSettingsEngineWriteFailures.setSportSettings.mockImplementation(() => {
        throw new Error('database is locked');
      });

      bindDelegates(client, settingsDelegates).setSportSettings('[]');

      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('setSportSettings'),
        expect.any(Error)
      );
    });

    it('reports whether a recomputation request applied and logs a failure', () => {
      const client = openClientEngineWriteFailures();
      expect(client.markForRecomputation()).toBe(true);

      mockNativeEngineEngineWriteFailures.markForRecomputation.mockImplementation(() => {
        throw new Error('cleared');
      });
      expect(client.markForRecomputation()).toBe(false);
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining('markForRecomputation'),
        expect.any(Error)
      );
    });
  });
});
