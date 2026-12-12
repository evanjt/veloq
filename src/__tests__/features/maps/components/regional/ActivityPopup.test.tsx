import React from 'react';
import { render, screen, within, act, fireEvent } from '@testing-library/react-native';
import {
  ActivityPopup,
  type SelectedActivity,
} from '@/features/maps/components/regional/ActivityPopup';
import { formatFullDateWithWeekday } from '@/shared/format/format';
import { initialiseI18n } from '@/i18n';
import type { ActivityBoundsItem, FrequentSection } from '@/types';
import { AccessibilityInfo } from 'react-native';
import { SectionPopup } from '@/features/maps/components/regional/SectionPopup';
import { RoutePopup } from '@/features/maps/components/regional/RoutePopup';
import { ACTIVITY_COUNT_GLYPH, FIT_GLYPH, LOCATE_GLYPH } from '@/features/maps/lib/mapGlyphs';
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
      bounds: [
        [46.1, 7.1],
        [46.2, 7.2],
      ],
      type: 'Ride',
      name: 'Day ride',
      date,
      distance: 12000,
      duration: 1800,
    },
    mapData: null,
    isLoading: false,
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

function selectedActivity(type: ActivityBoundsItem['type']): SelectedActivity {
  return {
    activity: {
      id: 'sample-ride',
      bounds: [
        [46.1, 7.1],
        [46.2, 7.2],
      ],
      type,
      name: 'Morning session',
      date: Date.UTC(2026, 9, 1, 9, 0, 0) / 1000,
      distance: 12000,
      duration: 1800,
    },
    mapData: null,
    isLoading: false,
  };
}

