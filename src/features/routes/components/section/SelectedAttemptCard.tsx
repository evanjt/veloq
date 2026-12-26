/**
 * The selected attempt under the performance chart. The panel decides which
 * attempt it is, so the card is never empty: this activity, else the most
 * recent attempt, until another one is chosen on the plot.
 *
 * On the left the name, with the reticle when it is this activity, then the
 * date and direction. On the right the attempt's figure in the basis the chart
 * plots on, with its standing against the record from the engine. The whole
 * summary row opens the attempt, with a chevron, unless it is this activity.
 * Beneath the name the meta line carries the date, direction, the rank among the
 * direction's counted efforts when the engine gave one, the time and the power.
 * Under it one line: Show on map and Compare as compact buttons and a menu
 * holding its laps when it lapped the section, Use as reference, and Exclude or
 * Include. The menu's enabled entries are also actions on the row.
 */

import { useMetricSystem } from '@/shared/app';
import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useMapSheetCard } from '@/shared/app/MapSheetHost';
import { focusOnMap } from '@/shared/app/mapSelection';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { formatDuration, formatPower, formatShortDateWithYear } from '@/shared/format/format';
import { ChartMarkKey } from '@/shared/charts';
import {
  formatAttemptHeadline,
  markEstimated,
  type AttemptBasis,
} from '@/features/routes/lib/attemptBasis';
import { directionColour } from '@/features/routes/lib/directionColour';
import { formatEffortRank } from '@/features/routes/lib/sectionProgress';
import { scatterStanding, scatterStandingText } from '@/features/routes/lib/scatterMarks';
import { iconSize, layout, type Palette, spacing, themedStyles, typography } from '@/theme';
import type { ActivityType, PerformanceDataPoint } from '@/types';
import type { FfiRecordStep } from 'veloqrs';
import { Badge, Button, Divider, GoldTrophy, IconButton, Row, Stack, Txt } from '@/shared/ui';
import { accessibleActions } from '@/shared/ui/accessibleActions';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { NameText } from '@/shared/ui/NameText';

interface SelectedAttemptCardProps {
  attempt: PerformanceDataPoint;
  /** The attempt on the grade-adjusted scale, while the plot is on it. */
  adjusted?: PerformanceDataPoint | undefined;
  isDark: boolean;
  activityType: ActivityType;
  /** What the figure and its standing read as, the basis the chart plots on. */
  basis: AttemptBasis;
  /** This activity, the one the screen was opened from, which has nowhere to open. */
  thisActivityId?: string | undefined;
  /** The record's progression in the attempt's direction, for the gain a new record made. */
  progression: readonly FfiRecordStep[];
  /** Every time stream is read, so the best attempt is the record. */
  recordsSettled: boolean;
  referenceActivityId?: string | undefined;
  /** The reference was picked by the athlete, so it can be reset. An engine pick cannot. */
  referenceChosen?: boolean | undefined;
  onSetAsReference?: ((activityId: string) => void) | undefined;
  onExcludeActivity?: ((activityId: string) => void) | undefined;
  onIncludeActivity?: ((activityId: string) => void) | undefined;
  /** Opens the section's laps at this attempt's activity, offered when it lapped the section. */
  onOpenLaps?: ((activityId: string) => void) | undefined;
  /** Draws Ahead or behind against this attempt, a view only. Offered when it has a delta curve. */
  onCompare?: ((activityId: string) => void) | undefined;
  /** The attempt Ahead or behind is measured against now. */
  comparedActivityId?: string | undefined;
  /** How many efforts the attempt's direction counts over the range, for its rank ("2nd of 6"). */
  rankTotal?: number | undefined;
}

