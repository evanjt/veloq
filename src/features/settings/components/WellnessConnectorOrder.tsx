import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useReducer,
  useState,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { settings, type FfiSourceKind, type FfiWellnessConnectors } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { queryKeys } from '@/shared/query/queryKeys';
import { IconButton, InlineNotice, SectionTitle, SelectButton, Stack } from '@/shared/ui';
import { RowDivider } from '@/shared/ui/RowGroup';
import { colors, darkColors, iconSize, layout, MIN_TAP_TARGET, spacing, typography } from '@/theme';
import { sourceKindKey } from '@/shared/app/source/sourceKindKey';
import { connectorOrderShown, readWellnessConnectors } from '../lib/wellnessConnectorOrder';
import { SettingsCard, SettingsNotice } from './SettingsCard';

/** An order the dev gallery draws in place of the engine's, which a demo library never holds. */
export const WellnessOrderFixture = createContext<FfiWellnessConnectors | undefined>(undefined);

/**
 * The connected connectors that serve wellness, in the order that decides which
 * wins where two give the same figure, and the choice to take wellness from one
 * connector only. A write resolves every wellness day again, so it is awaited with
 * a progress line and the controls rest until it ends, and the wellness reads are
 * refreshed after it.
 */
export function WellnessConnectorOrder() {
  const queryClient = useQueryClient();
  // Read again when a source is connected or removed on the screen around it.
  const [asked, reload] = useReducer((n: number) => n + 1, 0);
  const readEngine = useEngineRead(['settings', 'activities'], [asked]);
  const fixture = useContext(WellnessOrderFixture);
  const engineHeld = useMemo(() => readEngine(readWellnessConnectors), [readEngine]);
  const held = fixture ?? engineHeld;
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const write = useCallback(
    async (order: FfiSourceKind[], exclusive: FfiSourceKind | undefined) => {
      setSaving(true);
      setFailed(false);
      try {
        await settings.setWellnessConnectors(order, exclusive);
        reload();
        await queryClient.invalidateQueries({ queryKey: queryKeys.wellness.all });
        // A threshold and a profile field are read from the first source in
        // this order, so a mounted page re-reads them.
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: queryKeys.thresholdsScreen }),
          queryClient.invalidateQueries({ queryKey: queryKeys.profile.fields }),
        ]);
      } catch {
        setFailed(true);
        reload();
      } finally {
        setSaving(false);
      }
    },
    [queryClient]
  );

  return (
    <WellnessConnectorOrderView
      held={held}
      saving={saving}
      failed={failed}
      onWrite={(order, exclusive) => void write(order, exclusive)}
    />
  );
}

/** The control as the engine's connector read describes it, with the write it asks for left to the caller. */
export function WellnessConnectorOrderView({
  held,
  saving = false,
  failed = false,
  onWrite,
}: {
  held: FfiWellnessConnectors | null;
  saving?: boolean;
  failed?: boolean;
  onWrite: (order: FfiSourceKind[], exclusive: FfiSourceKind | undefined) => void;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const muted = isDark ? darkColors.textSecondary : colors.textSecondary;
  const ink = isDark ? darkColors.textPrimary : colors.textPrimary;
  if (!connectorOrderShown(held)) return null;
  const { order, exclusive, intervalsPullsGarmin } = held;

  const move = (index: number, by: -1 | 1) => {
    const next = [...order];
    const [kind] = next.splice(index, 1);
    next.splice(index + by, 0, kind as FfiSourceKind);
    onWrite(next, exclusive);
  };

  const choices = [
    { value: 'all', label: t('sources.wellnessOrder.all') },
    ...order.map((kind) => ({ value: sourceKindKey(kind), label: t(SOURCE_NAME_KEY[kind]) })),
  ];
  const chosen = exclusive === undefined ? 'all' : sourceKindKey(exclusive);

  return (
    <View testID="wellness-order">
      <SectionTitle level="group">{t('sources.wellnessOrder.title')}</SectionTitle>
      <SettingsCard>
        {order.map((kind, index) => {
          const id = sourceKindKey(kind);
          const name = t(SOURCE_NAME_KEY[kind]);
          return (
            <View key={id}>
              {index > 0 ? <RowDivider inset="edge" /> : null}
              <Stack row gap="xs" style={styles.row} testID={`wellness-order-row-${id}`}>
                <Text
                  style={[styles.position, { color: muted }]}
                  testID={`wellness-order-position-${id}`}
                >
                  {index + 1}
                </Text>
                <Text style={[styles.title, { color: ink }]}>{name}</Text>
                <IconButton
                  testID={`wellness-order-up-${id}`}
                  variant="ghost"
                  compact
                  accessibilityLabel={t('sources.wellnessOrder.moveUpNamed', { name })}
                  disabled={saving || index === 0}
                  onPress={() => move(index, -1)}
                >
                  <IconButton.Glyph name="arrow-up" size={iconSize.md} />
                </IconButton>
                <IconButton
                  testID={`wellness-order-down-${id}`}
                  variant="ghost"
                  compact
                  accessibilityLabel={t('sources.wellnessOrder.moveDownNamed', { name })}
                  disabled={saving || index === order.length - 1}
                  onPress={() => move(index, 1)}
                >
                  <IconButton.Glyph name="arrow-down" size={iconSize.md} />
                </IconButton>
              </Stack>
            </View>
          );
        })}
        <RowDivider inset="edge" />
        <Stack row gap="xs" style={styles.row}>
          <Text style={[styles.title, { color: ink }]}>{t('sources.wellnessOrder.useFrom')}</Text>
          <SelectButton
            testID="wellness-only"
            accessibilityLabel={t('sources.wellnessOrder.useFrom')}
            value={chosen}
            options={choices}
            disabled={saving}
            onChange={(value) =>
              onWrite(
                order,
                value === 'all' ? undefined : order.find((k) => sourceKindKey(k) === value)
              )
            }
          />
        </Stack>
      </SettingsCard>
      <View style={styles.slot}>
        {saving ? (
          <Text style={[styles.detail, { color: muted }]} testID="wellness-order-saving">
            {t('sources.wellnessOrder.saving')}
          </Text>
        ) : null}
      </View>
      {failed ? (
        <SettingsNotice testID="wellness-order-error-frame">
          <InlineNotice
            testID="wellness-order-error"
            tone="error"
            icon="alert-circle-outline"
            title={t('sources.wellnessOrder.failed')}
          />
        </SettingsNotice>
      ) : null}
      <Text style={[styles.detail, styles.caption, { color: muted }]}>
        {t('sources.wellnessOrder.rule')}
      </Text>
      {intervalsPullsGarmin ? (
        <Text
          style={[styles.detail, styles.caption, { color: muted }]}
          testID="wellness-order-intervals-garmin"
        >
          {t('sources.wellnessOrder.intervalsPullsGarmin')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MIN_TAP_TARGET.android,
    paddingLeft: spacing.md,
    paddingRight: spacing.md,
    alignItems: 'center',
  },
  position: { ...typography.bodyCompact, minWidth: spacing.lg },
  title: { ...typography.body, flex: 1 },
  detail: { ...typography.bodyCompact },
  caption: { marginHorizontal: layout.screenPadding, marginBottom: spacing.sm },
  slot: { minHeight: spacing.lg, marginHorizontal: layout.screenPadding },
});
