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

/** The enums the delegates name when they load, as generated. */
export function loadedEnums(): Record<string, unknown> {
  const generated = jest.requireActual('../../../modules/veloqrs/src/generated/veloqrs');
  return {
    FfiCutoverPhase: generated.FfiCutoverPhase,
    FfiDetectionStatus: generated.FfiDetectionStatus,
    FfiElevationBackfillPhase: generated.FfiElevationBackfillPhase,
    FfiStreamBackfillPhase: generated.FfiStreamBackfillPhase,
  };
}

export function bindingMock(overrides: BindingOverrides = {}): Record<string, unknown> {
  return {
    __esModule: true,
    FfiInitOutcome: { Opened: 1, NotAttempted: 5, Failed: 6 },
    ...loadedEnums(),
    ...overrides,
    default: overrides.default ?? { initialize: () => {} },
  };
}
