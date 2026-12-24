/**
 * The intervals.icu webhook: it checks the shared secret and sends the
 * athlete's devices their pushes.
 */

import { isLegacy, liveRows, pruneDeadTokens, type DeviceToken } from './devices';
import type { Env } from './env';
import { sendPush } from './expoPush';
import { errorName, reportFault, reportWebhookShape } from './faults';
import { jsonResponse } from './http';
import { athleteKey, dedupeKey } from './keys';
import { buildPushMessages, pushDataFor } from './pushMessages';
import { pushLedger } from './pushLedger';
import { sealedCollapseId, sealPushData } from './pushSeal';
import { RECEIPT_TTL_SECONDS, type SentPush } from './pushReceipts';
import { secretsMatch } from './secrets';
import { webhookShapeLine } from './webhookShape';

/** How long a delivered event is remembered, so a redelivery inside it is not pushed again. */
const DEDUPE_TTL_SECONDS = 300;

/** Webhook events we process (others are ignored) */
const PROCESSED_EVENTS = new Set([
  'ACTIVITY_UPLOADED',
  'ACTIVITY_ANALYZED',
  'ACTIVITY_ACHIEVEMENTS',
  'FITNESS_UPDATED',
  'WELLNESS_UPDATED',
  'SPORT_SETTINGS_UPDATED',
]);

/**
 * Build the visible portion of the push for events that warrant a tray
 * notification. iOS is sent it, and the iOS notification service extension
 * rewrites the generic text in place with enriched content. A legacy Android
 * token is sent it as the only entry its build draws. A verified Android token
 * gets the data push alone, so a force-stopped Android package shows nothing
 * until the app is opened. Returns null for events that shouldn't
 * surface a tray entry on their own (wellness/fitness updates are
 * background-only).
 */
function visibleContentForEvent(
  type: string,
  activityId: string | undefined
): { title: string; body: string } | null {
  if (type === 'ACTIVITY_UPLOADED' || type === 'ACTIVITY_ANALYZED') {
    return {
      title: 'Activity Recorded',
      body: activityId ? 'New activity received' : 'New activity synced',
    };
  }
  return null;
}

/**
 * Receive webhook events from intervals.icu.
 * Validates shared secret, looks up device tokens, sends each a data push and,
 * on iOS, a visible push for an activity event.
 *
 * intervals.icu payload format:
 * { secret: "...", events: [{ athlete_id, type, timestamp, activity?: {...} }] }
 */
