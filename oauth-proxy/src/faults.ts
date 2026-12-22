/**
 * The one place the auth worker writes to the console.
 *
 * A fault is a kind and a code, written as one JSON object. It takes no free
 * text: a name or a code passes only when it is a plain identifier, an error
 * contributes its `name` and never its `message`, and nothing here accepts an
 * id, a token, an OAuth state or a response body. Observability is off in
 * `wrangler.toml`, so the line reaches a live tail and is kept nowhere. With it
 * on, Workers Logs keeps the line for its retention period.
 */

export type PushPath = 'webhook' | 'wake';

export type Fault =
  | {
      kind: 'push_refused';
      stage: 'ticket' | 'receipt';
      path: PushPath;
      /** Expo's error code. */
      code: string | undefined;
      platform: string;
      legacy: boolean;
    }
  | { kind: 'push_failed'; path: PushPath; status?: number; name?: string }
  | { kind: 'receipt_check_failed'; status?: number; name?: string }
  | { kind: 'expo_token_missing' }
  | {
      kind: 'upstream_failed';
      upstream: 'intervals_token' | 'kv' | 'rate_limit';
      status?: number;
      name?: string;
    }
  | { kind: 'webhook_refused'; code: 'bad_secret' | 'misconfigured' }
  | { kind: 'oauth_refused'; code: 'missing_state' | 'unknown_state' | 'verifier_mismatch' }
  | { kind: 'worker_error'; name?: string; count?: number };

const IDENTIFIER = /^[A-Za-z]{1,64}$/;
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** What an error is called, and nothing it says. */
export function errorName(error: unknown): string {
  const name = error instanceof Error ? error.name : undefined;
  return name !== undefined && NAME.test(name) ? name : 'unknown';
}

function field(value: string | undefined, pattern: RegExp): string {
  return value !== undefined && pattern.test(value) ? value : 'unknown';
}

function count(value: number | undefined): number | undefined {
  return Number.isInteger(value) && (value as number) >= 0 ? value : undefined;
}

function record(fault: Fault): Record<string, unknown> {
  switch (fault.kind) {
    case 'push_refused':
      return {
        kind: fault.kind,
        stage: fault.stage,
        path: fault.path,
        code: field(fault.code, IDENTIFIER),
        platform:
          fault.platform === 'ios' || fault.platform === 'android' ? fault.platform : 'unknown',
        legacy: fault.legacy === true,
      };
    case 'push_failed':
      return {
        kind: fault.kind,
        path: fault.path,
        status: count(fault.status),
        name: fault.name && field(fault.name, NAME),
      };
    case 'expo_token_missing':
      return { kind: fault.kind };
    case 'receipt_check_failed':
      return {
        kind: fault.kind,
        status: count(fault.status),
        name: fault.name && field(fault.name, NAME),
      };
    case 'upstream_failed':
      return {
        kind: fault.kind,
        upstream: fault.upstream,
        status: count(fault.status),
        name: fault.name && field(fault.name, NAME),
      };
    case 'webhook_refused':
    case 'oauth_refused':
      return { kind: fault.kind, code: fault.code };
    case 'worker_error':
      return {
        kind: fault.kind,
        name: fault.name && field(fault.name, NAME),
        count: count(fault.count),
      };
    default: {
      const unreachable: never = fault;
      return unreachable;
    }
  }
}

/** Write one fault as one JSON line. */
export function reportFault(fault: Fault): void {
  console.error(JSON.stringify(record(fault)));
}

/**
 * Write the webhook shape line, which the caller builds only while the
 * `WEBHOOK_SHAPE_ATHLETE` secret is set.
 */
export function reportWebhookShape(line: string): void {
  console.log(line);
}
