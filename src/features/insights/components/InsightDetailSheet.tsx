import React, { useCallback, useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { navigateTo } from '@/shared/app/navigation';
import { fromInsightsPath } from '@/shared/app/sectionOrigin';
import { useTheme } from '@/shared/app';
import {
  colors,
  colorWithOpacity,
  darkColors,
  iconSize,
  insightToneColor,
  layout,
  opacity,
  spacing,
  typography,
  sizes,
} from '@/theme';
import { InsightDetailContent } from './content/InsightDetailContent';
import { MethodologySection } from './MethodologySection';
import { InsightSheetContext } from './InsightSheetContext';
import { viewInDetailTarget } from '../lib/dataLink';
import type { Insight } from '@/types';
import { Row, SheetHeader, SheetScrollView, Txt } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';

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
    if (detailTarget) {
      onClose();
      navigateTo(fromInsightsPath(detailTarget));
    }
  }, [detailTarget, onClose]);

  const toneColor = insightToneColor(insight.iconTone, isDark);
  const sheet = useMemo(() => ({ insight, onLeave: onClose }), [insight, onClose]);

  // Only content that links each of its rows to its own screen may hide the
  // button. A section PR sheet has no such link, so it keeps View in detail.
  // The stale-PR sheet opens whichever section is selected, and the record.
  const contentHandlesNav =
    insight.category === 'section_trend' ||
    insight.category === 'route' ||
    insight.category === 'stale_pr';
  const hasNavTarget = detailTarget != null && !contentHandlesNav;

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
          <View
            style={[
              styles.iconCircle,
              { backgroundColor: colorWithOpacity(toneColor, opacity.tint2) },
            ]}
          >
            <Icon name={insight.icon as never} size={iconSize.sm} color={toneColor} />
          </View>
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
