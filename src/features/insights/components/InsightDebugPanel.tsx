import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import type { FfiInsightScore } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { colors, darkColors, spacing, typography } from '@/theme';

import { getLastInsightOutcome } from '../lib/generateInsights';
import { SheetHeader, SheetScrollView } from '@/shared/ui';
import { goBack } from '@/shared/app/navigation';

// base leads because the priority step is the largest term in the score.
function formatScore(score: FfiInsightScore | undefined): string {
  if (!score) return 'score=-';
  return `score=${score.total.toFixed(0)} (base=${score.base.toFixed(0)} conf=${score.confidence.toFixed(0)} rank=${score.ranking.toFixed(0)} cat=${score.category} spec=${score.specificity} self=${score.temporalSelf} sig=${score.signal})`;
}

/**
 * Dev-only panel showing the last insights list: what the screen renders, with
 * the score the engine gave each card, and every candidate the engine left
 * out, with why. Gated by __DEV__; no production impact.
 */
export const InsightDebugPanel = React.memo(function InsightDebugPanel() {
  const { isDark } = useTheme();
  const textColor = isDark ? darkColors.textPrimary : colors.textPrimary;
  const mutedColor = isDark ? darkColors.textSecondary : colors.textSecondary;

  // A module-level getter, so reading it each render costs nothing, and the
  // render that opens the panel is the one that picks up the latest run.
  const outcome = getLastInsightOutcome();

  if (!__DEV__) return null;

  return (
    <SheetScrollView contentContainerStyle={styles.scroll}>
      <SheetHeader
        title="Insight pipeline debug"
        onClose={() => goBack()}
        closeTestID="insight-debug-close"
      />
      <View style={styles.body}>
        {!outcome ? (
          <Text style={{ color: mutedColor }}>No pipeline outcome captured yet.</Text>
        ) : (
          <>
            <Text style={[styles.section, { color: textColor }]}>
              {`On screen (${outcome.shown.length})`}
            </Text>
            {outcome.shown.map(({ insight, score }, index) => (
              <Text
                key={insight.id}
                testID="insight-debug-onscreen"
                style={[styles.row, { color: textColor }]}
              >
                {`${index + 1}. ${insight.category}/${insight.id} - ${formatScore(score)}`}
              </Text>
            ))}

            <Text style={[styles.section, { color: textColor }]}>
              {`Left out (${outcome.dropped.length})`}
            </Text>
            {outcome.dropped.map((d, index) => (
              <Text
                key={`${d.candidate.key}-${index}`}
                testID="insight-debug-left-out"
                style={[styles.row, { color: mutedColor }]}
              >
                {`${d.reason.toUpperCase()}  ${d.candidate.key} ${d.candidate.rows.map((row) => row.id).join(',')} - ${formatScore(d.score)}`}
              </Text>
            ))}
          </>
        )}
      </View>
    </SheetScrollView>
  );
});

const DEBUG_SCROLL_BOTTOM_PADDING = spacing.xl * 2;

const styles = StyleSheet.create({
  section: {
    ...typography.bodyBold,
    marginTop: spacing.md,
    marginBottom: spacing.xs,
  },
  body: {
    paddingHorizontal: spacing.md,
  },
  scroll: {
    paddingBottom: DEBUG_SCROLL_BOTTOM_PADDING,
  },
  row: {
    ...typography.code,
    paddingVertical: spacing.xxs,
  },
});
