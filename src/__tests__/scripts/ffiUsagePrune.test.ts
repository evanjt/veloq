/**
 * Scenario: an allow-list row in `ffiUsage.ts` outlives the export or method it excused.
 * Expected behaviour: pruning drops that row and its own comment, keeps a comment shared by the
 * rows below it, and leaves every other row as it was.
 */
import { pruneAllowList } from '../../../scripts/lib/ffiUsage';

const SOURCE = [
  'export const OWNED_ELSEWHERE: Record<string, string> = {',
  '  // Shared by the next two rows.',
  "  'A.one': 'first',",
  "  'A.two':",
  "    'second, wrapped',",
  '  // Only the third.',
  "  'A.three': 'third',",
  '};',
  'export const CLIENT_UNREACHED_ALLOWED: Record<string, string> = {',
  "  timed: 'kept',",
  '};',
].join('\n');

describe('pruneAllowList', () => {
  it('drops a row with its own comment and keeps a shared one', () => {
    const out = pruneAllowList(SOURCE, 'OWNED_ELSEWHERE', ['A.one', 'A.three']);
    expect(out).not.toContain('A.one');
    expect(out).not.toContain('Only the third');
    expect(out).toContain("'A.two':\n    'second, wrapped',");
    expect(out).toContain('Shared by the next two rows');
  });

  it('drops a wrapped row whole', () => {
    const out = pruneAllowList(SOURCE, 'OWNED_ELSEWHERE', ['A.two']);
    expect(out).not.toContain('second, wrapped');
    expect(out).toContain("'A.one': 'first'");
  });

  it('touches only the named list', () => {
    const out = pruneAllowList(SOURCE, 'CLIENT_UNREACHED_ALLOWED', ['timed']);
    expect(out).not.toContain('kept');
    expect(out).toContain("'A.one': 'first'");
  });
});
