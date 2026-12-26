import React, { useCallback, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import {
  colors,
  colorWithOpacity,
  darkColors,
  iconSize,
  layout,
  opacity,
  spacing,
  typography,
  sizes,
  verdictColor,
} from '@/theme';
import { InsightDetailContent } from './content/InsightDetailContent';
import { MethodologySection } from './MethodologySection';
import { InsightSheetContext } from './InsightSheetContext';
import { viewInDetailTarget } from '../lib/dataLink';
import { insightRowIcon } from '../lib/insightCategory';
import { followInsightLink } from '../lib/followLink';
import { settings } from 'veloqrs';
import { saveScreenLayout } from '@/shared/app/layoutSheet';
import { layoutBlockLabels } from '@/shared/app/layoutBlockLabels';
import { layoutWithHidden } from '../lib/rules';
import type { Insight } from '@/types';
import { Row, SheetHeader, SheetScrollView, Txt } from '@/shared/ui';
import { runSettingCommand } from '@/shared/storage/settingsStorage';
import { Icon } from '@/shared/ui/Icon';
import { TrackPreview, normaliseTrackPoints } from '@/shared/ui/TrackPreview';
import { ROW_PREVIEW_HEIGHT, ROW_PREVIEW_WIDTH } from '@/shared/ui/trackRowLayout';

interface InsightDetailSheetProps {
  insight: Insight;
  onClose: () => void;
}

export const InsightDetailSheet = React.memo(function InsightDetailSheet({
  insight,
  onClose,
}: InsightDetailSheetProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();

  const detailTarget = viewInDetailTarget(insight);
  const handleNavigate = useCallback(() => {
    if (detailTarget) followInsightLink(detailTarget, onClose, insight.id);
  }, [detailTarget, onClose, insight.id]);

  const hideCategory = useCallback(() => {
    const held = runSettingCommand(() =>
      saveScreenLayout(
        'insights',
        layoutWithHidden(settings.screenLayout('insights'), insight.category)
      )
    );
    if (held) onClose();
  }, [insight.category, onClose]);
  const categoryLabel = layoutBlockLabels('insights', t)[insight.category] ?? insight.category;

  // The header draws the icon and colour the row drew, so one insight keeps one mark.
  const mark = insightRowIcon(insight.category, insight.iconTone);
  const markColour = verdictColor(mark.rung, isDark);
  const sheet = useMemo(() => ({ insight, onLeave: onClose }), [insight, onClose]);

  // Only content that links each of its rows to its own screen may hide the
  // button. A section PR sheet has no such link, so it keeps View in detail.
  // The stale-PR sheet opens whichever section is selected, and the record.
  const contentHandlesNav =
    insight.category === 'section_trend' ||
    insight.category === 'route' ||
    insight.category === 'stale_pr';
  const hasNavTarget = detailTarget != null && !contentHandlesNav;

  // A section's line, drawn at a track row's size beside the title: the record's
  // own section, or the section that changed. Fewer than two usable points leave
  // the row's icon in its place.
  const sectionThumbnail = useMemo(() => {
    const history = insight.supportingData?.history;
    const points =
      insight.category === 'section_pr'
        ? insight.supportingData?.sections?.[0]?.previewPoints
        : insight.category === 'section_changed' && history?.kind === 'line'
          ? history.points
          : undefined;
    return normaliseTrackPoints(points ?? []);
  }, [insight]);

  return (
    <SheetScrollView
      testID="insight-detail-sheet"
      contentContainerStyle={styles.scrollContent}
      showsVerticalScrollIndicator={false}
      bounces={false}
    >
      <SheetHeader
        title={insight.title}
        // The stale-PR sheet states its current value once, in the hero, so its
        // header is the title alone. The card keeps the subtitle.
        subtitle={insight.category === 'stale_pr' ? undefined : insight.subtitle}
        onClose={onClose}
        titleTestID="insight-detail-title"
        leading={
          sectionThumbnail.length >= 2 ? (
            <TrackPreview
              testID="insight-header-thumbnail"
              points={sectionThumbnail}
              isDark={isDark}
              width={ROW_PREVIEW_WIDTH}
              height={ROW_PREVIEW_HEIGHT}
            />
          ) : (
            <View
              style={[
                styles.iconCircle,
                { backgroundColor: colorWithOpacity(markColour, opacity.tint2) },
              ]}
            >
              <Icon name={mark.icon} size={iconSize.sm} color={markColour} />
            </View>
          )
        }
      />

      {/* Body text */}
      {insight.body ? (
        <Text style={[styles.body, isDark && styles.bodyDark]}>{insight.body}</Text>
      ) : null}

      {/* Category-specific content (charts, sparklines, data) */}
      <View style={styles.contentSection}>
        <InsightSheetContext.Provider value={sheet}>
          <InsightDetailContent insight={insight} />
        </InsightSheetContext.Provider>
      </View>

      {/* The numbers, the method and the link to the data, folded */}
      <View style={styles.methodologySection}>
        <MethodologySection insight={insight} onLeave={onClose} />
      </View>

      {/* Navigation link */}
      {hasNavTarget ? (
        <View style={styles.navLink}>
          <Row
            behaviour="navigate"
            inset="none"
            accessibilityLabel={t('insights.viewInDetail')}
            onPress={handleNavigate}
          >
            <Txt role="bodySmallBold">{t('insights.viewInDetail')}</Txt>
          </Row>
        </View>
      ) : null}

      <View style={styles.navLink}>
        <Row
          behaviour="act"
          inset="none"
          testID="insight-hide-category"
          accessibilityLabel={t('insights.hideCategory', { category: categoryLabel })}
          onPress={hideCategory}
        >
          <Txt role="bodySmallBold">{t('insights.hideCategory', { category: categoryLabel })}</Txt>
        </Row>
      </View>
    </SheetScrollView>
  );
});

const styles = StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
    paddingBottom: spacing.xxl,
  },
  iconCircle: {
    width: sizes.iconTile,
    height: sizes.iconTile,
    borderRadius: layout.borderRadiusFull,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Text
  body: {
    ...typography.bodySmall,
    color: colors.textSecondary,
    paddingHorizontal: layout.screenPadding,
    marginBottom: spacing.sm,
  },
  bodyDark: {
    color: darkColors.textSecondary,
  },
  // Content
  contentSection: {
    paddingHorizontal: layout.screenPadding,
    marginTop: spacing.xs,
  },
  // Methodology
  methodologySection: {
    paddingHorizontal: layout.screenPadding,
  },
  // Navigation
  navLink: {
    marginHorizontal: layout.screenPadding,
    marginTop: spacing.sm,
  },
});
