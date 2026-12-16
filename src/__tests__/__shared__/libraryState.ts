import { FfiAvailability, FfiDataKind } from 'veloqrs';

/** The engine's library sum with one answer for writing back to a source. */
export function libraryState(writeBack: FfiAvailability) {
  return {
    running: false,
    failed: [],
    lastSuccessAt: undefined,
    settled: true,
    capabilities: [{ kind: FfiDataKind.WriteBack, availability: writeBack }],
  };
}
