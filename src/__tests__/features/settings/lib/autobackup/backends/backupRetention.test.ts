/**
 * Scenario: a carrier the athlete cannot browse gains one record zip per day, so the rule that
 * picks which to delete is the only thing keeping the account's storage bounded.
 *
 * Expected behaviour: the newest few stay, then one per week and one per month back to a bound.
 * The zip a run just wrote is never chosen, and a run whose own write is not in the listing
 * deletes nothing.
 */

import { backupsToPrune } from '@/features/settings/lib/autobackup/backends/retention';

const DAY = 24 * 60 * 60 * 1000;
const START = new Date(2025, 0, 1, 7, 30).getTime();

function daily(count: number) {
  return Array.from({ length: count }, (_, i) => {
    const timestamp = new Date(START + i * DAY).toISOString();
    return { id: `b${i}`, timestamp };
  });
}

function kept(entries: { id: string }[], pruned: string[]): string[] {
  return entries.map((e) => e.id).filter((id) => !pruned.includes(id));
}

describe('backupsToPrune', () => {
  it('keeps a bounded set out of 400 daily backups, the newest first among them', () => {
    const entries = daily(400);
    const newest = entries[399].id;
    const pruned = backupsToPrune(entries, newest);

    const survivors = kept(entries, pruned);
    expect(survivors.length).toBeLessThanOrEqual(30);
    expect(survivors.length).toBeGreaterThanOrEqual(7);
    expect(survivors).toContain(newest);
    for (let i = 393; i < 400; i++) expect(survivors).toContain(`b${i}`);
  });

  it('keeps one backup for each of the recent months', () => {
    const entries = daily(400);
    const survivors = kept(entries, backupsToPrune(entries, 'b399'));
    const months = new Set(
      survivors.map((id) => {
        const at = new Date(entries.find((e) => e.id === id)!.timestamp);
        return `${at.getFullYear()}-${at.getMonth()}`;
      })
    );
    expect(months.size).toBeGreaterThanOrEqual(12);
  });

  it('never deletes the backup the run just wrote, even when it is not the newest listed', () => {
    const entries = daily(40);
    const pruned = backupsToPrune(entries, 'b0');
    expect(pruned).not.toContain('b0');
  });

  it("deletes nothing when the run's own write is not in the listing", () => {
    expect(backupsToPrune(daily(400), 'missing')).toEqual([]);
  });

  it('deletes nothing from a short history', () => {
    const entries = daily(7);
    expect(backupsToPrune(entries, 'b6')).toEqual([]);
  });

  it('never names the record an unfinished restore waits on', () => {
    const entries = daily(400);
    expect(backupsToPrune(entries, 'b399', undefined, 'b3')).not.toContain('b3');
    expect(backupsToPrune(entries, 'b399')).toContain('b3');
  });

  it('leaves an entry with no readable time alone', () => {
    const entries = [...daily(40), { id: 'odd', timestamp: '' }];
    expect(backupsToPrune(entries, 'b39')).not.toContain('odd');
  });

  it('is the same whatever order the listing arrives in', () => {
    const entries = daily(100);
    const a = backupsToPrune(entries, 'b99').sort();
    const b = backupsToPrune([...entries].reverse(), 'b99').sort();
    expect(b).toEqual(a);
  });

  describe('records of more than one key', () => {
    const sealedDaily = (count: number, from: number, prefix: string) =>
      Array.from({ length: count }, (_, i) => ({
        id: `${prefix}${i}`,
        timestamp: new Date(START + (from + i) * DAY).toISOString(),
        sealed: true,
      }));

    it('keeps the newest record of an older key that later records of another key crowd out', () => {
      const old = sealedDaily(3, 0, 'a');
      const fresh = sealedDaily(10, 3, 'b');
      const keyIds = new Map<string, string>([
        ...old.map((e) => [e.id, 'key-a'] as [string, string]),
        ...fresh.map((e) => [e.id, 'key-b'] as [string, string]),
      ]);
      const pruned = backupsToPrune([...old, ...fresh], 'b9', keyIds);
      expect(pruned).not.toContain('a2');
      expect(pruned).toContain('a0');
    });

    it('keeps a sealed record whose key could not be read', () => {
      const old = sealedDaily(3, 0, 'a');
      const fresh = sealedDaily(10, 3, 'b');
      const keyIds = new Map(fresh.map((e) => [e.id, 'key-b'] as [string, string]));
      const pruned = backupsToPrune([...old, ...fresh], 'b9', keyIds);
      expect(pruned).not.toContain('a0');
    });

    it('prunes as before when every record carries one key', () => {
      const entries = sealedDaily(40, 0, 'c');
      const keyIds = new Map(entries.map((e) => [e.id, 'key-c'] as [string, string]));
      expect(backupsToPrune(entries, 'c39', keyIds).sort()).toEqual(
        backupsToPrune(entries, 'c39').sort()
      );
    });
  });
});
