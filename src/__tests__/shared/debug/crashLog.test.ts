import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { FfiInitOutcome } from 'veloqrs';
import { formatCrashLog, type CrashEntry } from '@/shared/debug/crashLog';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { makeDocumentsDirectory } from '@/__tests__/__shared__/documentsDirectory';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@react-native-async-storage/async-storage',
    [
      () => {
        const never = () => new Promise<never>(() => {});
        return {
          getItem: async (key: string) => (mockDead ? never() : (mockStorage.get(key) ?? null)),
          setItem: async (key: string, value: string) => {
            if (mockDead) await never();
            if (mockSetItemFails > 0) {
              mockSetItemFails -= 1;
              throw new Error('storage full');
            }
            mockStorage.set(key, value);
          },
          removeItem: async (key: string) => (mockDead ? never() : void mockStorage.delete(key)),
        };
      },
      () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
      () => ({
        __esModule: true,
        default: {
          getItem: jest.fn(async (k: string) => mockStore.get(k) ?? null),
          setItem: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
          removeItem: jest.fn(async (k: string) => void mockStore.delete(k)),
        },
      }),
    ]
  )
);

// The sidecar helpers reach `expo` only to look up native modules this suite never carries, so
// the actual entry is spread and only that lookup is replaced.
jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: () => null,
}));

jest.mock('expo-file-system', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-file-system', [
    () => ({
      File: jest.fn().mockImplementation((uri: string) => ({
        write: (content: string, options?: { append?: boolean }) => {
          if (mockWriteThrows) throw new Error('disk full');
          mockOrder.push(`write ${uri}`);
          mockFiles.set(uri, options?.append ? (mockFiles.get(uri) ?? '') + content : content);
        },
      })),
    }),
    () => jest.requireActual('expo-file-system'),
  ])
);

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-file-system/legacy', [
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: 'file:///docs/',
      readAsStringAsync: jest.fn(async (uri: string) => {
        const content = mockFiles.get(uri);
        if (content === undefined) throw new Error('ENOENT');
        return content;
      }),
      deleteAsync: jest.fn(async (uri: string) => {
        mockFiles.delete(uri);
      }),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      getInfoAsync: jest.fn(),
      readAsStringAsync: jest.fn(),
      deleteAsync: jest.fn(),
      writeAsStringAsync: jest.fn(),
    }),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      getInfoAsync: jest.fn(),
      readAsStringAsync: jest.fn(),
      deleteAsync: jest.fn(),
    }),
    () => jest.requireActual('expo-file-system/legacy'),
  ])
);

jest.mock('expo-constants', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-constants', [
    () => jest.requireActual('expo-constants'),
    () => ({
      ...jest.requireActual('expo-constants'),
      __esModule: true,
      default: {
        get expoConfig() {
          return mockExpoConfig;
        },
      },
    }),
  ])
);

jest.mock('@/shared/native/backupExclusion', () => ({
  excludeFromBackup: jest.fn(() => null),
  excludeExistingFromBackup: jest.fn(() => null),
}));

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => jest.requireActual('@/shared/native/engine'),
    () => ({
      ...jest.requireActual('@/shared/native/engine'),
      isEngineReady: () => mockEngine.ready,
    }),
  ])
);

const mockFiles = new Map<string, string>();

const mockStorage = new Map<string, string>();

const mockOrder: string[] = [];

let mockWriteThrows = false;

let mockDead = false;

let mockSetItemFails = 0;

type Handler = (error: unknown, isFatal?: boolean) => void;

type CrashLogModule = typeof import('@/shared/debug/crashLog');

const g = global as unknown as {
  __veloqCrashHandlerInstalled?: boolean;
  ErrorUtils?:
    { getGlobalHandler: () => Handler; setGlobalHandler: (h: Handler) => void } | undefined;
};

const originalErrorUtils = g.ErrorUtils;

