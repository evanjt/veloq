import {
  formatWeight,
  formatWeightRounded,
  formatWeightCompact,
  displayWeightValue,
  weightSymbol,
  weightFromDisplay,
} from '@/shared/format/weight';

jest.mock('veloqrs', () =>
  require('../../__shared__/veloqrsStub').withOverrides({
    engine: {
      weightInDisplayUnit: (kg: number, isMetric: boolean) => (isMetric ? kg : kg * 3),
      weightToKilograms: (entered: number, isMetric: boolean) => (isMetric ? entered : entered / 3),
      weightUnitSymbol: (isMetric: boolean) => (isMetric ? 'KG' : 'LB'),
    },
  })
);

describe('body weight formatting', () => {
  it('takes the converted value and the symbol from the engine', () => {
    expect(formatWeight(10, false)).toBe('30 LB');
    expect(formatWeight(10.5, false)).toBe('31.5 LB');
    expect(formatWeightRounded(10.5, false)).toBe('32 LB');
    expect(formatWeightCompact(10.5, false)).toBe('31.5LB');
    expect(formatWeight(10, true)).toBe('10 KG');
  });

  it('reads the unit conversions through the engine', () => {
    expect(displayWeightValue(10, false)).toBe(30);
    expect(weightFromDisplay(30, false)).toBe(10);
    expect(weightSymbol(false)).toBe('LB');
  });
});
