/**
 * EngineClient - the host the delegate namespaces are bound to.
 *
 * Holds the generated UniFFI engine handle (`VeloqEngineLike`), the ready
 * flag, the writes held until the engine opens, the timing wrapper every
 * delegate calls its FFI through, and the change channels (`subscribe`,
 * `notify`). It also carries the engine lifecycle: opening, clearing and
 * destroying the engine. Callers reach the functions through the namespaces
 * the veloqrs barrel exports, not as members of this class. Every engine call
 * is checked by tsc against `./generated/veloqrs`, so a method the bindings no
 * longer export fails the typecheck.
 */

import type {
  PersistentEngineStats,
  EngineObserver,
  VeloqEngineLike,
  DownloadProgressResult,
  DerivedClearCounts,
  FfiQuarantineReport,
  FfiDashboardData,
  FfiRecordCheck,
  FfiSeal,
  FfiArchiveImport,
  FfiPackImport,
  FfiListedObject,
  FfiPackOffer,
  FfiRideHolds,
  FfiPackRun,
  FfiWellnessRun,
  FfiBackupKey,
  FfiRecordRestoreResult,
  FfiStorageShortfall,
  FfiUnplacedRecord,
  RecordScope,
  FfiLibraryExportResult,
} from './generated/veloqrs';
import {
  FfiInitOutcome,
  FfiRecordSource,
  FfiStartOutcome,
  LibraryExportForm,
} from './generated/veloqrs';
import * as generated from './generated/veloqrs';

import { createAwakeClock } from '../../../src/shared/app/awakeClock';
import { validateId } from './conversions';
import type { AnnouncedEvent, DelegateHost } from './delegates/host';
import * as heatmapDelegates from './delegates/heatmap';
import type { HeatmapDay } from './delegates/shared-types';

// Declarations live in ./delegates/shared-types.ts; re-exported here so
// existing consumers keep working.
export type { SectionEncounter } from './delegates/shared-types';

/** Pre-computed daily activity intensity from Rust heatmap cache. Re-exported from delegates. */
export type { HeatmapDay };

function setEngineDebugLogging(enabled: boolean): void {
  generated.setEngineLogLevel(
    enabled ? generated.EngineLogLevel.Info : generated.EngineLogLevel.Boot
  );
}

/**
 * The channels Rust announces on, one per `EngineObserver` method.
 *
 * `sync` is the pre-existing coarse channel and stays: `syncSettled` fans out
 * on both so a subscriber written against either keeps working.
 */
type EngineEvent =
  | 'sync'
  | 'syncProgress'
  | 'syncSettled'
  | 'activitiesStored'
  | 'bodyStored'
  | 'timeStreamsStored'
  | 'gpsTrackStored'
  | 'gpsTracksMutated'
  | 'activitiesRemoved'
  | 'fitParsed'
  | 'detectionApplied'
  | 'groupsChanged'
  | 'tilesGenerated'
  | 'backfillPhase'
  | 'streamBackfillPhase'
  | 'cutoverSettled'
  | 'previewPhase'
  | 'previewFinished'
  | 'recordingsChanged'
  | 'uploadPermissionRefused'
  | 'requestBudgetChanged'
  | 'jobsChanged'
  | 'remoteWrote'
  | 'remoteConnections';

/** What an announcement carries. Events with no subject carry nothing. */
type EnginePayload =
  | { kind: string; activityId: string }
  | { activityIds: string[] }
  | { activityIds: string[]; activityGone: boolean }
  | { activityId: string }
  | { phase: string };

type EngineListener = (payload?: EnginePayload) => void;

/** What `engineEventDiagnostics` reports about the Rust to JavaScript seam. */
interface EngineEventDiagnostics {
  live: boolean;
  bindingInitError: string | null;
  observerError: string | null;
  received: Record<string, number>;
  delivered: Record<string, number>;
  listeners: Record<string, number>;
}

/** The phone a written record names: its name and install id, each null when it has none. */
interface BackupWriter {
  deviceName: string | null;
  installId: string | null;
}

/** One write held from before the engine opened, kept with its timing label. */
interface PendingWrite {
  name: string;
  run: () => void;
}

/**
 * How many pre-init writes the client holds. Demo entry issues about twenty
 * and a cold start a handful, so this is generous. A launch that never opens
 * the engine must not grow the queue without bound.
 */
const MAX_PENDING_WRITES = 256;

/** How often the off-thread open is read while an upgrade runs. */
const OPEN_POLL_MS = 50;

/** How long an upgrading open is waited for before it is reported as failed. */
const OPEN_DEADLINE_MS = 10 * 60 * 1_000;

/** Where a call is made from, which sets its budget: a frame in a gesture, 100 ms on a tap or mount, 200 ms once at launch. */
export type CallPlace = 'gesture' | 'tap' | 'mount' | 'launch';

/** What a prefer did: altered the catalogue, found the choice already standing, or was refused. */
type PreferSectionResult = 'changed' | 'unchanged' | 'failed';

class EngineClient implements DelegateHost {
  private static instance: EngineClient;
  private listeners: Map<string, Set<EngineListener>> = new Map();
  private pendingNotifications: Set<string> = new Set();
  private notifyScheduled = false;
  private initialised = false;
  private dbPath: string | null = null;
  /** The generated binding installs its vtables once per process. */
  private bindingInitialised = false;
  /**
   * Whether Rust can announce anything. False until `setObserver` has been
   * accepted, and it stays false when the checksum check or the call itself
   * throws. A caller with no polling fallback reads it and polls.
   */
  private observerRegistered = false;
  /** What the binding's initialise threw, kept because release strips the warn. */
  private bindingInitError: string | null = null;
  /** What `setObserver` threw, for the same reason. */
  private observerError: string | null = null;
  /**
   * Announcements counted the moment Rust's callback lands here, per channel,
   * before the microtask that delivers them. A channel that Rust announces on
   * and that never appears here is an event lost inside the binding.
   */
  private received = new Map<string, number>();
  /** Deliveries that found at least one listener, per channel. */
  private delivered = new Map<string, number>();
  private pendingWrites: PendingWrite[] = [];
  private droppedWrites = 0;

  // Cached domain object handles (created once via VeloqEngine factory)
  private handle: VeloqEngineLike | null = null;

  private constructor() {}

