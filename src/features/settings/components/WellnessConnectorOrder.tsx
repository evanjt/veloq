import React, { useCallback, useMemo, useReducer, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { settings, type FfiSourceKind, type FfiWellnessConnectors } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { queryKeys } from '@/shared/query/queryKeys';
import { Button, InlineNotice } from '@/shared/ui';
import { RowDivider } from '@/shared/ui/RowGroup';
import { SwitchRow } from '@/shared/ui/SwitchRow';
import { colors, darkColors, spacing, typography } from '@/theme';
import { sourceKindKey } from '@/shared/app/source/sourceKindKey';
import { SettingsCard } from './SettingsCard';

function readHeld(): FfiWellnessConnectors | null {
  try {
    return settings.wellnessConnectors() ?? null;
  } catch {
    return null;
  }
}

/**
 * The connected connectors that serve wellness, in the order that decides which
 * wins where two give the same figure, and the choice to take wellness from one
 * connector only. A write resolves every wellness day again, so it is awaited with
 * a progress line and the controls rest until it ends, and the wellness reads are
 * refreshed after it.
 */
export function WellnessConnectorOrder() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  // Read again when a source is connected or removed on the screen around it.
  const [asked, reload] = useReducer((n: number) => n + 1, 0);
  const readEngine = useEngineRead(['settings', 'activities'], [asked]);
  const held = useMemo(() => readEngine(readHeld), [readEngine]);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const muted = isDark ? darkColors.textSecondary : colors.textSecondary;
  const ink = isDark ? darkColors.textPrimary : colors.textPrimary;

  const write = useCallback(
    async (order: FfiSourceKind[], exclusive: FfiSourceKind | undefined) => {
      setSaving(true);
      setFailed(false);
      try {
        await settings.setWellnessConnectors(order, exclusive);
        reload();
        await queryClient.invalidateQueries({ queryKey: queryKeys.wellness.all });
      } catch {
        setFailed(true);
        reload();
      } finally {
        setSaving(false);
      }
    },
    [queryClient]
  );

  if (!held || held.order.length < 2) return null;
  const { order, exclusive, intervalsPullsGarmin } = held;

  const move = (index: number, by: -1 | 1) => {
    const next = [...order];
    const [kind] = next.splice(index, 1);
    next.splice(index + by, 0, kind as FfiSourceKind);
    void write(next, exclusive);
  };

  return (
    <View testID="wellness-order">
      <Text style={[styles.heading, { color: ink }]}>{t('sources.wellnessOrder.title')}</Text>
      <Text style={[styles.detail, { color: muted }]}>{t('sources.wellnessOrder.rule')}</Text>
      {intervalsPullsGarmin ? (
        <Text style={[styles.detail, { color: muted }]} testID="wellness-order-intervals-garmin">
          {t('sources.wellnessOrder.intervalsPullsGarmin')}
        </Text>
      ) : null}
      {failed ? (
        <InlineNotice
          testID="wellness-order-error"
          tone="error"
          icon="alert-circle-outline"
          title={t('sources.wellnessOrder.failed')}
        />
      ) : null}
      {saving ? (
        <Text style={[styles.detail, { color: muted }]} testID="wellness-order-saving">
          {t('sources.wellnessOrder.saving')}
        </Text>
      ) : null}
      <SettingsCard>
        {order.map((kind, index) => {
          const id = sourceKindKey(kind);
          const name = t(SOURCE_NAME_KEY[kind]);
          return (
            <View key={id}>
              {index > 0 ? <RowDivider /> : null}
              <View style={styles.row} testID={`wellness-order-row-${id}`}>
                <Text style={[styles.title, { color: ink }]}>{name}</Text>
                <View style={styles.actions}>
                  <Button
                    label={t('sources.wellnessOrder.moveUp')}
                    accessibilityLabel={t('sources.wellnessOrder.moveUpNamed', { name })}
                    variant="secondary"
                    size="sm"
                    icon="arrow-up"
                    disabled={saving || index === 0}
                    onPress={() => move(index, -1)}
                    testID={`wellness-order-up-${id}`}
                  />
                  <Button
                    label={t('sources.wellnessOrder.moveDown')}
                    accessibilityLabel={t('sources.wellnessOrder.moveDownNamed', { name })}
                    variant="secondary"
                    size="sm"
                    icon="arrow-down"
                    disabled={saving || index === order.length - 1}
                    onPress={() => move(index, 1)}
                    testID={`wellness-order-down-${id}`}
                  />
                </View>
                <SwitchRow
                  title={t('sources.wellnessOrder.only')}
                  value={exclusive === kind}
                  disabled={saving}
                  onValueChange={(on) => void write(order, on ? kind : undefined)}
                  inset="none"
                  testID={`wellness-only-${id}`}
                />
              </View>
            </View>
          );
        })}
      </SettingsCard>
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { ...typography.body, marginTop: spacing.md },
  row: { padding: spacing.md, gap: spacing.xs },
  title: { ...typography.body },
  detail: { ...typography.bodyCompact },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
});
