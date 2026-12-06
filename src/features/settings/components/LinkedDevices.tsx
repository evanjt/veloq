import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { remote, type FfiLinkedDevice, type FfiLinkedDevicesScreen } from 'veloqrs';
import { useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { getEngine } from '@/shared/native/engine';
import { useEngineReady } from '@/shared/native/useEngineReady';
import { Button, EmptyState, Icon, Row, RowGroup, Spinner } from '@/shared/ui';
import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import { FullWindowModal } from '@/shared/ui/FullWindowModal';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';
import { useDevicePairing } from '../hooks/useDevicePairing';
import { linkedDeviceState } from '../lib/linkedDeviceState';
import { scopeSummary } from '../lib/linkedDeviceScope';
import { remoteLink } from '../lib/remoteLinkSession';
import { QrScanner } from './QrScanner';
import { SettingsCard } from './SettingsCard';

/** The connections the detail lists, newest first. */
const CONNECTIONS_LISTED = 20;

/** The changes each browser's detail lists, newest first. */
const CHANGES_LISTED = 5;

/** What Connect does, one plain line each, shown from "How Connect works". */
const HOW_KEYS = [
  'remoteLink.howLinked',
  'remoteLink.howPrivate',
  'remoteLink.howPlace',
  'remoteLink.howRelay',
  'remoteLink.howAccess',
] as const;

function readScreen(): FfiLinkedDevicesScreen {
  return remote.linkedDevicesScreen(CHANGES_LISTED, CONNECTIONS_LISTED);
}

/** The browsers linked to this library, with remove, and the way to link one more. */
export function LinkedDevices({ inviteCode }: { inviteCode?: string | undefined }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const ready = useEngineReady();
  const [screen, setScreen] = useState<FfiLinkedDevicesScreen>(readScreen);
  const { browsers, refusedToday } = screen;
  const [explaining, setExplaining] = useState(false);

  const reload = useCallback(() => {
    setScreen(readScreen());
    remoteLink.refresh();
  }, []);
  const pairing = useDevicePairing(reload, inviteCode);

  useEffect(() => {
    const engine = getEngine();
    if (!ready || !engine) return undefined;
    return engine.subscribe('remoteWrote', () => setScreen(readScreen()));
  }, [ready]);

  const state = (device: FfiLinkedDevice) => linkedDeviceState(device, t);

  return (
    <View style={styles.page}>
      <Text style={[styles.intro, { color: palette.textSecondary }]}>{t('remoteLink.intro')}</Text>
      {refusedToday > 0 ? (
        <Text
          style={[styles.intro, { color: palette.textSecondary }]}
          testID="remote-link-refused-today"
        >
          {t('remoteLink.refusedToday', { count: refusedToday })}
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Button
          label={t('remoteLink.howTitle')}
          onPress={() => setExplaining((v) => !v)}
          variant="ghost"
          testID="remote-link-how"
        />
        {explaining
          ? HOW_KEYS.map((key) => (
              <Text key={key} style={[styles.detail, { color: palette.textPrimary }]}>
                {t(key)}
              </Text>
            ))
          : null}
      </View>

      {browsers.length > 0 ? (
        <SettingsCard>
          <RowGroup>
            {browsers.map(({ device }) => (
              <View key={device.id}>
                <Row
                  testID={`linked-device-${device.id}`}
                  behaviour="navigate"
                  onPress={() => navigateTo(`/linked-devices/${device.id}`)}
                  accessibilityLabel={composeAccessibilityLabel(
                    device.name,
                    state(device),
                    scopeSummary(device.scope, t)
                  )}
                >
                  <Icon name="laptop" size={iconSize.lg} color={palette.textSecondary} />
                  <View style={styles.fill}>
                    <Text style={[styles.name, { color: palette.textPrimary }]}>{device.name}</Text>
                    <Text style={[styles.detail, { color: palette.textSecondary }]}>
                      {state(device)}
                    </Text>
                    <Text style={[styles.detail, { color: palette.textSecondary }]}>
                      {scopeSummary(device.scope, t)}
                    </Text>
                  </View>
                </Row>
              </View>
            ))}
          </RowGroup>
        </SettingsCard>
      ) : (
        <EmptyState variant="inline" testID="linked-devices-empty" title={t('remoteLink.empty')} />
      )}

      {pairing.phase === 'waiting' ? (
        <View style={styles.waiting} testID="remote-link-waiting">
          <Spinner label={t('remoteLink.waiting')} />
          <Text style={[styles.detail, { color: palette.textSecondary }]}>
            {t('remoteLink.waiting')}
          </Text>
          <Button label={t('common.cancel')} onPress={pairing.cancel} variant="ghost" />
        </View>
      ) : (
        <View style={styles.actions}>
          {pairing.phase === 'expired' ? (
            <Text style={[styles.detail, { color: palette.textSecondary }]}>
              {t('remoteLink.expired')}
            </Text>
          ) : null}
          <Button label={t('remoteLink.link')} onPress={pairing.scan} testID="remote-link-link" />
        </View>
      )}

      <FullWindowModal
        visible={pairing.phase === 'scanning'}
        animationType="slide"
        onRequestClose={pairing.cancel}
      >
        <QrScanner
          read={pairing.read}
          title={t('remoteLink.scanTitle')}
          instructions={t('remoteLink.scanInstructions')}
          mismatch={t('remoteLink.invalidCode')}
          onClose={pairing.cancel}
          testID="remote-link-scanner-camera"
        />
      </FullWindowModal>
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    paddingTop: spacing.md,
    gap: spacing.md,
  },
  intro: {
    ...typography.bodySmall,
    paddingHorizontal: layout.screenPadding,
  },
  fill: {
    flex: 1,
  },
  name: {
    ...typography.body,
  },
  detail: {
    ...typography.caption,
  },
  waiting: {
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: layout.screenPadding,
  },
  actions: {
    gap: spacing.sm,
    paddingHorizontal: layout.screenPadding,
  },
});
