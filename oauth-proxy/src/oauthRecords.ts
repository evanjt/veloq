/**
 * The sign-in records: a registered state and the exchange record a callback
 * parks. They live in one SQLite-backed Durable Object, so a sign-in spends
 * none of the key-value namespace's daily writes, which the webhook's dedupe
 * records share.
 *
 * A record is read and deleted in one call, so a state or a code is spent by
 * the first request that takes it. An expired row is never answered. One alarm
 * sweeps the expired rows and is set only while none is pending, because an
 * alarm and a delete each count as a row written.
 */

import { DurableObject } from 'cloudflare:workers';

import type { Env } from './env';

/** The name of the one object that holds every record. */
const OBJECT_NAME = 'records';

export class OAuthRecords extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec(
        'CREATE TABLE IF NOT EXISTS records (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires INTEGER NOT NULL)'
      );
    });
  }

  /** Keep `value` under `key` for `ttlSeconds`, replacing what was there. */
  async put(key: string, value: string, ttlSeconds: number): Promise<void> {
    const expires = Date.now() + ttlSeconds * 1000;
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO records (key, value, expires) VALUES (?, ?, ?)',
      key,
      value,
      expires
    );
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(expires);
    }
  }

  /** The unexpired value under `key`, deleted by the same call; null when there is none. */
  take(key: string): string | null {
    const sql = this.ctx.storage.sql;
    const rows = sql
      .exec<{ value: string; expires: number }>(
        'SELECT value, expires FROM records WHERE key = ?',
        key
      )
      .toArray();
    if (rows.length === 0) return null;
    sql.exec('DELETE FROM records WHERE key = ?', key);
    return rows[0].expires > Date.now() ? rows[0].value : null;
  }

  /** Drop the expired rows, then wake again for the earliest one left. */
  async alarm(): Promise<void> {
    const sql = this.ctx.storage.sql;
    sql.exec('DELETE FROM records WHERE expires <= ?', Date.now());
    const next = sql.exec<{ at: number | null }>('SELECT MIN(expires) AS at FROM records').one().at;
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }
}

/** The records of the object that holds them all. */
export function oauthRecords(env: Env): DurableObjectStub<OAuthRecords> {
  return env.OAUTH_RECORDS.get(env.OAUTH_RECORDS.idFromName(OBJECT_NAME));
}
