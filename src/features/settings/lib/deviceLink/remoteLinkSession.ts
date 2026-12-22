import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { AppState, Platform } from 'react-native';
import { DisconnectReason, LinkWakePlatform, remote } from 'veloqrs';
import { i18n } from '@/i18n';
import { confirmAction } from '@/shared/ui/dialog';
import { useRemoteLinkStatus } from '@/shared/app/remoteLinkStatus';
import { serviceAnnouncer } from '@/shared/native/serviceAnnouncer';
import { linkDirectOn } from './linkDirect';
import { answerNextGarminRequest } from '../garmin/garminLinkRequests';
import {
  endPushRegistrationUnlessNeeded,
  getExpoPushToken,
} from '../notifications/pushTokenRegistration';
import { getNotificationPreferences } from '../../stores/NotificationPreferencesStore';
import { createRemoteLink, type RelaySocket, type RemoteLink } from './remoteLink';

/** Its own tag, so releasing it never releases recording's keep-awake. */
const KEEP_AWAKE_TAG = 'veloq-remote-link';

/** Whether the listener or the system's name registration was refused local network access. */
function localNetworkRefused(): boolean {
  return remote.directAnnouncement()?.refused === true || serviceAnnouncer.registrationFailed();
}

const link = createRemoteLink({
  direct: linkDirectOn,
  refused: localNetworkRefused,
  // iOS puts the app out of the active state while its local network prompt is up.
  promptUp: () => Platform.OS === 'ios' && AppState.currentState === 'inactive',
  engine: {
    linkedRooms: () => remote.linkedRooms(),
    relayForRoom: (room) => remote.relayForRoom(room),
    acceptOffer: (room, offer) => remote.acceptOffer(room, offer),
    disconnectAll: (reason) => remote.disconnectAll(reason),
    setInFront: (inFront) => remote.setInFront(inFront),
    connectedClients: () => remote.connectedClients(),
    transferUnderWay: () => remote.transferUnderWay(),
    directListen: (open) => remote.directListen(open).then((opened) => opened !== undefined),
    pairingAdmitted: () => remote.pairingAsk() !== null,
    setWakeToken: (token) =>
      remote.setWakeToken(
        token,
        Platform.OS === 'ios' ? LinkWakePlatform.Ios : LinkWakePlatform.Android
      ),
  },
  // Needs no sign-in and no notification preference: a link works for any source.
  wakeToken: getExpoPushToken,
  multicast: { hold: serviceAnnouncer.holdMulticast },
  releaseWakeToken: () =>
    endPushRegistrationUnlessNeeded({ pushOn: getNotificationPreferences().enabled }),
  open: relaySocket,
  keepAwake: {
    on: () => {
      activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
    },
    off: () => {
      deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
    },
  },
  diagnose: __DEV__ ? (line) => console.warn(`[remote link] ${line}`) : undefined,
});

function relaySocket(url: string): RelaySocket {
  const ws = new WebSocket(url);
  const socket: RelaySocket = {
    send: (message) => ws.send(message),
    close: () => ws.close(),
    onopen: null,
    onmessage: null,
    onclose: null,
  };
  ws.onopen = () => socket.onopen?.();
  ws.onmessage = (event) => socket.onmessage?.({ data: event.data });
  ws.onclose = () => socket.onclose?.();
  return socket;
}

/**
 * The name this phone gives a linked browser: the manufacturer and model
 * Android reports. iOS exposes no device name to an app, so it sends none and
 * the page keeps its generic words.
 */
export function deviceName(constants: { Brand?: string; Model?: string } | undefined): string {
  const model = constants?.Model?.trim() ?? '';
  const brand = constants?.Brand?.trim() ?? '';
  if (!model) return brand;
  return model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model}`.trim();
}

remote.setDeviceName(
  Platform.OS === 'android'
    ? deviceName(Platform.constants as { Brand?: string; Model?: string })
    : ''
);

/** How often a connected browser's waiting Garmin request is looked for. */
const PHONE_REQUEST_POLL_MS = 500;

/** Ask the athlete to allow a key from a linked browser. A dismissal is a refusal. */
function allowGarminKey(browser: string): Promise<boolean> {
  return new Promise((resolve) => {
    confirmAction({
      title: i18n.t('remoteLink.garminAllowTitle', { name: browser }),
      message: i18n.t('remoteLink.garminAllowMessage'),
      confirmLabel: i18n.t('remoteLink.garminAllow'),
      cancelLabel: i18n.t('remoteLink.garminRefuse'),
      required: true,
      onConfirm: () => resolve(true),
      onCancel: () => resolve(false),
    });
  });
}

let phonePoll: ReturnType<typeof setInterval> | null = null;
let answering = false;

function pollPhoneRequests(connected: number): void {
  if (connected === 0) {
    if (phonePoll !== null) clearInterval(phonePoll);
    phonePoll = null;
    return;
  }
  if (phonePoll !== null) return;
  phonePoll = setInterval(() => {
    if (answering) return;
    answering = true;
    answerNextGarminRequest({ engine: remote, allow: allowGarminKey })
      .catch(() => {})
      .finally(() => {
        answering = false;
      });
  }, PHONE_REQUEST_POLL_MS);
}

link.subscribe(({ connected, clients, transferUnderWay, rooms, directRefused }) => {
  useRemoteLinkStatus.setState({ connected, clients, transferUnderWay, rooms, directRefused });
  pollPhoneRequests(connected);
});

function readLinked(): void {
  useRemoteLinkStatus.setState({ linked: remote.listLinkedDevices().length });
}

/**
 * The app's one remote link, driven by the foreground and the linked devices
 * screen. Each foreground and refresh also reads how many browsers are linked.
 */
export const remoteLink: RemoteLink = {
  ...link,
  foreground() {
    link.foreground();
    readLinked();
  },
  refresh() {
    link.refresh();
    readLinked();
  },
};

/** End every browser's connection now, as the connected banner's action. */
export function disconnectRemoteLink(): void {
  remote.disconnectAll(DisconnectReason.Disconnected);
  const clients = remote.connectedClients();
  useRemoteLinkStatus.setState({ connected: clients.length, clients });
}
