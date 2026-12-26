/**
 * Which failure the engine reported, as a word a caller can branch on.
 *
 * `VeloqError` is a typed enum in Rust and the bindings carry the tag across,
 * but every caller was catching it as an untyped throw and rendering one
 * message. So "the engine is not open", "the engine is mid-job" and
 * "the database failed" were one `catch` with one outcome, and the athlete was
 * told the same thing whichever it was.
 *
 * The tags are spelled here rather than imported from the bindings, the same
 * reason `useEngineSubscription` spells its channel list: a consumer that wants
 * to name a failure should not pull the static native binding chain in for a
 * string. `src/__tests__/lib/engineError.test.tsx` reads the generated
 * enum and fails if this list drifts from it.
 */

/** Every variant `VeloqError` can cross as. */
export const ENGINE_ERROR_TAGS = [
  'NotInitialized',
  'Database',
  'NotFound',
  'ParseError',
  'ReferenceActivity',
  'TileStore',
  'Busy',
  'NameTaken',
  'Suspended',
  'RouteNameTaken',
  'Refused',
  'Cancelled',
  'WeekPlanFull',
  'WeekPlanChanged',
] as const;

type EngineErrorTag = (typeof ENGINE_ERROR_TAGS)[number];

/**
 * The variant, or `undefined` for anything that did not come from the engine:
 * a deadline this side gave up on, a JavaScript `TypeError`, a rejected fetch.
 *
 * Read off `tag` rather than through `instanceof`. The value crosses the JSI
 * boundary and the generated identity check is a private symbol, so the tag is
 * the only part a consumer can rely on.
 */
export function engineErrorTag(error: unknown): EngineErrorTag | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const tag = (error as { tag?: unknown }).tag;
  return ENGINE_ERROR_TAGS.find((known) => known === tag);
}

/**
 * The engine's own words for a failure. Across the binding `message` is only the
 * variant's class name, so the words are in `inner.msg` when a tag is present.
 * Anything else reads its `message`, and a non-error reads as empty.
 */
export function engineErrorMessage(error: unknown): string {
  if (engineErrorTag(error)) {
    const msg = (error as { inner?: { msg?: unknown } }).inner?.msg;
    if (typeof msg === 'string') return msg;
  }
  return error instanceof Error ? error.message : '';
}

/**
 * The failure as one line of text: the engine's tag when it sent one, the
 * string form of anything else. A surface that names a failed read in a sentence
 * takes this, so the tag and the fallback are spelled once.
 */
export function engineErrorText(error: unknown): string {
  return engineErrorTag(error) ?? String(error);
}

/** The lines an engine failure can show. */
export type EngineFailureKey =
  'engine.failure.notOpen' | 'engine.failure.busy' | 'engine.failure.database' | 'common.cancelled';

/** The i18n key naming a failure, for the surfaces that show one. */
const KEYS: Record<EngineErrorTag, EngineFailureKey> = {
  NotInitialized: 'engine.failure.notOpen',
  // The five that carry a message are all the database or a row in it failing,
  // and none of them is anything the athlete can act on differently.
  Database: 'engine.failure.database',
  NotFound: 'engine.failure.database',
  ParseError: 'engine.failure.database',
  ReferenceActivity: 'engine.failure.database',
  TileStore: 'engine.failure.database',
  // A job of that kind is already running. A caller that can say so shows it
  // as still running, and this line is for the ones that cannot.
  Busy: 'engine.failure.busy',
  // A refusal, not a failure. A caller that can say the name is taken reads the tag, and
  // this line is for the ones that cannot.
  NameTaken: 'engine.failure.database',
  // The engine stopped writing while the app is in the background, and the
  // same call succeeds once it is back. Busy is the line that says try again.
  Suspended: 'engine.failure.busy',
  // A refusal, as NameTaken is.
  RouteNameTaken: 'engine.failure.database',
  // The engine refused the change and wrote nothing. A caller that can say why reads the tag,
  // and this line is for the ones that cannot.
  Refused: 'engine.failure.database',
  // The athlete stopped the job, and it wrote nothing. A caller that can says
  // so in place, and this line is for the ones that cannot.
  Cancelled: 'common.cancelled',
  // A refusal, not a failure. The week plan card reads the tag and says the week is full, and
  // this line is for the ones that cannot.
  WeekPlanFull: 'engine.failure.database',
  // The week plan card reads the tag and names the entry, as it does for a full week.
  WeekPlanChanged: 'engine.failure.database',
};

/**
 * The key for whatever went wrong, with `fallback` for a failure that is not
 * the engine's. A caller's own lapsed deadline is not an engine failure and
 * must not read as one.
 */
export function engineErrorKey<Fallback extends string>(
  error: unknown,
  fallback: Fallback
): EngineFailureKey | Fallback {
  const tag = engineErrorTag(error);
  return tag ? KEYS[tag] : fallback;
}

/**
 * A read's answer, or why there is none.
 *
 * The client hands a failed read back as a throw, so a surface that shows either
 * the value or the failure takes both from one place rather than reading the
 * throw as nothing there.
 */
export type EngineReadResult<T> =
  { ok: true; value: T; error?: undefined } | { ok: false; value?: undefined; error: unknown };

export function attemptEngineRead<T>(read: () => T): EngineReadResult<T> {
  try {
    return { ok: true, value: read() };
  } catch (error) {
    return { ok: false, error };
  }
}