async function showPopup(type: ActivityBoundsItem['type']) {
  await render(
    <ActivityPopup
      selected={selectedActivity(type)}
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
    bounds: [
      [46.1, 7.1],
      [46.2, 7.2],
    ],
    type: 'Ride',
    name: 'Lantern walk',
    date: Date.UTC(2026, 9, 1, 9, 0, 0) / 1000,
    distance: 12000,
    duration: 1800,
  },
  mapData: null,
  isLoading: false,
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

const focus = AccessibilityInfo.setAccessibilityFocus as jest.Mock;

async function settle() {
  await act(() => {
    jest.runOnlyPendingTimers();
  });
}

function activity(id: string, name: string): SelectedActivity {
  return {
    activity: {
      id,
      bounds: [
        [46.1, 7.1],
        [46.2, 7.2],
      ],
      type: 'Ride',
      name,
      date: Date.UTC(2026, 9, 1, 9, 0, 0) / 1000,
      distance: 12000,
      duration: 1800,
    },
    mapData: null,
    isLoading: false,
  };
}

function activityPopup(selected: SelectedActivity | null) {
  return (
    <ActivityPopup
      selected={selected}
      bottom={0}
      onZoom={jest.fn()}
      onClose={jest.fn()}
      onViewDetails={jest.fn()}
    />
  );
}

function section(id: string): FrequentSection {
  return {
    id,
    sectionType: 'auto',
    name: 'Quarry climb',
    sportTypes: ['Run'],
    polyline: [],
    distanceMeters: 1200,
    activityIds: ['a1'],
    visitCount: 2,
    createdAt: '2026-01-01T00:00:00Z',
  } as FrequentSection;
}

const SELECTEDMapPopupGlyphs: SelectedActivity = {
  activity: {
    id: 'harbour-spin',
    bounds: [
      [46.1, 7.1],
      [46.2, 7.2],
    ],
    type: 'Ride',
    name: 'Harbour spin',
    date: Date.UTC(2026, 9, 1, 9, 0, 0) / 1000,
    distance: 12000,
    duration: 1800,
  },
  mapData: null,
  isLoading: false,
};

const RIDE_SECTION = {
  id: 'orchard-drag',
  sectionType: 'auto',
  name: 'Orchard drag',
  sportTypes: ['Ride'],
  polyline: [],
  distanceMeters: 1200,
  activityIds: ['a1', 'a2', 'a3'],
  routeIds: ['r1'],
  visitCount: 3,
  createdAt: '2026-01-01T00:00:00Z',
} as FrequentSection;

const runGlyphs = () => screen.queryAllByTestId('glyph-run', { includeHiddenElements: true });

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

    vaultIt('names the early ride on the day it was ridden', async () => {
      await showPopupAt(Date.UTC(2026, 10, 5, 7) / 1000);
      expect(screen.getByText(formatFullDateWithWeekday(new Date(2026, 10, 5)))).toBeTruthy();
    });
  });

  describe('activity popup sport label', () => {
    beforeAll(async () => {
      await initialiseI18n();
    });

    vaultIt('shows the translated sport name', async () => {
      await showPopup('VirtualRide');
      expect(screen.getByText('Virtual Ride')).toBeTruthy();
      expect(screen.queryByText('VirtualRide')).toBeNull();
    });

    vaultIt('shows an unknown sport key when it has no translation', async () => {
      await showPopup('FutureSport' as ActivityBoundsItem['type']);
      expect(screen.getByText('FutureSport')).toBeTruthy();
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
    vaultIt(
      'render the activity through the shared card, its time labelled as moving time',
      async () => {
        await render(
          <ActivityPopup
            selected={SELECTED}
            bottom={0}
            onZoom={jest.fn()}
            onClose={jest.fn()}
            onViewDetails={jest.fn()}
          />
        );
        const card = within(screen.getByTestId('activity-popup'));
        expect(card.getByTestId('map-popup-stats')).toBeTruthy();
        expect(card.getByText('30:00')).toBeTruthy();
        expect(card.getByLabelText('Moving time: 30:00')).toBeTruthy();
        expect(card.getByLabelText(/^View details,/)).toBeTruthy();
      }
    );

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

    vaultIt(
      'keep the fit and close buttons labelled and pressable beside the card body',
      async () => {
        const onClose = jest.fn();
        const onZoom = jest.fn();
        await render(
          <ActivityPopup
            selected={SELECTED}
            bottom={0}
            onZoom={onZoom}
            onClose={onClose}
            onViewDetails={jest.fn()}
          />
        );
        const header = within(screen.getByTestId('map-popup-header'));
        const zoom = header.getByTestId('activity-popup-zoom');
        const close = header.getByTestId('activity-popup-close');
        expect(zoom.props.accessibilityLabel).toBe('Zoom to activity');
        expect(close.props.accessibilityLabel).toBe('Close activity popup');
        await fireEvent.press(zoom);
        await fireEvent.press(close);
        expect(onZoom).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);
      }
    );

    vaultIt('render the section through the shared card', async () => {
      await render(
        <SectionPopup section={SECTION} bottom={0} onClose={jest.fn()} onViewDetails={jest.fn()} />
      );
      const card = within(screen.getByTestId('section-popup'));
      expect(card.getByTestId('map-popup-stats')).toBeTruthy();
      expect(card.getByLabelText(/^View details,/)).toBeTruthy();
      expect(card.getByText('1.2 km · 2 traversals')).toBeTruthy();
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

vaultDescribe('mapPopupFocus', () => {
  beforeAll(() => {
    useVariant('@expo/vector-icons', 0);
    useVariant('react-i18next', 1);
  });

  /**
   * Scenario: a screen reader user taps an activity, section or route on the map.
   * Expected behaviour: focus moves to the popup's title once it has laid out, so
   * its actions are reached by swiping on from there rather than by sweeping the
   * whole screen; a different item moves it again, a re-render does not.
   */

  // The test renderer has no native tags, so a view's testID stands in for its handle.

  beforeEach(() => {
    jest.useFakeTimers();
    focus.mockClear();
    jest
      .spyOn(require('react-native'), 'findNodeHandle', 'get')
      .mockReturnValue(
        (instance: { props?: { testID?: string } } | null) => instance?.props?.testID ?? null
      );
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  describe('activity popup focus', () => {
    it('moves focus to the title once, after the popup has laid out', async () => {
      const view = await render(activityPopup(activity('lantern-walk', 'Lantern walk')));
      expect(focus).not.toHaveBeenCalled();

      await settle();
      expect(focus).toHaveBeenCalledTimes(1);
      expect(focus).toHaveBeenCalledWith('activity-popup-title');

      await view.rerender(activityPopup(activity('lantern-walk', 'Lantern walk')));
      await settle();
      expect(focus).toHaveBeenCalledTimes(1);
    });

    it('moves focus again for another activity, even one with the same name', async () => {
      const view = await render(activityPopup(activity('lantern-walk', 'Lantern walk')));
      await settle();
      await view.rerender(activityPopup(activity('lantern-walk-2', 'Lantern walk')));
      await settle();
      expect(focus).toHaveBeenCalledTimes(2);
    });

    it('moves nothing while no activity is selected, and focuses on the next selection', async () => {
      const view = await render(activityPopup(null));
      await settle();
      expect(focus).not.toHaveBeenCalled();

      await view.rerender(activityPopup(activity('lantern-walk', 'Lantern walk')));
      await settle();
      expect(focus).toHaveBeenCalledTimes(1);
    });

    it('does not move focus when the popup closes before it has laid out', async () => {
      const view = await render(activityPopup(activity('lantern-walk', 'Lantern walk')));
      await view.rerender(activityPopup(null));
      await settle();
      expect(focus).not.toHaveBeenCalled();
    });
  });

  describe('section and route popup focus', () => {
    it('moves focus to the section title, and again for another section', async () => {
      const view = await render(
        <SectionPopup section={section('quarry')} bottom={0} onClose={jest.fn()} />
      );
      await settle();
      expect(focus).toHaveBeenCalledTimes(1);
      expect(focus).toHaveBeenCalledWith('section-popup-title');

      await view.rerender(
        <SectionPopup section={section('quarry')} bottom={0} onClose={jest.fn()} />
      );
      await settle();
      expect(focus).toHaveBeenCalledTimes(1);

      await view.rerender(
        <SectionPopup section={section('ridge')} bottom={0} onClose={jest.fn()} />
      );
      await settle();
      expect(focus).toHaveBeenCalledTimes(2);
    });

    it('moves focus to the route title', async () => {
      await render(
        <RoutePopup
          route={{
            routeId: 'canal-loop',
            name: 'Canal loop',
            activityCount: 4,
            distanceMeters: 8400,
          }}
          bottom={0}
          onClose={jest.fn()}
          onViewDetails={jest.fn()}
        />
      );
      await settle();
      expect(focus).toHaveBeenCalledTimes(1);
      expect(focus).toHaveBeenCalledWith('route-popup-title');
    });
  });
});

vaultDescribe('mapPopupGlyphs', () => {
  beforeAll(() => {
    useVariant('@expo/vector-icons', 1);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: an athlete taps an activity, a ride-only section and a ride-only
   * route on the map.
   * Expected behaviour: the activity's zoom action draws the fit glyph, not the
   * crosshair that means "my location", and no activity count draws a sport's
   * figure.
   */

  beforeAll(async () => {
    await initialiseI18n();
  });

  describe('map popup glyphs', () => {
    it('draw the activity zoom with the fit glyph, never the locate crosshair', async () => {
      await render(
        <ActivityPopup
          selected={SELECTEDMapPopupGlyphs}
          bottom={0}
          onZoom={jest.fn()}
          onClose={jest.fn()}
          onViewDetails={jest.fn()}
        />
      );
      const zoom = within(screen.getByTestId('activity-popup-zoom'));
      expect(
        zoom.queryByTestId(`glyph-${LOCATE_GLYPH}`, { includeHiddenElements: true })
      ).toBeNull();
      expect(zoom.getByTestId(`glyph-${FIT_GLYPH}`, { includeHiddenElements: true })).toBeTruthy();
    });

    it('draw no running figure on a ride-only section', async () => {
      await render(
        <SectionPopup
          section={RIDE_SECTION}
          bottom={0}
          onClose={jest.fn()}
          onViewDetails={jest.fn()}
        />
      );
      expect(runGlyphs()).toHaveLength(0);
      expect(
        screen.queryByTestId(`glyph-${ACTIVITY_COUNT_GLYPH}`, { includeHiddenElements: true })
      ).toBeNull();
    });

    it('draw no running figure on a ride-only route', async () => {
      await render(
        <RoutePopup
          route={{
            routeId: 'ridge-loop',
            name: 'Ridge loop',
            activityCount: 5,
            distanceMeters: 8400,
          }}
          bottom={0}
          onClose={jest.fn()}
          onViewDetails={jest.fn()}
        />
      );
      expect(runGlyphs()).toHaveLength(0);
      expect(
        screen.getByTestId(`glyph-${ACTIVITY_COUNT_GLYPH}`, { includeHiddenElements: true })
      ).toBeTruthy();
    });
  });
});
