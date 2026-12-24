import React, { useCallback, useEffect, useState } from 'react';
import { View, StyleSheet, Platform, Linking } from 'react-native';
import { Text } from 'react-native-paper';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';

import { EmptyState, ScreenSafeAreaView, signalColor } from '@/shared/ui';
import { SettingsScreen, settingsStyles } from '@/features/settings';
import { Icon } from '@/shared/ui/Icon';
import { Stack } from '@/shared/ui/Stack';
import { Button, ToggleButton } from '@/shared/ui/Button';
import { SectionTitle } from '@/shared/ui/SectionTitle';
import { RowGroup } from '@/shared/ui/RowGroup';
import { IconButton } from '@/shared/ui/IconButton';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { chromeMenuIcon } from '@/shared/ui/ChromeIcon';
import { useAnnounceOnAppear } from '@/shared/ui/useAnnounceOnAppear';
import { useTheme } from '@/shared/app';
import { useForeground } from '@/shared/app/useRetryTriggers';
import { openAppSettings } from '@/shared/app/permissions';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';
import { formatPercent } from '@/shared/format';
import { useClock, useRecordingStore } from '@/features/recording';
import {
  useSensorStore,
  startScan,
  stopScan,
  connectPairedSensor,
  releasePairingConnections,
  disconnectSensor,
  reconnectSensor,
  canReconnect,
  needsPairingHere,
  isBleAvailable,
  refreshBleAccess,
  turnOnBluetooth,
  displayedSensorSource,
  metricsSuppliedBy,
  distinctLabels,
  isUnnamed,
  liveSamplesFor,
  nearestFirst,
  signalLevel,
  SensorRow,
  FORMAT_SAMPLE,
} from '@/features/sensors';
import type {
  DiscoveredSensor,
  KnownSensor,
  SensorAvailability,
  SensorKind,
  SensorMetric,
} from '@/features/sensors';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const KIND_ICONS: Record<SensorKind, React.ComponentProps<typeof MaterialCommunityIcons>['name']> =
  {
    heartRate: 'heart-pulse',
    power: 'lightning-bolt',
    cadence: 'rotate-right',
    runningCadence: 'run',
  };

interface Notice {
  testID: string;
  icon: React.ComponentProps<typeof MaterialCommunityIcons>['name'];
  title: string;
  description: string;
  action?: { label: string; onPress: () => void };
}

function openLocationSettings(): void {
  Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS').catch(() => {
    Linking.openSettings();
  });
}

/**
 * What stops a scan, and the one action that fixes it, or null when Scan can
 * run. Below Android 12 the grant a scan needs is location, so the copy says
 * so rather than naming a Bluetooth permission the system never shows.
 */
function availabilityNotice(availability: SensorAvailability, t: TFunction): Notice | null {
  const needsLocationGrant = Platform.OS === 'android' && Number(Platform.Version) < 31;
  switch (availability) {
    case 'unsupported':
      return {
        testID: 'sensor-availability-unsupported',
        icon: 'bluetooth-off',
        title: t('sensors.availability.unsupportedTitle'),
        description: t('sensors.availability.unsupportedHint'),
      };
    case 'poweredOff':
      return {
        testID: 'sensor-availability-poweredOff',
        icon: 'bluetooth-off',
        title: t('sensors.availability.poweredOffTitle'),
        // iOS lets an app neither turn the radio on nor open its page.
        ...(Platform.OS === 'android'
          ? {
              description: t('sensors.availability.poweredOffHint'),
              action: {
                label: t('sensors.availability.turnOn'),
                onPress: () => void turnOnBluetooth(),
              },
            }
          : { description: t('sensors.availability.poweredOffHintIos') }),
      };
    case 'unauthorised':
      return {
        testID: 'sensor-availability-unauthorised',
        icon: 'shield-lock-outline',
        title: needsLocationGrant
          ? t('sensors.availability.locationPermissionTitle')
          : t('sensors.availability.permissionTitle'),
        description: needsLocationGrant
          ? t('sensors.availability.locationPermissionHint')
          : t('sensors.availability.permissionHint'),
        action: { label: t('sensors.availability.allow'), onPress: () => void startScan() },
      };
    case 'blocked':
      return {
        testID: 'sensor-availability-blocked',
        icon: 'shield-lock-outline',
        title: needsLocationGrant
          ? t('sensors.availability.locationPermissionTitle')
          : t('sensors.availability.permissionTitle'),
        description: needsLocationGrant
          ? t('sensors.availability.locationBlockedHint')
          : t('sensors.availability.blockedHint'),
        action: { label: t('common.openSettings'), onPress: openAppSettings },
      };
    case 'needsLocation':
      return {
        testID: 'sensor-availability-needsLocation',
        icon: 'map-marker-off',
        title: t('sensors.availability.locationOffTitle'),
        description: t('sensors.availability.locationOffHint'),
        action: {
          label: t('sensors.availability.openLocationSettings'),
          onPress: openLocationSettings,
        },
      };
    default:
      return null;
  }
}

function SensorSettingsScreenContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();

  const scanning = useSensorStore((s) => s.scanning);
  const discovered = useSensorStore((s) => s.discovered);
  const knownSensors = useSensorStore((s) => s.knownSensors);
  const pairedOn = useSensorStore((s) => s.pairedOn);
  const connections = useSensorStore((s) => s.connections);
  const isLoaded = useSensorStore((s) => s.isLoaded);
  const availability = useSensorStore((s) => s.availability);
  const scanFinished = useSensorStore((s) => s.scanFinished);
  const activeSources = useSensorStore((s) => s.activeSources);
  const suppliedKinds = useSensorStore((s) => s.suppliedKinds);
  const latestSensor = useRecordingStore((s) => s.latestSensor);

  useEffect(() => {
    if (!isLoaded) {
      useSensorStore.getState().initialise();
    }
  }, [isLoaded]);

  useEffect(() => {
    return () => {
      stopScan();
      void releasePairingConnections();
    };
  }, []);

  // Open settings leaves the app, and a grant or location services turned on
  // there is only seen by reading again on the way back.
  useForeground(() => void refreshBleAccess());

  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const accentText = isDark ? darkColors.actionLink : colors.actionLink;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;

  const handleScan = useCallback(() => {
    if (scanning) {
      stopScan();
      return;
    }
    void startScan();
  }, [scanning]);

  const handlePair = useCallback((sensor: DiscoveredSensor) => {
    stopScan();
    const known = { id: sensor.id, name: sensor.name, kinds: sensor.kinds };
    useSensorStore.getState().addKnownSensor(known);
    void connectPairedSensor(known);
  }, []);

  const handleForget = useCallback((sensor: KnownSensor) => {
    useSensorStore.getState().removeKnownSensor(sensor.id);
    disconnectSensor(sensor.id);
  }, []);

  const handleChooseSource = useCallback((sensor: KnownSensor, kind: SensorMetric) => {
    if (sensor.preferredFor?.includes(kind)) return;
    useSensorStore.getState().setPreferredSource(sensor.id, kind);
  }, []);

  // One sensor's overflow menu is open at a time, and the one naming it is the sensor's id.
  const [menuSensorId, setMenuSensorId] = useState<string | null>(null);
  const closeMenu = useCallback(() => setMenuSensorId(null), []);

  const pairedIds = new Set(knownSensors.map((s) => s.id));
  const pairedMetrics = new Map(
    knownSensors.map((sensor) => [sensor.id, metricsSuppliedBy(sensor, suppliedKinds[sensor.id])])
  );
  const sourceOf = (kind: SensorMetric) =>
    displayedSensorSource(kind, knownSensors, activeSources[kind]);
  // A metric two or more paired sensors supply is a choice of source. One that
  // a single sensor supplies has nothing to choose between, so it is a label.
  const isChoice = (kind: SensorMetric) =>
    [...pairedMetrics.values()].filter((kinds) => kinds.includes(kind)).length > 1;
  const sharedMetric = (['heartRate', 'power', 'cadence'] as const).some(isChoice);
  const discoverable = nearestFirst(discovered.filter((d) => !pairedIds.has(d.id)));
  const readableName = (sensor: { id: string; name: string; kinds: SensorKind[] }) =>
    isUnnamed(sensor)
      ? t('sensors.unnamed', { kind: t(`sensors.kinds.${sensor.kinds[0] ?? 'heartRate'}`) })
      : sensor.name;
  const pairedLabels = distinctLabels(
    knownSensors.map((s) => ({ id: s.id, label: readableName(s) }))
  );
  const discoveredLabels = distinctLabels(
    discoverable.map((s) => ({ id: s.id, label: readableName(s) }))
  );

  // The metrics a connected sensor is the recorded source of, each with the
  // value it last sent from the recording store's one live copy.
  const liveSamples = (sensor: KnownSensor) =>
    liveSamplesFor({
      sensorId: sensor.id,
      connected: connections[sensor.id]?.status === 'connected',
      metrics: pairedMetrics.get(sensor.id) ?? [],
      activeSources,
      latestSensor,
    });
  const showsLiveSample = knownSensors.some((s) => liveSamples(s).length > 0);
  const now = useClock(showsLiveSample);
  const bleAvailable = isBleAvailable();
  const blocking = availabilityNotice(availability, t);
  const foundNothing = !blocking && !scanning && scanFinished && discoverable.length === 0;
  const notice: Notice | null =
    blocking ??
    (foundNothing
      ? {
          testID: 'sensor-scan-empty',
          icon: 'magnify-close',
          title: t('sensors.noneFound'),
          description: t('sensors.noneFoundHint'),
          action: { label: t('sensors.scanAgain'), onPress: () => void startScan() },
        }
      : null);
  useAnnounceOnAppear(notice ? `${notice.title}. ${notice.description}` : null);

  const kindItem = (kind: SensorKind, color: string) => (
    <Stack key={kind} row gap="xs">
      <Icon name={KIND_ICONS[kind]} size={iconSize.sm} color={color} />
      <Text style={[styles.kindLabel, { color }]}>{t(`sensors.kinds.${kind}`)}</Text>
    </Stack>
  );

  const renderKinds = (kinds: SensorKind[], color: string) => (
    <View style={styles.kindRow}>{kinds.map((kind) => kindItem(kind, color))}</View>
  );

  // Each metric a choice is made for is recorded from one sensor. A filled chip
  // is the sensor it is recorded from, and tapping an unfilled one makes that
  // sensor the source. A metric only this sensor supplies is a plain label.
  const renderSources = (sensor: KnownSensor) => (
    <View style={styles.kindRow}>
      {(pairedMetrics.get(sensor.id) ?? []).map((kind) => {
        if (!isChoice(kind)) return kindItem(kind, textSecondary);
        const isSource = sourceOf(kind) === sensor.id;
        return (
          <ToggleButton
            key={kind}
            testID={`sensor-source-${sensor.id}-${kind}`}
            label={t(`sensors.kinds.${kind}`)}
            accessibilityLabel={t('sensors.recordFrom', {
              kind: t(`sensors.kinds.${kind}`),
              name: pairedLabels.get(sensor.id) ?? sensor.name,
            })}
            selected={isSource}
            icon={KIND_ICONS[kind]}
            onPress={() => handleChooseSource(sensor, kind)}
          />
        );
      })}
    </View>
  );

  return (
    <ScreenSafeAreaView testID="sensor-settings-screen">
      <SettingsScreen>
        {knownSensors.length > 0 ? (
          <View testID="sensors-paired-section" style={styles.section}>
            <SectionTitle level="group" style={settingsStyles.groupLabel} inset={false}>
              {t('sensors.paired', 'Paired sensors')}
            </SectionTitle>
            {sharedMetric ? (
              <Text style={[styles.sourceHint, { color: textSecondary }]}>
                {t('sensors.chooseSourceHint')}
              </Text>
            ) : null}
            <RowGroup inset="edge">
              {knownSensors.map((sensor) => {
                const connection = connections[sensor.id];
                const name = pairedLabels.get(sensor.id) ?? sensor.name;
                const statusColor =
                  connection?.status === 'connected'
                    ? signalColor('ok', isDark)
                    : connection
                      ? signalColor('warn', isDark)
                      : textSecondary;
                const forget: MenuPopupAction = {
                  key: 'forget',
                  label: t('sensors.forget', 'Forget'),
                  ...chromeMenuIcon('delete'),
                  testID: `sensor-forget-${sensor.id}`,
                  onPress: () => handleForget(sensor),
                  destructive: true,
                };
                return (
                  <SensorRow
                    key={sensor.id}
                    testID={`sensor-paired-${sensor.id}`}
                    name={name}
                    accessory={
                      <Stack row gap="xs">
                        {canReconnect(connection?.status) ? (
                          <Button
                            testID={`sensor-reconnect-${sensor.id}`}
                            onPress={() => void reconnectSensor(sensor.id)}
                            label={t('sensors.reconnect', 'Reconnect')}
                            variant="ghost"
                            size="sm"
                          />
                        ) : null}
                        <MenuPopup
                          title={t('activity.moreActions')}
                          entries={[forget]}
                          visible={menuSensorId === sensor.id}
                          onDismiss={closeMenu}
                        >
                          <IconButton
                            testID={`sensor-more-${sensor.id}`}
                            accessibilityLabel={`${t('activity.moreActions')}: ${name}`}
                            onPress={() => setMenuSensorId(sensor.id)}
                          >
                            <Icon name="dots-vertical" size={iconSize.md} color={textSecondary} />
                          </IconButton>
                        </MenuPopup>
                      </Stack>
                    }
                  >
                    {renderSources(sensor)}
                    {liveSamples(sensor).map(({ kind, sample }) => (
                      <Text
                        key={kind}
                        testID={`sensor-live-${sensor.id}-${kind}`}
                        style={[styles.liveText, { color: textPrimary }]}
                      >
                        {t('sensors.lastSample', {
                          value: FORMAT_SAMPLE[kind](sample.value),
                          seconds: Math.max(0, Math.round((now - sample.at) / 1000)),
                        })}
                      </Text>
                    ))}
                    <Text style={[styles.statusText, { color: statusColor }]}>
                      {needsPairingHere(sensor, pairedOn)
                        ? t('sensors.status.needsPairing')
                        : connection
                          ? t(`sensors.status.${connection.status}`)
                          : t('sensors.status.disconnected', 'Not connected')}
                      {connection?.batteryPercent != null
                        ? ` · ${formatPercent(connection.batteryPercent)}`
                        : ''}
                    </Text>
                  </SensorRow>
                );
              })}
            </RowGroup>
          </View>
        ) : null}

        {/* Scan */}
        <View style={styles.section}>
          <SectionTitle level="group" style={settingsStyles.groupLabel} inset={false}>
            {t('sensors.addSensor', 'Add a sensor')}
          </SectionTitle>

          {knownSensors.length === 0 ? (
            <View testID="sensors-empty">
              <EmptyState
                variant="inline"
                title={t('sensors.nonePairedTitle', 'No sensors paired')}
                description={t('sensors.purpose')}
              />
            </View>
          ) : null}

          {!bleAvailable ? (
            <EmptyState
              icon="bluetooth-off"
              title={t('sensors.bleUnavailable', 'Bluetooth is not available')}
              description={t(
                'sensors.bleUnavailableHint',
                'This build does not include Bluetooth support.'
              )}
              variant="compact"
            />
          ) : notice ? (
            <View testID={notice.testID} accessibilityLiveRegion="polite">
              <EmptyState
                icon={notice.icon}
                title={notice.title}
                description={notice.description}
                actionLabel={notice.action?.label}
                onAction={notice.action?.onPress}
                actionTestID="sensor-availability-action"
                variant="compact"
              />
            </View>
          ) : (
            <>
              <Button
                testID="sensor-scan-button"
                style={[
                  styles.scanButton,
                  knownSensors.length === 0 && styles.scanButtonUnderEmpty,
                ]}
                onPress={handleScan}
                label={
                  scanning
                    ? t('sensors.stopScan', 'Stop scanning')
                    : t('sensors.scan', 'Scan for sensors')
                }
                icon="bluetooth-connect"
              />
              {knownSensors.length > 0 ? (
                <Text style={[styles.purpose, { color: textSecondary }]}>
                  {t('sensors.purpose')}
                </Text>
              ) : null}

              {discoverable.map((sensor) => {
                const label = discoveredLabels.get(sensor.id) ?? sensor.name;
                const level = signalLevel(sensor.rssi);
                const signalLabel =
                  level == null ? null : t('sensors.signal', { dbm: Math.round(sensor.rssi ?? 0) });
                return (
                  <View key={sensor.id} style={styles.frame}>
                    <SensorRow
                      framed
                      testID={`sensor-discovered-${sensor.id}`}
                      name={label}
                      signal={
                        level != null && signalLabel != null
                          ? { level, label: signalLabel, testID: `sensor-signal-${sensor.id}` }
                          : undefined
                      }
                      press={{
                        accessibilityLabel: [`${t('sensors.pair')}: ${label}`, signalLabel]
                          .filter(Boolean)
                          .join(', '),
                        onPress: () => handlePair(sensor),
                        trailing: (
                          <Text style={[styles.pairText, { color: accentText }]}>
                            {t('sensors.pair', 'Pair')}
                          </Text>
                        ),
                      }}
                    >
                      {renderKinds(sensor.kinds, textSecondary)}
                    </SensorRow>
                  </View>
                );
              })}

              {scanning && discoverable.length === 0 ? (
                <Text style={[styles.searchingLine, { color: textSecondary }]}>
                  {t('sensors.searching', 'Searching for nearby sensors…')}
                </Text>
              ) : null}
            </>
          )}
        </View>
      </SettingsScreen>
    </ScreenSafeAreaView>
  );
}

const styles = StyleSheet.create({
  section: {
    paddingHorizontal: spacing.md,
  },
  searchingLine: {
    ...typography.bodySmall,
    paddingVertical: spacing.sm,
  },
  frame: {
    marginBottom: spacing.sm,
  },
  sourceHint: {
    ...typography.bodySmall,
    paddingBottom: spacing.sm,
  },
  kindRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    marginTop: spacing.xxs,
  },
  kindLabel: {
    ...typography.caption,
  },
  statusText: {
    ...typography.captionBold,
    marginTop: spacing.xxs,
  },
  liveText: {
    ...typography.caption,
    fontVariant: ['tabular-nums'],
    marginTop: spacing.xxs,
  },
  pairText: {
    ...typography.pillValue,
  },
  scanButton: {
    marginBottom: spacing.xs,
  },
  // The empty block ends 12 dp below its caption; this lifts the gap to the 16 dp rhythm.
  scanButtonUnderEmpty: {
    marginTop: spacing.xs,
  },
  purpose: {
    ...typography.caption,
    marginBottom: spacing.sm,
  },
});

export const SensorSettingsScreen = withScreenBoundary(
  SensorSettingsScreenContent,
  'SensorSettings'
);
