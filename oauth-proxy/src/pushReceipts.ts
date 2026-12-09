/**
 * What Expo says about a push, and what of that the worker may log.
 *
 * Expo answers a send with a ticket and hands over a receipt for it later,
 * once Apple or Google has answered. Either can refuse the push, and only an
 * unregistered device is something the worker acts on: a missing or revoked
 * platform credential refuses every push to that platform, and the only place
 * that shows is the log. So every refusal is reported by its stage, Expo's
 * error code, platform and legacy flag. Expo's message is never kept, since it
 * can name the token and other values.
 */

/** A ticket or a receipt, as Expo returns either. */
export interface ExpoOutcome {
  status?: string;
  id?: string;
  message?: string;
  details?: { error?: string };
}

/** One push Expo accepted, kept until its receipt is read. */
export interface SentPush {
  athleteId: string;
  token: string;
  platform: string;
  legacy: boolean;
}

/** Where Expo refused a push: answering the send, or in the receipt after. */
export type RefusalStage = "ticket" | "receipt";

export interface PushRefusal {
  stage: RefusalStage;
  error: string;
  platform: string;
  legacy: boolean;
}

export const RECEIPT_PREFIX = "receipt:";

/** A sent push waiting for its receipt, in the `DEVICE_TOKENS` namespace. */
export function receiptKey(ticketId: string): string {
  return `${RECEIPT_PREFIX}${ticketId}`;
}

/**
 * How long a sent push waits for its receipt. Expo has most receipts within
 * fifteen minutes and keeps them a day, so a few hours gives the check several
 * runs at each one without holding anything long.
 */
export const RECEIPT_TTL_SECONDS = 3 * 60 * 60;

/** Expo takes at most this many ids in one receipt request. */
export const RECEIPT_BATCH = 1000;

/** What a refused ticket or receipt is reported as, or null for one that is ok. */
export function pushRefusal(
  stage: RefusalStage,
  outcome: ExpoOutcome,
  sent: Pick<SentPush, "platform" | "legacy">
): PushRefusal | null {
  if (outcome.status !== "error") return null;
  return {
    stage,
    error: outcome.details?.error ?? "unknown",
    platform: sent.platform,
    legacy: sent.legacy,
  };
}

/** Whether Expo says the device behind the token is gone for good. */
export function isUnregistered(outcome: ExpoOutcome): boolean {
  return outcome.status === "error" && outcome.details?.error === "DeviceNotRegistered";
}

/** Whether a kept push reads back whole, since a row written by hand might not. */
export function isSentPush(value: unknown): value is SentPush {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.athleteId === "string" &&
    typeof row.token === "string" &&
    typeof row.platform === "string" &&
    typeof row.legacy === "boolean"
  );
}
