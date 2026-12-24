import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  type FfiLinkedClient,
  type FfiLinkedConnection,
  type FfiLinkedDevice,
  type FfiRemoteWrite,
} from 'veloqrs';
import { useTheme } from '@/shared/app';
import {
  countryName,
  formatDateTime,
  formatFullDate,
  formatRelativeDateTime,
} from '@/shared/format';
import { useBackDismiss } from '@/shared/app/useBackDismiss';
import { Button, SectionTitle, SwitchRow, TextField } from '@/shared/ui';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import { linkedDeviceRoute } from '../lib/deviceLink/linkedDeviceRoute';
import { linkedDeviceState } from '../lib/deviceLink/linkedDeviceState';
import {
  ADJUSTABLE_RIGHTS,
  ADJUSTABLE_TITLE_KEYS,
  scopeSentences,
  scopeWith,
} from '../lib/deviceLink/linkedDeviceScope';
import { SettingsCard } from './SettingsCard';

/** What a client said it is, in the athlete's words. */
function describeClient(client: FfiLinkedClient | undefined, t: TFunction) {
  if (!client) return null;
  if (client.kind === 'tool') {
    return [client.tool, client.toolVersion].filter(Boolean).join(' ') || t('remoteLink.kindTool');
  }
  if (client.browser && client.os) {
    return t('remoteLink.clientOn', { browser: client.browser, os: client.os });
  }
  return client.browser ?? client.os ?? null;
}

/** When a change landed, as the phone reads a day and a time. */
function whenChanged(at: number): string {
  const instant = new Date(at * 1000); // true-instant: a write stamped in Unix seconds
  return formatRelativeDateTime(instant.toISOString());
}

/** The separator between the parts of a connection's line and between its times. */
const SEPARATOR = ' · ';

/**
 * Where a connection came from and its address: this network with no place, or the
 * internet with the country its address was allocated to when the phone knows it.
 */
function connectionLine(connection: FfiLinkedConnection, t: TFunction): string {
  const where = t(connection.thisNetwork ? 'remoteLink.thisNetwork' : 'remoteLink.internet');
  const country =
    connection.thisNetwork || !connection.country ? null : countryName(connection.country);
  return [where, country, connection.remoteAddress].filter(Boolean).join(SEPARATOR);
}

/** Why a connection ended, in words. An unknown reason reads as a plain close. */
function endReasonLabel(reason: string | undefined, t: TFunction): string {
  switch (reason) {
    case 'backgrounded':
      return t('remoteLink.endReason.backgrounded');
    case 'switched_off':
      return t('remoteLink.endReason.switched_off');
    case 'removed':
      return t('remoteLink.endReason.removed');
    case 'disconnected':
      return t('remoteLink.endReason.disconnected');
    case 'refused':
      return t('remoteLink.endReason.refused');
    case 'window_closed':
      return t('remoteLink.endReason.window_closed');
    default:
      return t('remoteLink.endReason.closed');
  }
}

