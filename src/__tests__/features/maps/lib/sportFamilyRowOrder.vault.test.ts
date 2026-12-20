import { sportFamilyRowOrder } from '@/features/maps/lib/sportFamilyRowOrder';

const counts = [
  { category: 'Run', count: 30 },
  { category: 'Strength', count: 0 },
  { category: 'Ride', count: 12 },
];
const order = (chosen: string[], categories = counts) =>
  sportFamilyRowOrder(categories, chosen).map(({ category }) => category);

describe('sportFamilyRowOrder', () => {
  it('keeps the engine order whatever the counts and whatever is chosen', () => {
    expect(order([])).toEqual(['Ride', 'Run', 'Strength']);
    expect(order(['Strength'])).toEqual(['Ride', 'Run', 'Strength']);
    expect(order(['Run', 'Ride'])).toEqual(['Ride', 'Run', 'Strength']);
  });

  it('keeps each count with its sport', () => {
    expect(sportFamilyRowOrder(counts, [])).toEqual([
      { category: 'Ride', count: 12 },
      { category: 'Run', count: 30 },
      { category: 'Strength', count: 0 },
    ]);
  });

  it('gives an empty row for an empty library', () => {
    expect(sportFamilyRowOrder([], [])).toEqual([]);
  });

  it('keeps a chosen sport the library no longer holds, so it can be cleared', () => {
    expect(sportFamilyRowOrder(counts, ['Water'])).toEqual([
      { category: 'Ride', count: 12 },
      { category: 'Run', count: 30 },
      { category: 'Water', count: 0 },
      { category: 'Strength', count: 0 },
    ]);
  });
});
