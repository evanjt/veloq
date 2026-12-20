/**
 * Section row: a section's polyline preview and its stats. It draws the polyline its page carries.
 */

import React, { memo, useCallback, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { useTheme, useMetricSystem } from '@/shared/app';
import { useTranslation } from 'react-i18next';
import { iconSize, spacing, themePalette } from '@/theme';
import { SportIcons } from '@/shared/activity/SportIcons';
import { normaliseTrackPoints } from '@/shared/ui/TrackPreview';
import { TrackMetaTag, TrackMetaText, TrackRow } from '@/shared/ui/TrackRow';
import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import type { AccessibleAction } from '@/shared/ui/accessibleActions';
import {
  formatDistance,
  formatElevation,
  formatRelativeDate,
  epochDayKeyUtc,
} from '@/shared/format/format';
import {
  addsContext,
  areaLabel,
  leadsWithCues,
  ROW_STYLE_TEXT,
  sectionKind,
} from '@/features/routes/lib/sectionRowStyle';
import type { SectionRowStyle } from '@/features/settings';
import type { Section } from '@/types';
import type { SectionArea } from 'veloqrs';
import { Icon } from '@/shared/ui/Icon';
import { Badge } from '@/shared/ui/Badge';

interface SectionRowProps {
  section: Section;
  /** Whether this section is disabled/hidden */
  isDisabled?: boolean | undefined;
  /** Distance from user's current location in meters */
  distanceFromUser?: number | null | undefined;
  onPress?: ((id: string) => void) | undefined;
  /** What a swipe over the row does, offered to a screen reader on the row itself. */
  actions?: readonly AccessibleAction[] | undefined;
  /** Developer-only row style for a section with no typed name; absent reads as today's row. */
  rowStyle?: SectionRowStyle | undefined;
  /** The engine's area read for this section; the styles other than today's read it. */
  area?: SectionArea | undefined;
}

export const SectionRow = memo(function SectionRow({
  section,
  isDisabled,
  distanceFromUser,
  onPress,
  actions,
  rowStyle = 'today',
  area,
}: SectionRowProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = themePalette(isDark);
  const isMetric = useMetricSystem();

  const elevation =
    section.elevationM != null
      ? { metres: section.elevationM, direction: section.elevationIsLoss ? 'loss' : 'gain' }
      : undefined;

  // The page the list reads carries every row's polyline, so a row draws what it
  // was given and reads nothing. Twelve mounted rows each fetching their own was
  // twelve synchronous reads and decodes in one microtask, on every sections
  // event. An empty one draws no preview rather than going to the engine for it.
  const polyline = section.polyline?.length ? section.polyline : undefined;

  const handlePress = useCallback(() => {
    onPress?.(section.id);
  }, [onPress, section.id]);

  // The section's own polyline only, not its activities' traces, so the
  // thumbnail is the section's geometry.
  const previewPoints = useMemo(() => normaliseTrackPoints(polyline ?? []), [polyline]);

  const distanceText = formatDistance(section.distanceMeters, isMetric);
  const elevationText = elevation ? formatElevation(elevation.metres, isMetric) : null;
  const proximityText =
    distanceFromUser != null && Number.isFinite(distanceFromUser)
      ? t('sections.distanceAway', { distance: formatDistance(distanceFromUser, isMetric) })
      : null;
  // The marker is drawn only for a link the card found, so only that is spoken.
  const wellnessLinkWord =
    section.wellnessLink === 'found' ? t('sections.wellnessLinkFound') : null;
  const countLabel = t('sections.traversalsCount', { count: section.visitCount });
  // The trend badge is drawn only for a non-zero trend, so only that is spoken,
  // in the words the badge itself carries.
  const trendWord =
    section.trend != null && section.trend !== 0
      ? t(section.trend > 0 ? 'sections.trendingFaster' : 'sections.trendingSlower')
      : null;
  // The row is one element: on iOS the badges inside it are unreachable, so
  // their text is read here. An unnamed section draws no name and speaks none.
  const accessibilityLabel = composeAccessibilityLabel(
    section.name,
    distanceText,
    elevationText &&
      `${t(elevation?.direction === 'loss' ? 'a11y.elevationLoss' : 'sections.elevationGain')} ${elevationText}`,
    proximityText,
    section.sectionType === 'custom' && t('routes.custom'),
    isDisabled && t('sections.disabled'),
    section.latestIsRecord && t('sections.latestIsRecord'),
    wellnessLinkWord,
    trendWord,
    countLabel
  );

  // A typed name keeps the title in every style, and a row the engine has not read stays as it was.
  const restyled = area !== undefined && !area.hasTypedName && rowStyle !== 'today';
  const cuesLead = restyled && leadsWithCues(rowStyle);
  const kind = sectionKind(section.klass);
  const title = cuesLead ? ROW_STYLE_TEXT.title(kind, distanceText) : section.name;
  const contextLine =
    restyled && addsContext(rowStyle)
      ? [
          areaLabel(area),
          section.lastAttempt != null
            ? ROW_STYLE_TEXT.lastRidden(formatRelativeDate(epochDayKeyUtc(section.lastAttempt)))
            : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : undefined;

  return (
    <TrackRow
      pressTestID={`section-row-${section.id}`}
      onPress={handlePress}
      accessibilityLabel={accessibilityLabel}
      actions={actions}
      points={previewPoints}
      // The section's own mark: the sports that took it are drawn beside the name.
      placeholderIcon="road-variant"
      name={title}
      contextLine={contextLine}
      tag={cuesLead ? section.name : undefined}
      nameMarks={
        <>
          {section.isUserDefined && section.sectionType === 'auto' ? (
            <Icon name="pin" size={iconSize.xs} color={palette.textSecondary} style={styles.mark} />
          ) : null}
          {section.latestIsRecord ? (
            // A View rather than the icon alone: the icon does not carry an
            // accessibility label through, and a trophy says nothing by itself.
            <View
              testID={`section-row-record-${section.id}`}
              accessibilityRole="image"
              accessibilityLabel={t('sections.latestIsRecord')}
              style={styles.mark}
            >
              <Icon name="trophy" size={iconSize.xs} color={palette.achievement} />
            </View>
          ) : null}
          {wellnessLinkWord ? (
            <View
              testID={`section-row-wellness-link-${section.id}`}
              accessibilityRole="image"
              accessibilityLabel={wellnessLinkWord}
              style={styles.mark}
            >
              <Icon name="heart-pulse" size={iconSize.xs} color={palette.textSecondary} />
            </View>
          ) : null}
          {section.trend != null && section.trend !== 0 && (
            <View
              testID={`section-row-trend-${section.id}`}
              accessibilityRole="image"
              accessibilityLabel={trendWord ?? undefined}
              style={styles.mark}
            >
              <Icon
                name={section.trend > 0 ? 'trending-up' : 'trending-down'}
                size={iconSize.sm}
                color={section.trend > 0 ? palette.successText : palette.warningText}
              />
            </View>
          )}
          {/* Every sport that has taken the ground, in one colour: none is the section's. */}
          <View style={styles.sportIconsRow}>
            <SportIcons
              sportTypes={section.sportTypes}
              size={iconSize.xs}
              color={palette.textSecondary}
            />
          </View>
        </>
      }
      meta={
        <>
          {cuesLead ? null : <TrackMetaText>{distanceText}</TrackMetaText>}
          {elevation ? (
            <TrackMetaTag
              icon={elevation.direction === 'loss' ? 'arrow-bottom-right' : 'arrow-top-right'}
            >
              {elevationText}
            </TrackMetaTag>
          ) : null}
        </>
      }
      proximity={proximityText}
      badges={
        <>
          {section.sectionType === 'custom' && (
            <Badge tone="neutral" text={t('routes.custom')} isDark={isDark} />
          )}
          {isDisabled ? (
            <Badge tone="warning" icon="eye-off" text={t('sections.disabled')} isDark={isDark} />
          ) : null}
        </>
      }
      count={{
        value: section.visitCount,
        label: countLabel,
        icon: 'repeat',
        testID: `section-row-${section.id}-count`,
      }}
    />
  );
});

const styles = StyleSheet.create({
  mark: {
    marginLeft: spacing.xs,
  },
  sportIconsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginLeft: spacing.xs,
  },
});
