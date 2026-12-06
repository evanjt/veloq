/**
 * The top of a section's card in its map sheet, which is what Peek shows: the name, tap to
 * rename, with Accept beside it while the section is offered, the date line, and one line of the
 * distance, the climbing, the grades, the traversals and the best time, then each direction's
 * best and average. The kept state and the lift flag are words beside the date line.
 */

import type { SectionDirection } from './DirectionCue';
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useMetricSystem, useTheme } from '@/shared/app';
import { MapSheetCardCloseSpace } from '@/shared/app/MapSheetCards';
import { Button, HeroDateLine, HeroPeek, HeroStatsRow, Stack } from '@/shared/ui';
import { stackStyle } from '@/shared/ui/Stack';
import { PressTarget } from '@/shared/ui/PressTarget';
import { Icon } from '@/shared/ui/Icon';
import { SectionNameEditor } from './SectionNameEditor';
import { DirectionLines } from './DirectionLines';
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
import { iconSize, slopToMinTapTarget, themePalette, typography } from '@/theme';
import type { FrequentSection } from '@/types';
import type { FfiDirectionLine } from 'veloqrs';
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
  /** The first and the last traversal in the range. */
  firstDate?: Date | null | undefined;
  lastDate?: Date | null | undefined;
  /** Each direction's best and average, read with the attempts; a line draws once one is read. */
  forwardLine?: FfiDirectionLine | null | undefined;
  reverseLine?: FfiDirectionLine | null | undefined;
  /** What the lines read as, the basis the chart plots on. */
  basis?: AttemptBasis | undefined;
  /** Called with the record's activity when a direction's PR is pressed. */
  onShowRecord?: ((activityId: string, direction: SectionDirection) => void) | undefined;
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
  firstDate = null,
  lastDate = null,
  forwardLine = null,
  reverseLine = null,
  basis = 'time',
  onShowRecord,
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
    firstDate,
    lastDate,
  };
  const dateLine = detailDateLine(peek, t);
  const statusWords = chips ? sectionStatusWords(chips, partlyExcluded, t) : [];

  return (
    <HeroPeek testID="section-card-peek">
      <SectionNameEditor
        onSurface
        name={sectionHeroName(section, customName)}
        startText={customName || section.name || ''}
        iconName={iconName}
        activityColor={activityColor}
        onSaveName={onSaveName}
        accessory={
          onAccept ? (
            <Stack row gap="xs">
              <Button
                testID="section-accept-button"
                variant="secondary"
                size="sm"
                label={t('sections.acceptSection')}
                onPress={onAccept}
                icon="check-circle-outline"
              />
              <MapSheetCardCloseSpace />
            </Stack>
          ) : (
            <MapSheetCardCloseSpace />
          )
        }
      />
      {dateLine || statusWords.length > 0 || section.isLift ? (
        <View style={styles.dateRow}>
          {dateLine ? (
            <HeroDateLine testID="section-card-date-line">{dateLine}</HeroDateLine>
          ) : null}
          {statusWords.map((word) => (
            <HeroDateLine key={word.testID} testID={word.testID} fit={false}>
              {PEEK_SEPARATOR}
              {word.text}
            </HeroDateLine>
          ))}
          {section.isLift ? (
            // press-area: a status badge that clears the lift flag
            <PressTarget
              style={LIFT_STATE}
              testID="section-lift-state"
              accessibilityRole="button"
              accessibilityLabel={t('sections.notLift')}
              onPress={onUnflagLift}
              disabled={!onUnflagLift}
              hitSlop={liftStateSlop}
            >
              <HeroDateLine fit={false}>
                {PEEK_SEPARATOR}
                {t('sections.liftGround')}
              </HeroDateLine>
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
      <DirectionLines
        forwardLine={forwardLine}
        reverseLine={reverseLine}
        basis={basis}
        onShowRecord={onShowRecord}
      />
    </HeroPeek>
  );
}

const LIFT_STATE_HEIGHT = typography.caption.lineHeight;
const liftStateSlop = slopToMinTapTarget(LIFT_STATE_HEIGHT);
const LIFT_STATE = stackStyle({ row: true, gap: 'xs' });

const styles = StyleSheet.create({
  // The date line and the kept state share one wrapping row, so a flagged or pinned section
  // costs the peek no line of its own.
  dateRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
});
