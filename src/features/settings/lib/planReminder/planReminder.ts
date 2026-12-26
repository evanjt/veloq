/**
 * The daily plan reminder: one local notification a day for each of the next 14 days that holds an
 * open session or race, under one identifier a day on its own channel. The engine says which days
 * and what they hold, so this only schedules. It never asks for the notification permission:
 * only the page's own switch does.
 */

import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { AppState, Platform } from 'react-native';
import { fitness, settings } from 'veloqrs';
import { i18n } from '@/i18n';
import { debug } from '@/shared/debug/debug';
import { readNotificationPermission } from '@/shared/app/permissions/notifications';
import { getEngine, isEngineReady } from '@/shared/native/engine';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { runSettingCommand } from '@/shared/storage/settingsStorage';
import { formatLocalDate } from '@/shared/time/localDay';
import { onSystemZoneChange, resetTimezoneCache } from '@/shared/time/zone';
import { nativeColours } from '@/theme';
import { PLAN_REMINDER_EVENT } from '../notifications/planReminderEvent';

const log = debug.create('Notification');

export const PLAN_REMINDER_KEY = '__plan_reminder';
const PLAN_REMINDER_ID_PREFIX = 'plan-reminder-';
const PLAN_REMINDER_DAYS = 14;
const PLAN_REMINDER_DEFAULT_TIME = '07:00';

/** Its own channel on Android, so it can be silenced without silencing ride notices. */
const CHANNEL_ID = 'veloq-plan-reminder';

export interface PlanReminderChoice {
  on: boolean;
  /** Local `HH:MM`. */
  time: string;
}

/** One day the engine says holds open entries. */
interface PlanReminderDay {
  day: string;
  names: readonly string[];
  count: number;
}

/** One notification to hold: its identifier, when it fires and what it says. */
interface PlanReminderRequest {
  identifier: string;
  at: Date;
  day: string;
  body: string;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The stored choice. An absent, unreadable or malformed value reads as off at 07:00. */
export function parsePlanReminder(raw: string | null | undefined): PlanReminderChoice {
  const off = { on: false, time: PLAN_REMINDER_DEFAULT_TIME };
  if (!raw) return off;
  try {
    const parsed = JSON.parse(raw) as { on?: unknown; time?: unknown };
    const time =
      typeof parsed.time === 'string' && TIME_PATTERN.test(parsed.time)
        ? parsed.time
        : PLAN_REMINDER_DEFAULT_TIME;
    return { on: parsed.on === true, time };
  } catch {
    return off;
  }
}

function readPlanReminder(): PlanReminderChoice {
  return parsePlanReminder(settings.getSetting(PLAN_REMINDER_KEY));
}

/** Store the choice and bring the schedule in line. False when the engine refused the write. */
export function writePlanReminder(choice: PlanReminderChoice): boolean {
  const saved = runSettingCommand(() =>
    settings.setSetting(PLAN_REMINDER_KEY, JSON.stringify(choice))
  );
  if (saved) void reconcilePlanReminder();
  return saved;
}

/** The text of a day's reminder: its names and a count of any more, nothing else. */
function planReminderBody(day: PlanReminderDay): string {
  const names = day.names.join(', ');
  const more = day.count - day.names.length;
  return more > 0 ? `${names} ${i18n.t('planReminder.more', { count: more })}` : names;
}

/**
 * The notifications to hold: one a day, none for an empty day, none for a time already past, and
 * never more than the 14 days asked for.
 */
function planReminderRequests(
  days: readonly PlanReminderDay[],
  time: string,
  now: Date
): PlanReminderRequest[] {
  const [hours, minutes] = time.split(':').map(Number) as [number, number];
  const out: PlanReminderRequest[] = [];
  for (const day of days.slice(0, PLAN_REMINDER_DAYS)) {
    if (day.count === 0 || day.names.length === 0) continue;
    const [year, month, date] = day.day.split('-').map(Number) as [number, number, number];
    const at = new Date(year, month - 1, date, hours, minutes, 0, 0);
    if (at.getTime() <= now.getTime()) continue;
    out.push({
      identifier: `${PLAN_REMINDER_ID_PREFIX}${day.day}`,
      at,
      day: day.day,
      body: planReminderBody(day),
    });
  }
  return out;
}

async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: i18n.t('planReminder.channelName'),
    description: i18n.t('planReminder.channelDescription'),
    importance: AndroidImportance.DEFAULT,
    lightColor: nativeColours.notificationAccent,
  });
}

