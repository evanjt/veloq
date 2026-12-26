import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { remote, type FfiLinkedDevice, type FfiLinkedDevicesScreen } from 'veloqrs';
import { useTheme } from '@/shared/app';
import { useRemoteLinkStatus } from '@/shared/app/remoteLinkStatus';
import { navigateTo } from '@/shared/app/navigation';
import { watchModuleBuilt } from '@/shared/native/garminWatch';
import { engineErrorMessage } from '@/shared/native/engineError';
import {
  Button,
  CollapsibleSection,
  EmptyState,
  Icon,
  NavRow,
  PermissionNotice,
  Row,
  RowGroup,
  SectionTitle,
  Spinner,
  SwitchRow,
  TextField,
} from '@/shared/ui';
import { runSettingCommand } from '@/shared/storage/settingsStorage';
import { confirmAction } from '@/shared/ui/dialog';
import {
  readNotificationPermission,
  requestNotificationPermissionOutcome,
  useNotificationPermission,
} from '@/shared/app/permissions/notifications';
import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import { FullWindowModal } from '@/shared/ui/FullWindowModal';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';
import { requestDeviceApproval } from '../lib/deviceApproval';
import { useDevicePairing } from '../hooks/useDevicePairing';
import { useLinkAnnouncement } from '../hooks/useLinkAnnouncement';
import { useLinkedDeviceChanges } from '../hooks/useLinkedDeviceChanges';
import { linkDirectOn, setLinkDirect } from '../lib/deviceLink/linkDirect';
import { linkedDeviceRoute } from '../lib/deviceLink/linkedDeviceRoute';
import { linkedDeviceState } from '../lib/deviceLink/linkedDeviceState';
import { scopeSummary } from '../lib/deviceLink/linkedDeviceScope';
import { formatDateTime } from '@/shared/format/format';
import { askForWakeNotifications } from '../lib/deviceLink/linkWake';
import { deviceSecretSettled } from '@/shared/storage/routeDbLocation';
import { remoteLink } from '../lib/deviceLink/remoteLinkSession';
import { keepLinkNotices, scheduleLinkNotice } from '../lib/notifications/notificationService';
import { LiveConnections } from './LiveConnections';
import { QrScanner } from './QrScanner';
import { SettingsCard } from './SettingsCard';

/** The connections the detail lists, newest first. */
const CONNECTIONS_LISTED = 20;

/** The changes each browser's detail lists, newest first. */
const CHANGES_LISTED = 5;

/** What Connect does, one plain line each, shown from "How Connect works". */
const HOW_KEYS = [
  'remoteLink.howLinked',
  'remoteLink.howWake',
  'remoteLink.howPrivate',
  'remoteLink.howPlace',
  'remoteLink.howRelay',
  'remoteLink.howAccess',
] as const;

/** The words for who removed a computer, by the engine's `removedBy`. */
const REMOVED_BY_KEYS = {
  phone: 'remoteLink.removedBy.phone',
  itself: 'remoteLink.removedBy.itself',
  lapsed: 'remoteLink.removedBy.lapsed',
} as const;

/** How often the shown address is read again while the setting is on. */
const ADDRESS_POLL_MS = 2_000;

/** What is known of the relay last saved, in words under its field. */
const RELAY_PROBE_KEYS = {
  checking: 'remoteLink.relayChecking',
  answered: 'remoteLink.relayAnswered',
  noAnswer: 'remoteLink.relayNoAnswer',
} as const;

type RelayProbe = keyof typeof RELAY_PROBE_KEYS;

/** Every address the phone answers on, as the engine lists them, each as it is typed. */
function readAddresses(): string[] {
  return remote.directAddresses().map((bound) => `${bound.address}:${bound.port}`);
}

/** The same list keeps the same array, so a poll that finds nothing new renders nothing. */
function sameList(previous: string[], next: string[]): string[] {
  return previous.length === next.length && previous.every((item, i) => item === next[i])
    ? previous
    : next;
}