function launch(): CrashLogModule {
  let mod: CrashLogModule | undefined;
  jest.isolateModules(() => {
    mod = require('@/shared/debug/crashLog');
  });
  return mod!;
}

function installOver(defaultHandler: Handler): Handler {
  let installed: Handler = () => {};
  g.__veloqCrashHandlerInstalled = false;
  g.ErrorUtils = {
    getGlobalHandler: () => defaultHandler,
    setGlobalHandler: (h) => {
      installed = h;
    },
  };
  launch().installGlobalCrashHandler();
  return installed;
}

const durable = () => [...mockFiles.values()].join('\n');

function die() {
  mockDead = true;
}

async function relaunch(): Promise<CrashLogModule> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  mockDead = false;
  return launch();
}

const fs = FileSystem as jest.Mocked<typeof FileSystem>;

const KEY = 'veloq-crash-log';

type Sink = typeof import('@/shared/debug/crashLog');

type Recovery = typeof import('@/features/settings/lib/backup/databaseSidecars');

function freshModules(): { sink: Sink; recovery: Recovery } {
  let loaded: { sink: Sink; recovery: Recovery } | undefined;
  jest.isolateModules(() => {
    loaded = {
      sink: require('@/shared/debug/crashLog'),
      recovery: require('@/features/settings/lib/backup/databaseSidecars'),
    };
  });
  return loaded!;
}

