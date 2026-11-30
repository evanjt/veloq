/**
 * Scenario: the peek's sport chip is filled from the one sport colour owner, so a
 * treadmill is not grey beside a run-coloured filter chip and no sport sits
 * under 3:1 on the sheet.
 * Expected behaviour: for every sport the chip fill is `sportMarkColour` in both
 * themes and is at least 3:1 on the sheet surface.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { render } from '@testing-library/react-native';

import { ActivityPeek } from '@/features/activity/components/ActivityPeek';
import { sportMarkColour } from '@/shared/activity/sportCategories';
import { colors, darkColors } from '@/theme/colors';

import { contrastRatio } from '../__shared__/contrast';

let mockIsDark = false;
jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: mockIsDark }) }));

const SPORTS = [
  'Ride',
  'Run',
  'Swim',
  'Treadmill',
  'EMountainBikeRide',
  'TrackRide',
  'Surfing',
  'Hike',
];

describe.each([false, true])('the peek sport chip, dark %s', (isDark) => {
  it.each(SPORTS)('%s takes its fill from sportMarkColour, held to 3:1', (sport) => {
    mockIsDark = isDark;
    const view = render(
      <ActivityPeek
        activityId="a"
        name="Easy"
        activityType={sport as never}
        startDateLocal="2026-01-01T07:00:00"
        stats={[null, { text: '1', label: 'Distance: 1' }, null]}
        debugEnabled={false}
      />
    );
    const fills = view
      .UNSAFE_getAllByType(View)
      .map((v) => StyleSheet.flatten(v.props.style)?.backgroundColor);
    const expected = sportMarkColour(sport, isDark);
    expect(fills).toContain(expected);
    expect(contrastRatio(expected, (isDark ? darkColors : colors).surface)).toBeGreaterThanOrEqual(
      3
    );
  });
});
