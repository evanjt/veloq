import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { navigateTo } from '@/shared/app/navigation';
import { Button, SignalStatus, type SignalLevel } from '@/shared/ui';
import { Stack } from '@/shared/ui/Stack';
import { formatPercent } from '@/shared/format';
import { spacing } from '@/theme';
import { useRecordingStore } from '@/features/recording/light';

import { useSensorStore } from '../store';
import { FORMAT_SAMPLE } from '../lib/sensorDisplay';
import { SensorRow } from './SensorRow';
import {
  distinctLabels,
  isUnnamed,
  sessionSensorRows,
  type SessionSensorRow,
  type SessionSensorState,
} from '../lib/sensorRows';
import {
  connectSensorForSession,
  dropSensorForSession,
  reconnectSensor,
} from '../lib/sensorManager';

type IconName = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

const STATE_SIGNAL: Record<SessionSensorState, { level: SignalLevel; icon: IconName }> = {
  connected: { level: 'ok', icon: 'bluetooth-connect' },
  connecting: { level: 'idle', icon: 'bluetooth-settings' },
  reconnecting: { level: 'warn', icon: 'bluetooth-settings' },
  noData: { level: 'warn', icon: 'bluetooth-audio' },
  off: { level: 'idle', icon: 'bluetooth-off' },
};

function useSessionRows() {
  const knownSensors = useSensorStore((s) => s.knownSensors);
  const connections = useSensorStore((s) => s.connections);
  const activeSources = useSensorStore((s) => s.activeSources);
  const suppliedKinds = useSensorStore((s) => s.suppliedKinds);
  const latestSensor = useRecordingStore((s) => s.latestSensor);
  const pairedOn = useSensorStore((s) => s.pairedOn);

  return useMemo(
    () =>
      sessionSensorRows({
        knownSensors,
        connections,
        activeSources,
        suppliedKinds,
        latestSensor,
        pairedOn,
      }),
    [knownSensors, connections, activeSources, suppliedKinds, latestSensor, pairedOn]
  );
}

/**
 * A compact way into sensor setup, drawn only while no sensor is paired. With
 * one paired, `SessionSensorList` is the way in.
 */
export function AddSensorChip({ testID }: { testID: string }) {
  const { t } = useTranslation();
  const rows = useSessionRows();
  if (rows.length > 0) return null;
  return (
    <Button
      testID={testID}
      label={t('sensors.addSensor')}
      variant="secondary"
      size="sm"
      icon="bluetooth"
      onPress={() => navigateTo('/sensor-settings')}
    />
  );
}

/**
 * The paired sensors before a ride: one row each with its kind, link state,
 * live value, battery and signal, and a way to disconnect it for this session,
 * with a link to sensor setup, where a pairing is forgotten. With none paired
 * it draws nothing; `AddSensorChip` is the way in then.
 */
export function SessionSensorList() {
  const { t } = useTranslation();
  const rows = useSessionRows();
  if (rows.length === 0) return null;

  const readableName = (row: SessionSensorRow) =>
    isUnnamed(row.sensor)
      ? t('sensors.unnamed', { kind: t(`sensors.kinds.${row.sensor.kinds[0] ?? 'heartRate'}`) })
      : row.sensor.name;
  const labels = distinctLabels(rows.map((row) => ({ id: row.id, label: readableName(row) })));

  return (
    <View testID="entry-sensors" style={styles.list}>
      {rows.map((row) => {
        const name = labels.get(row.id) ?? row.sensor.name;
        const { level, icon } = STATE_SIGNAL[row.state];
        const status = [
          row.state === 'noData'
            ? null
            : row.sensor.kinds.map((kind) => t(`sensors.kinds.${kind}`)).join(', '),
          row.needsPairing
            ? t('sensors.status.needsPairing')
            : row.state === 'off'
              ? t('sensors.status.disconnected')
              : null,
          row.state === 'noData'
            ? row.stuck
              ? t('sensors.stuck')
              : row.sensor.kinds.map((kind) => t(`sensors.silent.${kind}`)).join(' ')
            : row.state === 'off'
              ? null
              : t(`sensors.status.${row.state}`),
          ...row.live.map(({ kind, value }) => FORMAT_SAMPLE[kind](value)),
          row.batteryPercent != null ? formatPercent(row.batteryPercent) : null,
        ]
          .filter((part): part is string => !!part)
          .join(' · ');
        return (
          <SensorRow
            key={row.id}
            testID={`entry-sensor-${row.id}`}
            name={name}
            signal={
              row.signal != null
                ? {
                    level: row.signal,
                    label: t('sensors.signal', { dbm: Math.round(row.rssi ?? 0) }),
                    testID: `entry-sensor-signal-${row.id}`,
                  }
                : undefined
            }
            accessory={
              <Stack row gap="xs">
                {row.canReconnect ? (
                  <Button
                    testID={`entry-sensor-reconnect-${row.id}`}
                    label={t('sensors.reconnect')}
                    variant="ghost"
                    size="sm"
                    onPress={() => void reconnectSensor(row.id)}
                  />
                ) : null}
                {row.state === 'off' ? (
                  <Button
                    testID={`entry-sensor-connect-${row.id}`}
                    label={t('sensors.connect')}
                    variant="ghost"
                    size="sm"
                    onPress={() => void connectSensorForSession(row.id)}
                  />
                ) : (
                  <Button
                    testID={`entry-sensor-disconnect-${row.id}`}
                    label={t('sensors.disconnect')}
                    variant="ghost"
                    size="sm"
                    onPress={() => void dropSensorForSession(row.id)}
                  />
                )}
              </Stack>
            }
          >
            <SignalStatus
              testID={`entry-sensor-status-${row.id}`}
              level={level}
              icon={icon}
              label={status}
            />
          </SensorRow>
        );
      })}
      <Button
        testID="entry-sensors-manage"
        label={t('sensors.title')}
        variant="ghost"
        size="sm"
        onPress={() => navigateTo('/sensor-settings')}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: spacing.xxs,
  },
});
