import * as Notifications from 'expo-notifications';

import { debug } from '@/shared/debug/debug';
import { REST_ALERT_ID } from '@/shared/app/restAlert';

const log = debug.create('RestAlert');

export interface RestAlertPort {
  schedule(id: string, fireAt: number, title: string): Promise<void>;
  cancel(id: string): Promise<void>;
  /** Removes an alert already shown, which `cancel` does not reach. */
  dismiss(id: string): Promise<void>;
  /** Shows the alert now, with the sound and vibration of the scheduled one. */
  present(id: string, title: string): Promise<void>;
}

interface RestAlert {
  /**
   * Make the scheduled alert match the rest in progress: `restEndsAt` is when it
   * ends, or null when there is no timed rest. A suspended app cannot vibrate at a
   * time of its choosing, so the end of rest is a local notification the system
   * delivers, which Android may hold back by most of the rest. While the process
   * runs, a timer presents the alert at the rest end itself and cancels the
   * scheduled one, which stays as the fallback for a process that is not running.
   */
  sync(restEndsAt: number | null, now: number, title: string): Promise<void>;
  clear(): Promise<void>;
}

/** Keeps at most one alert pending, and touches the port only when the rest end changes. */
export function createRestAlert(port: RestAlertPort): RestAlert {
  let pendingFor: number | null = null;
  let shown = false;
  let pulse: ReturnType<typeof setTimeout> | null = null;

  function disarm(): void {
    if (pulse !== null) clearTimeout(pulse);
    pulse = null;
  }

  /** A suspended process may have let the scheduled alert show, and a killed one may leave it. */
  async function retire(force: boolean): Promise<void> {
    disarm();
    const wasScheduled = pendingFor !== null;
    const dismiss = force || wasScheduled || shown;
    pendingFor = null;
    shown = false;
    if (wasScheduled) {
      try {
        await port.cancel(REST_ALERT_ID);
      } catch (e) {
        log.warn('could not cancel the rest alert', e);
      }
    }
    if (!dismiss) return;
    try {
      await port.dismiss(REST_ALERT_ID);
    } catch (e) {
      log.warn('could not dismiss the rest alert', e);
    }
  }

  async function present(title: string): Promise<void> {
    shown = true;
    try {
      await port.cancel(REST_ALERT_ID);
      await port.present(REST_ALERT_ID, title);
    } catch (e) {
      log.warn('could not present the rest alert', e);
    }
  }

  return {
    async sync(restEndsAt, now, title) {
      if (restEndsAt === null || restEndsAt <= now) {
        await retire(false);
        return;
      }
      if (pendingFor === restEndsAt) return;
      disarm();
      pendingFor = restEndsAt;
      try {
        await port.schedule(REST_ALERT_ID, restEndsAt, title);
        if (pendingFor !== restEndsAt) return;
        disarm();
        pulse = setTimeout(
          () => {
            pulse = null;
            pendingFor = null;
            void present(title);
          },
          Math.max(0, restEndsAt - Date.now())
        );
      } catch (e) {
        pendingFor = null;
        log.warn('could not schedule the rest alert', e);
      }
    },
    clear: () => retire(true),
  };
}

/**
 * The system's local notifications as the alert's port. The notification fires with the sound the
 * system gives a notification, which is what a suspended app can do at a time it did not choose.
 */
export const notificationRestAlertPort: RestAlertPort = {
  async schedule(id, fireAt, title) {
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: { title, sound: 'default', data: { restAlert: true } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(fireAt) },
    });
  },
  async cancel(id) {
    await Notifications.cancelScheduledNotificationAsync(id);
  },
  async dismiss(id) {
    await Notifications.dismissNotificationAsync(id);
  },
  async present(id, title) {
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: { title, sound: 'default', data: { restAlert: true } },
      trigger: null,
    });
  },
};