/** Cancel every held plan reminder. A wipe also clears the whole schedule. */
async function cancelPlanReminders(): Promise<void> {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((request) => request.identifier.startsWith(PLAN_REMINDER_ID_PREFIX))
      .map((request) => Notifications.cancelScheduledNotificationAsync(request.identifier))
  );
}

async function apply(): Promise<void> {
  // A closed engine answers every setting with nothing, which reads as off and would cancel what
  // the last run scheduled. Opening reconciles again.
  if (!isEngineReady()) return;
  const choice = readPlanReminder();
  if (!choice.on || (await readNotificationPermission()) !== 'granted') {
    await cancelPlanReminders();
    return;
  }
  const now = new Date();
  const days = fitness.getPlanReminderDays(formatLocalDate(now), PLAN_REMINDER_DAYS);
  const wanted = planReminderRequests(days, choice.time, now);
  const held = new Map(
    (await Notifications.getAllScheduledNotificationsAsync())
      .filter((request) => request.identifier.startsWith(PLAN_REMINDER_ID_PREFIX))
      .map((request) => [request.identifier, request] as const)
  );
  const keep = new Set<string>();
  const title = i18n.t('planReminder.title');
  let channelReady = false;
  for (const request of wanted) {
    const existing = held.get(request.identifier);
    const trigger = existing?.trigger as { value?: number; date?: number | string } | null;
    const firesAt = trigger?.value ?? trigger?.date;
    const same =
      existing !== undefined &&
      existing.content.body === request.body &&
      existing.content.title === title &&
      (firesAt === undefined || new Date(firesAt).getTime() === request.at.getTime());
    if (same) {
      keep.add(request.identifier);
      continue;
    }
    if (!channelReady) {
      await ensureChannel();
      channelReady = true;
    }
    await Notifications.scheduleNotificationAsync({
      identifier: request.identifier,
      content: {
        title,
        body: request.body,
        data: { event_type: PLAN_REMINDER_EVENT, day: request.day },
        priority: 'default',
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: request.at,
        ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
      },
    });
    keep.add(request.identifier);
  }
  await Promise.all(
    [...held.keys()]
      .filter((identifier) => !keep.has(identifier))
      .map((identifier) => Notifications.cancelScheduledNotificationAsync(identifier))
  );
}

let pending: Promise<void> = Promise.resolve();

/** Bring the schedule in line with the plan. Calls run one after another. */
function reconcilePlanReminder(): Promise<void> {
  const run = pending.then(apply).catch((error: unknown) => {
    log.warn('Could not reconcile the plan reminder:', error);
  });
  pending = run;
  return run;
}

/** A change often arrives as a burst of events, so one reconcile answers the burst. */
const SETTLE_MS = 2000;

/**
 * Reconcile now and whenever the answer may have changed: the engine opens, the plan or its
 * pairings change, a sync settles, the time zone changes or the app returns to the front.
 * Returns the function that stops it.
 */
export function startPlanReminder(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const soon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void reconcilePlanReminder();
    }, SETTLE_MS);
  };
  void reconcilePlanReminder();
  const listen = (): (() => void) => {
    const engine = getEngine();
    if (!engine) return () => undefined;
    const stops = (['calendar', 'activities', 'settings'] as const).map((event) =>
      engine.subscribe(event, soon)
    );
    return () => stops.forEach((stop) => stop());
  };
  let stopEvents = listen();
  let lastNonce = useEngineStatus.getState().readyNonce;
  const stopEngine = useEngineStatus.subscribe((state) => {
    if (state.readyNonce === lastNonce) return;
    lastNonce = state.readyNonce;
    void reconcilePlanReminder();
    stopEvents();
    stopEvents = listen();
  });
  const stopZone = onSystemZoneChange(() => {
    resetTimezoneCache();
    void reconcilePlanReminder();
  });
  const appState = AppState.addEventListener('change', (next) => {
    if (next === 'active') void reconcilePlanReminder();
  });
  return () => {
    if (timer) clearTimeout(timer);
    stopEngine();
    stopEvents();
    stopZone();
    appState.remove();
  };
}