async function stored(): Promise<string[]> {
  const raw = await AsyncStorage.getItem(KEY);
  return (JSON.parse(raw ?? '[]') as { message: string }[]).map((e) => e.message);
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const mockStore = new Map<string, string>();

const flushCrashLogPanicRecoveryJavaScript = () => new Promise((r) => setTimeout(r, 0));

function panicFile(prefix: string, n: number): string {
  return Array.from({ length: n }, (_, i) => `${prefix}-${i} panic`).join('\n');
}

async function load() {
  jest.resetModules();
  const crash = require('@/shared/debug/crashLog') as typeof import('@/shared/debug/crashLog');
  const sidecars =
    require('@/features/settings/lib/backup/databaseSidecars') as typeof import('@/features/settings/lib/backup/databaseSidecars');
  const fs = require('expo-file-system/legacy') as jest.Mocked<
    typeof import('expo-file-system/legacy')
  >;
  fs.getInfoAsync.mockResolvedValue({ exists: true } as never);
  return { ...crash, ...sidecars, fs };
}

const mockExpoConfig: Record<string, unknown> = {};

const mockEngine = { ready: false };

const entry: CrashEntry = {
  ts: Date.UTC(2026, 0, 2, 3, 4, 5),
  source: 'js-global',
  message: 'boom',
  screen: 'feed',
  fatal: true,
};

function headerOf(log: string): string {
  return log.split('\n---\n')[0];
}

const flushCrashLogRendererDeaths = () => new Promise((r) => setTimeout(r, 0));

afterAll(settleVariants);

describe('crashLogFatalDurable', () => {
  beforeAll(() => {
    useVariant('@react-native-async-storage/async-storage', 0);
    useVariant('expo-file-system', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('expo-constants', 0);
    useVariant('@/shared/native/engine', 0);
  });

  /**
   * Scenario: a fatal JavaScript error reaches the global handler. The default
   * handler it chains to reports the fatal to native, and native ends the
   * process, so anything still queued behind a promise never runs.
   *
   * Expected behaviour: the fatal is on disk before the default handler is
   * called, and the next launch's crash log carries it once. A non-fatal error
   * keeps the asynchronous path, and a write that throws still reaches the
   * default handler.
   */

  /** One store every launch reads, as the device's storage outlives a process. */

  /** A fresh module, as a relaunch loads it, with no cache and no queue. */

  /** Install the handler over a default that records what was durable when it ran. */

  /** The process ends: storage work queued before it never completes. */

  /** The next launch, once the dead process has stalled, with storage working again. */

  beforeEach(() => {
    mockFiles.clear();
    mockStorage.clear();
    mockOrder.length = 0;
    mockWriteThrows = false;
    mockDead = false;
    mockSetItemFails = 0;
  });

  afterAll(() => {
    if (originalErrorUtils) g.ErrorUtils = originalErrorUtils;
    else delete g.ErrorUtils;
    g.__veloqCrashHandlerInstalled = false;
  });

  describe('a fatal JavaScript error', () => {
    it('is on disk before the default handler runs, and the next launch shows it', async () => {
      let seenByDefault = '';
      const handler = installOver(() => {
        mockOrder.push('default');
        seenByDefault = durable();
        die();
      });

      handler(new Error('cannot read speed of undefined'), true);

      expect(mockOrder[mockOrder.length - 1]).toBe('default');
      expect(seenByDefault).toContain('cannot read speed of undefined');

      const log = await (await relaunch()).getCrashLog();
      expect(log.map((e) => [e.source, e.message, e.fatal])).toEqual([
        ['js-global', 'cannot read speed of undefined', true],
      ]);

      // The merge is stored, so the file goes and a later launch still has it once.
      expect(mockFiles.size).toBe(0);
      expect((await launch().getCrashLog()).map((e) => e.message)).toEqual([
        'cannot read speed of undefined',
      ]);
    });

    it('appears once when the process survived long enough to store it the slow way', async () => {
      const handler = installOver(() => {});

      handler(new Error('lap counter overflow'), true);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect((await launch().getCrashLog()).map((e) => e.message)).toEqual([
        'lap counter overflow',
      ]);
      expect(mockFiles.size).toBe(0);
    });

    it('keeps the entries already logged when the next launch merges it', async () => {
      mockStorage.set(
        'veloq-crash-log',
        JSON.stringify([{ ts: 1, source: 'react-boundary', message: 'earlier render throw' }])
      );
      const handler = installOver(die);
      handler(new Error('cadence sensor gone'), true);

      expect((await (await relaunch()).getCrashLog()).map((e) => e.message)).toEqual([
        'cadence sensor gone',
        'earlier render throw',
      ]);
    });

    it('keeps the file when the merge cannot be stored, so a later launch tries again', async () => {
      const handler = installOver(die);
      handler(new Error('gear ratio NaN'), true);

      mockSetItemFails = 1;
      await expect((await relaunch()).getCrashLog()).rejects.toThrow('storage full');
      expect(mockFiles.size).toBe(1);

      expect((await launch().getCrashLog()).map((e) => e.message)).toEqual(['gear ratio NaN']);
      expect(mockFiles.size).toBe(0);
    });

    it('keeps a fatal no launch merged yet when the next process dies too', async () => {
      installOver(die)(new Error('first descent'), true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      installOver(die)(new Error('second descent'), true);

      expect((await (await relaunch()).getCrashLog()).map((e) => e.message)).toEqual([
        'second descent',
        'first descent',
      ]);
      expect(mockFiles.size).toBe(0);
    });

    it('skips a line torn by the process ending mid-write and keeps the rest', async () => {
      installOver(die)(new Error('brake fade'), true);
      const [uri] = [...mockFiles.keys()];
      mockFiles.set(uri, `${mockFiles.get(uri)}{"ts":2,"sour`);

      expect((await (await relaunch()).getCrashLog()).map((e) => e.message)).toEqual([
        'brake fade',
      ]);
    });

    it('still reaches the default handler when the write throws', () => {
      mockWriteThrows = true;
      const calls: unknown[] = [];
      const handler = installOver((error, isFatal) => calls.push([error, isFatal]));
      const error = new Error('chain slipped');

      handler(error, true);

      expect(calls).toEqual([[error, true]]);
    });

    it('is gone from disk once the crash log is cleared', async () => {
      const handler = installOver(die);
      handler(new Error('saddle height reset'), true);

      const mod = await relaunch();
      await mod.clearCrashLog();

      expect(mockFiles.size).toBe(0);
      expect(await launch().getCrashLog()).toEqual([]);
    });
  });

  describe('a non-fatal JavaScript error', () => {
    it('writes no file and is stored the asynchronous way', async () => {
      const handler = installOver(() => {});

      handler(new Error('tyre pressure warning'), false);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(mockOrder).toEqual([]);
      expect((await launch().getCrashLog()).map((e) => [e.message, e.fatal])).toEqual([
        ['tyre pressure warning', false],
      ]);
    });
  });
});

describe('crashLogPanicRecoveryDurable', () => {
  beforeAll(() => {
    useVariant('@react-native-async-storage/async-storage', 1);
    useVariant('expo-file-system', 1);
    useVariant('expo-file-system/legacy', 1);
    useVariant('expo-constants', 0);
    useVariant('@/shared/native/engine', 0);
  });

  /**
   * Scenario: the next launch imports the engine's panic log into the crash sink
   * and empties the file. The sink loads lazily from AsyncStorage, and a write can
   * fail.
   *
   * Expected behaviour: every imported line is persisted beside what was already
   * stored, concurrent appends never replace one another, and the file is emptied
   * only after the write succeeded, so a failed write leaves it for the next launch.
   */

  /** A fresh module graph, so the sink's in-memory cache starts cold. */

  beforeEach(async () => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    await AsyncStorage.clear();
    fs.getInfoAsync.mockResolvedValue({ exists: true } as never);
    fs.writeAsStringAsync.mockResolvedValue(undefined as never);
  });

  describe('panic recovery durability', () => {
    it('keeps a stored crash and both recovered lines across a fresh load', async () => {
      await AsyncStorage.setItem(
        KEY,
        JSON.stringify([{ ts: 1, source: 'js-global', message: 'js crash' }])
      );
      fs.readAsStringAsync.mockResolvedValue('panic one\npanic two');
      const { recovery } = freshModules();

      await recovery.recoverPanicLog('/group/routes.db');

      expect(await stored()).toEqual(['js crash', 'panic one', 'panic two']);
      expect(fs.writeAsStringAsync).toHaveBeenCalledTimes(1);
    });

    it('keeps a JavaScript crash recorded while recovery is in flight', async () => {
      fs.readAsStringAsync.mockResolvedValue('panic one\npanic two');
      const { sink, recovery } = freshModules();

      const recovered = recovery.recoverPanicLog('/group/routes.db');
      sink.recordCrash({ source: 'js-global', message: 'js crash' });
      await recovered;
      await flush();
      await sink.getCrashLog();

      expect((await stored()).sort()).toEqual(['js crash', 'panic one', 'panic two']);
    });

    it('keeps the file while the write is pending and when it fails, then recovers on retry', async () => {
      fs.readAsStringAsync.mockResolvedValue('panic one\npanic two');
      const { recovery } = freshModules();

      let release!: () => void;
      jest.spyOn(AsyncStorage, 'setItem').mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            release = () => reject(new Error('disk full'));
          })
      );

      const first = recovery.recoverPanicLog('/group/routes.db');
      await flush();
      expect(fs.writeAsStringAsync).not.toHaveBeenCalled();
      release();
      await first;
      expect(fs.writeAsStringAsync).not.toHaveBeenCalled();
      expect(await stored()).toEqual([]);

      await recovery.recoverPanicLog('/group/routes.db');

      expect(await stored()).toEqual(['panic one', 'panic two']);
      expect(fs.writeAsStringAsync).toHaveBeenCalledTimes(1);
    });

    it('keeps the file when the stored log cannot be read', async () => {
      fs.readAsStringAsync.mockResolvedValue('panic one');
      jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('io'));
      const { recovery } = freshModules();

      await expect(recovery.recoverPanicLog('/group/routes.db')).resolves.toBeUndefined();

      expect(fs.writeAsStringAsync).not.toHaveBeenCalled();
    });
  });
});

