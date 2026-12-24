import { debug } from '@/shared/debug/debug';

const log = debug.create('Lifecycle');

type Thunk = () => unknown;

interface Step<Args extends unknown[]> {
  name: string;
  order: number;
  run: (...args: Args) => unknown;
}

/**
 * Run the steps side by side, logging each one that throws or rejects rather
 * than failing the caller.
 */
export async function settleAll(steps: Thunk[]): Promise<void> {
  const results = await Promise.allSettled(steps.map((step) => Promise.resolve().then(step)));
  for (const result of results) {
    if (result.status === 'rejected') log.warn('A cleanup step failed:', result.reason);
  }
}

/** Run the steps one at a time, each still run when the one before fails. */
export async function settleSequentially(steps: Thunk[]): Promise<void> {
  for (const step of steps) await settleAll([step]);
}

/**
 * The named steps of one point in a session's life that the features own and
 * `src/shared` cannot name: each feature registers its own, and the shared code
 * that reaches the point runs whatever is registered. A name is registered once.
 * Steps run in `order` and, within one order, in the order they were registered.
 */
export class StepPhase<Args extends unknown[] = []> {
  private readonly steps: Step<Args>[] = [];

  constructor(readonly label: string) {}

  register(name: string, run: (...args: Args) => unknown, order = 0): void {
    if (this.steps.some((step) => step.name === name)) {
      throw new Error(`${this.label}: the step "${name}" is already registered`);
    }
    this.steps.push({ name, order, run });
  }

  /** The registered names, in the order they run. */
  names(): string[] {
    return this.sorted().map((step) => step.name);
  }

  /** The steps as thunks, for a caller that runs them with its own. */
  thunks(...args: Args): Thunk[] {
    return this.sorted().map((step) => () => step.run(...args));
  }

  /** One at a time; the first step that throws stops the rest and rejects. */
  async run(...args: Args): Promise<void> {
    for (const step of this.sorted()) await step.run(...args);
  }

  /** Start every step now, in order, without waiting on any; the first throw stops the rest. */
  runNow(...args: Args): void {
    for (const step of this.sorted()) void step.run(...args);
  }

  /** One at a time, every step run and each failure logged. */
  async settleInOrder(...args: Args): Promise<void> {
    await settleSequentially(this.thunks(...args));
  }

  /** Side by side, every step run and each failure logged. */
  async settleTogether(...args: Args): Promise<void> {
    await settleAll(this.thunks(...args));
  }

  /** Every step's answer, in order; a step that throws answers `fallback`. */
  async collect<R>(fallback: R, ...args: Args): Promise<R[]> {
    return Promise.all(
      this.sorted().map(async (step) => {
        try {
          return (await step.run(...args)) as R;
        } catch {
          return fallback;
        }
      })
    );
  }

  private sorted(): Step<Args>[] {
    return this.steps
      .map((step, index) => ({ step, index }))
      .sort((a, b) => a.step.order - b.step.order || a.index - b.index)
      .map(({ step }) => step);
  }
}

export interface WipeContext {
  /** The engine's database path, or null before one is known. */
  dbPath: string | null;
  /** The paths whose rollback and quarantined copies sit beside a database. */
  snapshotBeside: string[];
}

export interface PushReleaseRequest {
  athleteId: string;
  credentialEnds?: boolean;
  credentialRejected?: boolean;
}

/** Every phase the shared code runs, keyed by what it is for. */
export const lifecycle = {
  /** Sign-out and sign-in: the work each feature owes when a session changes. */
  session: {
    holdOutgoing: new StepPhase('session.holdOutgoing'),
    holdIncoming: new StepPhase<[athleteId: string]>('session.holdIncoming'),
    clearPendingSignIn: new StepPhase('session.clearPendingSignIn'),
    resetUploadPermission: new StepPhase('session.resetUploadPermission'),
    disablePush: new StepPhase('session.disablePush'),
    releasePush: new StepPhase<[request: PushReleaseRequest]>('session.releasePush'),
    registerPush: new StepPhase<[athleteId: string]>('session.registerPush'),
    discardHeldImport: new StepPhase('session.discardHeldImport'),
    disconnectGarmin: new StepPhase('session.disconnectGarmin'),
    removeAppleHealth: new StepPhase('session.removeAppleHealth'),
    removeHealthConnect: new StepPhase('session.removeHealthConnect'),
  },
  /** The library wipe, in the three places its steps run. */
  wipe: {
    beforeEngine: new StepPhase('wipe.beforeEngine'),
    parallel: new StepPhase<[context: WipeContext]>('wipe.parallel'),
    afterwards: new StepPhase('wipe.afterwards'),
  },
  /** The storage figures: bytes each owner holds that shared code cannot measure. */
  size: {
    buckets: new StepPhase('size.buckets'),
    athleteFiles: new StepPhase<[context: { cacheDir: string | null }]>('size.athleteFiles'),
  },
};

/** Every phase's registered names, keyed `group.phase`, for the one list a test compares. */
export function registeredStepNames(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [group, phases] of Object.entries(lifecycle)) {
    for (const [key, phase] of Object.entries(phases)) {
      out[`${group}.${key}`] = (phase as StepPhase<unknown[]>).names();
    }
  }
  return out;
}
