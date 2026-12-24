import React, { useMemo, useState } from 'react';
import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { FfiMergeCandidate, FfiMergeDropped } from 'veloqrs';

import { useTheme, useMetricSystem } from '@/shared/app';
import { Row, SheetActions, SheetHeader, SheetScrollView } from '@/shared/ui';
import { Stack } from '@/shared/ui/Stack';
import { TrackPreview, normaliseTrackPoints } from '@/shared/ui/TrackPreview';
import { formatDistance, formatFullDate } from '@/shared/format/format';
import { formatPercent } from '@/shared/format/number';
import { wallClockSecondsToLocalDate } from '@/shared/time/startDate';
import { SportIcons } from '@/shared/activity/SportIcons';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';
import { ROW_PREVIEW_HEIGHT, ROW_PREVIEW_WIDTH } from '@/shared/ui/trackRowLayout';
import { NameText } from '@/shared/ui/NameText';
import { shortPointsOfEncoded } from '../lib/encodedTrack';
import { MAX_NAMED_RIDES } from '../lib/departedRides';
import type {
  MergeConfirmSheetInput,
  MergeConfirmSheetResult,
  MergeSectionInfo,
} from '../lib/mergeSheets';

/**
 * What the merge sheet shows: the candidates, the choice of the section to keep, and the rides the
 * merge would leave out of it.
 *
 * Several candidates are listed at the top as one choice, and the kept section is chosen below
 * them. The default kept section is the one with more visits, and the rides the merge would leave
 * out are listed for whichever is kept. Merge waits until a candidate is chosen. The frame is the
 * sheet's scroll view, and the gallery draws the same body in a plain one.
 */

/**
 * Where the candidate runs, drawn from the line the engine thinned for a row, so two numbered
 * sections can be told apart before one is merged into the other. The box keeps its size when the
 * line cannot be read, so the rows stay aligned.
 */
function CandidatePreview({
  candidate,
  isDark,
}: {
  candidate: FfiMergeCandidate;
  isDark: boolean;
}) {
  const points = useMemo(
    () => normaliseTrackPoints(shortPointsOfEncoded(candidate.encodedPolyline)),
    [candidate.encodedPolyline]
  );
  return (
    <View style={styles.preview}>
      {points.length > 1 ? (
        <TrackPreview
          testID={`merge-candidate-preview-${candidate.sectionId}`}
          points={points}
          isDark={isDark}
        />
      ) : null}
    </View>
  );
}

/** A candidate read as the section it would be merged as. */
function asSection(candidate: FfiMergeCandidate): MergeSectionInfo {
  return {
    id: candidate.sectionId,
    name: candidate.name ?? candidate.sectionId,
    sportTypes: candidate.sportTypes,
    visitCount: candidate.visitCount,
    distanceMeters: candidate.distanceMeters,
  };
}

interface MergeConfirmViewProps {
  input: MergeConfirmSheetInput | undefined;
  previewDropped: (primaryId: string, secondaryId: string) => FfiMergeDropped[];
  onMerge: (result: MergeConfirmSheetResult) => void;
  onCancel: () => void;
  /** The candidate chosen when the view opens, for the gallery's picture of a choice made. */
  initialCandidateId?: string;
  Frame?: React.ComponentType<{ footer: React.ReactNode; children: React.ReactNode }>;
}

