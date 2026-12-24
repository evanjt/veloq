import type { LinkEnv } from './link/worker';
import type { OAuthRecords } from './oauthRecords';
import type { PushLedger } from './pushLedger';

export interface Env extends LinkEnv {
  INTERVALS_CLIENT_ID: string;
  INTERVALS_CLIENT_SECRET: string;
  OAUTH_STATES: KVNamespace;
  DEVICE_TOKENS: KVNamespace;
  /** The sign-in state and exchange records, kept off the key-value namespace's write allowance. */
  OAUTH_RECORDS: DurableObjectNamespace<OAuthRecords>;
  /** The webhook's seen events and the pushes awaiting a receipt, kept off the key-value write allowance. */
  PUSH_LEDGER: DurableObjectNamespace<PushLedger>;
  /** One budget per route, so a push route never spends what a sign-in needs. */
  STATE_LIMIT: RateLimit;
  TOKEN_LIMIT: RateLimit;
  CALLBACK_LIMIT: RateLimit;
  REGISTER_LIMIT: RateLimit;
  UNREGISTER_LIMIT: RateLimit;
  /** Counts the day's registrations with no credential, shared by every address. */
  LEGACY_BUDGET: DurableObjectNamespace;
  WEBHOOK_SECRET?: string;
  /** The secret being retired, accepted beside `WEBHOOK_SECRET` only while it is set. */
  WEBHOOK_SECRET_PREVIOUS?: string;
  /** The build the deploy named, answered at `/health`; unset in a deploy made outside the script. */
  WORKER_BUILD?: string;
  /** Athlete whose deliveries are described in the log, unset between captures. */
  WEBHOOK_SHAPE_ATHLETE?: string;
}