describe('crashLogPanicRecoveryJavaScript', () => {
  beforeAll(() => {
    useVariant('@react-native-async-storage/async-storage', 2);
    useVariant('expo-file-system', 1);
    useVariant('expo-file-system/legacy', 2);
    useVariant('expo-constants', 0);
    useVariant('@/shared/native/engine', 0);
  });

  /**
   * Scenario: the crash log holds a JavaScript global crash and a React boundary
   * crash, then a launch recovers a panic file with more lines than the log keeps.
   *
   * Expected behaviour: both JavaScript entries and the newest panic lines stay
   * shareable, also after the module cache is reset and storage is reloaded, and a
   * second batch cannot consume the JavaScript retention either.
   */

  beforeEach(() => {
    mockStore.clear();
    jest.clearAllMocks();
  });

  describe('panic recovery against the real crash log', () => {
    it('keeps JavaScript crashes through repeated bulk recoveries and a reload', async () => {
      const m = await load();
      m.recordCrash({ source: 'js-global', message: 'global crash', fatal: true });
      await flushCrashLogPanicRecoveryJavaScript();
      m.recordCrash({ source: 'react-boundary', message: 'boundary crash' });
      await m.getCrashLog();
      await flushCrashLogPanicRecoveryJavaScript();

      m.fs.readAsStringAsync.mockResolvedValue(panicFile('first', 25));
      await m.recoverPanicLog('/group/routes.db');
      await flushCrashLogPanicRecoveryJavaScript();
      m.fs.readAsStringAsync.mockResolvedValue(panicFile('second', 25));
      await m.recoverPanicLog('/group/routes.db');
      await flushCrashLogPanicRecoveryJavaScript();

      const reloaded = await load();
      const log = await reloaded.getCrashLog();
      const messages = log.map((e) => e.message);
      expect(messages).toContain('global crash');
      expect(messages).toContain('boundary crash');
      expect(log.length).toBeLessThanOrEqual(20);
      const panics = log.filter((e) => e.source === 'rust-panic');
      expect(panics.length).toBeGreaterThan(0);
      expect(panics[0]!.message).toBe('second-24 panic');
      expect(reloaded.formatCrashLog(log)).toContain('global crash');
    });

    it('still drops the oldest entries when only one source is present', async () => {
      const m = await load();
      await m.getCrashLog();
      for (let i = 0; i < 25; i++) m.recordCrash({ source: 'js-global', message: `js-${i}` });
      await flushCrashLogPanicRecoveryJavaScript();
      const log = await m.getCrashLog();
      expect(log).toHaveLength(20);
      expect(log[0]!.message).toBe('js-24');
      expect(log[19]!.message).toBe('js-5');
    });
  });
});

