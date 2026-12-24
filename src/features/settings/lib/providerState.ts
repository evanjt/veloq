import type { TFunction } from 'i18next';

import { FfiProviderState_Tags, FfiSourceKind, type FfiProvider } from 'veloqrs';

import { formatClockOrDate } from '@/shared/format/format';

/**
 * The state a connected provider's row shows. A provider that is only idle reads as
 * connected.
 */
export function providerStateText(
  t: TFunction,
  provider: Pick<FfiProvider, 'kind' | 'state'>
): string {
  switch (provider.state.tag) {
    case FfiProviderState_Tags.Unavailable:
      return t('sources.notOnThisPhone');
    case FfiProviderState_Tags.AccessNeeded:
      return t('sources.needsAccess');
    case FfiProviderState_Tags.Reading:
      return t('sources.syncing');
    case FfiProviderState_Tags.Paused:
      return t('sources.pausedUntil', {
        time: formatClockOrDate(provider.state.inner.resumesAtMs),
      });
    case FfiProviderState_Tags.KeyNeeded:
      return provider.kind === FfiSourceKind.Garmin
        ? t('garmin.keyNeeded')
        : t('sources.signInNeeded');
    default:
      return t('sources.connected');
  }
}

/**
 * Whether the provider's row warns: it waits for a credential or a permission the athlete
 * gives again. A pause is held up too, but it warns nothing.
 */
export function providerWarns({ state }: Pick<FfiProvider, 'state'>): boolean {
  return (
    state.tag === FfiProviderState_Tags.KeyNeeded ||
    state.tag === FfiProviderState_Tags.AccessNeeded
  );
}

/** Whether the provider is held up: it waits for the athlete or for its pause to end. */
export function providerNeedsAttention(provider: Pick<FfiProvider, 'state'>): boolean {
  return providerWarns(provider) || provider.state.tag === FfiProviderState_Tags.Paused;
}
