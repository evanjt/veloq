/**
 * Scenario: the section merge is one formSheet route. It lists the candidates when the section has
 * several, keeps one of the pair and merges the other into it, and answers its caller through the
 * sheet request channel.
 *
 * Expected behaviour: with several candidates Merge waits until one is chosen; the sheet resolves
 * with the kept and merged ids for the chosen candidate and direction; the rides a merge would leave
 * out are named for that direction; distances follow the unit setting; every sport of a section is
 * drawn; each candidate row draws the line the engine carries for it; and closing without a choice
 * cancels.
 */
import React from 'react';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Platform, ScrollView } from 'react-native';
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { decodeCoords, type FfiMergeCandidate } from 'veloqrs';

import MergeConfirmSheet from '@/app/sheets/merge-confirm';
import { openSheet } from '@/shared/app/sheetRequest';
import { sheetScrollPlacement } from '../__shared__/sheetScrollPlacement';
import { rootScreenLayout } from '@/shared/ui/rootScreenLayout';
import { i18n, initialiseI18n } from '@/i18n';
import { formatPercent } from '@/shared/format/number';
import type { MergeConfirmSheetInput, MergeConfirmSheetResult } from '@/features/routes';

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockPreviewDropped = jest.fn();
let mockParams: { request?: string } = {};
let mockIsMetric = true;

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    canGoBack: () => true,
    back: () => mockBack(),
  },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
  useMetricSystem: () => mockIsMetric,
}));
jest.mock('@/features/routes/hooks/useMergeSections', () => ({
  useMergeSections: () => ({ merge: jest.fn(), previewDropped: mockPreviewDropped }),
}));

const candidate = (overrides: Partial<FfiMergeCandidate> = {}): FfiMergeCandidate =>
  ({
    sectionId: 'sec-b',
    name: 'Other Climb',
    sportTypes: ['Ride'],
    visitCount: 2,
    distanceMeters: 650,
    overlapPct: 0.5,
    centerDistanceMeters: 120,
    encodedPolyline: new Uint8Array([1, 2, 3]).buffer,
    ...overrides,
  }) as FfiMergeCandidate;

const MAIN = {
  id: 'sec-a',
  name: 'Main Climb',
  sportTypes: ['Ride'],
  visitCount: 5,
  distanceMeters: 600,
};
const OTHER = candidate();
const THIRD = candidate({ sectionId: 'sec-c', name: 'Third Climb', visitCount: 9 });

async function open<I, R>(route: string, input: I, Sheet: React.ComponentType) {
  const result = openSheet<I, R>(route, input);
  mockParams = { request: mockPush.mock.calls.at(-1)[0].params.request };
  const tree = await render(rootScreenLayout({ route: { name: route }, children: <Sheet /> }));
  return { result, tree };
}

const openMerge = (candidates: FfiMergeCandidate[], primary = MAIN) =>
  open<MergeConfirmSheetInput, MergeConfirmSheetResult>(
    'sheets/merge-confirm',
    { primary, candidates },
    MergeConfirmSheet
  );

const iconNames = () =>
  screen.UNSAFE_getAllByType(MaterialCommunityIcons).map((icon) => icon.props.name as string);

const count = (names: string[], name: string) => names.filter((n) => n === name).length;

beforeAll(async () => {
  await initialiseI18n('en-AU');
});
beforeEach(() => {
  mockPush.mockClear();
  mockBack.mockClear();
  mockPreviewDropped.mockReset();
  mockPreviewDropped.mockReturnValue([]);
  mockIsMetric = true;
  jest.mocked(decodeCoords).mockReset();
  jest.mocked(decodeCoords).mockReturnValue([]);
});

