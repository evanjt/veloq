import type { engine as engineHandle } from 'veloqrs';

/** The handle `getEngine` returns, as the real module types it. */
type Engine = typeof engineHandle;

/**
 * A stand-in for `@/shared/native/engine` whose `getEngine` hands back `engine` and whose
 * `isEngineReady` reads its `ready` flag. Every other export is the real module's.
 *
 * A case names only the engine members it is about. A member renamed on the engine type fails the
 * type check at the call that names it, rather than at runtime in every suite that restates it.
 *
 *     jest.mock('@/shared/native/engine', () =>
 *       require('@/__tests__/__shared__/engineMock').engineModule({
 *         ready: true,
 *         subscribe: () => () => {},
 *       })
 *     );
 */
export function engineModule(engine: Partial<Engine> = {}): Record<string, unknown> {
  const handle = engine as Engine;
  return {
    ...jest.requireActual<Record<string, unknown>>('@/shared/native/engine'),
    getEngine: () => handle,
    isEngineReady: () => handle.ready === true,
  };
}