describe('crashLogProvenance', () => {
  beforeAll(() => {
    useVariant('@react-native-async-storage/async-storage', 1);
    useVariant('expo-file-system', 1);
    useVariant('expo-file-system/legacy', 3);
    useVariant('expo-constants', 1);
    useVariant('@/shared/native/engine', 1);
  });

  /**
   * Scenario: a shared crash log listed its entries and nothing else, so a
   * report could not be matched to the build, platform or engine state that
   * produced it.
   *
   * Expected behaviour: the log opens with the app version and build commit,
   * the native build number, the platform and its version, and whether the
   * engine is open, not open, or failed to open and why.
   */

  beforeEach(() => {
    Object.keys(mockExpoConfig).forEach((k) => delete mockExpoConfig[k]);
    Object.assign(mockExpoConfig, {
      version: '0.9.3',
      extra: { buildCommit: 'c0ffee123' },
      android: { versionCode: 41 },
      ios: { buildNumber: '57' },
    });
    mockEngine.ready = false;
    useEngineStatus.setState({ initFailed: false, initFailureReason: null });
    jest.replaceProperty(Platform, 'OS', 'android');
    jest.spyOn(Platform, 'Version', 'get').mockReturnValue(34);
  });

  afterEach(() => jest.restoreAllMocks());

  describe('the crash log header', () => {
    vaultIt('opens with the version, the build commit and the platform', () => {
      const log = formatCrashLog([entry]);
      const first = log.split('\n')[0];
      expect(first).toContain('0.9.3');
      expect(first).toContain('c0ffee123');
      expect(first).toContain('build 41');
      expect(headerOf(log)).toContain('android 34');
      expect(log).toContain('[2026-01-02T03:04:05.000Z] (js-global, fatal) screen=feed\nboom');
    });

    vaultIt('says the engine is open', () => {
      mockEngine.ready = true;
      expect(headerOf(formatCrashLog([entry]))).toMatch(/engine open/i);
    });

    vaultIt('names why the engine failed to open', () => {
      useEngineStatus.setState({
        initFailed: true,
        initFailureReason: FfiInitOutcome.ForwardSchema,
      });
      const header = headerOf(formatCrashLog([entry]));
      expect(header).toMatch(/failed/i);
      expect(header).toContain('ForwardSchema');
    });

    vaultIt('says the engine is not open when it has not opened', () => {
      expect(headerOf(formatCrashLog([entry]))).toMatch(/not open/i);
    });

    vaultIt('carries the iOS build number, and the version alone without a stamp', () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      jest.spyOn(Platform, 'Version', 'get').mockReturnValue('18.2');
      mockExpoConfig.extra = {};
      const header = headerOf(formatCrashLog([entry]));
      expect(header.split('\n')[0]).toBe('Veloq 0.9.3, build 57');
      expect(header).toContain('ios 18.2');
    });

    it('still writes the log when a header read throws', () => {
      jest.spyOn(Platform, 'Version', 'get').mockImplementation(() => {
        throw new Error('unreadable');
      });
      const log = formatCrashLog([entry]);
      expect(log.split('\n')[0]).toContain('0.9.3');
      expect(log).toContain('Platform unknown');
      expect(log).toContain('boom');
    });

    vaultIt('is empty when there is nothing to report', () => {
      expect(formatCrashLog([])).toBe('');
    });
  });
});

