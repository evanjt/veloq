/**
 * Scenario: the section card draws the rows its layout ranks before the chart above it and the
 * rest below, and names how many blocks the layout hides.
 *
 * Expected behaviour: a hidden row is in neither group, an unknown id is ignored, and the chart is
 * the dividing line whatever place it takes.
 */
import type { FfiLayoutBlock } from 'veloqrs';

import {
  blockSide,
  effortsSide,
  hiddenCount,
  linkRowsAround,
  visibleSectionBlocks,
} from '@/features/routes/lib/sectionLayout';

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

describe('effortsSide', () => {
  it('puts the best efforts after the chart by default', () => {
    expect(
      effortsSide([block('performance', true, true), block('efforts'), block('calendar')])
    ).toBe('below');
  });

  it('puts them above when ranked before the chart and nowhere when hidden or absent', () => {
    expect(effortsSide([block('efforts'), block('performance', true, true)])).toBe('above');
    expect(effortsSide([block('performance', true, true), block('efforts', false)])).toBeNull();
    expect(effortsSide([block('performance', true, true), block('calendar')])).toBeNull();
  });
});

describe('blockSide', () => {
  it('places the efficiency card beneath the best efforts, on the side the layout gives it', () => {
    const blocks = [
      block('performance', true, true),
      block('efforts'),
      block('efficiency'),
      block('calendar'),
    ];

    expect(blockSide(blocks, 'efficiency')).toBe('below');
    expect(blockSide([block('efficiency'), block('performance', true, true)], 'efficiency')).toBe(
      'above'
    );
    expect(
      blockSide([block('performance', true, true), block('efficiency', false)], 'efficiency')
    ).toBeNull();
  });
});

describe('visibleSectionBlocks', () => {
  const blocks = [block('performance', true, true), block('efforts'), block('efficiency')];

  it('lists the efficiency block only while its switch is on', () => {
    expect(visibleSectionBlocks(blocks, true).map((b) => b.id)).toEqual([
      'performance',
      'efforts',
      'efficiency',
    ]);
    expect(visibleSectionBlocks(blocks, false).map((b) => b.id)).toEqual([
      'performance',
      'efforts',
    ]);
  });
});
