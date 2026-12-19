/**
 * Runs the notice phase in time: told which states hold, it notes when each
 * began, moves the notice on, and wakes itself at the next phase boundary, so
 * the stack renders only when there is something new to draw. The phase rules
 * are `advanceNotice` and `noticePhase`; this adds the clock and no rule.
 */

import {
  advanceNotice,
  NO_NOTICE,
  NOTICE_ORDER,
  noticeNextChange,
  noticePhase,
  type HeldNotices,
  type NoticeKey,
  type NoticePhase,
  type NoticeRun,
  type NoticeState,
} from './syncPillVisible';

export interface NoticeSnapshot {
  run: NoticeRun | null;
  phase: NoticePhase;
}

const NOTHING_OUT: NoticeSnapshot = { run: null, phase: 'folded' };

export class NoticeClock {
  private held: HeldNotices = {};
  private state: NoticeState = NO_NOTICE;
  private snapshot: NoticeSnapshot = NOTHING_OUT;
  private reduceMotion = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): NoticeSnapshot => this.snapshot;

  /** Which states have something to say now. A state keeps the moment it began while it holds. */
  hold(present: Readonly<Record<NoticeKey, boolean>>, reduceMotion: boolean): void {
    const now = Date.now();
    const held: HeldNotices = {};
    for (const key of NOTICE_ORDER) {
      if (present[key]) held[key] = this.held[key] ?? now;
    }
    this.held = held;
    this.reduceMotion = reduceMotion;
    this.tick();
  }

  dispose(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.listeners.clear();
  }

  private readonly tick = (): void => {
    const now = Date.now();
    this.state = advanceNotice(this.state, this.held, now, this.reduceMotion);
    const { run } = this.state;
    const phase = run === null ? 'folded' : noticePhase(run, now, this.reduceMotion);
    if (run !== this.snapshot.run || phase !== this.snapshot.phase) {
      this.snapshot = { run, phase };
      for (const listener of this.listeners) listener();
    }

    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    const next = run === null ? null : noticeNextChange(run, now, this.reduceMotion);
    if (next !== null) this.timer = setTimeout(this.tick, next - now);
  };
}
