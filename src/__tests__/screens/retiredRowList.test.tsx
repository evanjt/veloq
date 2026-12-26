/**
 * Scenario: the retired layer's sheet lists the retired sections as rows.
 *
 * Expected behaviour: a row names the section, its length and the section that took its ground,
 * selects it when pressed, and carries Restore only when the engine named a version to restore
 * from. A restore reverts to that version and offers to open the section; a refused one offers
 * nothing.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import type { FfiRetiredMapData } from 'veloqrs';

import { RetiredRowList } from '@/features/routes/components/preview/RetiredRowList';
import { layout } from '@/theme/layout';

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides({
    sections: {
      runSectionBoundsEdit: (edit: unknown) => mockRunSectionBoundsEdit(edit),
    },
  })
);

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false, colors: { text: '#000', textSecondary: '#666' } }),
  useMetricSystem: () => true,
}));

const mockRunSectionBoundsEdit = jest.fn<Promise<unknown[]>, [unknown]>(async () => []);
const mockShowNotice = jest.fn();
const mockNavigateTo = jest.fn();
const mockOpenDetail = jest.fn();

jest.mock('@/shared/app/MapSheetCards', () => ({
  useOpenDetail: () => mockOpenDetail,
}));

jest.mock('@/shared/ui/Notice', () => ({
  ...jest.requireActual('@/shared/ui/Notice'),
  showNotice: (args: unknown) => mockShowNotice(args),
}));

jest.mock('@/shared/app/navigation', () => ({
  ...jest.requireActual('@/shared/app/navigation'),
  navigateTo: (to: string) => mockNavigateTo(to),
}));

jest.mock('@/shared/native/engine', () => ({
  getEngine: () => ({ subscribe: () => () => {} }),
  isEngineReady: () => true,
}));

interface RetiredSpec {
  sectionId: string;
  name?: string;
  into?: string;
  distanceMeters?: number;
  restorableVersion?: number;
}

function dataOf(retired: RetiredSpec[]): FfiRetiredMapData {
  return {
    retired: retired.map((r) => ({
      section: { kind: 'dissolved', at: '2026-08-01 10:00:00', versions: [], ...r },
    })),
    current: [{ id: 'sec-2', name: 'Church Hill', hidden: false }],
    pairs: [],
  } as unknown as FfiRetiredMapData;
}

function renderList(retired: RetiredSpec[], onSelect = jest.fn()) {
  const data = dataOf(retired);
  const rows = retired.map((r) => ({ id: r.sectionId, hasLine: true }));
  return {
    onSelect,
    screen: render(
      <RetiredRowList data={data} rows={rows} selectedId={null} onSelect={onSelect} />
    ),
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('each retired row', () => {
  it('is one compact row: the name, the length and the section that replaced it', async () => {
    const { screen } = await renderList([
      { sectionId: 'sec-1', name: 'Old Quarry', distanceMeters: 1500 },
      { sectionId: 'sec-3', into: 'sec-2', name: 'Lower Hill', distanceMeters: 820 },
    ]);

    expect(screen.getByText('Old Quarry').props.numberOfLines).toBe(2);
    expect(screen.getByText(/1\.5 km/)).toBeTruthy();
    expect(screen.getByText(/820 m/)).toBeTruthy();
    expect(screen.getByText(/sectionHistory\.retiredInto/)).toBeTruthy();
  });

  it('names a row the ledger kept no name for and shows no length', async () => {
    const { screen } = await renderList([{ sectionId: 'sec-1' }]);

    expect(screen.getByText('sectionHistory.pairUnnamed')).toBeTruthy();
    expect(screen.queryByText(/km|\bm\b/)).toBeNull();
  });

  it('selects its section when pressed, at the tap-target floor', async () => {
    const { screen, onSelect } = await renderList([{ sectionId: 'sec-1', into: 'sec-2' }]);

    const row = screen.getByTestId('retired-row-sec-1');
    const style = StyleSheet.flatten(
      typeof row.props.style === 'function' ? row.props.style({ pressed: false }) : row.props.style
    ) as { minHeight?: number };
    expect(style.minHeight).toBeGreaterThanOrEqual(layout.minTapTarget);

    await fireEvent.press(row);

    expect(onSelect).toHaveBeenCalledWith('sec-1');
    expect(mockNavigateTo).not.toHaveBeenCalled();
  });
});

describe('how a retired section left', () => {
  it('shows the kind and the date on the row', async () => {
    const { screen } = await renderList([{ sectionId: 'sec-1', name: 'Old Quarry' }]);

    expect(screen.getByText(/sectionHistory\.kind_dissolved/)).toBeTruthy();
    expect(screen.getByText(/2026/)).toBeTruthy();
  });

  it('opens the section history from the row', async () => {
    const { screen } = await renderList([{ sectionId: 'sec-1' }]);

    await fireEvent.press(screen.getByTestId('retired-row-history-sec-1'));

    expect(mockOpenDetail).toHaveBeenCalledWith({ kind: 'section-history', id: 'sec-1' });
  });
});

describe('restoring a retired section', () => {
  it('offers Restore only on a row whose section has a version to restore from', async () => {
    const { screen } = await renderList([
      { sectionId: 'sec-1', restorableVersion: 3 },
      { sectionId: 'sec-2' },
    ]);

    expect(screen.getByTestId('retired-row-restore-sec-1')).toBeTruthy();
    expect(screen.queryByTestId('retired-row-restore-sec-2')).toBeNull();
  });

  it('reverts to the reported version and offers to open the section', async () => {
    const { screen } = await renderList([
      { sectionId: 'sec-1', name: 'Old Quarry', restorableVersion: 3 },
    ]);

    await fireEvent.press(screen.getByTestId('retired-row-restore-sec-1'));

    await waitFor(() =>
      expect(mockRunSectionBoundsEdit).toHaveBeenCalledWith({
        kind: 'revert',
        sectionId: 'sec-1',
        version: 3,
      })
    );
    await waitFor(() => expect(mockShowNotice).toHaveBeenCalled());
    expect(mockShowNotice.mock.calls[0][0].message).toBe('sectionHistory.restoredTitle');
    mockShowNotice.mock.calls[0][0].action.onPress();
    expect(mockOpenDetail).toHaveBeenCalledWith({ kind: 'section', id: 'sec-1' });
  });

  it('offers no Open when the restore fails', async () => {
    mockRunSectionBoundsEdit.mockRejectedValueOnce(new Error('refused'));
    const { screen } = await renderList([{ sectionId: 'sec-1', restorableVersion: 3 }]);

    await fireEvent.press(screen.getByTestId('retired-row-restore-sec-1'));

    await waitFor(() => expect(mockRunSectionBoundsEdit).toHaveBeenCalled());
    expect(mockShowNotice).not.toHaveBeenCalled();
  });
});