  /**
   * Why the last `initWithPath` ended as it did.
   *
   * Kept here rather than read on demand, because a failed init leaves no
   * engine handle to ask.
   */
  private lastInitOutcome: FfiInitOutcome = FfiInitOutcome.NotAttempted;

  /** Why the engine did not open, for the banner to translate. */
  initOutcome(): FfiInitOutcome {
    return this.lastInitOutcome;
  }

  private lastStorageShortfall: FfiStorageShortfall | null = null;

  /** The bytes the last init needed, when it stopped for want of space. */
  initStorageShortfall(): FfiStorageShortfall | null {
    return this.lastStorageShortfall;
  }

  /**
   * The quarantine this launch did, if there was one, and never twice.
   *
   * A database that could not be opened is renamed aside and a fresh one takes
   * its place, and init then reports success, so nothing else on this handle
   * says the library the athlete had is gone. The counts are the rows a rebuild
   * cannot re-derive and that came across anyway. What the athlete is shown for
   * it is not decided; reading it here is not showing it, and taking it rather
   * than reading it is what stops a notice outliving its own dismissal.
   */
  takeQuarantineReport(): FfiQuarantineReport | null {
    if (!this.initialised) return null;
    return this.timed('takeQuarantineReport', () => generated.takeQuarantineReport()) ?? null;
  }

  /** The engine handle. Throws before `initWithPath` succeeds; guard on `ready` first. */
  get engine(): VeloqEngineLike {
    if (this.handle === null) throw new Error('Engine not initialised');
    return this.handle;
  }

  set engine(handle: VeloqEngineLike | null) {
    this.handle = handle;
  }

  /** Check if engine is ready. Methods called before initWithPath() return safe defaults. */
  get ready(): boolean {
    return this.handle !== null;
  }

  /** How many held writes have been dropped since the last replay. */
  get droppedPendingWrites(): number {
    return this.droppedWrites;
  }

  /**
   * Run a write now, or hold it until the engine opens.
   *
   * The oldest write goes when the queue is full: a cold start that never
   * opens the engine must not grow this without bound, and the newest write
   * to a key is the one the athlete meant. Dropping one is still the athlete's
   * data going, so it is named as it goes and counted for the replay to total.
   */
  write(name: string, run: () => void): void {
    if (this.ready) {
      this.timed(name, run);
      return;
    }
    if (this.pendingWrites.length >= MAX_PENDING_WRITES) {
      const dropped = this.pendingWrites.shift();
      this.droppedWrites += 1;
      console.warn(
        `[EngineClient] Queue full at ${MAX_PENDING_WRITES}, dropped held write ${dropped?.name}`
      );
    }
    this.pendingWrites.push({ name, run });
  }

  timed<T>(name: string, fn: () => T, place?: CallPlace): T {
    if (!EngineClient.debugEnabled) return fn();
    const start = performance.now();
    const result = fn();
    EngineClient.recordMetric(place ? `${name}@${place}` : name, performance.now() - start);
    return result;
  }

  async timedAsync<T>(name: string, fn: () => Promise<T>): Promise<T> {
    if (!EngineClient.debugEnabled) return fn();
    const start = performance.now();
    try {
      return await fn();
    } finally {
      EngineClient.recordMetric(name, performance.now() - start);
    }
  }

  private static debugEnabled = false;
  private static recordMetric: (name: string, ms: number) => void = () => {};

  static setDebugEnabled(enabled: boolean): void {
    setEngineDebugLogging(enabled);
    EngineClient.debugEnabled = enabled;
  }

  static setMetricRecorder(recorder: (name: string, ms: number) => void): void {
    EngineClient.recordMetric = recorder;
  }

  static getInstance(): EngineClient {
    if (!this.instance) {
      this.instance = new EngineClient();
    }
    return this.instance;
  }

  initWithPath(dbPath: string): boolean {
    if (this.initialised && this.dbPath === dbPath) return true;
    if (!this.ensureBindingInitialised()) return this.refuseOpen();
    const result = this.timed(
      'initWithPath',
      () => {
        // create() itself never throws. Rust reports open/migration failure
        // (including quarantine-and-recreate failover) via isInitialized().
        // Without this check a failed init looks successful and every later
        // FFI call silently returns empty data.
        try {
          const engine = generated.VeloqEngine.create(dbPath);
          // Read the reason from the handle whether or not it opened: a failed
          // init leaves `this.engine` null, so this is the only moment the
          // outcome is reachable at all.
          this.lastInitOutcome = engine.initOutcome();
          this.lastStorageShortfall =
            this.lastInitOutcome === FfiInitOutcome.StorageUnavailable
              ? (engine.initStorageShortfall() ?? null)
              : null;
          if (!engine.isInitialized()) {
            console.warn('[EngineClient] Engine reported failed init for', dbPath);
            return false;
          }
          this.engine = engine;
          return true;
        } catch (e) {
          console.warn('[EngineClient] Engine init threw:', e);
          this.lastInitOutcome = FfiInitOutcome.Failed;
          this.lastStorageShortfall = null;
          this.engine = null;
          return false;
        }
      },
      'launch'
    );
    if (result) {
      this.initialised = true;
      this.dbPath = dbPath;
      // Registered here and not in create(): before this point there is no
      // engine to announce anything, and a failed init must leave Rust with no
      // handle into a listener map nobody is reading.
      //
      // The binding's own initialise runs first. It ends by installing the
      // EngineObserver vtable, and nothing else calls it, so without this
      // `setObserver` hands Rust a handle into a vtable cell that was never
      // set and every notify panics inside uniffi rather than reaching a
      // channel. The observer is withheld if it throws: a handle Rust cannot
      // call through is worse than none, since the polling fallback still
      // works and a panic per event does not.
      this.observerRegistered = false;
      this.observerError = null;
      try {
        const observer = this.observer();
        this.timed('setObserver', () => this.engine.setObserver(observer));
        this.observerRegistered = true;
      } catch (e) {
        this.observerError = String(e);
        console.warn('[EngineClient] Engine refused the observer:', e);
      }
      // Heatmap tiles path is set lazily via enableHeatmapTiles() - called from app
      // code when the heatmap setting is enabled. This avoids importing provider stores
      // in the native module. What the athlete last chose is re-applied here,
      // because the path lives only in the engine's memory and a clear opens a
      // new one: the layout's post-init block does not run again for a clear
      // mid-session, so the path stayed unset and the previous library's tiles
      // went on being served.
      if (this.heatmapTilesPath) {
        this.applyHeatmapTilesPath(this.heatmapTilesPath);
      }
      this.replayPendingWrites();
    }
    return result;
  }