export async function handleIntervalsWebhook(request: Request, env: Env): Promise<Response> {
  if (!env.WEBHOOK_SECRET) {
    reportFault({ kind: 'webhook_refused', code: 'misconfigured' });
    return jsonResponse({ error: 'Server misconfigured' }, 500);
  }

  try {
    const payload = (await request.json()) as {
      secret?: string;
      events?: {
        athlete_id?: string;
        type?: string;
        timestamp?: string;
        activity?: { id?: string };
      }[];
    };

    // Validate shared secret. The route is public, so the comparison must not
    // say how much of a guess was right.
    // During a rotation the previous secret is also accepted, while it is set.
    const current = await secretsMatch(payload.secret, env.WEBHOOK_SECRET);
    const previous =
      !current &&
      !!env.WEBHOOK_SECRET_PREVIOUS &&
      (await secretsMatch(payload.secret, env.WEBHOOK_SECRET_PREVIOUS));
    if (!current && !previous) {
      reportFault({ kind: 'webhook_refused', code: 'bad_secret' });
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    const shape = webhookShapeLine(payload, new Date().toISOString(), env.WEBHOOK_SHAPE_ATHLETE);
    if (shape) reportWebhookShape(shape);

    if (!payload.events || !Array.isArray(payload.events)) {
      return jsonResponse({ success: true }); // Nothing to process
    }

    // An event is claimed as seen before its pushes go out, so a redelivery
    // racing this one sends nothing twice. A failure before any push is sent,
    // or a send the push service refused for load on every device, releases the
    // claim, so the sender's retry delivers that event, and only fails that
    // event: the others in the batch still go out and stay seen.
    // The response waits for every push and prune, so returning cancels none.
    const skipDedupe = (payload as { skip_dedupe?: boolean }).skip_dedupe === true;
    let failed = 0;

    for (const event of payload.events) {
      if (!event.athlete_id || !event.type) continue;
      if (!PROCESSED_EVENTS.has(event.type)) continue;
      try {
        const sent: boolean | null = await startEventPushes(
          env,
          {
            athlete_id: event.athlete_id,
            type: event.type,
            timestamp: event.timestamp,
            activity: event.activity,
          },
          skipDedupe
        );
        if (sent === false) failed += 1;
      } catch (err) {
        failed += 1;
        reportFault({ kind: 'worker_error', name: errorName(err) });
      }
    }

    if (failed > 0) {
      return jsonResponse({ error: 'Processing failed' }, 500);
    }
    return jsonResponse({ success: true });
  } catch (err) {
    reportFault({ kind: 'worker_error', name: errorName(err) });
    return jsonResponse({ error: 'Processing failed' }, 500);
  }
}

/**
 * Send one webhook event's pushes and prune the dead tokens behind them.
 * Returns false when no device was reached because the service was unreachable
 * or overloaded (the claim is then released), true otherwise, or null when
 * there is nothing to send: the
 * athlete has no live device, or the event was already claimed. The device rows
 * are read before the claim, so an event that cannot push writes nothing.
 * Throws when the device rows cannot be read, before any claim is made.
 */
async function startEventPushes(
  env: Env,
  event: { athlete_id: string; type: string; timestamp?: string; activity?: { id?: string } },
  skipDedupe: boolean
): Promise<boolean | null> {
  const athleteId = event.athlete_id;

  // Look up device tokens for this athlete first. An event with no live device
  // sends nothing, so it is not claimed: the claim is a write to the store's
  // daily allowance, and spending it on events that cannot push would leave
  // none for the sign-ins that share the day.
  const key = athleteKey(athleteId);
  const tokens = liveRows(
    (await env.DEVICE_TOKENS.get(key, 'json')) as DeviceToken[] | null,
    Date.now()
  );
  if (tokens.length === 0) return null;

  // Deduplicate: skip if we already processed this event recently.
  // Bypass with `"skip_dedupe": true` at the top of the webhook body for
  // test iteration (curl loop against the same activity_id).
  const seen = skipDedupe
    ? null
    : dedupeKey(athleteId, event.type, event.activity?.id, event.timestamp);
  // A dedupe read or write the store refuses is reported and the event goes on
  // unclaimed. It is pushed, and a redelivery inside the window pushes it again,
  // since the record that would have suppressed it was not written.
  if (seen) {
    try {
      if (!(await pushLedger(env).claim(seen, DEDUPE_TTL_SECONDS))) return null;
    } catch (err) {
      reportFault({ kind: 'upstream_failed', upstream: 'kv', name: errorName(err) });
    }
  }

  // The visible title and body go to iOS, where the notification service
  // extension rewrites them in place, and to a legacy Android token, whose
  // build draws nothing else. `buildPushMessages` drops them for a verified
  // Android token: there the OS draws the placeholder under a tag of its own
  // and the native worker's entry stands beside it rather than replacing it.
  // The data payload wakes the handler on both, which posts the enriched
  // notification itself.
  const pushData = pushDataFor(event);
  const visible = visibleContentForEvent(event.type, event.activity?.id);
  const perDeviceResults = tokens.map((device) =>
    sendExpoPush(
      env,
      { athleteId, token: device.token, platform: device.platform, legacy: isLegacy(device) },
      pushData,
      device.pushKey,
      visible
    )
      .then(({ alive, reached }) => ({ token: device.token, alive, reached }))
      .catch((err) => {
        reportFault({ kind: 'push_failed', path: 'webhook', name: errorName(err) });
        // Transient transport error, keep the token (don't prune).
        return { token: device.token, alive: true, reached: false };
      })
  );

  // The prune runs once this athlete's pushes settle. The pushes have gone
  // out by then, so a failed prune leaves the event seen: the dead token
  // reports itself again on the next push.
  return (async () => {
    const results = await Promise.all(perDeviceResults);
    // No device was reached: every send failed for a reason that says nothing
    // about the push. Releasing the claim lets a redelivery notify them. When
    // any device was reached the claim stays, or a redelivery would notify it
    // twice.
    if (!results.some((r) => r.reached)) {
      if (seen) {
        try {
          await pushLedger(env).release(seen);
        } catch (err) {
          reportFault({ kind: 'upstream_failed', upstream: 'kv', name: errorName(err) });
        }
      }
      return false;
    }
    const dead = results.filter((r) => !r.alive).map((r) => r.token);
    try {
      await pruneDeadTokens(env, athleteId, dead);
    } catch (err) {
      reportFault({ kind: 'upstream_failed', upstream: 'kv', name: errorName(err) });
    }
    return true;
  })();
}

/**
 * Send one or two pushes for an event via Expo Push Service. Expo handles FCM
 * (Android) and APNs (iOS) routing transparently, with the platform
 * credentials held on the Expo project.
 *
 * With `visible` on iOS or a legacy Android token, a tray push goes first and a
 * silent data push behind it. Without `visible`, or on a verified Android
 * token, only the silent one. The visible push
 * carries generic text the caller wrote and, for an activity event, a `route`
 * the device reads when the notification is tapped. The silent push carries
 * event_type and activity_id. No personal data is in either.
 *
 * A refused ticket is logged, and an accepted one is kept for the receipt
 * check. Returns true if the token is still alive on Expo's side, false if
 * Expo reported DeviceNotRegistered (caller should remove the token from KV).
 * `reached` is false when every send failed for a transient reason.
 */
async function sendExpoPush(
  env: Env,
  device: SentPush,
  plain: Record<string, unknown>,
  pushKey: string | undefined,
  visible: { title: string; body: string } | null
): Promise<{ alive: boolean; reached: boolean }> {
  // A device that registered a push key gets the event sealed, and a collapse
  // id that names no activity. A row with no key, from an older build, gets the
  // plain fields.
  const activityId = typeof plain.activity_id === 'string' ? plain.activity_id : null;
  const data = pushKey ? { ...(await sealPushData(pushKey, plain)) } : plain;
  const collapse = pushKey && activityId ? await sealedCollapseId(pushKey, activityId) : null;
  const messages = buildPushMessages(
    device.token,
    data,
    visible,
    device.platform,
    device.legacy,
    collapse
  );

  let alive = true;
  let reached = false;
  for (const payload of messages) {
    const sent = await sendPush(payload, {
      path: 'webhook',
      platform: device.platform,
      legacy: device.legacy,
      accessToken: env.EXPO_ACCESS_TOKEN,
    });
    if (!sent.transient) reached = true;
    if (sent.outcome === 'unregistered') alive = false;
    if (sent.ticketId) await keepForReceipt(env, sent.ticketId, device);
  }

  return { alive, reached };
}

/**
 * Keep an accepted push until its receipt is read, with its token and athlete,
 * so a receipt naming an unregistered device can be pruned. A failed write
 * loses one receipt only.
 */
async function keepForReceipt(env: Env, ticketId: string, device: SentPush): Promise<void> {
  try {
    await pushLedger(env).keep(ticketId, device, RECEIPT_TTL_SECONDS);
  } catch (err) {
    reportFault({ kind: 'upstream_failed', upstream: 'kv', name: errorName(err) });
  }
}