/** One linked client: what it is, what it may do, its connections and its changes. */
export function LinkedDeviceDetail({
  device,
  writes,
  connections,
  onRename,
  onSetScope,
  onDisconnect,
  onRemove,
  onPutBack,
  onShowMore,
}: {
  device: FfiLinkedDevice;
  writes: FfiRemoteWrite[];
  connections: FfiLinkedConnection[];
  onRename: (name: string) => void;
  onSetScope: (scope: string[]) => void;
  onDisconnect: () => void;
  onRemove: () => void;
  onPutBack: (write: FfiRemoteWrite) => void;
  /** Set while older changes may be unlisted. */
  onShowMore?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const isWatch = device.kind === 'watch';
  const self = describeClient(connections[0]?.client, t);
  const keepsCopy = connections[0]?.client?.keepsCopy;
  const route = linkedDeviceRoute(connections[0], t);
  const muted = [styles.detail, { color: palette.textSecondary }];
  const [draft, setDraft] = useState<string | null>(null);
  useBackDismiss(draft !== null, () => setDraft(null));

  return (
    <View style={styles.page} testID={`linked-device-detail-${device.id}`}>
      <View style={styles.block}>
        <Text style={[styles.name, { color: palette.textPrimary }]}>{device.name}</Text>
        {self ? <Text style={muted}>{self}</Text> : null}
        {keepsCopy != null ? (
          <Text style={muted} testID={`linked-device-copy-${device.id}`}>
            {t(keepsCopy ? 'remoteLink.copyKept' : 'remoteLink.copyNotKept')}
          </Text>
        ) : null}
        <Text style={muted}>
          {t('remoteLink.linkedOn', { date: formatDateTime(device.createdAt * 1000) })}
        </Text>
        <Text style={muted}>{linkedDeviceState(device, t)}</Text>
        {route ? (
          <Text style={muted} testID={`linked-device-route-${device.id}`}>
            {route}
          </Text>
        ) : null}
        {device.expiresAt != null ? (
          <Text style={muted} testID={`linked-device-expires-${device.id}`}>
            {t('remoteLink.linkedUntil', {
              date: formatFullDate(new Date(device.expiresAt * 1000)), // true-instant: the renewal stamp plus the link's lifetime, in Unix seconds
            })}
          </Text>
        ) : null}
        {isWatch ? (
          <Text style={[styles.body, { color: palette.textPrimary }]}>
            {t('remoteLink.watchScope')}
          </Text>
        ) : (
          scopeSentences(device.scope, t).map((sentence) => (
            <Text key={sentence} style={[styles.body, { color: palette.textPrimary }]}>
              {sentence}
            </Text>
          ))
        )}
      </View>

      <Section title={t('remoteLink.connectionsTitle')}>
        {connections.length === 0 ? (
          <Text style={muted}>{t('remoteLink.noConnections')}</Text>
        ) : (
          connections.map((connection, index) => (
            <View
              key={`${connection.startedAt}-${index}`}
              testID={`linked-connection-${index}`}
              style={styles.entry}
            >
              <Text style={[styles.body, { color: palette.textPrimary }]}>
                {connectionLine(connection, t)}
              </Text>
              <Text style={muted}>
                {formatDateTime(connection.startedAt * 1000)}
                {SEPARATOR}
                {connection.endedAt == null
                  ? t('remoteLink.connectedNow')
                  : endReasonLabel(connection.endReason, t)}
              </Text>
            </View>
          ))
        )}
      </Section>

      <Section title={t('remoteLink.changesTitle')} testID={`linked-device-writes-${device.id}`}>
        {writes.length === 0 ? (
          <Text style={muted}>{t('remoteLink.noChanges')}</Text>
        ) : (
          writes.map((write) => (
            <View key={write.id} style={styles.entry} testID={`linked-device-write-${write.id}`}>
              <Text style={[styles.body, { color: palette.textPrimary }]}>{write.summary}</Text>
              <Text style={muted}>
                {whenChanged(write.at)}
                {write.putBackAt != null
                  ? SEPARATOR + t('remoteLink.putBackAt', { when: whenChanged(write.putBackAt) })
                  : null}
              </Text>
              {write.canPutBack ? (
                <View style={styles.buttons}>
                  <Button
                    label={t('remoteLink.putBack')}
                    variant="ghost"
                    onPress={() => onPutBack(write)}
                    testID={`linked-device-put-back-${write.id}`}
                  />
                </View>
              ) : null}
            </View>
          ))
        )}
        {onShowMore ? (
          <View style={styles.buttons}>
            <Button
              label={t('common.showMore')}
              variant="ghost"
              onPress={onShowMore}
              testID={`linked-device-more-${device.id}`}
            />
          </View>
        ) : null}
      </Section>

      {isWatch ? null : (
        <View style={styles.block} testID={`linked-device-scope-${device.id}`}>
          {ADJUSTABLE_RIGHTS.map((right) => (
            <SwitchRow
              key={right}
              title={t(ADJUSTABLE_TITLE_KEYS[right])}
              description={right === 'delete' ? t('remoteLink.allowDeleteDetail') : undefined}
              value={device.scope.includes(right)}
              onValueChange={(on) => onSetScope(scopeWith(device.scope, right, on))}
              inset="none"
              testID={`linked-device-allow-${right}-${device.id}`}
            />
          ))}
        </View>
      )}

      {isWatch ? (
        <View style={styles.block}>
          <Text style={muted} testID="linked-watch-owned">
            {t('remoteLink.watchOwned')}
          </Text>
        </View>
      ) : (
        <View style={styles.actions}>
          {draft !== null ? (
            <>
              <TextField
                label={t('remoteLink.renameLabel')}
                value={draft}
                onChangeText={setDraft}
                testID={`linked-device-rename-field-${device.id}`}
              />
              <View style={styles.buttons}>
                <Button
                  label={t('common.cancel')}
                  variant="ghost"
                  onPress={() => setDraft(null)}
                  testID={`linked-device-rename-cancel-${device.id}`}
                />
                <Button
                  label={t('common.save')}
                  disabled={draft.trim() === ''}
                  onPress={() => {
                    onRename(draft.trim());
                    setDraft(null);
                  }}
                  testID={`linked-device-rename-save-${device.id}`}
                />
              </View>
            </>
          ) : (
            <>
              <Button
                label={t('remoteLink.rename')}
                variant="ghost"
                onPress={() => setDraft(device.name)}
                testID={`linked-device-rename-${device.id}`}
              />
              {device.connectedSince != null ? (
                <Button
                  label={t('remoteLink.disconnect')}
                  variant="ghost"
                  onPress={onDisconnect}
                  testID={`linked-device-disconnect-${device.id}`}
                />
              ) : null}
              <Button
                label={t('remoteLink.remove')}
                onPress={onRemove}
                testID="linked-device-remove"
                variant="destructive"
              />
            </>
          )}
        </View>
      )}
    </View>
  );
}

function Section({
  title,
  children,
  testID,
}: {
  title: string;
  children: React.ReactNode;
  testID?: string;
}) {
  return (
    <View style={styles.block} testID={testID}>
      <SectionTitle>{title}</SectionTitle>
      <SettingsCard>
        <View style={styles.entries}>{children}</View>
      </SettingsCard>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { gap: spacing.md },
  block: { gap: spacing.xs, paddingHorizontal: layout.screenPadding },
  name: { ...typography.body },
  body: { ...typography.bodySmall },
  detail: { ...typography.caption },

  entries: { gap: spacing.sm, padding: spacing.md },
  entry: { gap: spacing.xs },
  actions: { gap: spacing.sm, paddingHorizontal: layout.screenPadding },
  buttons: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm },
});
