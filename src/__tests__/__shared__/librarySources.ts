import { FfiSourceKind, FfiSourceState, settings } from 'veloqrs';

/** Has the stubbed engine list these sources, each connected unless it says otherwise. */
export function holdSources(...sources: (FfiSourceKind | [FfiSourceKind, FfiSourceState])[]): void {
  const rows = sources.map((source) => {
    const [kind, state] = Array.isArray(source) ? source : [source, FfiSourceState.Connected];
    return { kind, state, enabled: state !== FfiSourceState.Removed, addedAt: 0 };
  });
  jest.mocked(settings.getLibrarySources).mockReturnValue(rows as never);
}
