import { render, screen } from '@testing-library/react-native';
import { initialiseI18n } from '@/i18n';
import { RouteInsightContent } from '@/features/insights/components/content/RouteInsightContent';
import { HISTORY_MIN_POINTS } from '@/features/insights/light';
import { testRoutePath } from '../../../../__shared__/testRoute';
import type { Insight, SupportingRoute } from '@/types';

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
