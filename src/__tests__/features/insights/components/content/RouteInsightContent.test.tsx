import { render, screen } from '@testing-library/react-native';
import { initialiseI18n } from '@/i18n';
import { RouteInsightContent } from '@/features/insights/components/content/RouteInsightContent';
import { HISTORY_MIN_POINTS } from '@/features/insights/light';
import { testRoutePath } from '../../../../__shared__/testRoute';
import type { Insight, SupportingRoute } from '@/types';
import { trophyMetal } from '@/theme';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

function routeWith(pointCount: number): SupportingRoute {
  return {
    rowKey: 'hill-run-forward',
    routeId: 'hill',
    routeName: 'Hill',
    sportType: 'Run',
    isRecentRecord: false,
    trend: 0,
    bestTime: 300,
    daysSinceLast: 2,
    attemptCount: pointCount,
    recentEfforts: Array.from({ length: pointCount }, (_, i) => ({
      value: 300 + i,
      date: 1_700_000_000 + i * 86_400,
    })),
    navigationTarget: testRoutePath('/routes/hill'),
  } as SupportingRoute;
}

function insightWith(route: SupportingRoute): Insight {
  return { category: 'route', supportingData: { routes: [route] } } as Insight;
}

describe('route rows draw a strip only from a history long enough to have a shape', () => {
  beforeAll(async () => {
    await initialiseI18n();
  });

  it('draws no strip under the minimum point count', () => {
    render(<RouteInsightContent insight={insightWith(routeWith(HISTORY_MIN_POINTS - 1))} />);
    expect(screen.queryByTestId('route-insight-sparkline-hill-run-forward')).toBeNull();
  });

  it('draws the strip at the minimum point count', () => {
    render(<RouteInsightContent insight={insightWith(routeWith(HISTORY_MIN_POINTS))} />);
    expect(screen.getByTestId('route-insight-sparkline-hill-run-forward')).toBeTruthy();
  });
});

describe('a recent route record is the gold mark, spoken as a personal record', () => {
  beforeAll(async () => {
    await initialiseI18n();
  });

  it('shines the record mark and speaks it as a new record', () => {
    render(
      <RouteInsightContent
        insight={insightWith({ ...routeWith(0), isRecentRecord: true } as SupportingRoute)}
      />
    );
    expect(
      screen.getByTestId('route-insight-record-hill-run-forward-canvas', {
        includeHiddenElements: true,
      })
    ).toBeTruthy();
    expect(screen.getByRole('image', { name: 'New personal record' })).toBeTruthy();
  });

  it('draws the record mark in the trophy metal under the shine', () => {
    render(
      <RouteInsightContent
        insight={insightWith({ ...routeWith(0), isRecentRecord: true } as SupportingRoute)}
      />
    );
    expect(
      screen.getByTestId('route-insight-record-hill-run-forward-glyph', {
        includeHiddenElements: true,
      })
    ).toHaveStyle({
      color: trophyMetal(false).top,
    });
  });
});