export function SelectedAttemptCard({
  attempt,
  adjusted,
  isDark,
  activityType,
  basis,
  thisActivityId,
  progression,
  recordsSettled,
  referenceActivityId,
  referenceChosen,
  onSetAsReference,
  onExcludeActivity,
  onIncludeActivity,
  onOpenLaps,
  onCompare,
  comparedActivityId,
  rankTotal,
}: SelectedAttemptCardProps) {
  const { t } = useTranslation();
  const openDetail = useOpenDetail();
  const mapCard = useMapSheetCard();
  const isMetric = useMetricSystem();
  const styles = themedStyles(makeStyles, isDark);
  const [menuOpen, setMenuOpen] = useState(false);

  const activityId = attempt.activityId;
  const lapCount = attempt.lapCount ?? 0;
  const direction = attempt.direction === 'reverse' ? 'reverse' : 'forward';
  const isThisActivity = thisActivityId !== undefined && activityId === thisActivityId;
  const isRecord = recordsSettled && attempt.isBest === true && attempt.isExcluded !== true;
  const isReference = activityId === referenceActivityId;
  const axis = basis === 'time' ? 'time' : 'speed';
  const standing =
    attempt.outsideDistanceBand === true
      ? t('sections.legendOutsideBand')
      : recordsSettled
        ? scatterStandingText(
            scatterStanding(attempt, progression, axis),
            axis,
            activityType,
            isMetric,
            t
          )
        : null;
  const headline = markEstimated(
    formatAttemptHeadline(basis, attempt.sectionTime, attempt.speed, isMetric, attempt.speedPace),
    attempt.estimated,
    t
  );
  const avgPower = attempt.avgPower;
  const power =
    avgPower != null && Number.isFinite(avgPower) && avgPower > 0 ? formatPower(avgPower) : null;
  const rankText =
    attempt.rank != null && rankTotal != null ? formatEffortRank(attempt.rank, rankTotal, t) : null;
  const meta = [
    formatShortDateWithYear(attempt.date),
    t(direction === 'reverse' ? 'sections.reverse' : 'sections.forward'),
    rankText,
    basis !== 'time' && attempt.sectionTime != null
      ? markEstimated(formatDuration(attempt.sectionTime), attempt.estimated, t)
      : null,
    power,
  ].filter((part): part is string => !!part);
  const adjustedLine = adjusted
    ? t('sections.gradeAdjustedFigure', {
        figure: formatAttemptHeadline(
          basis,
          adjusted.sectionTime,
          adjusted.speed,
          isMetric,
          adjusted.speedPace
        ),
      })
    : null;
  const summary = [
    isThisActivity ? t('sections.legendThisActivity') : null,
    isRecord ? t('sections.legendRecord') : null,
    attempt.activityName,
    ...meta,
    headline,
    standing,
    adjustedLine,
    adjustedLine === null ? null : t('experimental.beta'),
  ]
    .filter((part): part is string => !!part)
    .join(', ');

  const canOpen = !isThisActivity;
  const canAct = attempt.isExcluded !== true;
  const menu: MenuPopupAction[] = [];
  if (lapCount > 1 && onOpenLaps) {
    menu.push({
      key: 'laps',
      label: t('sections.lapsCount', { count: lapCount }),
      onPress: () => onOpenLaps(activityId),
    });
  }
  if (onSetAsReference && canAct) {
    // An engine pick stays disabled: the grouping would choose it again on a reset.
    const referenceLabel = isReference
      ? referenceChosen
        ? t('sections.resetReference')
        : t('sections.legendReference')
      : t('sections.setAsReference');
    menu.push({
      key: 'reference',
      label: referenceLabel,
      disabled: isReference && referenceChosen !== true,
      onPress: () => onSetAsReference(activityId),
    });
  }
  if (!canAct && onIncludeActivity) {
    menu.push({
      key: 'include',
      label: t('sections.attemptInclude'),
      onPress: () => onIncludeActivity(activityId),
    });
  } else if (canAct && onExcludeActivity) {
    menu.push({
      key: 'exclude',
      label: t('sections.attemptExclude'),
      onPress: () => onExcludeActivity(activityId),
    });
  }
  const rowActionList = menu
    .filter((entry) => entry.disabled !== true)
    .map((entry) => ({ name: entry.key, label: entry.label, run: entry.onPress }));
  const rowActions = accessibleActions(rowActionList);
  const isCompared = activityId === comparedActivityId;
  const showCompare = onCompare !== undefined && canAct;
  const hasLine = mapCard !== null || showCompare || menu.length > 0;

  const summaryRow = (
    <Stack row fill align="start" justify="between" gap="sm">
      <View style={styles.left}>
        <View style={styles.nameRow}>
          {isThisActivity ? (
            <ChartMarkKey mark="reticle" testID="selected-attempt-this-activity" />
          ) : null}
          {isRecord ? (
            <GoldTrophy
              testID="selected-attempt-record"
              size={iconSize.xs}
              shine={attempt.isRecentBest === true}
            />
          ) : null}
          <NameText style={styles.name}>{attempt.activityName}</NameText>
        </View>
        <Txt role="caption" tone="secondary">
          {meta.join(' · ')}
        </Txt>
        {adjustedLine ? (
          <Stack row align="center" gap="xs" wrap>
            <Txt testID="selected-attempt-adjusted" role="caption" tone="secondary">
              {adjustedLine}
            </Txt>
            <Badge tone="neutral" size="sm" text={t('experimental.beta')} isDark={isDark} />
          </Stack>
        ) : null}
      </View>
      <View style={styles.right}>
        <Text
          testID="selected-attempt-value"
          style={[styles.value, { color: directionColour(direction, isDark) }]}
        >
          {headline}
        </Text>
        {standing ? (
          <Txt
            testID="selected-attempt-standing"
            role={isRecord ? 'captionBold' : 'caption'}
            tone="secondary"
            style={isRecord ? styles.record : undefined}
          >
            {standing}
          </Txt>
        ) : null}
      </View>
    </Stack>
  );

  return (
    <View>
      <Divider space="sm" />
      <View testID="selected-attempt-card" style={styles.card}>
        {canOpen ? (
          <Row
            behaviour="navigate"
            inset="none"
            testID="selected-attempt-open"
            accessibilityLabel={`${summary}, ${t('sections.attemptOpen')}`}
            actions={rowActionList}
            onPress={() => openDetail({ kind: 'activity', id: activityId })}
          >
            {summaryRow}
          </Row>
        ) : (
          <View
            testID="selected-attempt-open"
            accessible
            accessibilityLabel={summary}
            {...rowActions}
            style={styles.openRow}
          >
            {summaryRow}
          </View>
        )}
        {hasLine ? (
          <Stack row align="center" gap="sm" wrap style={styles.actions}>
            {mapCard ? (
              <Button
                variant="secondary"
                size="sm"
                icon="map-outline"
                label={t('sections.showOnMap')}
                accessibilityLabel={`${t('sections.showOnMap')}, ${attempt.activityName}`}
                onPress={() =>
                  focusOnMap(mapCard.hostKey, mapCard.index, { kind: 'effort', id: activityId })
                }
                testID="selected-attempt-show-on-map"
              />
            ) : null}
            {showCompare ? (
              <Button
                variant="secondary"
                size="sm"
                icon="compare-horizontal"
                label={t('sections.attemptCompare')}
                disabled={isCompared}
                onPress={() => onCompare(activityId)}
                testID="selected-attempt-compare"
              />
            ) : null}
            {menu.length > 0 ? (
              <View style={styles.menu}>
                <MenuPopup
                  title={t('activity.moreActions')}
                  entries={menu}
                  visible={menuOpen}
                  onDismiss={() => setMenuOpen(false)}
                >
                  <IconButton
                    testID="selected-attempt-menu"
                    accessibilityLabel={t('activity.moreActions')}
                    onPress={() => setMenuOpen(true)}
                  >
                    <IconButton.Glyph name="dots-vertical" />
                  </IconButton>
                </MenuPopup>
              </View>
            ) : null}
          </Stack>
        ) : null}
      </View>
    </View>
  );
}

const makeStyles = (palette: Palette) =>
  StyleSheet.create({
    card: {
      padding: spacing.sm,
    },
    left: {
      flex: 1,
    },
    nameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.xs,
      marginBottom: spacing.xxs,
    },
    name: {
      ...typography.bodyCompactBold,
      color: palette.textPrimary,
      flexShrink: 1,
    },
    right: {
      alignItems: 'flex-end',
      flexShrink: 0,
      maxWidth: '50%',
    },
    value: {
      ...typography.pillValue,
    },
    record: {
      color: palette.achievementText,
    },
    openRow: {
      minHeight: layout.minTapTarget,
      justifyContent: 'center',
    },
    actions: {
      marginTop: spacing.sm,
    },
    menu: {
      marginLeft: 'auto',
    },
  });
