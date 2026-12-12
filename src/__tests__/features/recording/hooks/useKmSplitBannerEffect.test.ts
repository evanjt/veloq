/**
 * Scenario: a GPS run passes whole kilometres, and the status slot should say
 * so with the split's pace.
 */

import { renderHook, act } from '@testing-library/react-native';
import { recordings } from 'veloqrs';

import { useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useKmSplitBannerEffect } from '@/features/recording/hooks/useKmSplitBannerEffect';

// The engine owns the pace rule: its answer names the moving seconds of the
// speed it was asked for, so what the banner prints shows what was handed over.
const livePace = recordings.livePace as jest.Mock;

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

type Props = { distanceLength: number; startTime: number | null };

function runTo(metres: number[], seconds: number[]): void {
  const { streams } = useRecordingStore.getState();
  useRecordingStore.setState({
    streams: { ...streams, distance: metres, time: seconds },
  });
}

function mount(setSplitBanner: jest.Mock) {
  return renderHook(
    ({ distanceLength, startTime }: Props) =>
      useKmSplitBannerEffect({
        mode: 'gps',
        status: 'recording',
        distanceLength,
        startTime,
        isMetric: true,
        setSplitBanner,
      }),
    { initialProps: { distanceLength: 0, startTime: 1 } }
  );
}

describe('useKmSplitBannerEffect', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    useRecordingStore.getState().reset();
    livePace.mockReset();
    livePace.mockImplementation((speed: number, _sport: string | undefined, isMetric: boolean) => ({
      text: `${Math.round(1000 / speed)} s ${isMetric ? '/km' : '/mi'}`,
      seconds: 1000 / speed,
    }));
  });

  afterEach(() => {
    jest.useRealTimers();
    useRecordingStore.getState().reset();
  });

  it('shows nothing below the first kilometre', async () => {
    const setSplitBanner = jest.fn();
    const { rerender } = await mount(setSplitBanner);
    runTo([0, 500, 999], [0, 150, 300]);
    await rerender({ distanceLength: 3, startTime: 1 });
    expect(setSplitBanner).not.toHaveBeenCalled();
  });

  it('shows one banner at each whole kilometre, the first included', async () => {
    const setSplitBanner = jest.fn();
    const { rerender } = await mount(setSplitBanner);

    runTo([0, 500, 1000], [0, 150, 300]);
    await rerender({ distanceLength: 3, startTime: 1 });
    runTo([0, 500, 1000, 1500], [0, 150, 300, 450]);
    await rerender({ distanceLength: 4, startTime: 1 });
    runTo([0, 500, 1000, 1500, 2010], [0, 150, 300, 450, 600]);
    await rerender({ distanceLength: 5, startTime: 1 });

    const banners = setSplitBanner.mock.calls.map(([b]) => b).filter((b) => b !== null);
    expect(banners).toHaveLength(2);
  });

  it('starts from zero again for a second ride on a mounted screen', async () => {
    const setSplitBanner = jest.fn();
    const { rerender } = await mount(setSplitBanner);
    runTo([0, 1000, 2000], [0, 300, 600]);
    await rerender({ distanceLength: 3, startTime: 1 });
    setSplitBanner.mockClear();

    // A new ride starts on empty streams.
    runTo([], []);
    await act(async () => await rerender({ distanceLength: 0, startTime: 2 }));
    runTo([0, 1000], [0, 300]);
    await act(async () => await rerender({ distanceLength: 2, startTime: 2 }));

    const banners = setSplitBanner.mock.calls.map(([b]) => b).filter((b) => b !== null);
    expect(banners).toHaveLength(1);
  });

  it('counts from the splits already passed when the screen mounts mid-ride', async () => {
    const setSplitBanner = jest.fn();
    runTo([0, 6000, 12_300], [0, 1800, 3700]);
    const { rerender } = await renderHook(
      ({ distanceLength }: { distanceLength: number }) =>
        useKmSplitBannerEffect({
          mode: 'gps',
          status: 'recording',
          distanceLength,
          startTime: 1,
          isMetric: true,
          setSplitBanner,
        }),
      { initialProps: { distanceLength: 3 } }
    );
    runTo([0, 6000, 12_300, 12_800], [0, 1800, 3700, 3850]);
    await rerender({ distanceLength: 4 });
    expect(setSplitBanner).not.toHaveBeenCalled();

    runTo([0, 6000, 12_300, 12_800, 13_050], [0, 1800, 3700, 3850, 3925]);
    await rerender({ distanceLength: 5 });
    const banners = setSplitBanner.mock.calls.map(([b]) => b).filter((b) => b !== null);
    expect(banners).toHaveLength(1);
  });

  it("gives the ride's pauses back from the split pace", async () => {
    const setSplitBanner = jest.fn();
    const { rerender } = await mount(setSplitBanner);
    useRecordingStore.setState({ pauseIntervals: [{ start: 150, end: 750 }] });
    runTo([0, 500, 500, 1000], [0, 150, 750, 900]);
    await rerender({ distanceLength: 4, startTime: 1 });

    const banners = setSplitBanner.mock.calls.map(([b]) => b).filter((b) => b !== null);
    expect(banners).toHaveLength(1);
    expect(banners[0].text).toContain('"pace":"300 s /km"');
  });

  vaultIt('gives the split in words for a screen reader, beside the line on screen', () => {
    const setSplitBanner = jest.fn();
    const { rerender } = mount(setSplitBanner);
    runTo([0, 500, 1000], [0, 150, 312]);
    rerender({ distanceLength: 3, startTime: 1 });

    const [banner] = setSplitBanner.mock.calls.map(([b]) => b).filter((b) => b !== null);
    expect(banner.text).toContain('recording.splitBanner');
    expect(banner.spoken).toContain('recording.splitAnnouncementKm');
    expect(banner.spoken).not.toContain('5:12');
  });
});
