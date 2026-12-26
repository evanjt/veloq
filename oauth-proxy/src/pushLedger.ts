/**
 * The webhook's bookkeeping: which events were already pushed, and which
 * accepted pushes still wait for their receipt. They live in one SQLite-backed
 * Durable Object, so an event spends none of the key-value namespace's daily
 * writes, which a registration and the device registry depend on.
 *
 * An event is claimed with one insert that does nothing when the row exists, so
 * two deliveries racing for it cannot both win. A receipt is a row the
 * scheduled check reads and deletes. One alarm sweeps the expired rows and is
 * set only while none is pending, because an alarm and a delete each count as a
 * row written.
 */

import { DurableObject } from 'cloudflare:workers';

import type { Env } from './env';
import type { SentPush } from './pushReceipts';

/** The name of the one object that holds every row. */
const OBJECT_NAME = 'ledger';

export class PushLedger extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const sql = ctx.storage.sql;
      sql.exec(
        'CREATE TABLE IF NOT EXISTS events (key TEXT PRIMARY KEY, expires INTEGER NOT NULL)'
      );
      sql.exec(
        'CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, athlete_id TEXT NOT NULL, token TEXT NOT NULL, platform TEXT NOT NULL, legacy INTEGER NOT NULL, expires INTEGER NOT NULL)'
      );
    });
  }

  /** Claim `key` for `ttlSeconds`; false when an unexpired claim already holds it. */
  async claim(key: string, ttlSeconds: number): Promise<boolean> {
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    sql.exec('DELETE FROM events WHERE key = ? AND expires <= ?', key, now);
    const expires = now + ttlSeconds * 1000;
    const written = sql.exec(
      'INSERT OR IGNORE INTO events (key, expires) VALUES (?, ?)',
      key,
      expires
    ).rowsWritten;
    if (written === 0) return false;
    await this.arm(expires);
    return true;
  }

  /** Let go of a claim, so a redelivery of its event is acted on. */
  release(key: string): void {
    this.ctx.storage.sql.exec('DELETE FROM events WHERE key = ?', key);
  }

  /** Keep an accepted push until its receipt is read. */
  async keep(id: string, sent: SentPush, ttlSeconds: number): Promise<void> {
    const expires = Date.now() + ttlSeconds * 1000;
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO receipts (id, athlete_id, token, platform, legacy, expires) VALUES (?, ?, ?, ?, ?, ?)',
      id,
      sent.athleteId,
      sent.token,
      sent.platform,
      sent.legacy ? 1 : 0,
      expires
    );
    await this.arm(expires);
  }

  /** Every unexpired push still waiting for its receipt. */
  waiting(): { id: string; sent: SentPush }[] {
    const rows = this.ctx.storage.sql
      .exec<{
        id: string;
        athlete_id: string;
        token: string;
        platform: string;
        legacy: number;
      }>(
        'SELECT id, athlete_id, token, platform, legacy FROM receipts WHERE expires > ?',
        Date.now()
      )
      .toArray();
    return rows.map((row) => ({
      id: row.id,
      sent: {
        athleteId: row.athlete_id,
        token: row.token,
        platform: row.platform,
        legacy: row.legacy === 1,
      },
    }));
  }

  /** Forget the receipts whose ids are given, once they are read. */
  drop(ids: string[]): void {
    for (const id of ids) this.ctx.storage.sql.exec('DELETE FROM receipts WHERE id = ?', id);
  }

  /** Drop the expired rows, then wake again for the earliest one left. */
  async alarm(): Promise<void> {
    const sql = this.ctx.storage.sql;
    const now = Date.now();
    sql.exec('DELETE FROM events WHERE expires <= ?', now);
    sql.exec('DELETE FROM receipts WHERE expires <= ?', now);
    const next = sql
      .exec<{ at: number | null }>(
        'SELECT MIN(at) AS at FROM (SELECT MIN(expires) AS at FROM events UNION ALL SELECT MIN(expires) FROM receipts)'
      )
      .one().at;
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }

  private async arm(expires: number): Promise<void> {
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(expires);
  }
}

/** The ledger of the object that holds it. */
export function pushLedger(env: Env): DurableObjectStub<PushLedger> {
  return env.PUSH_LEDGER.get(env.PUSH_LEDGER.idFromName(OBJECT_NAME));
}