describe('crashLogRendererDeaths', () => {
  beforeAll(() => {
    useVariant('@react-native-async-storage/async-storage', 2);
    useVariant('expo-file-system', 1);
    useVariant('expo-file-system/legacy', 3);
    useVariant('expo-constants', 0);
    useVariant('@/shared/native/engine', 0);
  });

  /**
   * Scenario: the log holds a JavaScript crash, then a map renderer dies again
   * and again, and every map surface it carried records each death.
   *
   * Expected behaviour: the JavaScript crash stays shareable, and the renderer
   * deaths keep only their newest few.
   */

  beforeEach(() => {
    mockStore.clear();
    makeDocumentsDirectory();
  });

  describe('renderer deaths in the crash log', () => {
    it('never displace a JavaScript crash', async () => {
      const log = require('@/shared/debug/crashLog') as typeof import('@/shared/debug/crashLog');
      log.recordCrash({ source: 'js-global', message: 'global crash', fatal: true });
      await flushCrashLogRendererDeaths();
      for (let i = 0; i < 30; i++) {
        log.recordCrash({ source: 'webview-renderer', message: `death ${i}`, fatal: false });
      }
      await flushCrashLogRendererDeaths();

      const entries = await log.getCrashLog();
      const messages = entries.map((e) => e.message);
      expect(messages).toContain('global crash');
      expect(messages).toContain('death 29');
      expect(messages).not.toContain('death 0');
      const deaths = entries.filter((e) => e.source === 'webview-renderer');
      expect(deaths.length).toBeLessThan(10);
    });
  });
});
