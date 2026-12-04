/**
 * The retired sections as rows in the retired layer's sheet: the name, the length and the
 * section that took the ground, with Restore beside a row the ledger can restore. A row
 * selects its section on the map, whether or not the section has a line to draw.
 */

import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { FfiRetiredMapData } from 'veloqrs';
import { Button, FitText, NameText } from '@/shared/ui';
import { showNotice } from '@/shared/ui/Notice';
import { PressTarget } from '@/shared/ui/PressTarget';
import { useTheme, useMetricSystem } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { formatDistance } from '@/shared/format/format';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import { useSectionLedger } from '../../hooks/useSectionLedger';
import type { RetiredLineRow } from '../../lib/retiredLineCollection';

/**
 * Restore for one retired row. The engine names the version it can restore from; the row
 * offers the action only when it did. Once restored the row leaves the list on the engine's
 * `sections` event and a notice offers Open.
 */
function RestoreAction({ sectionId, version }: { sectionId: string; version: number }) {
  const { t } = useTranslation();
  const { revert, isReverting } = useSectionLedger(sectionId);

  const restore = async () => {
    if (!(await revert(version))) return;
    showNotice({
      message: t('sectionHistory.restoredTitle'),
      action: {
        label: t('sections.attemptOpen'),
        onPress: () => navigateTo(`/section/${sectionId}`),
      },
    });
  };

  return (
    <Button
      testID={`retired-row-restore-${sectionId}`}
      label={t('common.restore')}
      variant="secondary"
      size="sm"
      loading={isReverting}
      onPress={restore}
    />
  );
}

interface RetiredRowListProps {
  data: FfiRetiredMapData;
  rows: readonly RetiredLineRow[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export function RetiredRowList({ data, rows, selectedId, onSelect }: RetiredRowListProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const isMetric = useMetricSystem();

  const retiredById = new Map(data.retired.map((r) => [r.section.sectionId, r.section]));
  const currentNames = new Map(data.current.map((c) => [c.id, c.name]));

  return (
    <View style={styles.list} testID="retired-row-list">
      {rows.map(({ id }) => {
        const r = retiredById.get(id);
        if (!r) return null;
        const into = r.into
          ? t('sectionHistory.retiredInto', {
              name: currentNames.get(r.into) ?? t('sectionHistory.pairUnnamed'),
            })
          : null;
        const distance =
          r.distanceMeters != null && r.distanceMeters > 0
            ? formatDistance(r.distanceMeters, isMetric)
            : null;
        const title = r.name ?? t('sectionHistory.pairUnnamed');
        const detail = [distance, into].filter(Boolean).join(' · ');
        const restorable = r.restorableVersion != null ? Number(r.restorableVersion) : null;
        return (
          <View key={id} style={styles.row}>
            <PressTarget
              testID={`retired-row-${id}`}
              onPress={() => onSelect(id)}
              accessibilityRole="button"
              accessibilityState={{ selected: selectedId === id }}
              accessibilityLabel={[title, detail].filter(Boolean).join(', ')}
              style={styles.target}
            >
              <View style={styles.line}>
                <NameText style={[styles.title, styles.lineTitle, isDark && styles.textDark]}>
                  {title}
                </NameText>
                {detail ? (
                  <FitText
                    style={[styles.meta, styles.lineDetail, isDark && styles.textSecondaryDark]}
                  >
                    {detail}
                  </FitText>
                ) : null}
              </View>
            </PressTarget>
            {restorable != null ? <RestoreAction sectionId={id} version={restorable} /> : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  line: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm },
  lineTitle: { flexShrink: 1 },
  lineDetail: { flexShrink: 2 },
  target: { flex: 1, minHeight: layout.minTapTarget, justifyContent: 'center' },
  title: { ...typography.body, color: colors.textPrimary },
  meta: { ...typography.caption, color: colors.textSecondary },
  textDark: { color: darkColors.textPrimary },
  textSecondaryDark: { color: darkColors.textSecondary },
});
