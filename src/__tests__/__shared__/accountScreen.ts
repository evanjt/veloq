/** Account page providers as the engine's screen read answers them. */
import {
  FfiProviderAction,
  FfiProviderState,
  FfiSourceKind,
  type FfiAccountScreenData,
  FfiNotifyTiming,
  type FfiProvider,
  type FfiProviderRemoval,
  type FfiRemovedProvider,
} from 'veloqrs';

import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';

/** A connected provider that only allows its removal, with `more` over it. */
export function provider(kind: FfiSourceKind, more: Partial<FfiProvider> = {}): FfiProvider {
  return {
    kind,
    labelKey: SOURCE_NAME_KEY[kind],
    state: FfiProviderState.Connected.new(),
    actions: [FfiProviderAction.Remove],
    removal: { shared: [], onlyHere: 0, forgetsProfile: false },
    ...more,
  };
}

/** What a removal leaves: rides other providers hold too, by kind, and those held by no other. */
export function removal(
  shared: [FfiSourceKind, number][],
  onlyHere: number,
  forgetsProfile = false
): FfiProviderRemoval {
  return {
    shared: shared.map(([kind, rides]) => ({ kind, labelKey: SOURCE_NAME_KEY[kind], rides })),
    onlyHere,
    forgetsProfile,
  };
}

export function removedProvider(
  kind: FfiSourceKind,
  more: Partial<FfiRemovedProvider> = {}
): FfiRemovedProvider {
  return { kind, labelKey: SOURCE_NAME_KEY[kind], ...more };
}

/** The read's answer for a library holding these, offering the rest of `offers` to add. */
export function accountScreen(
  offers: FfiSourceKind[],
  providers: FfiProvider[],
  removed: FfiRemovedProvider[] = []
): FfiAccountScreenData {
  return {
    providers,
    removed,
    addable: offers
      .filter((kind) => !providers.some((held) => held.kind === kind))
      .map((kind) => ({ kind, labelKey: SOURCE_NAME_KEY[kind] })),
    compare: { now: { rows: [], notify: FfiNotifyTiming.None }, adding: [] },
  };
}
