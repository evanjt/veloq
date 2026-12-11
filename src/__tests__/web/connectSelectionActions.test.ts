/**
 * Scenario: three rows are selected on a table whose bar offers Compare, Hide from heatmap and
 * Export. Expected behaviour: the palette lists each with the count and each has a key, and with
 * no row selected the palette lists none.
 */

import { attentionOf, needsAttention, stillNeeding } from '../../../web/connect/feedAttention';
import {
  selectionEntries,
  selectionKeyAction,
  selectionPaletteActions,
  selectionShortcuts,
} from '../../../web/connect/selectionActions';
import type { BulkAction } from '../../../web/connect/ui/DataTable';

const run = jest.fn();
const actions: BulkAction<{ id: string }>[] = [
  { key: 'compare', label: 'Compare', min: 2, max: 8, href: (rows) => `#/compare/${rows.length}` },
  { key: 'hideFromHeatmap', label: 'Hide from heatmap', run },
  { key: 'showOnHeatmap', label: 'Show on heatmap', run, disabledReason: 'offline' },
  { key: 'export-gpx', label: 'Export GPX', run },
  { key: 'fetchAgain', label: 'Fetch again', run, when: () => false },
];
const rows = (count: number) => Array.from({ length: count }, (_, at) => ({ id: `a${at}` }));
const entryLabel = (action: string, count: number) => `${action} (${count})`;

describe('selection actions in the palette and on keys', () => {
  it('lists each action the selection can take, with the count', () => {
    const open = jest.fn();
    const entries = selectionEntries(actions, rows(3), open);
    expect(selectionPaletteActions(entries, 3, entryLabel).map((entry) => entry.label)).toEqual([
      'Compare (3)',
      'Hide from heatmap (3)',
      'Export GPX (3)',
    ]);
    selectionPaletteActions(entries, 3, entryLabel)[0]!.run();
    expect(open).toHaveBeenCalledWith('#/compare/3');
  });

  vaultIt('lists nothing with no row selected', () => {
    const entries = selectionEntries(actions, [], jest.fn());
    expect(selectionPaletteActions(entries, 0, entryLabel)).toEqual([]);
  });

  vaultIt('leaves Compare out below its minimum', () => {
    const entries = selectionEntries(actions, rows(1), jest.fn());
    expect(entries.map((entry) => entry.id)).not.toContain('selection-compare');
  });

  it('gives each listed action its key in the keys sheet, and runs it from the key', () => {
    const entries = selectionEntries(actions, rows(3), jest.fn());
    expect(selectionShortcuts(entries).map((shortcut) => shortcut.keys[0])).toEqual([
      'c',
      'h',
      'x',
    ]);
    const press = { key: 'h', inField: false };
    selectionKeyAction(entries, press, true)?.();
    expect(run).toHaveBeenCalledTimes(1);
    expect(selectionKeyAction(entries, press, false)).toBeNull();
    expect(selectionKeyAction(entries, { ...press, inField: true }, true)).toBeNull();
    expect(selectionKeyAction(entries, { ...press, ctrlKey: true }, true)).toBeNull();
  });
});

describe('rows that need attention', () => {
  const t = (key: string) => key;
  it('marks a fault with the engine message and a stub with its reason', () => {
    const failed = { syncFailure: { message: 'timed out', failedAt: 1 }, stub: 'notStub' as const };
    expect(needsAttention(failed)).toBe(true);
    expect(attentionOf(failed, t)).toBe('timed out');
    expect(attentionOf({ stub: 'noKey' }, t)).toBe('connectPage.attention.stubNoKey');
    expect(needsAttention({ syncFailure: null, stub: 'notStub' })).toBe(false);
    expect(attentionOf({ syncFailure: null, stub: 'notStub' }, t)).toBeNull();
  });

  it('keeps the ids that still need attention, in order', () => {
    const held = [
      { id: 'a', stub: 'notStub' as const },
      { id: 'b', syncFailure: { message: 'x', failedAt: 1 } },
    ];
    expect(stillNeeding(held, ['b', 'a', 'gone'])).toEqual(['b']);
  });
});
