/**
 * Scenario: the section card draws the rows its layout ranks before the chart above it and the
 * rest below, and names how many blocks the layout hides.
 *
 * Expected behaviour: a hidden row is in neither group, an unknown id is ignored, and the chart is
 * the dividing line whatever place it takes.
 */
import type { FfiLayoutBlock } from 'veloqrs';

import { hiddenCount, linkRowsAround } from '@/features/routes/lib/sectionLayout';

const block = (id: string, shown = true, anchor = false): FfiLayoutBlock => ({
  id,
  shown,
  anchor,
});

describe('linkRowsAround', () => {
  it('puts every row after the chart in the default layout', () => {
    const blocks = [
      block('performance', true, true),
      block('calendar'),
      block('laps'),
      block('history'),
      block('export'),
    ];

    expect(linkRowsAround(blocks)).toEqual({
      above: [],
      below: ['calendar', 'laps', 'history', 'export'],
    });
  });

  it('splits the rows at the chart and keeps their order on each side', () => {
    const blocks = [
      block('history'),
      block('calendar'),
      block('performance', true, true),
      block('export'),
      block('laps'),
    ];

    expect(linkRowsAround(blocks)).toEqual({
      above: ['history', 'calendar'],
      below: ['export', 'laps'],
    });
  });

  it('leaves out a hidden row and an id that is not a row', () => {
    const blocks = [
      block('performance', true, true),
      block('calendar', false),
      block('unknown'),
      block('history'),
    ];

    expect(linkRowsAround(blocks)).toEqual({ above: [], below: ['history'] });
  });

  it('answers no rows for an empty layout', () => {
    expect(linkRowsAround([])).toEqual({ above: [], below: [] });
  });
});

describe('hiddenCount', () => {
  it('counts the blocks the layout hides', () => {
    expect(hiddenCount([block('a'), block('b', false), block('c', false)])).toBe(2);
    expect(hiddenCount([])).toBe(0);
  });
});
