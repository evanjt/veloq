/**
 * The section's ledger: stored versions with revert, and every change the
 * detector recorded, each with its headline, one reason and the rides that followed it.
 */

import React, { useEffect, useMemo, useRef } from 'react';
import { View, StyleSheet, type ViewInstance } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { FfiSectionLink } from 'veloqrs';
import { formatDistance, formatDuration, formatFullDate } from '@/shared/format/format';
import { useMetricSystem } from '@/shared/app';
import { colors, darkColors, spacing, typography } from '@/theme';
import { Button, Card, EmptyState, Txt } from '@/shared/ui';
import type {
  SectionGeometryVersion,
  SectionHistoryEvent,
} from '@/features/routes/hooks/useSectionLedger';
import {
  FIXED_LABEL_LEDGER_KINDS,
  ledgerDate,
  NO_EVENT_DETAILS,
} from '@/shared/ledger/sectionLedger';
import { changeCopy } from '@/shared/ledger/sectionChangeCopy';
import { useOpenDetail } from '@/shared/app/MapSheetCards';
import { ActivityChips, ChangeEventRow } from './ChangeEventRow';

interface SectionHistoryPanelProps {
  isDark: boolean;
  history: SectionHistoryEvent[];
  versions: SectionGeometryVersion[];
  pinnedVersion: number | null;
  shownVersion: number | null;
  onShowVersion: (version: number | null) => void;
  /** Shows a change's line before it and the line it drew, those two alone. */
  onShowPair?: ((before: number, after: number) => void) | undefined;
  onRevert: (version: number) => void;
  onUnpin: () => void;
  /** A revert is running: revert and unpin are disabled until it ends. */
  isReverting?: boolean;
  /** Activity display names by id. Ids absent from it draw as themselves. */
  activityNames?: Record<string, string>;
  /** The section has no row: its versions can be read but not reverted or unpinned. */
  readOnly?: boolean;
  /** Off where the screen's own header already names the history. */
  showTitle?: boolean;
  /** The ledger row the panel was opened for: marked, and handed to `onScrollToEntry`. */
  focusEventId?: number | undefined;
  /** Called once with the marked row's view so the card's scroll can bring it into sight. */
  onScrollToEntry?: ((row: ViewInstance) => void) | undefined;
}

function SplitTarget({ link, direction }: { link: FfiSectionLink; direction: 'from' | 'into' }) {
  const { t } = useTranslation();
  const openDetail = useOpenDetail();
  const name = link.name?.trim() || link.id;
  const testID = `section-history-split-${direction}-${link.id}`;
  if (!link.available) {
    return (
      <View style={styles.chips}>
        <Txt role="bodySmall" tone="secondary" testID={testID}>
          {link.name
            ? `${link.name} · ${t('sectionHistory.unavailable')}`
            : t('sectionHistory.unavailable')}
        </Txt>
        <Button
          testID={`${testID}-history`}
          label={t('sectionHistory.title')}
          accessibilityLabel={`${t('sectionHistory.title')}, ${name}`}
          variant="ghost"
          size="sm"
          onPress={() => openDetail({ kind: 'section-history', id: link.id })}
        />
      </View>
    );
  }
  return (
    <Button
      testID={testID}
      label={name}
      variant="secondary"
      size="sm"
      style={styles.splitTarget}
      onPress={() => openDetail({ kind: 'section', id: link.id })}
    />
  );
}

