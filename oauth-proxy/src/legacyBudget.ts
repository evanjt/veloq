/**
 * The day's budget for registrations that carry no credential.
 *
 * Such a registration writes to storage for any athlete id and token, and the
 * per-address limiter counts per location and cannot hold a daily figure. One
 * object counts the UTC day's draws for every address, so a caller who rotates
 * addresses spends the same budget. It is a Durable Object because a KV counter
 * would spend the writes it guards.
 */

import { DurableObject } from 'cloudflare:workers';

import type { Env } from './env';

/** Registrations with no credential admitted per UTC day, shared by every address. */
export const LEGACY_REGISTRATIONS_PER_DAY = 100;

const STATE_KEY = 'day';

export interface BudgetDay {
  day: string;
  count: number;
}

/** The state after one draw, and whether the draw was admitted. Pure, so the day rollover is testable. */
export function draw(
  state: BudgetDay | undefined,
  today: string,
  limit: number
): { admitted: boolean; next: BudgetDay } {
  const current = state && state.day === today ? state : { day: today, count: 0 };
  if (current.count >= limit) return { admitted: false, next: current };
  return { admitted: true, next: { day: today, count: current.count + 1 } };
}

export class LegacyBudget extends DurableObject {
  async fetch(): Promise<Response> {
    const today = new Date(Date.now()).toISOString().slice(0, 10);
    const state = await this.ctx.storage.get<BudgetDay>(STATE_KEY);
    const { admitted, next } = draw(state, today, LEGACY_REGISTRATIONS_PER_DAY);
    if (!admitted) return new Response(null, { status: 429 });
    await this.ctx.storage.put(STATE_KEY, next);
    return new Response(null, { status: 204 });
  }
}

/** Spends one draw. An object that cannot be reached refuses: admitting would reopen the hole. */
export async function spendLegacyDraw(env: Env): Promise<boolean> {
  try {
    const stub = env.LEGACY_BUDGET.get(env.LEGACY_BUDGET.idFromName('legacy-registrations'));
    return (await stub.fetch('https://budget.invalid/draw', { method: 'POST' })).status === 204;
  } catch {
    return false;
  }
}
