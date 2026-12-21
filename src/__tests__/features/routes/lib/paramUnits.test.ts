/**
 * Scenario: the parameter editors took and bounded a bare number of metres, so
 * an imperial athlete typed metres into a field captioned in feet or miles.
 *
 * Expected behaviour: a distance parameter is edited in the athlete's own
 * unit, and the value handed back to the detector is metres again.
 */

import {
  distanceEditorUnit,
  fromEditorValue,
  toEditorText,
} from '@/features/routes/lib/paramUnits';

describe('toEditorText', () => {
  it('shows feet for an imperial athlete', () => {
    expect(toEditorText(200, distanceEditorUnit(false, false))).toBe('656');
  });

  it('shows the long ceiling in kilometres and miles', () => {
    expect(toEditorText(200000, distanceEditorUnit(true, true))).toBe('200');
    expect(toEditorText(200000, distanceEditorUnit(false, true))).toBe('124.27');
  });
});

describe('fromEditorValue', () => {
  it('turns typed feet back into whole metres', () => {
    expect(fromEditorValue(656, distanceEditorUnit(false, false))).toBe(200);
  });

  it('turns typed miles back into metres', () => {
    expect(fromEditorValue(10, distanceEditorUnit(false, true))).toBe(16093);
  });

  it('turns typed kilometres back into metres', () => {
    expect(fromEditorValue(500, distanceEditorUnit(true, true))).toBe(500000);
  });
});
