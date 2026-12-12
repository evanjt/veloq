import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '@/theme';
import type { Insight, InsightCategory } from '@/features/insights/types';
import { SectionPRContent } from './SectionPRContent';
import { SectionTrendContent } from './SectionTrendContent';
import { RouteInsightContent } from './RouteInsightContent';
import { StalePRContent } from './StalePRContent';
import { HrvTrendContent } from './HrvTrendContent';
import { PeriodComparisonContent } from './PeriodComparisonContent';
import { FitnessMilestoneContent } from './FitnessMilestoneContent';
import { EfficiencyTrendContent } from './EfficiencyTrendContent';
import { SupportingDataSection } from '../SupportingDataSection';
import { InsightHero } from './InsightHero';
import { heroSupport } from './heroSupport';

interface InsightContentProps {
  insight: Insight;
}

/** A sheet whose picture is its header thumbnail and whose data link is the folded method section. */
function NoContent() {
  return null;
}

/** The flat list, for a category with no screen of its own. */
function SupportingDataOnly({ insight }: InsightContentProps) {
  if (!insight.supportingData) return null;
  return <SupportingDataSection data={insight.supportingData} category={insight.category} />;
}

/**
 * The component each category opens.
 *
 * Keyed on category alone. The dispatch used to key `section_pr` and then split
 * inside that case on an id prefix, so `section_trend`, which is what the trend
 * generator emits, had no case at all and every trend card fell through to the
 * flat list. `Record` over the union is what stops that returning: a category
 * added without a screen does not compile.
 */
export const CONTENT_BY_CATEGORY: Record<
  InsightCategory,
  React.ComponentType<InsightContentProps>
> = {
  section_pr: SectionPRContent,
  section_trend: SectionTrendContent,
  stale_pr: StalePRContent,
  route: RouteInsightContent,
  fitness_milestone: FitnessMilestoneContent,
  period_comparison: PeriodComparisonContent,
  hrv_trend: HrvTrendContent,
  efficiency_trend: EfficiencyTrendContent,
  strength_progression: SupportingDataOnly,
  strength_balance: SupportingDataOnly,
  section_changed: NoContent,
};

/**
 * The sheet's body: the figure the payload leads with, in the one slot every
 * kind shares, then the kind's own content.
 */
export const InsightDetailContent = React.memo(function InsightDetailContent({
  insight,
}: InsightContentProps) {
  const { t } = useTranslation();
  const Content = CONTENT_BY_CATEGORY[insight.category] ?? SupportingDataOnly;
  const hero = insight.supportingData?.hero;
  if (!hero) return <Content insight={insight} />;
  return (
    <View style={styles.stack}>
      <InsightHero hero={hero} support={heroSupport(insight, t)} />
      <Content insight={insight} />
    </View>
  );
});

const styles = StyleSheet.create({
  stack: { gap: spacing.sm },
});
