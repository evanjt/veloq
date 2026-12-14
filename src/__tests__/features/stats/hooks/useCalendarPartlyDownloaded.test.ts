import { renderHook } from '@testing-library/react-native';

import { useCalendarPartlyDownloaded } from '@/features/stats/hooks/useCalendarPartlyDownloaded';
import type { TrainingCardsRead } from '@/features/stats/hooks/useEngineStats';

const mockWindowCoverage = jest.fn();
jest.mock('@/shared/native/useRangeCoverage', () => ({
  useWindowCoverage: (...args: unknown[]) => mockWindowCoverage(...args),
}));

function training(cells: { date: string }[]): TrainingCardsRead {
  return {
    windows: {
      heatmap: { cells },
      seasonFrom: new Date(2026, 0, 1),
      today: new Date(2026, 5, 1),
    },
    data: { comparisons: {} },
  } as unknown as TrainingCardsRead;
}

describe('useCalendarPartlyDownloaded', () => {
  beforeEach(() => mockWindowCoverage.mockReset().mockReturnValue(0));

  it('does not throw when the heatmap window has no cells', () => {
    const { result } = renderHook(() =>
      useCalendarPartlyDownloaded(training([]), { week: false, calendar: true, season: false })
    );
    expect(result.current).toBe(false);
  });

  it('asks about the first and last cell dates', () => {
    renderHook(() =>
      useCalendarPartlyDownloaded(training([{ date: '2026-05-01' }, { date: '2026-05-31' }]), {
        week: false,
        calendar: true,
        season: false,
      })
    );
    expect(mockWindowCoverage).toHaveBeenCalledWith('2026-05-01', '2026-05-31', true);
  });
});
