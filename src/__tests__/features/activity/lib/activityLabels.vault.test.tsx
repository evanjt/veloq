import React from 'react';
import { render, screen } from '@testing-library/react-native';

import { labelSheetModel } from '@/features/activity/lib/activityLabels';
import { ActivityLabelRow } from '@/features/activity/components/ActivityLabelRow';

const LIBRARY = [
  { label: 'Gravel', activityCount: 9 },
  { label: 'race day', activityCount: 4 },
  { label: 'commute', activityCount: 2 },
];

describe('labelSheetModel', () => {
  it('offers the typed text as new when no library label folds to it', () => {
    expect(labelSheetModel('  Night   ride ', LIBRARY, []).newLabel).toBe('Night ride');
  });

  it('offers no new label when the typed text folds to a library label', () => {
    expect(labelSheetModel('GRAVEL', LIBRARY, []).newLabel).toBeNull();
    expect(labelSheetModel('race  DAY', LIBRARY, []).newLabel).toBeNull();
  });

  it('offers no new label for blank text, and lists every uncarried label', () => {
    const model = labelSheetModel('   ', LIBRARY, []);
    expect(model.newLabel).toBeNull();
    expect(model.suggestions.map((s) => s.label)).toEqual(['Gravel', 'race day', 'commute']);
  });

  it('hides a label the activity already carries, whatever its case', () => {
    const model = labelSheetModel('', LIBRARY, ['gravel']);
    expect(model.suggestions.map((s) => s.label)).toEqual(['race day', 'commute']);
    expect(labelSheetModel('gravel', LIBRARY, ['gravel']).newLabel).toBeNull();
  });

  it('narrows the suggestions by what is typed, keeping the most used first', () => {
    expect(labelSheetModel('ra', LIBRARY, []).suggestions.map((s) => s.label)).toEqual([
      'Gravel',
      'race day',
    ]);
  });
});

describe('ActivityLabelRow', () => {
  it('draws no row for an activity with no labels', () => {
    render(<ActivityLabelRow labels={[]} />);
    expect(screen.queryByTestId('activity-labels')).toBeNull();
  });

  it('draws one chip per label', () => {
    render(<ActivityLabelRow labels={['gravel', 'race']} />);
    expect(screen.getByTestId('activity-label-gravel')).toBeTruthy();
    expect(screen.getByTestId('activity-label-race')).toBeTruthy();
  });
});
