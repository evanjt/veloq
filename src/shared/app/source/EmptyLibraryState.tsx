/**
 * An empty library, said once for every tab that draws it.
 *
 * The title and the two actions are the same wherever the athlete is: record
 * an activity, and add a source while none is connected. The body names where
 * activities come from, by the sources the library holds.
 */

import React from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { FfiSourceKind } from 'veloqrs';

import { navigateTo } from '@/shared/app/navigation';
import { openAddSource } from '@/shared/app/openAddSource';
import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';
import { EmptyState } from '@/shared/ui/EmptyState';

import { useLibraryOrigin, type LibraryOrigin } from './useLibraryOrigin';

/** The connected sources that are read from somewhere else. */
function readSources(origin: LibraryOrigin): FfiSourceKind[] {
  return [
    origin.intervals && FfiSourceKind.Intervals,
    origin.garmin && FfiSourceKind.Garmin,
    origin.healthConnect && FfiSourceKind.HealthConnect,
    origin.appleHealth && FfiSourceKind.AppleHealth,
  ].filter((kind): kind is FfiSourceKind => kind !== false);
}

/** Where a library's activities come from, named by the sources it holds. */
function emptyBody(t: TFunction, sources: readonly FfiSourceKind[]) {
  const [only, ...others] = sources;
  if (only === undefined) return t('feed.emptyLibrary.emptyBodyLocal');
  if (others.length > 0) return t('feed.emptyLibrary.emptyBodySources');
  if (only === FfiSourceKind.Intervals) return t('feed.emptyLibrary.emptyBody');
  if (only === FfiSourceKind.Garmin) return t('feed.emptyLibrary.emptyBodyGarmin');
  return t('feed.emptyLibrary.emptyBodyHealth', { source: t(SOURCE_NAME_KEY[only]) });
}

export function EmptyLibraryState({
  variant,
  testID,
  onTakeTour,
}: {
  variant?: 'compact' | undefined;
  testID?: string | undefined;
  /** Offered in place of Add a source once a source is connected. */
  onTakeTour?: (() => void) | null | undefined;
}) {
  const sources = readSources(useLibraryOrigin());
  const { t } = useTranslation();
  return (
    <EmptyState
      {...(variant ? { variant } : {})}
      {...(testID ? { testID } : {})}
      icon="inbox-outline"
      title={t('feed.emptyLibrary.emptyTitle')}
      description={emptyBody(t, sources)}
      actionLabel={t('feed.emptyLibrary.record')}
      onAction={() => navigateTo('/record')}
      {...(sources.length === 0
        ? {
            secondaryActionLabel: t('feed.emptyLibrary.addSource'),
            onSecondaryAction: openAddSource,
          }
        : onTakeTour
          ? {
              secondaryActionLabel: t('whatsNew.tourOfferOpen'),
              onSecondaryAction: onTakeTour,
            }
          : {})}
    />
  );
}
