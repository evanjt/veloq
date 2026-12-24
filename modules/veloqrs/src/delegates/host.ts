/**
 * Delegate host interface.
 *
 * EngineClient implements this interface and passes `this` to each
 * delegate module function. Delegates remain stateless - they borrow the
 * engine reference, timing wrapper, and notification emitters from the host.
 */

import type { VeloqEngineLike } from '../generated/veloqrs';
import type { CallPlace } from '../EngineClient';

/**
 * The typed UniFFI engine handle. Typing this against the generated
 * bindings makes tsc the FFI contract: a delegate calling a method the
 * bindings no longer export fails the pre-commit typecheck instead of the
 * user's session.
 */
type EngineHandle = VeloqEngineLike;

/** The engine events a write on this thread announces itself. */
export type AnnouncedEvent =
  'activitiesStored' | 'fitParsed' | 'groupsChanged' | 'detectionApplied';

export interface DelegateHost {
  /** Cached UniFFI VeloqEngine handle. Null before initWithPath(). */
  readonly engine: EngineHandle;
  /** True once the engine has been created. Reads must guard on this. */
  readonly ready: boolean;
  /**
   * Run a write now, or hold it in order and replay it once the engine opens.
   *
   * Launch pushes credentials and demo entry seeds fixtures before
   * `initWithPath` has run, and a write that guards on `ready` and returns
   * void is lost with the caller reading void as success. Writes go through
   * here so the host holds them instead of each delegate dropping them.
   *
   * A command that refers to work already in flight does not. `cancelSync`
   * and `cancelPreviewDetect` keep the `ready` guard, because replaying a
   * cancel after init cancels work the athlete did start.
   */
  write(name: string, run: () => void): void;
  /** Wraps an FFI call with DEV-mode timing logs and optional metric recording. */
  timed<T>(name: string, fn: () => T, place?: CallPlace): T;
  /** `timed` for an async export, measured until its promise settles. */
  timedAsync<T>(name: string, fn: () => Promise<T>): Promise<T>;
  /** Emit a change notification to subscribers of a single event channel. */
  notify(event: string): void;
  /** Emit change notifications across multiple event channels at once. */
  notifyAll(...events: string[]): void;
  /**
   * Announce a change this process wrote the way the engine announces one it
   * stored, so a reader that follows the named event hears of it. A write the
   * engine commits on this thread has no observer call behind it.
   */
  announce(event: AnnouncedEvent, activityId?: string): void;
  /**
   * The heatmap tiles path in force, or null when the athlete has it off.
   *
   * Held here rather than only in the engine: the engine's copy is in memory
   * and goes with a clear, a quarantine reopen or an init retry, and the app
   * code that set it runs from a post-init block that does not run again.
   */
  heatmapTilesPath: string | null;
}
