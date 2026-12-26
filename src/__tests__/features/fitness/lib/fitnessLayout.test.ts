/**
 * Scenario: the engine returns the fitness tab's cards as one ordered list, hidden ones included,
 * and the tab spreads them over four pages.
 *
 * Expected behaviour: each page draws exactly the shown cards that belong to it, in the order the
 * engine returned them, and a hidden card is counted for the "hidden, edit" footer.
 */
import type { FfiLayoutBlock } from 'veloqrs';

import {
  editableFitnessBlocks,
  fitnessBlocksOnPage,
  hiddenFitnessBlocks,
} from '@/features/fitness/lib/fitnessLayout';
import { LAYOUT_BLOCK_LABEL_KEYS } from '@/shared/app/layoutBlockLabels';

const block = (id: string, shown = true, anchor = false): FfiLayoutBlock => ({
  id,
  shown,
  anchor,
  sportFamilies: [],
});

const DEFAULT = [
  block('chart', true, true),
  block('wellness'),
  block('plan'),
  block('week'),
  block('calendar'),
  block('performance'),
  block('thresholds'),
  block('decoupling'),
  block('volume'),
  block('trends'),
  block('season'),
];

describe('fitness layout', () => {
  it('gives each page its own cards in the engine order', () => {
    expect(fitnessBlocksOnPage(DEFAULT, 'fitness')).toEqual(['chart', 'wellness']);
    expect(fitnessBlocksOnPage(DEFAULT, 'calendar')).toEqual(['plan', 'week', 'calendar']);
    expect(fitnessBlocksOnPage(DEFAULT, 'performance')).toEqual([
      'performance',
      'thresholds',
      'decoupling',
    ]);
    expect(fitnessBlocksOnPage(DEFAULT, 'trends')).toEqual(['trends', 'season']);
  });

  it('follows a reordered layout within a page', () => {
    const moved = [
      block('season'),
      block('chart', true, true),
      block('week'),
      block('wellness'),
      block('calendar'),
      block('decoupling'),
      block('performance'),
      block('trends'),
    ];

    expect(fitnessBlocksOnPage(moved, 'trends')).toEqual(['season', 'trends']);
    expect(fitnessBlocksOnPage(moved, 'performance')).toEqual(['decoupling', 'performance']);
    expect(fitnessBlocksOnPage(moved, 'calendar')).toEqual(['week', 'calendar']);
    expect(fitnessBlocksOnPage(moved, 'fitness')).toEqual(['chart', 'wellness']);
  });

  it('leaves a hidden card off its page and counts it', () => {
    const hidden = DEFAULT.map((b) =>
      b.id === 'wellness' || b.id === 'trends' ? { ...b, shown: false } : b
    );

    expect(fitnessBlocksOnPage(hidden, 'fitness')).toEqual(['chart']);
    expect(fitnessBlocksOnPage(hidden, 'trends')).toEqual(['season']);
    expect(hiddenFitnessBlocks(hidden)).toBe(2);
    expect(hiddenFitnessBlocks(DEFAULT)).toBe(0);
  });

  it('ignores an id the app has no card for and draws nothing without a layout', () => {
    expect(fitnessBlocksOnPage([...DEFAULT, block('unknown')], 'fitness')).toEqual([
      'chart',
      'wellness',
    ]);
    expect(fitnessBlocksOnPage([], 'fitness')).toEqual([]);
  });

  it('draws no card for the removed definitions block', () => {
    expect(fitnessBlocksOnPage([...DEFAULT, block('definitions')], 'fitness')).toEqual([
      'chart',
      'wellness',
    ]);
  });

  it('names every block the engine registry has, and leaves the volume block out of the editor until it has a card', () => {
    expect(Object.keys(LAYOUT_BLOCK_LABEL_KEYS.fitness).sort()).toEqual(
      DEFAULT.map((b) => b.id).sort()
    );
    expect(editableFitnessBlocks(DEFAULT).map((b) => b.id)).not.toContain('volume');
  });

  it('leaves the wellness card out of a library with no wellness source, and counts it hidden by nobody', () => {
    expect(fitnessBlocksOnPage(DEFAULT, 'fitness', { wellness: false })).toEqual(['chart']);
    expect(fitnessBlocksOnPage(DEFAULT, 'fitness', { wellness: true })).toEqual([
      'chart',
      'wellness',
    ]);
    expect(fitnessBlocksOnPage(DEFAULT, 'calendar', { wellness: false })).toEqual([
      'plan',
      'week',
      'calendar',
    ]);
  });

  it('offers the layout editor no wellness card in a library with no wellness source', () => {
    expect(editableFitnessBlocks(DEFAULT, { wellness: false }).map((b) => b.id)).not.toContain(
      'wellness'
    );
    expect(editableFitnessBlocks(DEFAULT, { wellness: true })).toEqual(
      DEFAULT.filter((b) => b.id !== 'volume')
    );
  });

  it('leaves the fitness chart off a library whose sources bring no fitness, keeping the other cards', () => {
    const none = { wellness: true, fitness: false };
    expect(fitnessBlocksOnPage(DEFAULT, 'fitness', none)).toEqual(['wellness']);
    expect(fitnessBlocksOnPage(DEFAULT, 'fitness', { wellness: true, fitness: true })).toEqual([
      'chart',
      'wellness',
    ]);
    expect(fitnessBlocksOnPage(DEFAULT, 'calendar', none)).toEqual(['plan', 'week', 'calendar']);
  });

  it('offers the layout editor no chart card in a library whose sources bring no fitness', () => {
    const ids = editableFitnessBlocks(DEFAULT, { wellness: true, fitness: false }).map((b) => b.id);
    expect(ids).not.toContain('chart');
  });
});
