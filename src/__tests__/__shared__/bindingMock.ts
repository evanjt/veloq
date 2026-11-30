/**
 * Mock of the generated engine binding for a test that drives `EngineClient`.
 *
 * `EngineClient` imports the module as a namespace and calls
 * `generated.default.initialize()` before it opens the engine. Babel's namespace
 * interop hands `default` the whole module object unless `__esModule` is set, and
 * spreading the real module drops that non-enumerable flag. This keeps both in
 * place, so a test overrides only what it exercises:
 *
 *     jest.mock('../../../modules/veloqrs/src/generated/veloqrs', () =>
 *       require('../__shared__/bindingMock').bindingMock({
 *         VeloqEngine: { create: () => mockNativeEngine },
 *       })
 *     );
 */

/** What a test replaces, `default` included when it watches the binding's initialise. */
type BindingOverrides = Record<string, unknown>;

export function bindingMock(overrides: BindingOverrides = {}): Record<string, unknown> {
  return {
    __esModule: true,
    FfiInitOutcome: { Opened: 1, NotAttempted: 5, Failed: 6 },
    ...overrides,
    default: overrides.default ?? { initialize: () => {} },
  };
}
