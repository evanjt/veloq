import type { TFunction } from 'i18next';
import {
  FfiDataKind,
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

/** What removing the source of `kind` keeps and deletes, or none when the library holds no such source. */
export function removalOf(kind: FfiSourceKind): FfiProviderRemoval | undefined {
  return readProviders().find((held) => held.kind === kind)?.removal;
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

/** The words for what a library stops supplying. Kinds that stay stored have none. */
function stoppedWords(t: TFunction, kind: FfiDataKind): string[] {
  switch (kind) {
    case FfiDataKind.Calendar:
      return [t('sources.stops.calendar')];
    case FfiDataKind.Search:
      return [t('sources.stops.search')];
    case FfiDataKind.WriteBack:
      return [t('sources.stops.writeBack')];
    case FfiDataKind.RemotePush:
      return [t('sources.stops.remotePush')];
    case FfiDataKind.LocalNotify:
      return [t('sources.stops.localNotify')];
    case FfiDataKind.SelfReport:
      return [t('sources.stops.selfReport')];
    case FfiDataKind.ActivityExtras:
      return [t('sources.stops.activityExtras')];
    default:
      return [];
  }
}

/** The line naming what stops, or none when nothing named does. */
function stoppedLine(t: TFunction, stops: readonly FfiDataKind[]): string[] {
  // An alert that arrives while Veloq is closed already covers the one raised on opening.
  const things = stops
    .filter((kind) => !(kind === FfiDataKind.LocalNotify && stops.includes(FfiDataKind.RemotePush)))
    .flatMap((kind) => stoppedWords(t, kind));
  return things.length > 0 ? [t('sources.removeStops', { things: things.join(', ') })] : [];
}

/** What removing a source keeps, stops and deletes, one line each. */
export function removalLines(t: TFunction, removal: FfiProviderRemoval): string[] {
  return [
    ...stoppedLine(t, removal.stops),
    ...(removal.hiddenPlanned > 0
      ? [t('sources.removeHiddenPlanned', { count: removal.hiddenPlanned })]
      : []),
    ...(removal.waitingUploads > 0
      ? [t('sources.removeWaitingUploads', { count: removal.waitingUploads })]
      : []),
    ...removal.shared.map(({ kind, rides }) =>
      t('sources.removeShared', { count: rides, name: t(SOURCE_NAME_KEY[kind]) })
    ),
    ...(removal.onlyHere > 0 ? [t('sources.removeOnlyHere', { count: removal.onlyHere })] : []),
    ...(removal.forgetsProfile ? [t('sources.removeProfile')] : []),
  ].map((line) => `• ${line}`);
}

/**
 * `message`, then what disconnecting the source of `kind` stops, keeps and
 * deletes: what the library no longer receives, its rides by which other source
 * holds them too, the ones no other holds, the profile values it supplied and
 * the Garmin key. Every ride stays.
 */
export function withRemovalEffects(
  t: TFunction,
  kind: FfiSourceKind,
  message: string,
  endsRemoteAccess = false
): string {
  const provider = readProviders().find((held) => held.kind === kind);
  const lines = provider ? removalLines(t, provider.removal) : [];
  return [
    message,
    ...(endsRemoteAccess ? [t('sources.removeEndsAccess')] : []),
    ...(lines.length > 0 ? [lines.join('\n')] : []),
    ...(kind === FfiSourceKind.Garmin ? [t('garmin.removeKey')] : []),
  ].join('\n\n');
}

/**
 * Ask before the source of `kind` is removed, saying what stays and what is
 * deleted. `endsRemoteAccess` adds the line that the removal also ends
 * Veloq's access at intervals.icu, for every phone using the account.
 */
export function confirmRemoveSource(
  t: TFunction,
  kind: FfiSourceKind,
  onConfirm: () => void,
  endsRemoteAccess = false
): void {
  confirmAction({
    title: t('sources.removeTitle', { name: t(SOURCE_NAME_KEY[kind]) }),
    message: withRemovalEffects(t, kind, t('sources.removeMessage'), endsRemoteAccess),
    confirmLabel: t('common.remove'),
    cancelLabel: t('common.cancel'),
    destructive: true,
    onConfirm,
  });
}
