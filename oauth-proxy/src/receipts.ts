/** The scheduled check of the receipts for the pushes Expo accepted. */

import { pruneDeadTokens } from './devices';
import type { Env } from './env';
import { expoHeaders } from './expoPush';
import { errorName, reportFault } from './faults';
import { RECEIPT_PREFIX, receiptKey } from './keys';
import {
  type ExpoOutcome,
  isSentPush,
  isUnregistered,
  pushRefusal,
  RECEIPT_BATCH,
  type SentPush,
} from './pushReceipts';

/**
 * Read the receipts of the pushes Expo accepted, log every refusal and prune a
 * device Apple or Google reports gone. A receipt not ready yet stays for the
 * next run, and so does every push in a request that failed: only a receipt
 * read is let go.
 */
export async function checkPushReceipts(env: Env): Promise<void> {
  const waiting = new Map<string, SentPush>();
  let cursor: string | undefined;
  do {
    const page = await env.DEVICE_TOKENS.list<unknown>({ prefix: RECEIPT_PREFIX, cursor });
    for (const entry of page.keys) {
      if (isSentPush(entry.metadata)) {
        waiting.set(entry.name.slice(RECEIPT_PREFIX.length), entry.metadata);
      } else {
        await env.DEVICE_TOKENS.delete(entry.name);
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);

  const pending = [...waiting.entries()];
  const dead = new Map<string, string[]>();
  for (let start = 0; start < pending.length; start += RECEIPT_BATCH) {
    const batch = pending.slice(start, start + RECEIPT_BATCH);
    const receipts = await fetchReceipts(
      batch.map(([id]) => id),
      env.EXPO_ACCESS_TOKEN
    );
    if (!receipts) continue;
    for (const [id, sent] of batch) {
      const receipt = receipts[id];
      if (!receipt) continue;
      const refusal = pushRefusal('receipt', receipt, sent);
      if (refusal)
        reportFault({
          kind: 'push_refused',
          path: 'webhook',
          code: refusal.error,
          stage: refusal.stage,
          platform: refusal.platform,
          legacy: refusal.legacy,
        });
      if (isUnregistered(receipt)) {
        dead.set(sent.athleteId, [...(dead.get(sent.athleteId) ?? []), sent.token]);
      }
      await env.DEVICE_TOKENS.delete(receiptKey(id));
    }
  }

  for (const [athleteId, tokens] of dead) {
    try {
      await pruneDeadTokens(env, athleteId, tokens);
    } catch (err) {
      reportFault({ kind: 'upstream_failed', upstream: 'kv', name: errorName(err) });
    }
  }
}

/** One receipt request, or null when it failed and the ids wait for the next run. */
async function fetchReceipts(
  ids: string[],
  accessToken: string | undefined
): Promise<Record<string, ExpoOutcome> | null> {
  try {
    const response = await fetch('https://exp.host/--/api/v2/push/getReceipts', {
      method: 'POST',
      headers: expoHeaders(accessToken),
      body: JSON.stringify({ ids }),
    });
    if (!response.ok) {
      reportFault({ kind: 'receipt_check_failed', status: response.status });
      return null;
    }
    const parsed = (await response.json()) as { data?: Record<string, ExpoOutcome> };
    return parsed.data ?? null;
  } catch (err) {
    reportFault({ kind: 'receipt_check_failed', name: errorName(err) });
    return null;
  }
}
