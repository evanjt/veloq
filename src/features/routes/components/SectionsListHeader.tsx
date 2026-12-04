import { listCountLabel, SECTION_COUNT_KEYS } from '@/features/routes/lib/listCountLabel';
import React, { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { Button, InlineNotice, type SelectOption } from '@/shared/ui';
import type { NoticeTone } from '@/shared/ui/noticePalette';
import { useTheme } from '@/shared/app';
import { colors, darkColors, spacing, typography } from '@/theme';
import { isElevationHold, type DetectionHold } from '@/features/routes/hooks/useDetectionHold';
import {
  changedFromDefault,
  type SectionHideFlags,
  type SectionsSortOption,
} from '@/features/routes/lib/routesScreenQuery';
import type { ElevationBackfillState } from '@/features/routes/hooks/useElevationBackfill';
import type { CUTOVER_FAILURE_KEYS } from '@/features/routes/lib/cutoverPhaseKeys';
import { CatalogueListHeader } from './CatalogueListHeader';
import { SectionsListFiltersBar } from './SectionsListFiltersBar';

type CutoverFailure = (typeof CUTOVER_FAILURE_KEYS)[keyof typeof CUTOVER_FAILURE_KEYS];

interface SectionStatusLine {
  id: 'cutover-failed' | 'detection-paused' | 'elevation-backfill';
  tone: NoticeTone;
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  text: string;
}

interface SectionStatusInput {
  detectionHold: DetectionHold;
  cutoverFailure: CutoverFailure | null;
  elevationBackfill: ElevationBackfillState | undefined;
}

/**
 * What the list has to say about detection, the line that matters most first: a rebuild that
 * failed, then a hold on detection, then the elevation download behind it.
 */
function sectionStatusLines(
  t: TFunction,
  { detectionHold, cutoverFailure, elevationBackfill }: SectionStatusInput
): SectionStatusLine[] {
  // A queue nothing is working on ends on the network, so the hold line sizes
  // it and says what lifts it. An engine that could not answer leaves the
  // count null, and the unsized sentence stands rather than a bare number.
  const waitingCount =
    detectionHold === 'elevation-waiting' &&
    elevationBackfill != null &&
    elevationBackfill.remaining !== null &&
    elevationBackfill.remaining > 0
      ? elevationBackfill.remaining
      : null;

  // A pass reports itself; at rest the durable count is what is owed. A null
  // count is an engine that could not answer and must not read as finished.
  // The hold line carries the count while it waits, so this line would repeat it.
  const elevationLine =
    !elevationBackfill || waitingCount !== null
      ? null
      : elevationBackfill.isRunning
        ? t('settings.elevationBackfillProgress', {
            completed: elevationBackfill.completed,
            total: elevationBackfill.total,
          })
        : elevationBackfill.remaining !== null && elevationBackfill.remaining > 0
          ? t('settings.elevationBackfillOutstanding', { count: elevationBackfill.remaining })
          : null;

  const lines: SectionStatusLine[] = [];
  if (cutoverFailure !== null) {
    lines.push({
      id: 'cutover-failed',
      tone: 'error',
      icon: 'alert-circle-outline',
      text: t(cutoverFailure.status),
    });
  }
  if (detectionHold !== null) {
    lines.push({
      id: 'detection-paused',
      tone: 'neutral',
      icon: 'pause-circle-outline',
      text:
        detectionHold === 'elevation-paused'
          ? t('sections.detectionHeldElevationPaused')
          : waitingCount !== null
            ? t('sections.detectionHeldElevationWaiting', { count: waitingCount })
            : isElevationHold(detectionHold)
              ? t('sections.detectionPausedElevation')
              : t('sections.detectionPaused'),
    });
  }
  if (elevationLine !== null) {
    lines.push({
      id: 'elevation-backfill',
      tone: 'neutral',
      icon: 'elevation-rise',
      text: elevationLine,
    });
  }
  return lines;
}

/** The first status as one notice, the rest under it once it is tapped. */
function SectionsStatusNotice({ lines }: { lines: readonly SectionStatusLine[] }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [first, ...rest] = lines;
  if (first === undefined) return null;
  return (
    <InlineNotice
      testID="sections-status"
      tone={first.tone}
      icon={first.icon}
      title={first.text}
      detail={
        rest.length === 0 ? null : expanded ? rest.map((line) => line.text) : t('common.showMore')
      }
      {...(rest.length > 0 && { onPress: () => setExpanded((open) => !open) })}
      style={styles.notice}
    />
  );
}

interface SectionsListHeaderProps {
  searchQuery: string;
  onSearchChange: (text: string) => void;
  displaySectionCount: number;
  shownSectionCount?: number;
  unacceptedAutoCount: number;
  acceptedAutoCount: number;
  acceptAllResult: number | null;
  /** Why the engine is refusing to detect, or null when it is not. */
  detectionHold: DetectionHold;
  /** The settled failure of the section rebuild, or null when it has not failed. */
  cutoverFailure?: CutoverFailure | null | undefined;
  /** The elevation download this page reports for the length of the migration. */
  elevationBackfill?: ElevationBackfillState | undefined;
  onAcceptAll: () => void;
  sportOptions: readonly string[];
  sportType: string | undefined;
  onSportChange?: ((next: string | undefined) => void) | undefined;
  /** The sort, offered only when the list has more than one row to order. */
  sort: {
    value: SectionsSortOption;
    options: readonly SelectOption<SectionsSortOption>[];
    onChange: (next: SectionsSortOption) => void;
  } | null;
  customCount: number;
  removedCount: number;
  hiddenFilters: SectionHideFlags;
  onFilterPress: (filterType: keyof SectionHideFlags) => void;
}

export function SectionsListHeader({
  searchQuery,
  onSearchChange,
  displaySectionCount,
  shownSectionCount,
  unacceptedAutoCount,
  acceptedAutoCount,
  acceptAllResult,
  detectionHold,
  cutoverFailure = null,
  elevationBackfill,
  onAcceptAll,
  sportOptions,
  sportType,
  onSportChange,
  sort,
  customCount,
  removedCount,
  hiddenFilters,
  onFilterPress,
}: SectionsListHeaderProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [filtersOpen, setFiltersOpen] = useState(false);

  const lines = sectionStatusLines(t, { detectionHold, cutoverFailure, elevationBackfill });
  const offersFilters =
    customCount > 0 || removedCount > 0 || (unacceptedAutoCount > 0 && acceptedAutoCount > 0);
  const filtersSet = changedFromDefault(hiddenFilters);

  return (
    <CatalogueListHeader
      kind="sections"
      searchQuery={searchQuery}
      onSearchChange={onSearchChange}
      searchPlaceholder={t('routes.searchSections')}
      countLabel={listCountLabel(
        t,
        SECTION_COUNT_KEYS,
        shownSectionCount ?? displaySectionCount,
        displaySectionCount
      )}
      sportOptions={sportOptions}
      sportType={sportType}
      onSportChange={onSportChange}
      sort={sort}
      trailing={
        <>
          {offersFilters ? (
            <Button
              testID="sections-filters"
              variant="secondary"
              size="sm"
              icon="filter-variant"
              expanded={filtersOpen}
              accessibilityLabel={t(filtersOpen ? 'feed.filter.hide' : 'feed.filter.show')}
              label={
                filtersSet > 0
                  ? t('routes.filtersCount', { number: filtersSet })
                  : t('routes.filters')
              }
              onPress={() => setFiltersOpen((open) => !open)}
            />
          ) : null}
          {unacceptedAutoCount > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              onPress={onAcceptAll}
              icon="pin-outline"
              label={t('sections.acceptAllSections')}
            />
          ) : null}
          {acceptAllResult !== null ? (
            <Text style={[styles.result, isDark && styles.resultDark]}>
              {t('sections.acceptedCount', { count: acceptAllResult })}
            </Text>
          ) : null}
        </>
      }
    >
      {offersFilters && filtersOpen ? (
        <SectionsListFiltersBar
          customCount={customCount}
          hiddenFilters={hiddenFilters}
          onFilterPress={onFilterPress}
          trueDisabledCount={removedCount}
          unacceptedAutoCount={unacceptedAutoCount}
          acceptedAutoCount={acceptedAutoCount}
        />
      ) : null}
      <SectionsStatusNotice lines={lines} />
    </CatalogueListHeader>
  );
}

const styles = StyleSheet.create({
  notice: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.xs,
  },
  result: {
    fontSize: typography.label.fontSize,
    color: colors.textSecondary,
  },
  resultDark: {
    color: darkColors.textSecondary,
  },
});