/** A blank address means the default, which the engine reads as unset. */
function blankAsUnset(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

function readScreen(): FfiLinkedDevicesScreen {
  return remote.linkedDevicesScreen(CHANGES_LISTED, CONNECTIONS_LISTED);
}

/**
 * The device a pairing has just linked or renewed. A renewal renews its link
 * to now and a new link starts one, so the device renewed last is the one
 * just paired, whichever it was.
 */
function justPaired(devices: readonly FfiLinkedDevice[]): FfiLinkedDevice | undefined {
  let newest: FfiLinkedDevice | undefined;
  for (const device of devices) {
    if (device.expiresAt == null) continue;
    if (newest === undefined || device.expiresAt > (newest.expiresAt ?? 0)) newest = device;
  }
  return newest;
}

/** The devices linked to this library, with remove, and the way to link one more. */
export function LinkedDevices({ inviteCode }: { inviteCode?: string | undefined }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const [screen, setScreen] = useState<FfiLinkedDevicesScreen>(readScreen);
  const { browsers, refusedToday } = screen;
  // A device unlinked by its own computer or lapsed is seen only in a fresh read, so each read takes
  // the notices of devices the list no longer shows down.
  useEffect(() => {
    void keepLinkNotices(browsers.map(({ device }) => device.id));
  }, [browsers]);
  const [explaining, setExplaining] = useState(false);
  const [code, setCode] = useState('');
  const [codeRefused, setCodeRefused] = useState(false);
  const [relay, setRelay] = useState(screen.relay ?? '');
  const [stun, setStun] = useState(screen.stun ?? '');
  const [endpointsRefused, setEndpointsRefused] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [relayProbe, setRelayProbe] = useState<RelayProbe | null>(null);
  // An answer counts only for the save that asked for it.
  const probeAsked = useRef(0);

  const [direct, setDirect] = useState(linkDirectOn);
  const [addresses, setAddresses] = useState<string[]>(() =>
    linkDirectOn() ? readAddresses() : []
  );

  useEffect(() => {
    if (!direct) return undefined;
    const timer = setInterval(
      () => setAddresses((held) => sameList(held, readAddresses())),
      ADDRESS_POLL_MS
    );
    return () => clearInterval(timer);
  }, [direct]);

  const changeDirect = (value: boolean) => {
    if (!setLinkDirect(value)) return;
    setDirect(value);
    remoteLink.refresh();
    setAddresses(value ? readAddresses() : []);
  };

  const reload = useCallback(() => {
    const next = readScreen();
    setScreen(next);
    remoteLink.refresh();
    return next;
  }, []);
  // The launch no longer waits for the device secret, so a read made before it lands is made again.
  useEffect(() => {
    let live = true;
    void deviceSecretSettled().then(() => {
      if (live) setScreen(readScreen());
    });
    return () => {
      live = false;
    };
  }, []);
  const { outcome, request } = useNotificationPermission();
  const linked = useCallback(
    (once: boolean) => {
      const paired = justPaired(reload().browsers.map(({ device }) => device));
      // A link for one sitting ends within hours, so no day-after notice says it is still linked.
      if (once) return;
      void askForWakeNotifications({
        read: readNotificationPermission,
        confirm: () =>
          new Promise<boolean>((resolve) =>
            confirmAction({
              title: t('remoteLink.notifyAskTitle'),
              message: t('remoteLink.notifyAsk'),
              confirmLabel: t('common.allow'),
              cancelLabel: t('common.cancel'),
              required: true,
              onConfirm: () => resolve(true),
              onCancel: () => resolve(false),
            })
          ),
        request: requestNotificationPermissionOutcome,
      }).then(() => {
        // After the ask, so the permission it may have granted is the one read.
        if (paired === undefined) return undefined;
        return scheduleLinkNotice(paired.id, {
          title: t('remoteLink.noticeTitle', { name: paired.name }),
          body: t('remoteLink.noticeBody', { date: formatDateTime(paired.createdAt * 1000) }),
        });
      });
    },
    [reload, t]
  );
  const pairing = useDevicePairing(linked, inviteCode);
  useLinkAnnouncement();
  const [explained, setExplained] = useState(false);
  const localNetworkRefused = useRemoteLinkStatus((s) => s.directRefused);
  const startLinking = () => {
    // iOS asks for local network access once a link is being made, so the
    // first one is explained before the scanner opens.
    if (Platform.OS === 'ios' && !explained && browsers.length === 0) {
      confirmAction({
        title: t('remoteLink.localNetworkAskTitle'),
        message: t('remoteLink.localNetworkAsk'),
        confirmLabel: t('common.allow'),
        cancelLabel: t('common.cancel'),
        onConfirm: () => {
          setExplained(true);
          void pairing.scan();
        },
      });
      return;
    }
    void pairing.scan();
  };

  const reread = useCallback(() => setScreen(readScreen()), []);
  useLinkedDeviceChanges(reread);

  // A device's own page is pushed over this list and changes the engine's
  // devices (remove, rename, rights, disconnect) without reaching this state,
  // so the list reads the screen again each time it comes back into focus.
  useFocusEffect(
    useCallback(() => {
      setScreen(readScreen());
    }, [])
  );

  const forgetRelayProbe = () => {
    probeAsked.current += 1;
    setRelayProbe(null);
  };

  const probeRelay = async () => {
    const asked = ++probeAsked.current;
    setRelayProbe('checking');
    let answered: boolean;
    try {
      answered = await remote.probeRelay();
    } catch {
      // No probe ran, so there is nothing to say about the relay.
      if (asked === probeAsked.current) setRelayProbe(null);
      return;
    }
    if (asked === probeAsked.current) setRelayProbe(answered ? 'answered' : 'noAnswer');
  };

  const clearOnlyDirect = (device: FfiLinkedDevice) => {
    if (runSettingCommand(() => remote.setLinkOnlyDirect(device.id, false))) reload();
  };

  const clearRemoved = () => {
    if (runSettingCommand(() => remote.clearRemovedLinks())) reload();
  };

  const changeHelperServer = (on: boolean) => {
    if (runSettingCommand(() => remote.setLinkHelperServer(on))) reload();
  };

  const saveEndpoints = () => {
    forgetRelayProbe();
    try {
      const saved = remote.setLinkEndpoints(blankAsUnset(relay), blankAsUnset(stun));
      setRelay(saved.relay ?? '');
      setStun(saved.stun ?? '');
      setEndpointsRefused(null);
      remoteLink.refresh();
      if (saved.relay) void probeRelay();
    } catch (error) {
      setEndpointsRefused(engineErrorMessage(error) || t('engine.failure.database'));
    }
  };

  const submitCode = async () => {
    if (code.trim() === '') return;
    const approval = await requestDeviceApproval('pairing');
    if (approval === null) return;
    const accepted = await pairing.readTyped(code, approval);
    setCodeRefused(!accepted);
    if (accepted) setCode('');
  };

  const state = (device: FfiLinkedDevice) => linkedDeviceState(device, t);
  const computer = pairing.kind === 'computer';
  const waiting = t(computer ? 'remoteLink.waitingComputer' : 'remoteLink.waiting');

  return (
    <View style={styles.page}>
      <SectionTitle level="group" style={styles.groupTitle} testID="linked-devices-group-web">
        {t('remoteLink.groupWeb')}
      </SectionTitle>
      <Text style={[styles.intro, { color: palette.textSecondary }]}>{t('remoteLink.intro')}</Text>
      {direct && addresses.length > 0 ? (
        <View style={styles.actions} testID="remote-link-direct-address">
          <Text style={[styles.detail, { color: palette.textSecondary }]}>
            {t('remoteLink.directAddressHint')}
          </Text>
          {addresses.map((address, index) => (
            <View key={address} style={styles.actions}>
              <Text selectable style={[styles.name, { color: palette.textPrimary }]}>
                {address}
              </Text>
              <Button
                label={t('remoteLink.directAddressCopy')}
                onPress={() => void Clipboard.setStringAsync(address)}
                variant="ghost"
                testID={`remote-link-direct-copy-${index}`}
              />
            </View>
          ))}
        </View>
      ) : null}
      {screen.needsRelink ? (
        <Text
          style={[styles.intro, { color: palette.textSecondary }]}
          testID="remote-link-needs-relink"
        >
          {t('remoteLink.needsRelink')}
        </Text>
      ) : null}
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
            {browsers.map(({ device, connections, live }) => {
              // A connected device's routes are on its connections below.
              const route = live.length === 0 ? linkedDeviceRoute(connections[0], t) : null;
              return (
                <View key={device.id}>
                  <Row
                    testID={`linked-device-${device.id}`}
                    behaviour="navigate"
                    onPress={() => navigateTo(`/linked-devices/${device.id}`)}
                    accessibilityLabel={composeAccessibilityLabel(
                      device.name,
                      state(device),
                      route,
                      scopeSummary(device.scope, t)
                    )}
                  >
                    <Icon name="laptop" size={iconSize.lg} color={palette.textSecondary} />
                    <View style={styles.fill}>
                      <Text style={[styles.name, { color: palette.textPrimary }]}>
                        {device.name}
                      </Text>
                      <Text style={[styles.detail, { color: palette.textSecondary }]}>
                        {state(device)}
                      </Text>
                      {route ? (
                        <Text style={[styles.detail, { color: palette.textSecondary }]}>
                          {route}
                        </Text>
                      ) : null}
                      <Text style={[styles.detail, { color: palette.textSecondary }]}>
                        {scopeSummary(device.scope, t)}
                      </Text>
                    </View>
                  </Row>
                  {device.onlyDirect ? (
                    <View style={styles.actions} testID={`linked-device-only-direct-${device.id}`}>
                      <Text style={[styles.detail, { color: palette.textSecondary }]}>
                        {t('remoteLink.onlyDirect')}
                      </Text>
                      <Button
                        label={t('remoteLink.onlyDirectClear')}
                        onPress={() => clearOnlyDirect(device)}
                        variant="ghost"
                        testID={`linked-device-only-direct-clear-${device.id}`}
                      />
                    </View>
                  ) : null}
                  <LiveConnections
                    deviceId={device.id}
                    deviceName={device.name}
                    connections={live}
                    onChanged={reread}
                  />
                </View>
              );
            })}
          </RowGroup>
        </SettingsCard>
      ) : (
        <EmptyState variant="inline" testID="linked-devices-empty" title={t('remoteLink.empty')} />
      )}

      {screen.removed.length > 0 ? (
        <View style={styles.actions} testID="linked-devices-removed">
          <Text style={[styles.name, { color: palette.textPrimary }]}>
            {t('remoteLink.removedTitle')}
          </Text>
          {screen.removed.map((link) => (
            <View key={link.id} testID={`linked-devices-removed-${link.id}`}>
              <Text style={[styles.name, { color: palette.textPrimary }]}>{link.name}</Text>
              <Text style={[styles.detail, { color: palette.textSecondary }]}>
                {t(
                  REMOVED_BY_KEYS[link.removedBy as keyof typeof REMOVED_BY_KEYS] ??
                    REMOVED_BY_KEYS.phone
                )}
                , {formatDateTime(Number(link.removedAt) * 1000)}
              </Text>
              {link.writes.length === 0 ? (
                <Text style={[styles.detail, { color: palette.textSecondary }]}>
                  {t('remoteLink.removedNoChanges')}
                </Text>
              ) : (
                link.writes.map((write) => (
                  <Text key={write.id} style={[styles.detail, { color: palette.textSecondary }]}>
                    {write.summary}
                  </Text>
                ))
              )}
            </View>
          ))}
          <Button
            label={t('remoteLink.removedClear')}
            onPress={clearRemoved}
            variant="ghost"
            testID="linked-devices-removed-clear"
          />
        </View>
      ) : null}

      {browsers.length > 0 && outcome !== null && outcome !== 'granted' ? (
        <PermissionNotice
          testID="linked-devices-notifications-off"
          outcome={outcome}
          icon="bell-off-outline"
          reason={t('remoteLink.notificationsOff')}
          onAllow={() => void request()}
        />
      ) : null}

      {localNetworkRefused ? (
        <PermissionNotice
          testID="linked-devices-local-network-off"
          outcome="blocked"
          icon="wifi-off"
          reason={t('remoteLink.localNetworkOff')}
          onAllow={() => {}}
        />
      ) : null}

      {pairing.phase === 'waiting' ? (
        <View style={styles.waiting} testID="remote-link-waiting">
          <Spinner label={waiting} />
          <Text style={[styles.detail, { color: palette.textSecondary }]}>{waiting}</Text>
          <Button label={t('common.cancel')} onPress={pairing.cancel} variant="ghost" />
        </View>
      ) : (
        <View style={styles.actions}>
          {pairing.phase === 'expired' ? (
            <Text style={[styles.detail, { color: palette.textSecondary }]}>
              {t(computer ? 'remoteLink.expiredComputer' : 'remoteLink.expired')}
            </Text>
          ) : null}
          <Button label={t('remoteLink.link')} onPress={startLinking} testID="remote-link-link" />
        </View>
      )}

      <CollapsibleSection
        title={t('remoteLink.advancedTitle')}
        expanded={advanced}
        onToggle={setAdvanced}
        testID="remote-link-advanced"
      >
        <View style={styles.advanced}>
          {pairing.phase !== 'waiting' ? (
            <View style={styles.actions}>
              <TextField
                label={t('remoteLink.codeLabel')}
                hint={t('remoteLink.codeHint')}
                error={codeRefused ? t('remoteLink.invalidCode') : null}
                value={code}
                onChangeText={(text) => {
                  setCode(text);
                  setCodeRefused(false);
                }}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!pairing.busy}
                returnKeyType="go"
                onSubmitEditing={() => void submitCode()}
                testID="remote-link-code"
              />
              <Button
                label={t('remoteLink.codeLink')}
                onPress={() => void submitCode()}
                variant="ghost"
                disabled={pairing.busy}
                testID="remote-link-code-submit"
              />
            </View>
          ) : null}
          <SwitchRow
            title={t('remoteLink.directTitle')}
            description={t('remoteLink.directDescription')}
            value={direct}
            onValueChange={changeDirect}
            testID="remote-link-direct"
          />
          <SwitchRow
            title={t('remoteLink.helperServerTitle')}
            description={t(
              screen.helperServer
                ? 'remoteLink.helperServerDescription'
                : 'remoteLink.helperServerOffDescription'
            )}
            value={screen.helperServer}
            onValueChange={changeHelperServer}
            testID="remote-link-helper-server"
          />
          <View style={styles.actions}>
            <TextField
              label={t('remoteLink.relayLabel')}
              hint={t('remoteLink.relayHint')}
              value={relay}
              onChangeText={(text) => {
                setRelay(text);
                setEndpointsRefused(null);
                forgetRelayProbe();
              }}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              testID="remote-link-relay"
            />
            {relayProbe ? (
              <Text
                style={[styles.detail, { color: palette.textSecondary }]}
                accessibilityLiveRegion="polite"
                testID="remote-link-relay-probe"
              >
                {t(RELAY_PROBE_KEYS[relayProbe])}
              </Text>
            ) : null}
            <TextField
              label={t('remoteLink.stunLabel')}
              hint={t('remoteLink.stunHint')}
              error={endpointsRefused}
              value={stun}
              onChangeText={(text) => {
                setStun(text);
                setEndpointsRefused(null);
              }}
              autoCapitalize="none"
              autoCorrect={false}
              testID="remote-link-stun"
            />
            <Button
              label={t('remoteLink.endpointsSave')}
              onPress={saveEndpoints}
              variant="ghost"
              testID="remote-link-endpoints-save"
            />
          </View>
        </View>
      </CollapsibleSection>

      {watchModuleBuilt() ? (
        <>
          <SectionTitle
            level="group"
            style={styles.groupTitle}
            testID="linked-devices-group-watches"
          >
            {t('remoteLink.groupWatches')}
          </SectionTitle>
          <SettingsCard>
            <RowGroup>
              <NavRow
                icon="watch-variant"
                title={t('garminWatch.title')}
                onPress={() => navigateTo('/garmin-watch')}
                testID="linked-devices-garmin-watch"
              />
            </RowGroup>
          </SettingsCard>
        </>
      ) : null}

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
  // The page's own gap spaces a group's label from what it heads.
  groupTitle: {
    marginTop: 0,
    marginBottom: 0,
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
  advanced: {
    gap: spacing.md,
  },
});
