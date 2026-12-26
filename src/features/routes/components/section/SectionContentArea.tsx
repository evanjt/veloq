import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button } from '@/shared/ui/Button';
import { InlineNotice } from '@/shared/ui/InlineNotice';
import { layout, spacing } from '@/theme';
import {
  SectionPerformanceSection,
  type SectionPerformanceSectionProps,
} from './SectionPerformanceSection';
import type { FfiMergeCandidate } from 'veloqrs';

interface SectionContentAreaProps {
  /** The performance block the area stacks, with the attempts, sport and range on screen. */
  performance: SectionPerformanceSectionProps;
  /** The section is removed; with `onToggleDisable`, a banner offers it back. */
  isSectionDisabled?: boolean | undefined;
  /** Sections close enough to merge; with `onMergePress`, a banner opens them. */
  mergeCandidates?: FfiMergeCandidate[] | undefined;
  /** Restores a removed section, offered by the banner. */
  onToggleDisable?: (() => void) | undefined;
  /** Opens the merge sheet, offered by the banner. */
  onMergePress?: (() => void) | undefined;
  /** Why the line starts and stops where it does, above everything else the area holds. */
  ends?: React.ReactNode;
  /** The rows the athlete's layout ranks before the chart. */
  above?: React.ReactNode;
  /** The rows that open the pages and sheets the card keeps off its own scroll, below the chart. */
  children?: React.ReactNode;
}

export function SectionContentArea({
  performance,
  isSectionDisabled = false,
  mergeCandidates,
  onToggleDisable,
  onMergePress,
  ends,
  above,
  children,
}: SectionContentAreaProps) {
  const { t } = useTranslation();
  return (
    <View style={styles.contentSection}>
      {ends}
      {isSectionDisabled && onToggleDisable ? (
        <InlineNotice
          testID="section-disabled-banner"
          tone="warning"
          icon="delete"
          title={t('sections.sectionRemoved')}
          action={
            <Button
              testID="section-disabled-banner-restore"
              label={t('sections.restoreSection')}
              onPress={onToggleDisable}
              variant="ghost"
              size="sm"
            />
          }
        />
      ) : null}

      {mergeCandidates && mergeCandidates.length > 0 && onMergePress ? (
        <InlineNotice
          testID="section-merge-banner"
          tone="info"
          icon="call-merge"
          title={t('sections.similarNearbyCount', { count: mergeCandidates.length })}
          onPress={onMergePress}
          announce={false}
        />
      ) : null}

      {above}

      {/* Performance panel */}
      <SectionPerformanceSection {...performance} />

      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  contentSection: {
    padding: layout.screenPadding,
    paddingTop: spacing.sm,
    gap: spacing.md,
  },
});
