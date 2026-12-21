import { formatZoneEdges, readZoneEntry } from '@/features/settings/lib/zoneEntry';

describe('readZoneEntry', () => {
  it('leaves a list unchanged when it matches the stored edges without the open-top sentinel', () => {
    expect(readZoneEntry('55, 75, 90, 105, 120, 150', [55, 75, 90, 105, 120, 150, 999])).toEqual({
      kind: 'unchanged',
    });
  });

  it('leaves an empty field unchanged when the athlete has set no edges', () => {
    expect(readZoneEntry('', null)).toEqual({ kind: 'unchanged' });
    expect(readZoneEntry('   ', null)).toEqual({ kind: 'unchanged' });
  });

  it('clears the athlete edges when the field is emptied', () => {
    expect(readZoneEntry('', [1, 2])).toEqual({ kind: 'clear' });
  });

  it('sets a new ascending list, split on commas, semicolons and spaces', () => {
    expect(readZoneEntry('120; 140 160,180', null)).toEqual({
      kind: 'set',
      upper: [120, 140, 160, 180],
    });
  });

  it('sets a list that differs from the stored edges', () => {
    expect(readZoneEntry('60, 80', [55, 75])).toEqual({ kind: 'set', upper: [60, 80] });
  });

  it('refuses a list the engine would refuse', () => {
    expect(readZoneEntry('1,2,3,4,5,6,7,8,9,10,11', null)).toEqual({ kind: 'invalid' });
    expect(readZoneEntry('90, 75', null)).toEqual({ kind: 'invalid' });
    expect(readZoneEntry('90, 90', null)).toEqual({ kind: 'invalid' });
    expect(readZoneEntry('0, 10', null)).toEqual({ kind: 'invalid' });
    expect(readZoneEntry('abc', null)).toEqual({ kind: 'invalid' });
  });

  it('accepts exactly ten edges', () => {
    expect(readZoneEntry('1,2,3,4,5,6,7,8,9,10', null)).toEqual({
      kind: 'set',
      upper: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    });
  });
});

describe('formatZoneEdges', () => {
  it('drops the open-top sentinel', () => {
    expect(formatZoneEdges([55, 75, 999])).toBe('55, 75');
  });
});
