import { render } from '@testing-library/react-native';

import { SummaryCardSection } from '@/features/settings/components/SummaryCardSection';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

let mockPreviewProps: Record<string, unknown> | null = null;

const mockData = {
  heroMetric: 'fitness',
  fitnessData: [30, 31, 33],
  fatigueData: [40, 50, 60],
  fitnessLine: [30.2, 31.4, 33.1],
  fatigueLine: [40.5, 50.5, 60.5],
  fitnessScale: { low: 29, high: 37 },
  fatigueScale: { low: 15, high: 65 },
  showFatigueLine: true,
  showSparkline: true,
  supportingMetrics: [],
};

jest.mock('@/features/home', () => ({
  useSummaryCardData: () => mockData,
  SummaryCard: (props: Record<string, unknown>) => {
    mockPreviewProps = props;
    return null;
  },
}));

/**
 * Scenario: the athlete turns on "Show fatigue line" in Settings, Summary card.
 * Expected behaviour: the preview above gets the same fatigue lane and the same unrounded
 * lines and scales the Feed card draws, so the switch is not dead.
 */
describe('the summary card preview in settings', () => {
  it('passes the fatigue lane, the lines and the scales the feed card gets', async () => {
    await render(<SummaryCardSection />);

    expect(mockPreviewProps).toMatchObject({
      settingsPreview: true,
      showFatigueLine: true,
      fitnessLine: mockData.fitnessLine,
      fatigueLine: mockData.fatigueLine,
      fitnessScale: mockData.fitnessScale,
      fatigueScale: mockData.fatigueScale,
    });
  });
});
