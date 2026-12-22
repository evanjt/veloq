import type { LinkEnv } from './link/worker';

export interface Env extends LinkEnv {
  INTERVALS_CLIENT_ID: string;
  INTERVALS_CLIENT_SECRET: string;
  OAUTH_STATES: KVNamespace;
  DEVICE_TOKENS: KVNamespace;
  /** One budget per route, so a push route never spends what a sign-in needs. */
  STATE_LIMIT: RateLimit;
  TOKEN_LIMIT: RateLimit;
  REGISTER_LIMIT: RateLimit;
  UNREGISTER_LIMIT: RateLimit;
  WEBHOOK_SECRET?: string;
  /** The build the deploy named, answered at `/health`; unset in a deploy made outside the script. */
  WORKER_BUILD?: string;
  /** Athlete whose deliveries are described in the log, unset between captures. */
  WEBHOOK_SHAPE_ATHLETE?: string;
}