describe('merge sheet choosing a candidate', () => {
  it('merges the chosen candidate, keeping the section with more visits', async () => {
    const { result } = await openMerge([OTHER, THIRD]);
    await fireEvent.press(screen.getByTestId('merge-candidate-sec-c'));
    await fireEvent.press(screen.getByTestId('merge-confirm-merge'));
    await expect(result).resolves.toEqual({
      kind: 'selected',
      value: { primaryId: 'sec-c', secondaryId: 'sec-a' },
    });
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('keeps Merge disabled until a candidate is chosen', async () => {
    await openMerge([OTHER, THIRD]);
    expect(screen.getByTestId('merge-confirm-merge').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    expect(screen.queryByTestId('merge-keep-sec-a')).toBeNull();
  });

  it('shows the kept section as selected once a candidate is chosen', async () => {
    await openMerge([OTHER, THIRD]);
    await fireEvent.press(screen.getByTestId('merge-candidate-sec-b'));
    expect(screen.getByTestId('merge-keep-sec-a').props.accessibilityState).toMatchObject({
      selected: true,
    });
    expect(screen.getByTestId('merge-keep-sec-b').props.accessibilityState).toMatchObject({
      selected: false,
    });
  });

  it('keeps the candidate chosen by the choice of direction', async () => {
    const { result } = await openMerge([OTHER, THIRD]);
    await fireEvent.press(screen.getByTestId('merge-candidate-sec-b'));
    await fireEvent.press(screen.getByTestId('merge-keep-sec-b'));
    await fireEvent.press(screen.getByTestId('merge-confirm-merge'));
    await expect(result).resolves.toEqual({
      kind: 'selected',
      value: { primaryId: 'sec-b', secondaryId: 'sec-a' },
    });
  });

  it('draws a picture of each candidate from the line the engine carries', async () => {
    const lines = new Map<ArrayBuffer, { latitude: number; longitude: number }[]>();
    const first = candidate({ sectionId: 'sec-b', encodedPolyline: new ArrayBuffer(3) });
    const second = candidate({ sectionId: 'sec-c', encodedPolyline: new ArrayBuffer(5) });
    lines.set(first.encodedPolyline, [
      { latitude: 46.2, longitude: 7.35 },
      { latitude: 46.21, longitude: 7.36 },
    ]);
    lines.set(second.encodedPolyline, [
      { latitude: 47.0, longitude: 8.0 },
      { latitude: 47.0, longitude: 8.02 },
      { latitude: 47.01, longitude: 8.03 },
    ]);
    jest.mocked(decodeCoords).mockImplementation((bytes) => lines.get(bytes) ?? []);
    await openMerge([first, second]);
    expect(screen.getByTestId('merge-candidate-preview-sec-b')).toBeTruthy();
    expect(screen.getByTestId('merge-candidate-preview-sec-c')).toBeTruthy();
  });

  it('keeps a candidate whose line cannot be read, without a picture', async () => {
    await openMerge([candidate({ encodedPolyline: new ArrayBuffer(0) }), THIRD]);
    expect(screen.getByTestId('merge-candidate-sec-b')).toBeTruthy();
    expect(screen.queryByTestId('merge-candidate-preview-sec-b')).toBeNull();
  });

  it('shows the centre distance of each candidate in the athlete unit', async () => {
    mockIsMetric = false;
    await openMerge([candidate({ centerDistanceMeters: 3200 }), THIRD]);
    expect(screen.getAllByText(/[\d.]+ mi/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/3200 m/)).toBeNull();
  });

  it('takes the overlap percent from the translation and the formatter, with no sign from the caller', async () => {
    await initialiseI18n('de-DE');
    try {
      await openMerge([candidate({ overlapPct: 0.88 }), THIRD]);
      const expected = i18n.t('sections.overlapPercent', { percent: formatPercent(88) });
      expect(expected).not.toBe('sections.overlapPercent');
      const asText = new RegExp(expected.replace(/\s/g, '\\s'));
      expect(screen.getByText(asText)).toBeTruthy();
      expect(screen.queryByText(/88% /)).toBeNull();
    } finally {
      await initialiseI18n('en-AU');
    }
  });

  it('draws every sport of each candidate', async () => {
    await openMerge([
      candidate({ sportTypes: ['Ride', 'Run'] }),
      candidate({ sectionId: 'sec-c', name: 'Third Climb', sportTypes: ['Walk'] }),
    ]);
    const names = iconNames();
    expect(count(names, 'bike')).toBe(1);
    expect(count(names, 'run')).toBe(1);
    expect(count(names, 'walk')).toBe(1);
  });
});

describe('merge sheet with one candidate', () => {
  it('needs no choice and resolves with the candidate merged into the section', async () => {
    const { result } = await openMerge([OTHER]);
    expect(screen.queryByTestId('merge-candidate-sec-b')).toBeNull();
    await fireEvent.press(screen.getByTestId('merge-confirm-merge'));
    await expect(result).resolves.toEqual({
      kind: 'selected',
      value: { primaryId: 'sec-a', secondaryId: 'sec-b' },
    });
  });

  it('cancels without resolving a merge when closed', async () => {
    const { result } = await openMerge([OTHER]);
    await fireEvent.press(screen.getByTestId('merge-confirm-cancel'));
    expect(mockBack).toHaveBeenCalledTimes(1);
    await screen.unmount();
    await expect(result).resolves.toEqual({ kind: 'cancelled' });
  });
});

describe('merge sheet keep direction', () => {
  it('keeps the section with more visits by default and resolves with that direction', async () => {
    const { result } = await openMerge([OTHER]);
    await fireEvent.press(screen.getByTestId('merge-confirm-merge'));
    await expect(result).resolves.toEqual({
      kind: 'selected',
      value: { primaryId: 'sec-a', secondaryId: 'sec-b' },
    });
    expect(mockBack).toHaveBeenCalledTimes(1);
  });

  it('resolves with the other direction once the other section is chosen', async () => {
    const { result } = await openMerge([OTHER]);
    await fireEvent.press(screen.getByTestId('merge-keep-sec-b'));
    await fireEvent.press(screen.getByTestId('merge-confirm-merge'));
    await expect(result).resolves.toEqual({
      kind: 'selected',
      value: { primaryId: 'sec-b', secondaryId: 'sec-a' },
    });
  });

  it('keeps its scroll view where the iOS sheet sizes it', async () => {
    await openMerge([OTHER]);
    expect(sheetScrollPlacement(screen.toJSON())).toBe('root');
  });

  it.each(['ios', 'android'] as const)(
    'draws Cancel and Merge where the %s sheet shows them, with the rides that would leave',
    async (os) => {
      const originalOS = Platform.OS;
      Platform.OS = os;
      try {
        mockPreviewDropped.mockReturnValue(
          Array.from({ length: 6 }, (_, i) => ({
            activityId: `r${i}`,
            name: `Loop ${i}`,
            startDate: 1_700_000_000 + i * 86_400,
          }))
        );
        await openMerge([OTHER]);
        // Android's frame draws its handle above the list; only the iOS sheet sizes a root list.
        expect(sheetScrollPlacement(screen.toJSON())).toBe(os === 'ios' ? 'root' : 'none');
        const list = within(screen.UNSAFE_getByType(ScrollView));
        expect(list.getByTestId('merge-dropped-rides')).toBeTruthy();
        expect(screen.getByTestId('merge-confirm-merge')).toBeTruthy();
        expect(screen.getByTestId('merge-confirm-cancel')).toBeTruthy();
        // iOS puts them in the header bar. Android's sheet draws nothing after its scroll view,
        // so there they end the list's content, after the rides.
        if (os === 'android') {
          expect(list.getByTestId('merge-confirm-merge')).toBeTruthy();
          expect(list.getByTestId('merge-confirm-cancel')).toBeTruthy();
        }
      } finally {
        Platform.OS = originalOS;
      }
    }
  );

  it('shows nothing extra when no ride would leave', async () => {
    await openMerge([OTHER]);
    expect(screen.queryByTestId('merge-dropped-rides')).toBeNull();
    expect(screen.queryByText(/stay in your library/)).toBeNull();
  });

  it('names the rides that would leave and says they stay in the library', async () => {
    mockPreviewDropped.mockReturnValue([
      { activityId: 'r1', name: 'Morning Spin', startDate: 1_700_000_000 },
      { activityId: 'r2', name: '', startDate: 1_700_100_000 },
    ]);
    await openMerge([OTHER]);
    expect(screen.getByTestId('merge-dropped-rides')).toBeTruthy();
    expect(
      screen.getByText(/Rides left out of the merged section: 2\. They stay in your library/)
    ).toBeTruthy();
    expect(screen.getByText(/Morning Spin/)).toBeTruthy();
  });

  it('dates each ride that would leave with its year', async () => {
    mockPreviewDropped.mockReturnValue([
      { activityId: 'r1', name: 'Morning Spin', startDate: 1_700_000_000 },
    ]);
    await openMerge([OTHER]);
    expect(screen.getByText(/Morning Spin, .*2023/)).toBeTruthy();
  });

  it('dates each ride that would leave by the day the engine stamped it, whatever the device zone', async () => {
    /** A wall clock on 5 November 2026 at the given hour, stamped as UTC the way the engine stores it. */
    const stampedAt = (hour: number) => Date.UTC(2026, 10, 5, hour) / 1000;
    mockPreviewDropped.mockReturnValue([
      { activityId: 'r1', name: 'Morning Spin', startDate: stampedAt(15) },
      { activityId: 'r2', name: '', startDate: stampedAt(7) },
    ]);
    await openMerge([OTHER]);
    expect(screen.getByText(/Morning Spin, 5 Nov 2026/)).toBeTruthy();
    expect(screen.getByText('5 Nov 2026')).toBeTruthy();
  });

  it('asks again for the other direction when the choice changes', async () => {
    await openMerge([OTHER]);
    expect(mockPreviewDropped).toHaveBeenLastCalledWith('sec-a', 'sec-b');
    await fireEvent.press(screen.getByTestId('merge-keep-sec-b'));
    expect(mockPreviewDropped).toHaveBeenLastCalledWith('sec-b', 'sec-a');
  });

  it('no longer promises that all traversal history is preserved', async () => {
    await openMerge([OTHER]);
    expect(screen.queryByText(/All traversal history/)).toBeNull();
  });

  it('drops the subtitle and the sentence that restated the two radios', async () => {
    await openMerge([OTHER]);
    expect(screen.queryByText(/Choose which section to keep/)).toBeNull();
    expect(screen.queryByText(/will be merged into/)).toBeNull();
  });

  it('prints each section distance in the athlete unit', async () => {
    mockIsMetric = false;
    await openMerge([{ ...OTHER, distanceMeters: 1287 }], { ...MAIN, distanceMeters: 1287 });
    expect(screen.getAllByText('0.8 mi').length).toBeGreaterThan(0);
    expect(screen.queryByText('1287m')).toBeNull();
  });

  it('counts each section in traversals', async () => {
    await openMerge([OTHER]);
    expect(screen.getByText(/5 traversals/)).toBeTruthy();
    expect(screen.getByText(/2 traversals/)).toBeTruthy();
  });

  it('draws every sport of each section', async () => {
    await openMerge([{ ...OTHER, sportTypes: ['Walk'], visitCount: 3 }], {
      ...MAIN,
      sportTypes: ['Ride', 'Run'],
      visitCount: 50,
    });
    const names = iconNames();
    expect(count(names, 'bike')).toBe(1);
    expect(count(names, 'run')).toBe(1);
    expect(count(names, 'walk')).toBe(1);
  });
});
