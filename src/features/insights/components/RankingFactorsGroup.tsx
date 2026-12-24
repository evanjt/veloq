import React from 'react';
import { View, StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '@/theme';
import { Txt } from '@/shared/ui';
import {
  rankingFactors,
  type ImprovementBasisKind,
  type RankingFactor,
  type RankingFactorKind,
} from '../lib/rankingFactors';
import type { SectionRankingScores } from '../types';

const LABELS = {
  recency: 'insights.ranking.recency.label',
  improvement: 'insights.ranking.improvement.label',
  anomaly: 'insights.ranking.anomaly.label',
  engagement: 'insights.ranking.engagement.label',
} as const satisfies Record<RankingFactorKind, string>;

const EXPLANATIONS = {
  recency: 'insights.ranking.recency.explanation',
  anomaly: 'insights.ranking.anomaly.explanation',
  engagement: 'insights.ranking.engagement.explanation',
} as const satisfies Record<Exclude<RankingFactorKind, 'improvement'>, string>;

const BASIS_EXPLANATIONS = {
  medianOfThree: 'insights.ranking.improvement.medianOfThree',
  firstToLast: 'insights.ranking.improvement.firstToLast',
} as const satisfies Record<ImprovementBasisKind, string>;

interface RankingFactorsGroupProps {
  ranking: SectionRankingScores;
}

/**
 * Why the engine put this card in front of the athlete: its four selection
 * factors, each with its scale or comparison basis. The composite the ranker
 * sorts on is not shown.
 */
export const RankingFactorsGroup = React.memo(function RankingFactorsGroup({
  ranking,
}: RankingFactorsGroupProps) {
  const { t } = useTranslation();

  const valueOf = (factor: RankingFactor): string =>
    factor.change ??
    (factor.score != null
      ? t('insights.ranking.scoreOnScale', { score: factor.score })
      : t('insights.ranking.unavailable'));

  const explanationOf = (factor: RankingFactor): string | null => {
    if (factor.kind !== 'improvement') return t(EXPLANATIONS[factor.kind]);
    if (!factor.basis) return null;
    const basis = t(BASIS_EXPLANATIONS[factor.basis]);
    return factor.since
      ? t('insights.ranking.improvement.since', { basis, month: factor.since })
      : basis;
  };

  return (
    <View testID="ranking-factors" style={styles.container}>
      <Txt role="label" tone="secondary">
        {t('insights.ranking.title')}
      </Txt>
      <Txt role="caption" tone="secondary">
        {t('insights.ranking.intro')}
      </Txt>
      {rankingFactors(ranking).map((factor) => {
        const explanation = explanationOf(factor);
        return (
          <View key={factor.kind} testID={`ranking-factor-${factor.kind}`} style={styles.row}>
            <View style={styles.line}>
              <Txt role="bodyCompact">{t(LABELS[factor.kind])}</Txt>
              <Txt role="bodyCompact" testID={`ranking-factor-value-${factor.kind}`}>
                {valueOf(factor)}
              </Txt>
            </View>
            {explanation ? (
              <Txt role="caption" tone="secondary">
                {explanation}
              </Txt>
            ) : null}
          </View>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    gap: spacing.xs,
  },
  row: {
    gap: spacing.xxs,
  },
  line: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
});
