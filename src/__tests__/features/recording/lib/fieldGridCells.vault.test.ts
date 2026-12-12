import { fieldGridCells } from '@/features/recording/lib/fieldGridCells';

describe('fieldGridCells', () => {
  it('lists the fields in order, then an add cell', () => {
    expect(fieldGridCells(['speed', 'distance'], 6)).toEqual([
      { kind: 'field', field: 'speed' },
      { kind: 'field', field: 'distance' },
      { kind: 'add' },
    ]);
  });

  it('draws no add cell at the cap', () => {
    const six = ['speed', 'distance', 'heartrate', 'power', 'cadence', 'timer'] as const;
    expect(fieldGridCells(six, 6).every((c) => c.kind === 'field')).toBe(true);
    expect(fieldGridCells(six, 6)).toHaveLength(6);
  });

  it('draws only the add cell for no fields', () => {
    expect(fieldGridCells([], 6)).toEqual([{ kind: 'add' }]);
  });
});
