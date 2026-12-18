import type { TFunction } from 'i18next';
import {
  FfiSourceKind,
  settings,
  type FfiAccountScreenData,
  type FfiProviderRemoval,
} from 'veloqrs';

import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';
import { confirmAction } from '@/shared/ui/dialog';

/**
 * The library's connected sources as a confirm opens, so its counts match the
 * library the action is about to change. Empty while the engine cannot answer.
 */
function readProviders(): FfiAccountScreenData['providers'] {
  try {
    return settings.getAccountScreenData([])?.providers ?? [];
  } catch {
    // empty-on-error: the confirm then names the source alone and counts nothing.
    return [];
  }
}

/** The names of `kinds` in one line. */
export function sourceNames(t: TFunction, kinds: readonly FfiSourceKind[]): string {
  return kinds.map((kind) => t(SOURCE_NAME_KEY[kind])).join(', ');
}

/** The names of every source the library is connected to. */
export function connectedSourceNames(t: TFunction): string {
  return sourceNames(
    t,
    readProviders().map((provider) => provider.kind)
  );
}

/** What removing a source keeps and deletes, one line each. */
export function removalLines(t: TFunction, removal: FfiProviderRemoval): string[] {
  return [
    ...removal.shared.map(({ kind, rides }) =>
      t('sources.removeShared', { count: rides, name: t(SOURCE_NAME_KEY[kind]) })
    ),
    ...(removal.onlyHere > 0 ? [t('sources.removeOnlyHere', { count: removal.onlyHere })] : []),
    ...(removal.forgetsProfile ? [t('sources.removeProfile')] : []),
  ].map((line) => `• ${line}`);
}

/**
 * `message`, then what disconnecting the source of `kind` keeps and deletes: its
 * rides by which other source holds them too, the ones no other holds, the
 * profile values it supplied and the Garmin key. Every ride stays.
 */
export function withRemovalEffects(t: TFunction, kind: FfiSourceKind, message: string): string {
  const provider = readProviders().find((held) => held.kind === kind);
  const lines = provider ? removalLines(t, provider.removal) : [];
  return [
    message,
    ...(lines.length > 0 ? [lines.join('\n')] : []),
    ...(kind === FfiSourceKind.Garmin ? [t('garmin.removeKey')] : []),
  ].join('\n\n');
}

/** Ask before the source of `kind` is removed, saying what stays and what is deleted. */
export function confirmRemoveSource(
  t: TFunction,
  kind: FfiSourceKind,
  onConfirm: () => void
): void {
  confirmAction({
    title: t('sources.removeTitle', { name: t(SOURCE_NAME_KEY[kind]) }),
    message: withRemovalEffects(t, kind, t('sources.removeMessage')),
    confirmLabel: t('common.remove'),
    cancelLabel: t('common.cancel'),
    destructive: true,
    onConfirm,
  });
}
