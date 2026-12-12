import type { RoutePath } from '@/shared/app/navigation';
import React, { useCallback, useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { colors, darkColors, spacing, typography } from '@/theme';
import type { DataPoint, Insight } from '@/types';
import { Card, Row, Txt } from '@/shared/ui';
import { CollapsibleSection } from '@/shared/ui/CollapsibleSection';
import { DataPointRow } from './DataPointRow';
import { RankingFactorsGroup } from './RankingFactorsGroup';
import { dataLinkLabel, insightDataTarget } from '../lib/dataLink';
import { followInsightLink } from '../lib/followLink';
import { timeMethodKey } from '../lib/timeMethod';
import type { TFunc } from '../types';

interface MethodologySectionProps {
  insight: Insight;
  /** Runs before the data link opens its screen, so a routed sheet can close first. */
  onLeave?: (() => void) | undefined;
}

/** Whether a row is the figure the sheet already leads with. */
function isHero(row: DataPoint, hero: DataPoint | undefined): boolean {
  return (
    hero != null && row.label === hero.label && row.value === hero.value && row.unit === hero.unit
  );
}

/**
 * "How was this calculated?": the method, the formula, the athlete's numbers
 * and a link to the data they were taken from, folded under one disclosure
 * that is collapsed when the sheet opens, so the sheet leads with the picture.
 */
export const MethodologySection = React.memo(function MethodologySection({
  insight,
  onLeave,
}: MethodologySectionProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);

  const methodology = insight.methodology;
  const supportingData = insight.supportingData;

  const formula = supportingData?.formula ?? methodology?.formula;
  const algorithmDescription = supportingData?.algorithmDescription;
  const description = methodology?.description ?? null;
  // The figure the sheet leads with is drawn once, above the fold.
  const rows = (supportingData?.dataPoints ?? []).filter(
    (row) => !isHero(row, supportingData?.hero)
  );
  const dataPoints = rows.length ? rows : null;
  const ranking = insight.meta?.ranking;
  const dataTarget = insightDataTarget(insight);
  const timeMethod = timeMethodKey(insight);

  const hasAnyContent =
    ranking != null ||
    formula != null ||
    algorithmDescription != null ||
    description != null ||
    dataPoints != null ||
    timeMethod != null ||
    dataTarget != null;

  if (!hasAnyContent) return null;

  return (
    <View testID="methodology-section" style={styles.container}>
      <CollapsibleSection
        title={t('insights.howCalculated')}
        expanded={expanded}
        onToggle={setExpanded}
        testID="methodology-toggle"
      >
        <View style={styles.body}>
          {algorithmDescription ? (
            <Txt role="bodyCompact" tone="secondary">
              {algorithmDescription}
            </Txt>
          ) : description ? (
            <Txt role="bodyCompact" tone="secondary">
              {description}
            </Txt>
          ) : null}

          {timeMethod ? (
            <Txt role="bodyCompact" tone="secondary" testID="insight-time-method">
              {t(timeMethod)}
            </Txt>
          ) : null}

          {formula ? <FormulaBlock formula={formula} /> : null}

          {dataPoints ? (
            <View>
              {dataPoints.map((dataPoint, i) => (
                <DataPointRow key={`dp-${i}`} dataPoint={dataPoint} />
              ))}
            </View>
          ) : null}

          {/* Why the engine chose this card */}
          {ranking ? <RankingFactorsGroup ranking={ranking} /> : null}

          {dataTarget ? (
            <DataLink
              target={dataTarget}
              insightId={insight.id}
              onLeave={onLeave}
              label={dataLinkLabel(insight, dataTarget, t as unknown as TFunc)}
              isDark={isDark}
            />
          ) : null}
        </View>
      </CollapsibleSection>
    </View>
  );
});

/** Renders a formula in a monospace styled box */
const FormulaBlock = React.memo(function FormulaBlock({ formula }: { formula: string }) {
  return (
    <Card variant="tinted" padding="compact">
      <Txt role="code">{formula}</Txt>
    </Card>
  );
});

/** The row that opens the screen the card's numbers were taken from. */
const DataLink = React.memo(function DataLink({
  target,
  insightId,
  onLeave,
  label,
  isDark,
}: {
  target: RoutePath;
  insightId: string;
  onLeave: (() => void) | undefined;
  label: string;
  isDark: boolean;
}) {
  const handlePress = useCallback(
    () => followInsightLink(target, onLeave, insightId),
    [insightId, onLeave, target]
  );

  return (
    <Row
      testID="insight-data-link"
      behaviour="navigate"
      inset="none"
      accessibilityLabel={label}
      onPress={handlePress}
    >
      <Text style={[styles.linkText, isDark && styles.linkTextDark]}>{label}</Text>
    </Row>
  );
});

const styles = StyleSheet.create({
  // The disclosure's header pads itself by `md`; this lines it and its body up
  // with the sheet's `lg` gutter.
  container: {
    marginTop: spacing.md,
    marginHorizontal: -spacing.md,
  },
  body: {
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  // Formula
  // Data link
  linkText: {
    ...typography.bodySmallBold,
    flex: 1,
    color: colors.textPrimary,
  },
  linkTextDark: {
    color: darkColors.textPrimary,
  },
});
