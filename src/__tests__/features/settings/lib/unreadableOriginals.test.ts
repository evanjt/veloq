/**
 * Scenario: an export names the rides whose kept original failed its check.
 *
 * Expected behaviour: each ride is named by its start and the source its original came from,
 * in the order the export gave them, and an export with none names nothing.
 */
import { unreadableOriginalNames } from '@/features/settings/lib/unreadableOriginals';

describe('unreadableOriginalNames', () => {
  it('names each ride by its start and source', () => {
    expect(
      unreadableOriginalNames([
        { key: 'a', source: 'import', start: Date.UTC(2026, 10, 3, 7, 5) / 1000 },
        { key: 'b', source: 'garmin', start: Date.UTC(2026, 11, 1, 18, 30) / 1000 },
      ])
    ).toBe('2026-11-03 07:05 (import), 2026-12-01 18:30 (garmin)');
  });

  it('names nothing when no original failed', () => {
    expect(unreadableOriginalNames([])).toBe('');
  });
});