export function SectionHistoryPanel({
  isDark,
  history,
  versions,
  pinnedVersion,
  shownVersion,
  onShowVersion,
  onShowPair,
  onRevert,
  onUnpin,
  isReverting = false,
  activityNames,
  showTitle = true,
  readOnly = false,
  focusEventId,
  onScrollToEntry,
}: SectionHistoryPanelProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const markedRow = useRef<ViewInstance>(null);
  const hasMarked = focusEventId != null && history.some((e) => e.id === focusEventId);
  useEffect(() => {
    if (hasMarked && markedRow.current) onScrollToEntry?.(markedRow.current);
  }, [hasMarked, focusEventId, onScrollToEntry]);
  const newest = useMemo(() => Math.max(0, ...versions.map((v) => v.version)), [versions]);

  // A record is held within one sport and one direction, so a line about one
  // names both. A row written before either was held carries neither.
  const inSport = (
    sport: string | undefined,
    direction: string | undefined,
    line: string
  ): string => {
    const parts: string[] = [];
    if (sport) parts.push(t(`activityTypes.${sport}` as never, { defaultValue: sport }));
    if (direction) parts.push(t(direction === 'reverse' ? 'sections.reverse' : 'sections.forward'));
    return [...parts, line].join(' · ');
  };

  // A version reads when it was stored, how long it is and the change that wrote it.
  const versionFacts = (v: SectionGeometryVersion): string => {
    const parts = [formatFullDate(ledgerDate(v.createdAt))];
    if (v.lengthMetres != null) parts.push(formatDistance(v.lengthMetres, isMetric));
    if (v.eventKind && FIXED_LABEL_LEDGER_KINDS.has(v.eventKind)) {
      parts.push(t(`sectionHistory.kind_${v.eventKind}` as never));
    }
    return parts.join(' · ');
  };

  // Without a title the card has no header to carry the unpin control, so it leads the body.
  const unpin =
    pinnedVersion != null && !readOnly ? (
      <Button
        testID="section-history-unpin"
        label={t('sectionHistory.unpin')}
        variant="ghost"
        size="sm"
        icon="pin-off"
        disabled={isReverting}
        onPress={onUnpin}
      />
    ) : null;

  return (
    <Card
      variant="flat"
      testID="section-history-panel"
      title={showTitle ? t('sectionHistory.title') : undefined}
      titleAccessory={unpin}
    >
      {!showTitle && unpin != null && <View style={styles.untitledActions}>{unpin}</View>}
      {versions.length > 1 && (
        <View style={styles.block}>
          <Text style={[styles.label, isDark && styles.textSecondaryDark]}>
            {t('sectionHistory.versions')}
          </Text>
          {versions.map((v) => {
            const isCurrent = v.version === newest && pinnedVersion == null;
            const isPinned = v.version === pinnedVersion;
            const isShown = v.version === shownVersion;
            return (
              <View
                key={v.version}
                style={styles.versionRow}
                testID={`section-version-${v.version}`}
              >
                <View style={styles.versionText}>
                  <Text style={[styles.versionTitle, isDark && styles.textDark]} numberOfLines={1}>
                    {t('sectionHistory.version', { version: v.version })}
                    {isCurrent ? ` · ${t('sectionHistory.current')}` : ''}
                    {isPinned ? ` · ${t('sections.pinned')}` : ''}
                  </Text>
                  <Txt
                    role="bodySmall"
                    tone="secondary"
                    numberOfLines={1}
                    testID={`section-version-${v.version}-facts`}
                  >
                    {versionFacts(v)}
                  </Txt>
                </View>
                <Button
                  testID={`section-version-${v.version}-show`}
                  label={isShown ? t('sectionHistory.hideOnMap') : t('sectionHistory.showOnMap')}
                  accessibilityLabel={`${t('sectionHistory.version', { version: v.version })}, ${isShown ? t('sectionHistory.hideOnMap') : t('sectionHistory.showOnMap')}`}
                  variant="ghost"
                  size="sm"
                  onPress={() => onShowVersion(isShown ? null : v.version)}
                />
                {!isPinned && !isCurrent && !readOnly && (
                  <Button
                    testID={`section-version-${v.version}-revert`}
                    label={t('sectionHistory.revert')}
                    accessibilityLabel={t('sectionHistory.revertVersion', {
                      version: v.version,
                    })}
                    variant="ghost"
                    size="sm"
                    icon="undo-variant"
                    disabled={isReverting}
                    onPress={() => onRevert(v.version)}
                  />
                )}
              </View>
            );
          })}
        </View>
      )}

      {history.length === 0 ? (
        <EmptyState variant="inline" title={t('sectionHistory.empty')} />
      ) : (
        history.map((e, index) => {
          if (e.kind === 'quiet_redraws') {
            return (
              <ChangeEventRow
                key={e.id}
                isDark={isDark}
                date={formatFullDate(ledgerDate(e.at))}
                headline={t('sectionHistory.quietRedraws', {
                  count: e.quietCount ?? 1,
                  from: formatFullDate(ledgerDate(e.quietFrom ?? e.at)),
                  to: formatFullDate(ledgerDate(e.quietTo ?? e.at)),
                })}
                muted
                marked={false}
                ruled={index > 0}
                testID="section-history-event-quiet_redraws"
                reasonTestID={`section-history-reason-${e.id}`}
              />
            );
          }
          const d = e.details ?? NO_EVENT_DETAILS;
          const copy = changeCopy(
            t,
            {
              kind: e.kind,
              summary: d.summary,
              siblingCount: d.siblings.length,
              version: d.version ?? e.geometryVersion ?? undefined,
              anchoredInPlace: d.moved === false,
              rideCount: d.memberCount ?? d.around.length,
              sportFrom: d.sportFrom,
              sportTo: d.sportTo,
            },
            isMetric
          );
          const headline = copy.headline ?? e.kind;
          const isMuted = e.kind === 'baseline' || e.kind === 'algorithm_changed';
          const folded = e.kind === 'pr_rebased' && d.summary?.foldedInto != null;
          const marked = hasMarked && e.id === focusEventId;
          const before = d.summary?.versionBefore;
          const after = d.summary?.versionAfter;
          const shownLine = after ?? before;
          return (
            <ChangeEventRow
              key={e.id}
              ref={marked ? markedRow : undefined}
              isDark={isDark}
              date={formatFullDate(ledgerDate(e.at))}
              headline={headline}
              reason={copy.reason}
              muted={isMuted}
              marked={marked}
              ruled={index > 0}
              testID={`section-history-event-${e.kind}`}
              reasonTestID={`section-history-reason-${e.id}`}
            >
              {e.kind === 'formed' && d.splitFrom ? (
                <View style={styles.block}>
                  <Text style={[styles.label, isDark && styles.textSecondaryDark]}>
                    {t('sectionHistory.splitFrom')}
                  </Text>
                  <SplitTarget link={d.splitFrom} direction="from" />
                </View>
              ) : null}
              {e.kind === 'split' && d.splitInto.length > 0 && (
                <View style={styles.block}>
                  <Text style={[styles.label, isDark && styles.textSecondaryDark]}>
                    {t('sectionHistory.splitInto')}
                  </Text>
                  <View style={styles.chips}>
                    {d.splitInto.map((link) => (
                      <SplitTarget key={link.id} link={link} direction="into" />
                    ))}
                  </View>
                </View>
              )}
              {e.kind === 'pr_rebased' && !folded && d.prFrom != null && d.prTo != null && (
                <Txt role="bodySmall" tone="secondary">
                  {inSport(
                    d.prSport,
                    d.prDirection,
                    t('sectionHistory.prMoved', {
                      from: formatDuration(d.prFrom),
                      to: formatDuration(d.prTo),
                    })
                  )}
                </Txt>
              )}
              {before != null && after != null && onShowPair ? (
                <Button
                  testID={`section-history-pair-${e.id}`}
                  label={t('sectionHistory.beforeAndAfter')}
                  variant="secondary"
                  size="sm"
                  style={styles.lineAction}
                  onPress={() => onShowPair(before, after)}
                />
              ) : shownLine != null ? (
                <Button
                  testID={`section-history-line-${e.id}`}
                  label={t('sectionHistory.showOnMap')}
                  variant="secondary"
                  size="sm"
                  style={styles.lineAction}
                  onPress={() => onShowVersion(shownLine)}
                />
              ) : null}
              {copy.records.map((line, i) => (
                <Txt role="bodySmall" tone="secondary" key={`${i}-${line}`}>
                  {line}
                </Txt>
              ))}
              {d.around.length > 0 && (
                <>
                  <Text style={[styles.label, isDark && styles.textSecondaryDark]}>
                    {t('sectionHistory.ridesAfter', { count: d.around.length })}
                  </Text>
                  <ActivityChips
                    ids={d.around}
                    testID={`section-history-around-${e.id}`}
                    names={activityNames}
                  />
                </>
              )}
            </ChangeEventRow>
          );
        })
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  block: {
    marginBottom: spacing.sm,
  },
  label: {
    ...typography.label,
    color: colors.textSecondary,
    marginTop: spacing.xs,
    marginBottom: spacing.xs,
  },
  versionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  versionText: {
    flex: 1,
  },
  versionTitle: {
    ...typography.bodySmall,
    color: colors.textPrimary,
  },
  lineAction: {
    alignSelf: 'flex-start',
    marginTop: spacing.xs,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    alignItems: 'center',
  },
  splitTarget: {
    maxWidth: '100%',
  },
  untitledActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginBottom: spacing.sm,
  },
  textDark: {
    color: darkColors.textPrimary,
  },
  textSecondaryDark: {
    color: darkColors.textSecondary,
  },
});