export function MergeConfirmView({
  input,
  previewDropped,
  onMerge,
  onCancel,
  initialCandidateId,
  Frame = SheetScrollView,
}: MergeConfirmViewProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();
  const [chosenCandidateId, setChosenCandidateId] = useState<string | undefined>(
    initialCandidateId
  );
  const [keepsPrimaryChoice, setKeepsPrimaryChoice] = useState<boolean | undefined>(undefined);

  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;

  const primary = input?.primary;
  const candidates = input?.candidates ?? [];
  // A single candidate is the one merged, so it is chosen without a list.
  const chosen =
    candidates.length === 1
      ? candidates[0]
      : candidates.find((candidate) => candidate.sectionId === chosenCandidateId);
  const secondary = chosen ? asSection(chosen) : undefined;
  const keepsPrimary =
    keepsPrimaryChoice ?? (secondary ? (primary?.visitCount ?? 0) >= secondary.visitCount : true);
  const kept = keepsPrimary ? primary : secondary;
  const merged = keepsPrimary ? secondary : primary;
  const dropped = useMemo(
    () => (kept && merged ? previewDropped(kept.id, merged.id) : []),
    [previewDropped, kept, merged]
  );

  if (!primary) return null;

  const renderCandidate = (candidate: FfiMergeCandidate) => (
    <Row
      behaviour="select"
      key={candidate.sectionId}
      testID={`merge-candidate-${candidate.sectionId}`}
      selected={chosen?.sectionId === candidate.sectionId}
      accessibilityLabel={composeAccessibilityLabel(
        candidate.name ?? candidate.sectionId,
        t('sections.overlapPercent', { percent: formatPercent(candidate.overlapPct * 100) }),
        t('sections.distanceAway', {
          distance: formatDistance(candidate.centerDistanceMeters, isMetric),
        })
      )}
      onPress={() => {
        setChosenCandidateId(candidate.sectionId);
        setKeepsPrimaryChoice(undefined);
      }}
    >
      <CandidatePreview candidate={candidate} isDark={isDark} />
      <SportIcons sportTypes={candidate.sportTypes} size={iconSize.lg} color={textSecondary} />
      <View style={styles.optionContent}>
        <NameText style={[styles.optionName, { color: textPrimary }]}>
          {candidate.name ?? candidate.sectionId}
        </NameText>
        <Text style={[styles.optionStat, { color: textSecondary }]}>
          {t('sections.overlapPercent', { percent: formatPercent(candidate.overlapPct * 100) })}
          {' · '}
          {t('sections.distanceAway', {
            distance: formatDistance(candidate.centerDistanceMeters, isMetric),
          })}
        </Text>
      </View>
    </Row>
  );

  const renderKept = (section: MergeSectionInfo, isPrimary: boolean) => (
    <Row
      behaviour="select"
      key={section.id}
      testID={`merge-keep-${section.id}`}
      selected={section.id === kept?.id}
      accessibilityLabel={composeAccessibilityLabel(
        section.name,
        t('sections.traversalsCount', { count: section.visitCount }),
        formatDistance(section.distanceMeters, isMetric)
      )}
      onPress={() => setKeepsPrimaryChoice(isPrimary)}
    >
      <View style={styles.optionContent}>
        <NameText style={[styles.optionName, { color: textPrimary }]}>{section.name}</NameText>
        <Stack row gap="xsPlus">
          <SportIcons sportTypes={section.sportTypes} size={iconSize.sm} color={textSecondary} />
          <Text style={[styles.optionStat, { color: textSecondary }]}>
            {t('sections.traversalsCount', { count: section.visitCount })}
          </Text>
          <Text style={[styles.optionStat, { color: textSecondary }]}>
            {formatDistance(section.distanceMeters, isMetric)}
          </Text>
        </Stack>
      </View>
    </Row>
  );

  const actions = {
    onCancel,
    cancelTestID: 'merge-confirm-cancel',
    confirm: {
      label: t('sections.merge'),
      disabled: !kept || !merged,
      onPress: () => {
        if (kept && merged) onMerge({ primaryId: kept.id, secondaryId: merged.id });
      },
      testID: 'merge-confirm-merge',
    },
  };

  return (
    <Frame footer={<SheetActions {...actions} />}>
      <SheetHeader title={t('sections.mergeSections')} {...actions} />
      <View style={styles.content}>
        {candidates.length > 1 && (
          <View style={styles.group} testID="merge-candidates">
            <Text style={[styles.groupTitle, { color: textPrimary }]}>
              {t('sections.mergeCandidatesTitle')}
            </Text>
            {candidates.map(renderCandidate)}
          </View>
        )}

        {secondary ? (
          <View style={styles.options}>
            {renderKept(primary, true)}
            {renderKept(secondary, false)}
          </View>
        ) : null}

        {dropped.length > 0 && (
          <View style={styles.dropped} testID="merge-dropped-rides">
            <Text style={[styles.droppedTitle, { color: textPrimary }]}>
              {t('sections.mergeDroppedRides', { count: dropped.length })}
            </Text>
            {dropped.slice(0, MAX_NAMED_RIDES).map((ride) => (
              <NameText key={ride.activityId} style={[styles.optionStat, { color: textSecondary }]}>
                {ride.name
                  ? `${ride.name}, ${formatFullDate(wallClockSecondsToLocalDate(ride.startDate))}`
                  : formatFullDate(wallClockSecondsToLocalDate(ride.startDate))}
              </NameText>
            ))}
            {dropped.length > MAX_NAMED_RIDES && (
              <Text style={[styles.optionStat, { color: textSecondary }]}>
                {t('sections.mergeDroppedMore', { count: dropped.length - MAX_NAMED_RIDES })}
              </Text>
            )}
          </View>
        )}
      </View>
    </Frame>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: layout.screenPadding,
    paddingBottom: layout.screenPadding,
  },
  group: {
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  groupTitle: {
    ...typography.bodyMedium,
  },
  preview: {
    width: ROW_PREVIEW_WIDTH,
    height: ROW_PREVIEW_HEIGHT,
  },
  options: {
    gap: spacing.sm,
    marginBottom: spacing.md,
  },
  optionContent: {
    flex: 1,
  },
  optionName: {
    ...typography.bodyMedium,
    marginBottom: spacing.xxs,
  },
  optionStat: {
    ...typography.bodySmall,
  },
  dropped: {
    gap: spacing.xxs,
    marginBottom: spacing.md,
  },
  droppedTitle: {
    ...typography.bodyMedium,
  },
});