  /**
   * Open the library without holding the JavaScript thread through an upgrade.
   *
   * A library on the current schema opens in the one blocking call, as
   * `initWithPath` does. One from an older release has a migration chain to run,
   * which measured 1.6 s at 5,000 activities against the 200 ms a launch may
   * block, so it opens on a Rust thread and this polls the thread to a terminal
   * state. The handle is built only after that, when the engine is already open
   * and `create` has nothing left to do.
   *
   * A start that cannot be made falls back to the blocking open: a slow launch
   * is better than none. An upgrade that outlasts `OPEN_DEADLINE_MS` is reported
   * as failed and is not retried here, because the blocking open would wait on
   * the same file for the rest of the upgrade.
   *
   * `onOffThread` is called once, when an open has begun on a Rust thread (or one
   * was already running), so a caller can say the library is upgrading. An open
   * that needs no upgrade never calls it.
   */
  async openWithPath(dbPath: string, onOffThread?: () => void): Promise<boolean> {
    if (this.initialised && this.dbPath === dbPath) return true;
    if (!this.ensureBindingInitialised()) return this.refuseOpen();
    try {
      const started = generated.startEngineOpen(dbPath);
      if (started !== FfiStartOutcome.Started && started !== FfiStartOutcome.Busy) {
        return this.initWithPath(dbPath);
      }
    } catch (e) {
      console.warn('[EngineClient] Off-thread open could not start:', e);
      return this.initWithPath(dbPath);
    }
    onOffThread?.();
    this.lastStorageShortfall = null;
    const awake = createAwakeClock(OPEN_POLL_MS);
    const deadline = awake() + OPEN_DEADLINE_MS;
    for (;;) {
      let progress: generated.FfiOpenProgress;
      try {
        progress = generated.getEngineOpenProgress();
      } catch (e) {
        console.warn('[EngineClient] Off-thread open could not be read:', e);
        this.lastInitOutcome = FfiInitOutcome.Failed;
        return false;
      }
      if (progress.phase === generated.FfiOpenPhase.Finished) {
        if (progress.outcome !== FfiInitOutcome.Opened) {
          this.lastInitOutcome = progress.outcome ?? FfiInitOutcome.Failed;
          this.lastStorageShortfall =
            this.lastInitOutcome === FfiInitOutcome.StorageUnavailable
              ? (progress.storageShortfall ?? null)
              : null;
          return false;
        }
        return this.initWithPath(dbPath);
      }
      if (awake() >= deadline) {
        console.warn('[EngineClient] Off-thread open did not finish in time for', dbPath);
        this.lastInitOutcome = FfiInitOutcome.Failed;
        return false;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, OPEN_POLL_MS));
    }
  }

  /**
   * Install the generated binding's vtables, once per process.
   *
   * It also verifies every FFI checksum, so a Rust library out of step with
   * the bindings throws here instead of returning nonsense later.
   */
  private ensureBindingInitialised(): boolean {
    if (this.bindingInitialised) return true;
    try {
      generated.default.initialize();
      this.bindingInitialised = true;
      this.bindingInitError = null;
      return true;
    } catch (e) {
      this.bindingInitError = String(e);
      console.warn('[EngineClient] Binding init failed:', e);
      return false;
    }
  }

  /**
   * A binding that fails its checksum check is out of step with the native
   * library, so every call through it would run on unverified signatures. The
   * open is refused and reported as failed so the failed-open banner shows.
   */
  private refuseOpen(): false {
    this.lastInitOutcome = FfiInitOutcome.Failed;
    this.lastStorageShortfall = null;
    this.engine = null;
    return false;
  }

  /**
   * Send what was written before the engine opened, oldest first.
   *
   * Drained into a local and the field reset first, so a write that reaches
   * back into the client during replay queues behind rather than re-running
   * what is already going out. Each write is isolated: one that throws must
   * not take the rest of the queue with it.
   */
  private replayPendingWrites(): void {
    if (this.droppedWrites > 0) {
      console.warn(
        `[EngineClient] ${this.droppedWrites} held write(s) were dropped before the engine opened`
      );
      this.droppedWrites = 0;
    }
    if (this.pendingWrites.length === 0) return;
    const held = this.pendingWrites;
    this.pendingWrites = [];
    for (const { name, run } of held) {
      try {
        this.timed(name, run);
      } catch (e) {
        console.warn(`[EngineClient] Held write ${name} failed on replay:`, e);
      }
    }
  }

  /** Wipe everything the engine can re-derive, resolving with what went. */
  async runClearDerived(): Promise<DerivedClearCounts> {
    if (!this.ready) {
      return { sectionsRemoved: 0, activitiesRemoved: 0, activitiesKept: 0 };
    }
    const removed = await this.engine.runClearDerived();
    // The wipe removes activities, and the sections and groups built on them,
    // so every mounted read of those channels is stale once it commits.
    this.notifyAll('activities', 'groups', 'sections');
    return removed;
  }

  /**
   * Wipe the whole database and resolve when the wipe has ended.
   *
   * No ceiling lives here: the destroy and re-open that follow are this
   * class's own and must come after the wipe however long it took, including
   * a wait that spanned a suspension. A caller that needs a ceiling applies
   * one itself, as `shared/native/engineClears.ts` does for the sibling wipes.
   *
   * The tiles directory goes with it whether or not the heatmap is on: the
   * engine learns the path only when the heatmap turns on, and the login
   * screen wipes before that, over tiles the previous athlete left on disk.
   */
  private async awaitWipe(): Promise<void> {
    const tilesPath = heatmapDelegates.heatmapTilesPath();
    await this.engine.runClearAll(tilesPath);
  }

  /** Drop the Rust engine singleton without clearing data. Used before database restore. */
  destroyEngine(): void {
    try {
      // The observer handle is dropped with the engine it was registered on,
      // so a re-open registers a fresh one rather than announcing into a
      // listener map from a client state that has moved on.
      if (this.observerRegistered) this.handle?.clearObserver?.();
      this.handle?.destroy();
    } catch {
      // Best-effort destroy
    }
    this.initialised = false;
    this.dbPath = null;
    this.engine = null;
    this.observerRegistered = false;
    this.pendingWrites = [];
  }

  /**
   * Wipe the engine and re-open it on the same database.
   *
   * Callers keep using the handle straight after this: the identity write that
   * follows "Clear & Sync" is one, and it is a no-op on a closed handle. The
   * re-open is what makes the wipe a wipe rather than a shutdown. A re-open
   * that fails leaves the handle closed and reported closed, which is the same
   * state a failed launch leaves.
   */
  async clear(openIfClosed?: string): Promise<void> {
    // The login screen holds a closed handle by design, and both Try Demo and
    // a sign-in to another account wipe from it. A closed handle used to make
    // the wipe a no-op whose failure was swallowed, so the call resolved having
    // touched nothing, one tap after the athlete accepted "Continue and delete". A wipe opens the
    // database it was given rather than skipping.
    if (!this.ready) {
      const path = openIfClosed ?? this.dbPath;
      if (!path) {
        throw new Error('Engine wipe has no database to open: the engine is closed');
      }
      if (!(await this.openWithPath(path))) {
        throw new Error(`Engine wipe could not open ${path}`);
      }
    }
    const dbPath = this.dbPath;
    // The wipe runs on a Rust thread and this waits for it, so the destroy
    // and re-open below stay ordered after it rather than racing it. On the
    // JavaScript thread the same wipe cost 401 ms on a 750-activity library
    // and froze every caller's screen for it.
    //
    // A failure is raised rather than swallowed: the caller has told the
    // athlete their library is gone, and the one thing worse than a wipe that
    // fails is a wipe that fails quietly.
    let wipeError: unknown;
    try {
      await this.awaitWipe();
    } catch (e) {
      wipeError = e;
    }
    try {
      // Drop the Rust PERSISTENT_ENGINE global so the next create() re-initialises
      // from scratch. Without this, the global retains stale data (e.g., from demo mode)
      // because create() skips init when the global is already Some.
      if (this.observerRegistered) this.handle?.clearObserver?.();
      this.handle?.destroy();
    } catch {
      // Best-effort destroy
    }
    this.initialised = false;
    this.dbPath = null;
    this.engine = null;
    this.observerRegistered = false;
    this.pendingWrites = [];
    if (dbPath) await this.openWithPath(dbPath);
    this.notifyAll('activities', 'groups', 'sections', 'syncReset');
    if (wipeError) throw wipeError;
  }

  /** Whether the engine took the request; false when it is closed or the call failed. */
  markForRecomputation(): boolean {
    if (!this.ready) return false;
    try {
      this.timed('markForRecomputation', () => this.engine.markForRecomputation());
      return true;
    } catch (e) {
      console.error('[Engine] markForRecomputation failed:', e);
      return false;
    }
  }

  /**
   * Take whatever a push handler wrote from another process while the app was
   * away, and say whether there was anything to take.
   *
   * False before the engine is open, which is a launch that has not reached
   * `initWithPath` yet: it has nothing stale to take, because its first read
   * of the file is still ahead of it. When it took something, the channels
   * that read the reloaded tiers are told, so an open screen re-reads them.
   */
  takeExternalWrites = (): boolean => {
    try {
      const handle = this.handle;
      if (!handle) return false;
      const took = this.timed('takeExternalWrites', () => handle.takeExternalWrites());
      if (took) this.notifyAll('activities', 'groups', 'sections');
      return took;
    } catch (e) {
      console.warn('[EngineClient] Could not take what a push handler wrote:', e);
      return false;
    }
  };

  getStats(): PersistentEngineStats | undefined {
    if (!this.ready) return undefined;
    return this.timed('getStats', () => this.engine.getStats());
  }

  /**
   * Give back the memory the engine can rebuild, when the OS asks the process
   * for it. `hard` is the last warning before the process is killed, and also
   * empties the engine's caches and the satellite rasters.
   */
  async releaseMemory(hard: boolean): Promise<void> {
    if (!this.ready) return;
    await this.timedAsync('releaseMemory', () => this.engine.releaseMemory(hard));
  }

  /**
   * The Developer Dashboard's own read: what each recent native push run did,
   * newest first, and the shared request budget's counts, cooldown and next
   * daily reset.
   *
   * The Android worker runs in a process with no JavaScript in it, so nothing
   * it does reaches the task-run ring in `AsyncStorage`. The engine is the one
   * thing both it and this screen can see. `undefined` before the engine opens.
   */
  dashboardData(): FfiDashboardData | undefined {
    if (!this.ready) return undefined;
    return this.timed('dashboardData', () => this.engine.dashboardData());
  }

  /** Get activity IDs needing time stream fetch (NULL lap_time, no time_stream). */
  getActivitiesNeedingTimeStreams(): string[] {
    if (!this.ready) return [];
    return this.timed('getActivitiesNeedingTimeStreams', () =>
      this.engine.getActivitiesNeedingTimeStreams()
    );
  }

  /**
   * The tiles path in force, or null when the athlete has the heatmap off.
   *
   * Remembered on this side because the engine's own copy is in memory and
   * goes with a clear, a quarantine reopen or an init retry.
   */
  heatmapTilesPath: string | null = null;

  /** Re-apply a remembered path to a freshly opened engine. */
  private applyHeatmapTilesPath(path: string): void {
    try {
      this.handle?.heatmap().setTilesPath(path);
    } catch (e) {
      console.warn('[EngineClient] Failed to re-apply the heatmap tiles path:', e);
    }
  }

  // ==========================================================================
  // Backup
  // ==========================================================================

  /**
   * Copy the database on a Rust thread as the rollback a destructive clear
   * stands on, resolving when the copy has landed.
   *
   * The ceiling is the caller's: `features/settings/lib/clearSnapshot.ts` stops
   * waiting at its budget, and the copy runs on. A failed copy rejects,
   * carrying the Rust message.
   */
  async writeClearSnapshot(destPath: string): Promise<void> {
    if (!this.ready) throw new Error('Engine not initialised');
    await this.engine.writeClearSnapshot(destPath);
  }

  /**
   * A new backup key: the data key and key id with a recovery wrap, and a
   * platform wrap when `platformKey` is given. These four need no open
   * library. Making a key runs one Argon2id derivation.
   */
  makeBackupKey(platformKey?: ArrayBuffer): FfiBackupKey {
    return this.timed('makeBackupKey', () => generated.makeBackupKey(platformKey));
  }

  /**
   * A new data key and key id with a recovery wrap under `recoveryKey`, as typed
   * or as shown, for a phone that keeps the recovery key its athlete just gave.
   * Needs no open library.
   */
  makeBackupKeyFor(recoveryKey: string, platformKey?: ArrayBuffer): FfiSeal {
    return this.timed('makeBackupKeyFor', () =>
      generated.makeBackupKeyFor(recoveryKey, platformKey)
    );
  }

  /**
   * A received push or a tapped entry's payload read under the install's push
   * key: the opened event as the plain push's JSON, the plain payload as given,
   * or undefined when it is refused. Opens without a library; what this install
   * has opened before is read from the library when one is open.
   */
  openPush(keyHex: string | undefined, dataJson: string): string | undefined {
    return this.timed('openPush', () => generated.openPush(keyHex, dataJson));
  }

  /** The app registered for pushes again: plain activity pushes are taken until a sealed one opens. */
  pushRegistered(): void {
    this.timed('pushRegistered', () => generated.pushRegistered());
  }

  /** Kilograms in the athlete's weight unit, unrounded. Needs no open library. */
  weightInDisplayUnit(kg: number, isMetric: boolean): number {
    return this.timed('weightInDisplayUnit', () => generated.weightInDisplayUnit(kg, isMetric));
  }

  /** A weight entered in the athlete's unit, as the stored kilograms. */
  weightToKilograms(entered: number, isMetric: boolean): number {
    return this.timed('weightToKilograms', () => generated.weightToKilograms(entered, isMetric));
  }

  /** What each start on the first screen brings. Needs no open library. */
  compareStarts(platformStore: generated.FfiSourceKind | undefined): generated.FfiStartSet[] {
    return this.timed('compareStarts', () => generated.compareStarts(platformStore));
  }

  /**
   * Milliseconds since boot, counting time asleep and unmoved by the phone's date and time
   * being set. `NaN` when the platform gives no reading.
   */
  bootElapsedMs(): number {
    return this.timed('bootElapsedMs', () => generated.bootElapsedMs());
  }

  /**
   * The name a file opened or shared into the app is kept under for the import, from its first
   * bytes, or null when the import does not read it. Needs no open library.
   */
  importStagedName(path: string, name: string): string | null {
    return this.timed('importStagedName', () => generated.importStagedName(path, name)) ?? null;
  }

  /** The symbol beside a weight in the athlete's unit. */
  weightUnitSymbol(isMetric: boolean): string {
    return this.timed('weightUnitSymbol', () => generated.weightUnitSymbol(isMetric));
  }

  /** The same data key with a platform wrap under `platformKey`. */
  wrapBackupKey(seal: FfiSeal, platformKey: ArrayBuffer): FfiSeal {
    return this.timed('wrapBackupKey', () => generated.wrapBackupKey(seal, platformKey));
  }

  /**
   * The key a linked browser's sealed export seals under, or null while the
   * recovery key is not saved, which refuses that export.
   */
  holdLinkExportSeal(seal: FfiSeal | null): void {
    this.timed('holdLinkExportSeal', () => generated.holdLinkExportSeal(seal ?? undefined));
  }

  /** The name of the manifest a library sealed under `seal` keeps at a carrier. */
  packManifestName(seal: FfiSeal): string {
    return this.timed('packManifestName', () => generated.packManifestName(seal));
  }

  /** The start every pack object's name a library sealed under `seal` keeps at a carrier shares. */
  packNamePrefix(seal: FfiSeal): string {
    return this.timed('packNamePrefix', () => generated.packNamePrefix(seal));
  }

  /** The offer for the packs a carrier lists when it holds no manifest, each by the month in its name. */
  packOfferFromListing(listing: FfiListedObject[], seal: FfiSeal): FfiPackOffer {
    return this.timed('packOfferFromListing', () => generated.packOfferFromListing(listing, seal));
  }

  /** The name of the wellness object a library sealed under `seal` keeps at a carrier. */
  wellnessObjectName(seal: FfiSeal): string {
    return this.timed('wellnessObjectName', () => generated.wellnessObjectName(seal));
  }

  /**
   * `scope` is where the zip is going: an automatic backup gets a record without the
   * export privacy home. Rejects with `Cancelled` when `cancelRun` stopped it,
   * writing nothing.
   *
   * The record is written as a sealed container under the same name with a
   * `.sealed` extension in place of `.zip`, and the plain zip of that name is
   * removed. It names `writer` as the phone that wrote it.
   */
  async runRecordBackup(
    destPath: string,
    scope: RecordScope,
    seal: FfiSeal,
    writer: BackupWriter
  ): Promise<void> {
    if (!this.ready) throw new Error('Engine not initialised');
    this.nameWritingPhone(writer);
    await this.engine.runRecordBackup(destPath, scope, seal);
  }

  /**
   * Write the athlete's whole library as one archive at `destPath`, off the JS
   * thread: the encrypted form needs `seal` and is refused without it, the
   * decrypted form is open files. A stop through `cancelRun` rejects with
   * `Cancelled` and leaves nothing at `destPath`. Its record names `writer`
   * as the phone that wrote it.
   */
  async runLibraryExport(
    destPath: string,
    form: 'encrypted' | 'decrypted',
    seal: FfiSeal | undefined,
    writer: BackupWriter
  ): Promise<FfiLibraryExportResult> {
    if (!this.ready) throw new Error('Engine not initialised');
    const options = {
      form: form === 'encrypted' ? LibraryExportForm.Encrypted : LibraryExportForm.Decrypted,
    };
    this.nameWritingPhone(writer);
    return this.engine.runLibraryExport(destPath, options, seal);
  }

  /** Hand the engine the name and install id the records this phone writes carry. Null carries none. */
  private nameWritingPhone(writer: BackupWriter): void {
    this.timed('setBackupDevice', () =>
      generated.setBackupDevice(writer.deviceName ?? '', writer.installId ?? '')
    );
  }

  /**
   * Seal every changed calendar month of rides into its own pack, and the
   * manifest naming them, into `stagingDir`, off the JS thread. An unchanged
   * library stages the manifest alone. A stopped run rejects with
   * `Cancelled` and stages nothing. `carrierRides` are the rides the carriers'
   * manifests under `seal` list: a run that would leave one out with nothing
   * saying it was deleted rejects and stages nothing.
   */
  async runPackBackup(
    stagingDir: string,
    seal: FfiSeal,
    carrierRides: string[]
  ): Promise<FfiPackRun> {
    if (!this.ready) throw new Error('Engine not initialised');
    return this.engine.runPackBackup(stagingDir, seal, carrierRides);
  }

  /**
   * Seal the library's wellness rows into one object in `stagingDir`, off the
   * JS thread, when `chosen`, the athlete's choice of the wellness scope,
   * holds. Unchanged rows stage nothing. A stopped run rejects with
   * `Cancelled` and stages nothing.
   */
  async runWellnessBackup(
    stagingDir: string,
    seal: FfiSeal,
    chosen: boolean
  ): Promise<FfiWellnessRun> {
    if (!this.ready) throw new Error('Engine not initialised');
    return this.engine.runWellnessBackup(stagingDir, seal, chosen);
  }

  /**
   * Record that the destinations in `took` hold a staged object, and mark it
   * carried once no destination in `missed`, the others the run reached,
   * lacks it: a pack's month, or the wellness object. `name` is the object's
   * name as the run staged it, and marks nothing when the state holds no
   * object under that name.
   */
  markPackCarried(name: string, took: string[], missed: string[]): void {
    if (!this.ready) throw new Error('Engine not initialised');
    this.engine.markPackCarried(name, took, missed);
  }

  /**
   * Ask one bulk export, record backup or detector cutover to stop, by the id
   * its screen read names. Whether that run was still going.
   */
  cancelRun(run: number): boolean {
    if (!this.ready) return false;
    return this.timed('cancelRun', () => generated.cancelRun(run));
  }

  /**
   * Rejects with the restore's own refusal, without restoring anything, and
   * otherwise resolves with when the zip was written and what it would place.
   */
  async checkRecordZip(path: string, secret?: ArrayBuffer): Promise<FfiRecordCheck> {
    if (!this.ready) throw new Error('Engine not initialised');
    return this.engine.checkRecord(FfiRecordSource.Zip.new({ path }), secret);
  }

  /** `checkRecordZip` of a file opened with the platform key in place of a typed secret. */
  async checkRecordZipWithPlatformKey(
    path: string,
    platformKey: ArrayBuffer
  ): Promise<FfiRecordCheck> {
    if (!this.ready) throw new Error('Engine not initialised');
    return this.engine.checkRecordWithPlatformKey(path, platformKey);
  }

  /**
   * Import the zip at `path`: an exported library restores its record and stores each ride under
   * its own key, a record restores through the versioned restore, and a zip of recordings starts the
   * file import. `secret` opens a sealed file. Rejects for a sealed file the key does not open,
   * writing nothing.
   */
  async importArchive(path: string, secret?: ArrayBuffer): Promise<FfiArchiveImport> {
    if (!this.ready) throw new Error('Engine not initialised');
    const result = await this.engine.importArchive(path, secret);
    this.notifyAll('activities', 'groups', 'sections', 'sync');
    return result;
  }

  /** `importArchive` of a sealed zip opened with the platform key in place of a typed secret. */
  async importArchiveWithPlatformKey(
    path: string,
    platformKey: ArrayBuffer
  ): Promise<FfiArchiveImport> {
    if (!this.ready) throw new Error('Engine not initialised');
    const result = await this.engine.importArchiveWithPlatformKey(path, platformKey);
    this.notifyAll('activities', 'groups', 'sections', 'sync');
    return result;
  }

  /** A new random 32-byte platform key. */
  makePlatformKey(): ArrayBuffer {
    if (!this.ready) throw new Error('Engine not initialised');
    return this.engine.makePlatformKey();
  }

  /** The seal with its platform wrap made or replaced under the key, every other wrap kept. */
  wrapPlatformKey(seal: FfiSeal, platformKey: ArrayBuffer): FfiSeal {
    if (!this.ready) throw new Error('Engine not initialised');
    return this.engine.wrapPlatformKey(seal, platformKey);
  }

  /**
   * The data key a sealed record file holds, opened with `secret` or, with none,
   * the platform key. It opens the ride packs kept beside that record.
   */
  async readRecordSeal(
    path: string,
    secret?: ArrayBuffer,
    platformKey?: ArrayBuffer
  ): Promise<FfiSeal> {
    if (!this.ready) throw new Error('Engine not initialised');
    return this.engine.readRecordSeal(path, secret, platformKey);
  }

  /** What the sealed manifest at `path` lists: the packs, newest first, and their ride and byte totals. */
  async readPackOffer(path: string, seal: FfiSeal): Promise<FfiPackOffer> {
    if (!this.ready) throw new Error('Engine not initialised');
    return this.engine.readPackOffer(path, seal);
  }

  /** The ride keys the sealed manifest at `path` lists, each once. Rejects when `seal` does not open it. */
  async readManifestRides(path: string, seal: FfiSeal): Promise<string[]> {
    if (!this.ready) throw new Error('Engine not initialised');
    return this.engine.readManifestRides(path, seal);
  }

  /**
   * Where each of `keys` stands in the library: gone from it, or held back
   * because a part is owed a repair or its original is lost. A key in neither
   * list is held whole.
   */
  rideHolds(keys: string[]): FfiRideHolds {
    if (!this.ready) throw new Error('Engine not initialised');
    return this.engine.rideHolds(keys);
  }

  /**
   * Store the rides of the sealed pack at `path` that the library lacks. With
   * `manifestPath`, the pack is checked against the manifest's listing of the
   * object `name`, and a mismatch is reported in the result. Rejects for a pack
   * that does not authenticate, writing nothing.
   */
  async importPack(
    path: string,
    manifestPath: string | null,
    name: string,
    seal: FfiSeal
  ): Promise<FfiPackImport> {
    if (!this.ready) throw new Error('Engine not initialised');
    const result = await this.engine.importPack(path, manifestPath ?? undefined, name, seal);
    if (result.stored > 0) this.notifyAll('activities', 'groups', 'sections', 'sync');
    return result;
  }

  /**
   * Place the rows of the sealed activity object at `path`, the recorded
   * strength sessions, after the record they were written with, answering the
   * rows placed. An object that does not authenticate is refused whole and
   * writes nothing.
   */
  async importActivityObject(path: string, seal: FfiSeal): Promise<number> {
    if (!this.ready) throw new Error('Engine not initialised');
    const placed = await this.engine.importActivityObject(path, seal);
    if (placed > 0) this.notifyAll('activities');
    return placed;
  }

  /**
   * Write back the wellness rows of the sealed object at `path` and resolve
   * the days they hold, answering the rows written. An object that does not
   * authenticate is refused whole and writes nothing.
   */
  async importWellness(path: string, seal: FfiSeal): Promise<number> {
    if (!this.ready) throw new Error('Engine not initialised');
    const written = await this.engine.importWellness(path, seal);
    if (written > 0) this.notifyAll('sync');
    return written;
  }

  /**
   * The sealed packs that would restore a ride's damaged or lost track or
   * series, newest month first, for a backup run to fetch. Empty when nothing is owed.
   */
  packsOwedRepair(): string[] {
    if (!this.ready) return [];
    return this.timed('packsOwedRepair', () => this.engine.packsOwedRepair());
  }

  /**
   * Restore the damaged or lost tracks and series of the rides the sealed pack
   * at `path` holds, resolving to the parts written back. Rejects for a pack
   * that does not authenticate, writing nothing.
   */
  async repairFromPack(path: string, seal: FfiSeal): Promise<number> {
    if (!this.ready) throw new Error('Engine not initialised');
    const restored = await this.engine.repairFromPack(path, seal);
    if (restored > 0) this.notifyAll('activities');
    return restored;
  }

  /** The id of the data key a sealed file is sealed under, or undefined for a file that is not sealed. */
  async sealedKeyId(path: string): Promise<ArrayBuffer | undefined> {
    if (!this.ready) throw new Error('Engine not initialised');
    return this.engine.sealedKeyId(path);
  }

  /** The same check as `checkRecordZip`, of record JSON such as an older file converts to. */
  async checkRecordJson(json: string): Promise<FfiRecordCheck> {
    if (!this.ready) throw new Error('Engine not initialised');
    return this.engine.checkRecord(FfiRecordSource.Json.new({ json }), undefined);
  }

  async restoreRecordJson(json: string): Promise<FfiRecordRestoreResult> {
    if (!this.ready) throw new Error('Engine not initialised');
    const result = await this.engine.restoreRecordJson(json);
    this.notifyAll('activities', 'groups', 'sections', 'sync');
    return result;
  }

  /** Drops the paused import, leaving the library and the waiting records. */
  async discardRecordImport(): Promise<void> {
    if (!this.ready) throw new Error('Engine not initialised');
    await this.engine.discardRecordImport(false);
  }

  /** Drops what an import left waiting, keeping what was placed. */
  async discardUnplacedBackupRecords(): Promise<void> {
    if (!this.ready) throw new Error('Engine not initialised');
    await this.engine.discardRecordImport(true);
  }

  async getUnplacedBackupRecords(): Promise<FfiUnplacedRecord[]> {
    if (!this.ready) throw new Error('Engine not initialised');
    return this.engine.getUnplacedBackupRecords();
  }

  async convertLegacyDatabaseToRecordBackup(sourcePath: string, destPath: string): Promise<void> {
    await generated.convertLegacyDatabaseToRecordBackup(sourcePath, destPath);
  }

  // ==========================================================================
  // Section Bounds Trimming
  // ==========================================================================

  /**
   * Keep one of two sections on the same ground and let the other leave the
   * catalogue with a ledger row naming the kept one. Resolves 'changed' when
   * the call altered the catalogue, 'unchanged' when the choice already stood,
   * and 'failed' when the engine refuses the pair or the write fails.
   */
  async preferSection(keptId: string, otherId: string): Promise<PreferSectionResult> {
    if (!this.ready) return 'failed';
    validateId(keptId, 'section ID');
    validateId(otherId, 'section ID');
    try {
      const changed = await this.timedAsync('preferSection', () =>
        this.engine.sections().preferSection(keptId, otherId)
      );
      this.notifyAll('sections');
      return changed ? 'changed' : 'unchanged';
    } catch (e) {
      // empty-on-error: a write; 'failed' is its failure.
      console.error('[Engine] preferSection failed:', keptId, otherId, e);
      return 'failed';
    }
  }

  getFetchRunProgress(run: number): DownloadProgressResult {
    return this.timed('getFetchRunProgress', () => generated.getFetchRunProgress(run));
  }

  /**
   * Start the GPS track pass over a range, or have the engine keep it owed.
   * The engine starts an owed pass itself, so a refusal is never asked again.
   */
  startGpsPass(oldest: string, newest: string, head: string[]): generated.FfiGpsPassStart {
    return this.timed('startGpsPass', () => generated.startGpsPass(oldest, newest, head));
  }

  cancelFetchAndStore(run: number): boolean {
    return this.timed('cancelFetchAndStore', () => generated.cancelFetchAndStore(run));
  }

  takeFetchAndStoreResult(run: number): generated.FetchAndStoreResult | undefined {
    return this.timed('takeFetchAndStoreResult', () => generated.takeFetchAndStoreResult(run));
  }

  /**
   * Whether a subscription can ever fire.
   *
   * Withholding the observer is deliberate, see `initWithPath`, but it turns
   * every announcement into nothing. Paths that follow a run on its event
   * alone read this to decide whether the event is worth waiting for.
   */
  eventsAreLive(): boolean {
    return this.observerRegistered;
  }

  /**
   * The event seam, end to end, for the Developer Dashboard.
   *
   * Three counts per channel say where an announcement stopped: arrived here
   * from Rust, delivered to a listener, and how many are listening now. The
   * two errors are the reasons registration can fail, kept as strings because
   * a release build drops the warn that used to be the only record.
   */
  engineEventDiagnostics(): EngineEventDiagnostics {
    const listeners: Record<string, number> = {};
    for (const [event, set] of this.listeners) {
      if (set.size > 0) listeners[event] = set.size;
    }
    return {
      live: this.observerRegistered,
      bindingInitError: this.bindingInitError,
      observerError: this.observerError,
      received: Object.fromEntries(this.received),
      delivered: Object.fromEntries(this.delivered),
      listeners,
    };
  }

  subscribe(event: string, callback: EngineListener): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(callback);

    return () => {
      this.listeners.get(event)?.delete(callback);
    };
  }

  /**
   * The listener Rust calls when work finishes off the JavaScript thread.
   *
   * The binding blocks the calling Rust thread until each method returns, so
   * every one of these hands straight to a microtask and returns. No method
   * here may read the engine.
   */
  private observer(): EngineObserver {
    const post = (event: EngineEvent, payload?: EnginePayload) => {
      this.received.set(event, (this.received.get(event) ?? 0) + 1);
      queueMicrotask(() => this.deliver(event, payload));
    };
    return {
      syncProgress: () => post('syncProgress'),
      syncSettled: () => {
        post('syncSettled');
        post('sync');
      },
      activitiesStored: () => {
        post('activitiesStored');
        this.triggerRefresh('activities');
      },
      bodyStored: (kind, activityId) => post('bodyStored', { kind, activityId }),
      timeStreamsStored: (activityIds) => post('timeStreamsStored', { activityIds }),
      gpsTrackStored: (activityId) => post('gpsTrackStored', { activityId }),
      gpsTracksMutated: (activityIds) => post('gpsTracksMutated', { activityIds }),
      activitiesRemoved: (activityIds, activityGone) =>
        post('activitiesRemoved', { activityIds, activityGone }),
      fitParsed: (activityId) => post('fitParsed', { activityId }),
      // The worker applies and settles its own run, so no poll sees it end:
      // this notice is the one place that knows the catalogue changed. The
      // refresh is queued like every other, so it reads nothing here either.
      detectionApplied: () => {
        post('detectionApplied');
        this.triggerRefresh('sections');
      },
      // A regroup swapped in on a worker after the sync had settled, so no call
      // from this side caused it and the groups channel is otherwise silent.
      groupsChanged: () => {
        post('groupsChanged');
        this.triggerRefresh('groups');
      },
      tilesGenerated: () => post('tilesGenerated'),
      backfillPhase: (phase) => post('backfillPhase', { phase }),
      streamBackfillPhase: (phase) => post('streamBackfillPhase', { phase }),
      cutoverSettled: () => post('cutoverSettled'),
      previewPhase: (phase) => post('previewPhase', { phase }),
      previewFinished: () => post('previewFinished'),
      recordingsChanged: () => post('recordingsChanged'),
      uploadPermissionRefused: () => post('uploadPermissionRefused'),
      requestBudgetChanged: () => post('requestBudgetChanged'),
      jobsChanged: () => post('jobsChanged'),
      // A linked browser changed a fact the phone shows. The kind is the
      // channel the screens that show it already follow, so they re-read on
      // that refresh. `remoteWrote` is for the link's own views, which name the
      // change rather than re-read a catalogue, so it is posted for every write,
      // including a kind that moves no screen's channel (an import, a saved
      // view). The channel list only chooses which screens re-read: a kind this
      // build does not know wakes none.
      remoteWrote: (kind) => {
        post('remoteWrote');
        if (REMOTE_WRITE_CHANNELS.includes(kind as RefreshChannel)) {
          this.triggerRefresh(kind as RefreshChannel);
        }
      },
      remoteConnectionsChanged: () => post('remoteConnections'),
    };
  }

  /**
   * Hand one event to everyone listening for it.
   *
   * Over a copy, because `Set.forEach` visits entries added during its own
   * iteration and a listener that re-subscribes from inside its callback,
   * which `requestSyncRefresh` does whenever the outcome is retryable, was
   * then visited again for as long as it kept doing so. `NotReady` is
   * retryable and holds for the whole window between `destroy` and
   * `initWithPath`, so pull to refresh followed by Clear and Sync span it and
   * the loop never ends.
   *
   * A listener that unsubscribed earlier in the same delivery is skipped: the
   * copy says who was listening when the event arrived, and the live set says
   * who still is.
   *
   * Each call is wrapped, because one listener throwing used to skip every
   * listener behind it on that channel and nothing said so.
   */
  private deliver(event: string, payload?: EnginePayload): void {
    const listeners = this.listeners.get(event);
    if (!listeners || listeners.size === 0) return;
    this.delivered.set(event, (this.delivered.get(event) ?? 0) + 1);
    for (const cb of [...listeners]) {
      if (!listeners.has(cb)) continue;
      try {
        cb(payload);
      } catch (e) {
        console.warn(`[EngineClient] a ${event} listener threw:`, e);
      }
    }
  }

  /**
   * Announce a body this process wrote, the way Rust announces one it stored.
   *
   * Demo mode seeds the same tables a live sync writes, through the same engine
   * writers, but the writes are FFI calls and nothing announces them. A reader
   * that follows a body's kind rather than the coarse `activities` channel would
   * otherwise never hear about a seeded table.
   */
  announceBodyStored(kind: string, activityId = ''): void {
    queueMicrotask(() => this.deliver('bodyStored', { kind, activityId }));
  }

  /**
   * Announce a change this process committed, as the observer announces the
   * same change when a worker commits it: the event for the readers that
   * follow it, and the channel the screens that re-read follow.
   */
  announce(event: AnnouncedEvent, activityId?: string): void {
    this.received.set(event, (this.received.get(event) ?? 0) + 1);
    const payload = event === 'fitParsed' && activityId !== undefined ? { activityId } : undefined;
    queueMicrotask(() => this.deliver(event, payload));
    const channel = ANNOUNCED_CHANNELS[event];
    if (channel) this.triggerRefresh(channel);
  }

  triggerRefresh(event: RefreshChannel): void {
    if (event === 'syncReset') {
      this.notifyImmediate(event);
      return;
    }
    this.pendingNotifications.add(event);
    if (!this.notifyScheduled) {
      this.notifyScheduled = true;
      queueMicrotask(() => {
        const events = [...this.pendingNotifications];
        this.pendingNotifications.clear();
        this.notifyScheduled = false;
        for (const e of events) {
          this.notifyImmediate(e);
        }
      });
    }
  }

  notify(event: string): void {
    this.triggerRefresh(event as RefreshChannel);
  }

  private notifyImmediate(event: string): void {
    this.deliver(event);
  }

  notifyAll(...events: string[]): void {
    events.forEach((event) => this.triggerRefresh(event as RefreshChannel));
  }
}

/** The channels a refresh is delivered on, which no single engine event owns. */
type RefreshChannel =
  'groups' | 'sections' | 'activities' | 'settings' | 'strength' | 'calendar' | 'syncReset';

/** The channel an announced event also wakes, for the screens that re-read on it. */
const ANNOUNCED_CHANNELS: Partial<Record<AnnouncedEvent, RefreshChannel>> = {
  activitiesStored: 'activities',
  groupsChanged: 'groups',
  detectionApplied: 'sections',
};

/** The channels a linked browser's write can move. */
const REMOTE_WRITE_CHANNELS: readonly RefreshChannel[] = [
  'groups',
  'sections',
  'activities',
  'settings',
  'strength',
  'calendar',
];

export { EngineClient };
