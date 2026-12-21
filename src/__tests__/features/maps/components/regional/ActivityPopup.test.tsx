import { render, screen, within, fireEvent } from '@testing-library/react-native';
import {
  ActivityPopup,
  type SelectedActivity,
} from '@/features/maps/components/regional/ActivityPopup';
import { formatFullDateWithWeekday } from '@/shared/format/format';
import { initialiseI18n } from '@/i18n';
import type { FrequentSection } from '@/types';
import { SectionPopup } from '@/features/maps/components/regional/SectionPopup';
import { RoutePopup } from '@/features/maps/components/regional/RoutePopup';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@expo/vector-icons', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@expo/vector-icons', [
    () => ({ MaterialCommunityIcons: () => null }),
    () => {
      const { View } = jest.requireActual('react-native');
      return {
        MaterialCommunityIcons: ({ name }: { name: string }) => <View testID={`glyph-${name}`} />,
      };
    },
  ])
);

jest.mock('@/shared/app', () => ({
  useMetricSystem: () => true,
  useTheme: () => ({ isDark: false }),
}));

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    ],
    1
  )
);

function selectedAt(date: number): SelectedActivity {
  return {
    activity: {
      id: 'day-ride',
      bounds: { minLat: 46.1, minLng: 7.1, maxLat: 46.2, maxLng: 7.2 },
      type: 'Ride',
      name: 'Day ride',
      date,
      distance: 12000,
      duration: 1800,
    },
  };
}

async function showPopupAt(date: number) {
  await render(
    <ActivityPopup
      selected={selectedAt(date)}
      bottom={0}
      onZoom={jest.fn()}
      onClose={jest.fn()}
      onViewDetails={jest.fn()}
    />
  );
}

const SELECTED: SelectedActivity = {
  activity: {
    id: 'lantern-walk',
    bounds: { minLat: 46.1, minLng: 7.1, maxLat: 46.2, maxLng: 7.2 },
    type: 'Ride',
    name: 'Lantern walk',
    date: Date.UTC(2026, 9, 1, 9, 0, 0) / 1000,
    distance: 12000,
    duration: 1800,
  },
};

const SECTION = {
  id: 'quarry',
  sectionType: 'auto',
  name: 'Quarry climb',
  sportTypes: ['Run'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1', 'a2'],
  routeIds: ['r1'],
  visitCount: 2,
  createdAt: '2026-01-01T00:00:00Z',
} as FrequentSection;

afterAll(settleVariants);

describe('ActivityPopup', () => {
  beforeAll(() => {
    useVariant('@expo/vector-icons', 0);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: the athlete taps a ride on the map and its popup names the day.
   *
   * Expected behaviour: the popup prints the day the ride was ridden, in any zone.
   * The engine stores the wall clock as UTC, so the day is read from the UTC
   * fields and never shifted by the device offset.
   */

  describe('activity popup day', () => {
    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    it('names the afternoon ride on the day it was ridden', async () => {
      await showPopupAt(Date.UTC(2026, 10, 5, 15) / 1000);
      expect(screen.getByText(formatFullDateWithWeekday(new Date(2026, 10, 5)))).toBeTruthy();
    });
  });
});

describe('mapPopupShape', () => {
  beforeAll(() => {
    useVariant('@expo/vector-icons', 0);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: an athlete taps an activity, a section and a route on the map.
   * Expected behaviour: all three open the same card, with the same action
   * wording, and every figure says what it measures: the activity's time is its
   * moving time, and the route shows its distance.
   */

  beforeAll(async () => {
    await initialiseI18n();
  });

  describe('map popups', () => {
    it('open the activity when the card body is pressed, and name the title in the label', async () => {
      const onViewDetails = jest.fn();
      await render(
        <ActivityPopup
          selected={SELECTED}
          bottom={0}
          onZoom={jest.fn()}
          onClose={jest.fn()}
          onViewDetails={onViewDetails}
        />
      );
      const body = screen.getByTestId('activity-popup-view-details');
      expect(body.props.accessibilityRole).toBe('button');
      expect(body.props.accessibilityLabel).toBe('View details, Lantern walk');
      await fireEvent.press(screen.getByTestId('activity-popup-title'));
      expect(onViewDetails).toHaveBeenCalledTimes(1);
    });

    it('render the route through the shared card, with the distance the engine read', async () => {
      await render(
        <RoutePopup
          route={{
            routeId: 'canal-loop',
            name: 'Canal loop',
            activityCount: 4,
            distanceMeters: 8400,
          }}
          preview={{ elevationGainMeters: 0, best: null, latest: null }}
          bottom={0}
          onClose={jest.fn()}
          onViewDetails={jest.fn()}
        />
      );
      const card = within(screen.getByTestId('route-popup'));
      expect(card.getByTestId('map-popup-stats')).toBeTruthy();
      expect(card.getByLabelText(/^View details,/)).toBeTruthy();
      expect(card.getByText('8.4 km')).toBeTruthy();
    });

    it('show the route page head: climbing, best and latest effort, and the link to the page', async () => {
      await render(
        <RoutePopup
          route={{ routeId: 'r1', name: 'Quarry loop', activityCount: 7, distanceMeters: 12000 }}
          preview={{
            elevationGainMeters: 240,
            best: { timeSeconds: 840, activityName: 'Quarry loop' },
            latest: { timeSeconds: 950, activityName: 'Dusk lap' },
          }}
          bottom={0}
          onClose={jest.fn()}
          onViewDetails={jest.fn()}
        />
      );
      const card = within(screen.getByTestId('route-popup'));
      expect(card.getByText('240 m')).toBeTruthy();
      expect(card.getByTestId('route-popup-best')).toHaveTextContent('Best: 14:00 · Quarry loop');
      expect(card.getByTestId('route-popup-latest')).toHaveTextContent(/15:50 · Dusk lap/);
      expect(card.getByTestId('route-popup-view-details')).toBeTruthy();
    });
    it('show the section page head: best and latest effort, and the link to the page', async () => {
      await render(
        <SectionPopup
          section={SECTION}
          preview={{
            best: { timeSeconds: 312, activityName: 'Lantern walk' },
            latest: { timeSeconds: 330, activityName: 'Dusk lap' },
          }}
          bottom={0}
          onClose={jest.fn()}
          onViewDetails={jest.fn()}
        />
      );
      const card = within(screen.getByTestId('section-popup'));
      expect(card.getByTestId('section-popup-best')).toHaveTextContent('Best: 5:12 · Lantern walk');
      expect(card.getByTestId('section-popup-latest')).toHaveTextContent(/5:30 · Dusk lap/);
      expect(card.getByTestId('section-popup-view-details')).toBeTruthy();
    });

    it('show the sections where the activity holds the record, with its time on each', async () => {
      await render(
        <ActivityPopup
          selected={SELECTED}
          preview={{ records: [{ sectionName: 'Quarry climb', timeSeconds: 312 }] }}
          bottom={0}
          onZoom={jest.fn()}
          onClose={jest.fn()}
          onViewDetails={jest.fn()}
        />
      );
      const card = within(screen.getByTestId('activity-popup'));
      expect(card.getByTestId('activity-popup-record-0')).toHaveTextContent('Quarry climb: 5:12');
      expect(card.getByTestId('activity-popup-view-details')).toBeTruthy();
    });
  });
});
