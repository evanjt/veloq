/**
 * An in-memory stand-in for the webhook's ledger object: a claim that fails
 * when the key is held, a release, the receipts kept for the scheduled check
 * and a count of what was written, since the real object is billed by row.
 */
export interface KeptReceipt {
  athleteId: string;
  token: string;
  platform: string;
  legacy: boolean;
}

export function pushLedgerStub() {
  const events = new Set<string>();
  const receipts = new Map<string, KeptReceipt>();
  const object = {
    claim: jest.fn(async (key: string, _ttlSeconds: number) => {
      if (events.has(key)) return false;
      events.add(key);
      return true;
    }),
    release: jest.fn(async (key: string) => {
      events.delete(key);
    }),
    keep: jest.fn(async (id: string, sent: KeptReceipt, _ttlSeconds: number) => {
      receipts.set(id, sent);
    }),
    waiting: jest.fn(async () => [...receipts.entries()].map(([id, sent]) => ({ id, sent }))),
    drop: jest.fn(async (ids: string[]) => {
      for (const id of ids) receipts.delete(id);
    }),
  };
  return {
    events,
    receipts,
    object,
    idFromName: (name: string) => name,
    get: () => object,
  };
}
