/**
 * The top of a section's card in its map sheet, which is what Peek shows: the name, tap to
 * rename, with Accept beside it while the section is offered, the date line, and one line of the
 * distance, the climbing, the grades, the traversals and the best time, then each direction's
 * average. The kept state and the lift flag are words beside the date line.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useMetricSystem, useTheme } from '@/shared/app';
import { MapSheetCardCloseSpace } from '@/shared/app/MapSheetCards';
import { Button, HeroStatsRow } from '@/shared/ui';
import { heroPeekStyles } from '@/shared/ui/DetailHero';
import { FitText } from '@/shared/ui/FitText';
import { PressTarget } from '@/shared/ui/PressTarget';
import { Icon } from '@/shared/ui/Icon';
import { SectionNameEditor } from './SectionNameEditor';
import { DirectionAverages } from './DirectionAverages';
import type { AttemptBasis } from '@/features/routes/lib/attemptBasis';
import { type MaterialIconName } from '@/shared/activity/activityUtils';
import { sectionElevation } from '@/features/routes/lib/sectionElevation';
import {
  detailDateLine,
  detailPeekStats,
  sectionStatusWords,
} from '@/features/routes/lib/detailPeek';
import { sectionGradeStats } from '@/features/routes/lib/heroStats';
import type { SectionActionChips } from '@/features/routes/lib/sectionActionChips';
import type { NameSaveOutcome } from '@/features/routes/lib/sectionRenameFailure';
import { iconSize, slopToMinTapTarget, spacing, themePalette, typography } from '@/theme';
import type { DirectionStats, FrequentSection } from '@/types';
import type { Period } from '@/shared/app/period';

/** The separator a Peek line draws between its parts. */
const PEEK_SEPARATOR = ' · ';

export interface SectionHeaderProps {
  section: FrequentSection;
  activityColor: string;
  iconName: MaterialIconName;
  /** Traversals the chart plots, absent until the lap times are read. */
  activityCount?: number | undefined;
  /** The sport the chart plots, which the date line names when it narrows the count. */
  scopeSport?: string | undefined;
  /** Sports the read offers over the range; the sport is named past one. */
  sportsOffered?: number | undefined;
  /** The range the count is over, left off for all time. */
  scopeRange?: Period | undefined;
  /** The fastest traversal's time, in seconds, absent until the lap times are read. */
  bestTimeSecs?: number | undefined;
  bestTimeIsRecord?: boolean | undefined;
  /** The first and the last traversal in the range. */
  firstDate?: Date | null | undefined;
  lastDate?: Date | null | undefined;
  /** Each direction's stats, read with the attempts; the averages draw once one is read. */
  forwardStats?: DirectionStats | null | undefined;
  reverseStats?: DirectionStats | null | undefined;
  /** What the averages read as, the basis the chart plots on. */
  basis?: AttemptBasis | undefined;
  /** Which kept state shows, as `sectionActionChips` decides it. */
  chips?: SectionActionChips | undefined;
  /** Some laps of some activity are excluded, not the whole activity. */
  partlyExcluded?: boolean | undefined;
  /** The committed name override, which takes precedence over `section.name`. */
  customName: string | null;
  /** Take the detector's lift flag off. Absent leaves the badge inert. */
  onUnflagLift?: (() => void) | undefined;
  /** Called with the typed name, untrimmed, when the rename is saved. */
  onSaveName: (name: string) => Promise<NameSaveOutcome>;
  /** Keeps an offered section. Absent when the section is not offered. */
  onAccept?: (() => void) | undefined;
}

/** The name a section's card shows and its screen is titled with: the rename, its own, its id. */
export function sectionHeroName(
  section: Pick<FrequentSection, 'id' | 'name'>,
  customName: string | null | undefined
): string {
  return customName ?? section.name ?? section.id;
}

export function SectionHeader({
  section,
  activityColor,
  iconName,
  activityCount,
  scopeSport,
  sportsOffered = 0,
  scopeRange,
  bestTimeSecs,
  bestTimeIsRecord,
  firstDate = null,
  lastDate = null,
  forwardStats = null,
  reverseStats = null,
  basis = 'time',
  chips,
  partlyExcluded = false,
  customName,
  onUnflagLift,
  onSaveName,
  onAccept,
}: SectionHeaderProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  const peek = {
    kind: 'section' as const,
    distanceMeters: section.distanceMeters,
    elevation: sectionElevation(section),
    scope: {
      count: activityCount,
      sport: scopeSport,
      sportsOffered,
      range: scopeRange ?? 'all',
    },
    bestTimeSecs,
    bestTimeIsRecord,
    firstDate,
    lastDate,
  };
  const dateLine = detailDateLine(peek, t);
  const statusWords = chips ? sectionStatusWords(chips, partlyExcluded, t) : [];

  return (
    <View testID="section-card-peek" style={heroPeekStyles.peek}>
      <SectionNameEditor
        onSurface
        name={sectionHeroName(section, customName)}
        startText={customName || section.name || ''}
        iconName={iconName}
        activityColor={activityColor}
        onSaveName={onSaveName}
        accessory={
          onAccept ? (
            <View style={styles.nameAccessory}>
              <Button
                testID="section-accept-button"
                variant="secondary"
                size="sm"
                label={t('sections.acceptSection')}
                onPress={onAccept}
                icon="check-circle-outline"
              />
              <MapSheetCardCloseSpace />
            </View>
          ) : (
            <MapSheetCardCloseSpace />
          )
        }
      />
      {dateLine || statusWords.length > 0 || section.isLift ? (
        <View style={styles.dateRow}>
          {dateLine ? (
            <FitText
              testID="section-card-date-line"
              style={[heroPeekStyles.dateLine, { color: palette.textSecondary }]}
            >
              {dateLine}
            </FitText>
          ) : null}
          {statusWords.map((word) => (
            <Text
              key={word.testID}
              testID={word.testID}
              style={[heroPeekStyles.dateLine, { color: palette.textSecondary }]}
            >
              {PEEK_SEPARATOR}
              {word.text}
            </Text>
          ))}
          {section.isLift ? (
            <PressTarget
              style={styles.liftState}
              testID="section-lift-state"
              accessibilityRole="button"
              accessibilityLabel={t('sections.notLift')}
              onPress={onUnflagLift}
              disabled={!onUnflagLift}
              hitSlop={liftStateSlop}
            >
              <Text style={[heroPeekStyles.dateLine, { color: palette.textSecondary }]}>
                {PEEK_SEPARATOR}
                {t('sections.liftGround')}
              </Text>
              {onUnflagLift ? (
                <Icon
                  name="close"
                  size={iconSize.sm}
                  color={palette.textSecondary}
                  testID="section-lift-unflag"
                />
              ) : null}
            </PressTarget>
          ) : null}
        </View>
      ) : null}
      <HeroStatsRow
        onSurface
        testID="section-detail-stats"
        stats={[...detailPeekStats(peek, t, isMetric), ...sectionGradeStats(section, t)]}
      />
      <DirectionAverages forwardStats={forwardStats} reverseStats={reverseStats} basis={basis} />
    </View>
  );
}

const LIFT_STATE_HEIGHT = typography.caption.lineHeight;
const liftStateSlop = slopToMinTapTarget(LIFT_STATE_HEIGHT);

const styles = StyleSheet.create({
  nameAccessory: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  // The date line and the kept state share one wrapping row, so a flagged or pinned section
  // costs the peek no line of its own.
  dateRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  liftState: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
});
