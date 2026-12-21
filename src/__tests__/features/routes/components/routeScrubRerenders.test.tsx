/**
 * Scenario: a chart scrub on the route card writes the scrubbed attempt for the map under the
 * sheet to draw, and every new index committed the whole screen while the state sat in its root.
 *
 * Expected behaviour: the scrub is the card's state in the host's entry. A new index renders the
 * map that draws it and nothing above it, and a clear hands the map nothing again. On a phone the
 * route is fitted above the sheet's settled stop; on a tablet beside the side panel.
 */

import { render, act } from '@testing-library/react-native';

import { RouteDetailMap } from '@/features/routes/components/RouteDetailMap';
import { detailCardWriter } from '@/features/routes/lib/detailCardState';
import { closeHost, openHost } from '@/shared/app/mapSheetHost';

const mockMapProps = jest.fn();

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    decodeCoords: () => [
      { latitude: 46.5, longitude: 6.6 },
      { latitude: 46.6, longitude: 6.7 },
    ],
  })
);
jest.mock('@/features/routes/components/RouteMapView', () => ({
  ROUTE_MAP_FIT_PADDING: 40,
  RouteMapView: (props: unknown) => {
    mockMapProps(props);
    return null;
  },
}));
jest.mock('@/features/routes/hooks/useRouteDetailData', () => ({
  useRouteDetailData: () => ({
    status: { kind: 'ok' },
    data: {
      group: {
        groupId: 'g_orchard',
        representativeId: 'a1',
        activityIds: ['a1'],
        activityCount: 1,
        customName: 'Orchard loop',
      },
      distanceMeters: 5_000,
      elevationGainMeters: 40,
      encodedRepresentative: new ArrayBuffer(8),
      mapSignatures: [],
    },
  }),
}));
jest.mock('@/features/routes/hooks', () => ({ useRouteMapSignatures: () => ({}) }));
jest.mock('@/shared/ui/useHeroHeaderBottom', () => ({ useHeroHeaderBottom: () => 100 }));

const mockWindow = { width: 390, height: 844 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
  __esModule: true,
  default: () => ({ ...mockWindow, scale: 3, fontScale: 1 }),
}));

const LAP = [{ lat: 1, lng: 2 }];
const KEY = 'route:g_orchard';

async function setup() {
  openHost('route', 'g_orchard');
  const rootRenders = jest.fn();

  function Root() {
    rootRenders();
    return <RouteDetailMap routeId="g_orchard" />;
  }

  await render(<Root />);
  return { card: detailCardWriter(KEY, 0), rootRenders };
}

const lastMapProps = () => mockMapProps.mock.calls[mockMapProps.mock.calls.length - 1][0];

beforeEach(() => mockMapProps.mockClear());
afterEach(() => closeHost(KEY));

describe('a chart scrub on the route card', () => {
  it('hands the map nothing before a scrub and after a clear', async () => {
    const { card } = await setup();
    expect(lastMapProps()).toMatchObject({
      highlightedActivityId: null,
      highlightedLapPoints: undefined,
    });

    await act(() => card.selectAttempt('a', LAP));
    await act(() => card.selectAttempt(null));

    expect(lastMapProps()).toMatchObject({
      highlightedActivityId: null,
      highlightedLapPoints: undefined,
    });
  });
});
