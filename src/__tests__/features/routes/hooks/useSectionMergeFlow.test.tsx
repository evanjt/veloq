/**
 * Scenario: the section screen's merge button opens one merge sheet, which holds the candidates
 * when the section has several, and merges the pair it answers with.
 *
 * Expected behaviour: a selected pair runs the merge once and moves to the surviving section; the
 * flow opens a single sheet whatever the number of candidates; a dismissal merges nothing.
 */
import { act, renderHook } from '@testing-library/react-native';
import type { FfiMergeCandidate } from 'veloqrs';

import { useSectionMergeFlow } from '@/features/routes/hooks/useSectionMergeFlow';
import { answerSheet } from '@/__tests__/__shared__/answerSheet';
import type { FrequentSection } from '@/types';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockParams: { request?: string } = {};
const mockMerge = jest.fn();

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    replace: (...a: unknown[]) => mockReplace(...a),
    canGoBack: () => true,
    back: jest.fn(),
  },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@/features/routes/hooks/useMergeSections', () => ({
  useMergeSections: () => ({ merge: mockMerge, previewDropped: () => [] }),
}));

const SECTION = {
  id: 'sec-a',
  name: 'Main Climb',
  sportTypes: ['Ride'],
  visitCount: 5,
  distanceMeters: 600,
} as FrequentSection;

const candidate = (id: string, visitCount: number) =>
  ({
    sectionId: id,
    name: `Climb ${id}`,
    sportTypes: ['Ride'],
    visitCount,
    distanceMeters: 650,
    overlapPct: 0.8,
    centerDistanceMeters: 30,
  }) as FfiMergeCandidate;

const TWO = [candidate('sec-b', 2), candidate('sec-c', 9)];

const pushedPaths = () => mockPush.mock.calls.map(([target]) => target.pathname);

function mount(candidates: FfiMergeCandidate[]) {
  return renderHook(() => useSectionMergeFlow({ section: SECTION, candidates }));
}

beforeEach(() => {
  mockPush.mockClear();
  mockReplace.mockClear();
  mockMerge.mockReset();
});

describe('the section merge flow', () => {
  it('merges the chosen pair once and moves to the surviving section', async () => {
    mockMerge.mockReturnValue('sec-c');
    const flow = await mount(TWO);
    await act(() => void flow.result.current());
    expect(pushedPaths()).toEqual(['sheets/merge-confirm']);

    await answerSheet(mockPush, mockParams, { primaryId: 'sec-a', secondaryId: 'sec-c' });
    await act(async () => {});
    expect(mockMerge).toHaveBeenCalledTimes(1);
    expect(mockMerge).toHaveBeenCalledWith('sec-a', 'sec-c');
    expect(mockReplace).toHaveBeenCalledWith('/section/sec-c');
  });

  vaultIt('stays on the section when it survives the merge', async () => {
    mockMerge.mockReturnValue('sec-a');
    const flow = await mount([TWO[0]]);
    await act(() => void flow.result.current());
    await answerSheet(mockPush, mockParams, { primaryId: 'sec-a', secondaryId: 'sec-b' });
    await act(async () => {});
    expect(mockMerge).toHaveBeenCalledTimes(1);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('opens the same single sheet for one candidate', async () => {
    const flow = await mount([TWO[0]]);
    await act(() => void flow.result.current());
    expect(pushedPaths()).toEqual(['sheets/merge-confirm']);
    expect(mockPush.mock.calls[0][0].params.request).toBeTruthy();
  });

  it('merges nothing when the merge sheet is dismissed', async () => {
    const flow = await mount(TWO);
    await act(() => void flow.result.current());
    await answerSheet(mockPush, mockParams, null);
    await act(async () => {});
    expect(pushedPaths()).toEqual(['sheets/merge-confirm']);
    expect(mockMerge).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  vaultIt('opens nothing when there is no candidate', async () => {
    const flow = await mount([]);
    await act(() => void flow.result.current());
    expect(mockPush).not.toHaveBeenCalled();
  });

  vaultIt('hands the sheet the section and every candidate', async () => {
    const flow = await mount(TWO);
    await act(() => void flow.result.current());
    mockParams.request = mockPush.mock.calls.at(-1)[0].params.request;
    const { useSheetRequest } = jest.requireActual('@/shared/app/sheetRequest');
    const reader = await renderHook(() => useSheetRequest());
    expect(reader.result.current.input).toEqual({
      primary: {
        id: 'sec-a',
        name: 'Main Climb',
        sportTypes: ['Ride'],
        visitCount: 5,
        distanceMeters: 600,
      },
      candidates: TWO,
    });
    await reader.unmount();
  });
});
