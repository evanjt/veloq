import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { remote, type FfiLiveConnection } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { formatDurationHuman } from '@/shared/format';
import { runSettingCommand } from '@/shared/storage/settingsStorage';
import { Button, Stack } from '@/shared/ui';
import { colors, darkColors, spacing, typography } from '@/theme';
import { linkedDeviceRoute } from '../lib/deviceLink/linkedDeviceRoute';
import { remoteLink } from '../lib/deviceLink/remoteLinkSession';

/** How often the time a connection has been up is worked out again. */
const ELAPSED_TICK_MS = 60_000;

/**
 * The connections a device holds now, each with how long it has been up, how it
 * reached the phone and Disconnect. A device with several also has one action
 * that ends them all. Ending a connection keeps the device linked.
 */
export function LiveConnections({
  deviceId,
  deviceName,
  connections,
  onChanged,
}: {
  deviceId: string;
  deviceName: string;
  connections: FfiLiveConnection[];
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  if (connections.length === 0) return null;

  const ended = () => {
    remoteLink.refresh();
    onChanged();
  };

  return (
    <View style={styles.list}>
      {connections.map((connection) => (
        <LiveConnection
          key={connection.id}
          connection={connection}
          onDisconnect={() => {
            if (runSettingCommand(() => remote.disconnectLinkedConnection(connection.id))) ended();
          }}
        />
      ))}
      {connections.length > 1 ? (
        <Button
          label={t('remoteLink.disconnectDevice', { name: deviceName })}
          onPress={() => {
            if (runSettingCommand(() => remote.disconnectLinkedDevice(deviceId))) ended();
          }}
          variant="ghost"
          testID={`live-connections-disconnect-${deviceId}`}
        />
      ) : null}
    </View>
  );
}

function LiveConnection({
  connection,
  onDisconnect,
}: {
  connection: FfiLiveConnection;
  onDisconnect: () => void;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ELAPSED_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor(now / 1000 - connection.since));
  const route = linkedDeviceRoute(
    { route: connection.route, remoteAddress: connection.remoteAddress ?? '' },
    t
  );

  return (
    <Stack row align="center" gap="sm" testID={`live-connection-${connection.id}`}>
      <View style={styles.fill}>
        <Text style={[styles.detail, { color: palette.textPrimary }]}>
          {t('remoteLink.upFor', { duration: formatDurationHuman(seconds) })}
        </Text>
        {route ? (
          <Text style={[styles.detail, { color: palette.textSecondary }]}>{route}</Text>
        ) : null}
      </View>
      <Button
        label={t('remoteLink.disconnect')}
        onPress={onDisconnect}
        variant="ghost"
        testID={`live-connection-disconnect-${connection.id}`}
      />
    </Stack>
  );
}

const styles = StyleSheet.create({
  list: {
    gap: spacing.xs,
    paddingLeft: spacing.xl,
  },
  fill: {
    flex: 1,
  },
  detail: {
    ...typography.caption,
  },
});
