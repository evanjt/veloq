import React, { useMemo } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { FfiStepRow, FfiWeekPlanStep } from 'veloqrs';
import { useMetricSystem } from '@/shared/app';
import { Card, CardHeader, Row } from '@/shared/ui';
import { textStyle } from '@/shared/ui/Txt';
import { spacing, typography, themedStyles, type Palette } from '@/theme';
import { planStepLines, plannedStepLines } from '../lib/planStepRows';

interface ActivityPlanStepsProps {
  steps: readonly FfiStepRow[];
  /** A swim's pace reads per 100 m or 100 yd. */
  swim: boolean;
  isDark: boolean;
}

/**
 * Each step of the plan a recording followed, planned beside done, from the step log the save
 * kept. An activity that kept none draws nothing here: its laps are never lined up with a plan.
 */
export function ActivityPlanSteps({ steps, swim, isDark }: ActivityPlanStepsProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const styles = themedStyles(makeStyles, isDark);
  const lines = useMemo(() => planStepLines(steps, t, isMetric, swim), [steps, t, isMetric, swim]);
  if (lines.length === 0) return null;

  const plannedLabel = t('activityDetail.planSteps.planned');
  const doneLabel = t('activityDetail.planSteps.done');
  return (
    <View style={frameStyles.frame} testID="activity-plan-steps">
      <Card variant="flat" padding="none">
        <View style={frameStyles.body}>
          <View style={frameStyles.header}>
            <CardHeader title={t('activityDetail.planSteps.title')} />
          </View>
          {lines.map((line) => (
            <Row key={line.key} testID={`activity-plan-step-${line.key}`}>
              <View style={frameStyles.text}>
                <Text style={textStyle('bodyBold', 'primary', isDark)} numberOfLines={1}>
                  {line.title}
                </Text>
                <Text style={styles.detail} numberOfLines={1}>
                  {plannedLabel} {line.planned}
                </Text>
                <Text style={styles.detail} numberOfLines={1}>
                  {doneLabel} {line.done}
                </Text>
              </View>
            </Row>
          ))}
        </View>
      </Card>
    </View>
  );
}

interface ActivityPlannedStepsProps {
  steps: readonly FfiWeekPlanStep[];
  isDark: boolean;
}

/**
 * The planned steps of the entry an activity answers, for a recording that kept no step log. Its
 * laps stay on their own tab: no row here joins a step to a lap.
 */
export function ActivityPlannedSteps({ steps, isDark }: ActivityPlannedStepsProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const styles = themedStyles(makeStyles, isDark);
  const lines = useMemo(() => plannedStepLines(steps, t, isMetric), [steps, t, isMetric]);
  if (lines.length === 0) return null;

  const plannedLabel = t('activityDetail.planSteps.planned');
  return (
    <View style={frameStyles.frame} testID="activity-planned-steps">
      <Card variant="flat" padding="none">
        <View style={frameStyles.body}>
          <View style={frameStyles.header}>
            <CardHeader title={t('activityDetail.planSteps.title')} />
          </View>
          {lines.map((line) => (
            <Row key={line.key} testID={`activity-planned-step-${line.key}`}>
              <View style={frameStyles.text}>
                <Text style={textStyle('bodyBold', 'primary', isDark)} numberOfLines={1}>
                  {line.title}
                </Text>
                <Text style={styles.detail} numberOfLines={1}>
                  {plannedLabel} {line.length}
                </Text>
              </View>
            </Row>
          ))}
        </View>
      </Card>
    </View>
  );
}

const frameStyles = StyleSheet.create({
  frame: { marginHorizontal: spacing.md, marginTop: spacing.sm },
  body: { paddingVertical: spacing.md },
  header: { paddingHorizontal: spacing.md },
  text: { flex: 1 },
});

const makeStyles = (palette: Palette) =>
  StyleSheet.create({
    detail: {
      ...typography.bodyCompact,
      color: palette.textSecondary,
      marginTop: spacing.xxs,
    },
  });
