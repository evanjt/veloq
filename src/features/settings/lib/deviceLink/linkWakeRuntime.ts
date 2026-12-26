/**
 * The effects of a link wake on this phone, wired to the engine, the relay
 * controller and the tray. The decision itself is `handleLinkWake`.
 *
 * Loaded only when a wake arrives, by the background task and by the
 * foreground notification handler, so a push for an activity never pulls in
 * the relay controller.
 */

import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { remote } from 'veloqrs';
import { i18n } from '@/i18n';
import { ensureCredentialsHydrated, useAuthStore } from '@/shared/app/AuthStore';
import { isFrontUnlocked } from '@/shared/app/appLock';
import { ensureI18nInitialised } from '@/shared/app/ensureI18nInitialised';
import { getEngine, isEngineReady, resolveRouteDbPath } from '@/shared/native/engine';
import { withEngineForWake } from '@/shared/native/engineSuspension';
import {
  deviceSecretSettled,
  libraryOpenCount,
  openLibraryAsync,
} from '@/shared/storage/routeDbLocation';
import { LINK_WAKE_EVENT, type LinkWake } from '@/features/insights/light';
import { handleLinkWake, openLibraryForWake, type LinkWakeDeps } from './linkWake';
import {
  dismissLinkWakeNotifications,
  keepLinkNotices,
  presentLinkWakeNotification,
} from '../notifications/notificationService';
import { WAKE_WINDOW_MS } from './remoteLink';

/** The name of the linked browser the wake id belongs to, empty when the engine names none. */
function linkName(wakeId: string): string {
  try {
    return remote.wakeName(wakeId)?.trim() ?? '';
    // empty-on-error: the name only titles the notification, which still posts unnamed
  } catch {
    return '';
  }
}

async function notify(room: string, wake: LinkWake): Promise<void> {
  await ensureI18nInitialised();
  const name = linkName(wake.id);
  await presentLinkWakeNotification(
    room,
    {
      title: name
        ? i18n.t('remoteLink.wakeTitle', { name })
        : i18n.t('remoteLink.wakeTitleUnnamed'),
      body: i18n.t('remoteLink.wakeBody'),
    },
    { event_type: LINK_WAKE_EVENT, wake: wake.id, kind: wake.kind }
  );
}

/** The app's relay controller, loaded only by a wake that joins a room. */
function relayController(): typeof import('./remoteLinkSession').remoteLink {
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- a push for an activity never loads the relay controller.
  const { remoteLink } = require('./remoteLinkSession') as typeof import('./remoteLinkSession');
  return remoteLink;
}

/** Open the library when a cold start out of front left it closed. */
function openLibraryOutOfFront(): Promise<boolean> {
  return openLibraryForWake({
    ready: isEngineReady,
    openedHere: libraryOpenCount,
    signedIn: async () => {
      await ensureCredentialsHydrated();
      return useAuthStore.getState().isAuthenticated;
    },
    path: resolveRouteDbPath,
    exists: async (path) => (await FileSystem.getInfoAsync(`file://${path}`)).exists,
    open: async (path) => {
      const engine = getEngine();
      return engine !== null && openLibraryAsync(engine, path);
    },
  });
}

/**
 * Carry out one wake push, from the background task or the foreground handler.
 * `handedAt` is when the push reached the app, which starts the window a wake
 * out of front may serve in on Android.
 */
export async function runLinkWake(wake: LinkWake, handedAt = Date.now()): Promise<void> {
  const inFront = isFrontUnlocked;
  if (inFront()) {
    await carryOut(wake, inFront, null);
    return;
  }
  if (Platform.OS === 'android') {
    await carryOut(wake, inFront, handedAt + WAKE_WINDOW_MS);
    return;
  }
  // iPhone stops the engine of an app out of front, so the wake opens it for
  // its own background task and stops it again before the task ends.
  await withEngineForWake(
    (deadline) => carryOut(wake, inFront, deadline),
    () => relayController().closeWakes()
  );
}

/**
 * Decide and carry out the wake. Out of front, `deadline` is when a quiet
 * wake's serve ends, a `Date.now()` time.
 */
async function carryOut(
  wake: LinkWake,
  inFront: () => boolean,
  deadline: number | null
): Promise<void> {
  // A wake can reach a process the athlete swiped away, or one the system
  // started in the background for the push, which opens no library of its own.
  if (deadline !== null) await openLibraryOutOfFront();
  // Joining a room signs with the device secret the open hands over without waiting for it.
  await deviceSecretSettled();
  const deps: LinkWakeDeps = {
    wakeRoom: (id) => remote.wakeRoom(id) ?? null,
    inFront,
    rejoin: (room) => relayController().wake(room),
    // The browser's sync is served inside the push's own window, with no
    // service and nothing in the tray.
    sync: (room) =>
      deadline === null ? Promise.resolve(false) : relayController().serveWake(room, deadline),
    notify: (room) => notify(room, wake),
    dismiss: (room) => dismissLinkWakeNotifications(room),
    keepNotices: async () => {
      if (!isEngineReady()) return;
      const { browsers } = remote.linkedDevicesScreen(0, 0);
      await keepLinkNotices(browsers.map(({ device }) => device.id));
    },
  };
  return handleLinkWake(wake, deps);
}
