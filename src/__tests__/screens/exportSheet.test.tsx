/**
 * Scenario: the athlete opens the export sheet from a route's, a section's or an activity's card
 * and chooses one of its formats.
 *
 * Expected behaviour: the row chosen calls its own format's export for the subject and sport the
 * card passed, the other format is never built, and while one runs only its row reads as busy.
 */
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { FfiSourceKind, FitSource, strength } from 'veloqrs';

import ExportSheet from '@/app/sheets/export';
import type { ExportSheetInput } from '@/shared/app/exportSheet';
import { shareFile } from '@/shared/native/shareFile';

let mockInput: ExportSheetInput | undefined;
let mockExportingKind: 'gpx' | 'fit' | null = null;
let mockRealExports = false;
const mockExports = {
  exportRouteGpx: jest.fn(),
  exportRouteFit: jest.fn(),
  exportSectionGpx: jest.fn(),
  exportSectionFit: jest.fn(),
  exportGpx: jest.fn(),
  exportFit: jest.fn(),
};

jest.mock('@/shared/app/sheetRequest', () => ({
  useSheetRequest: () => ({ input: mockInput, missing: !mockInput, resolve: jest.fn() }),
}));
jest.mock('@/features/settings', () => ({
  useGpxExport: () =>
    mockRealExports
      ? jest.requireActual('@/features/settings/hooks/useGpxExport').useGpxExport()
      : {
          ...mockExports,
          exporting: mockExportingKind !== null,
          exportingKind: mockExportingKind,
        },
}));
jest.mock('@/shared/native/shareFile', () => ({
  shareFile: jest.fn(async () => {}),
  shareFileBytes: jest.fn(async () => {}),
}));
jest.mock('@/shared/ui/withScreenBoundary', () => ({
  withScreenBoundary: (component: unknown) => component,
}));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysWithValues());

beforeEach(() => {
  jest.clearAllMocks();
  mockExportingKind = null;
  mockRealExports = false;
});

describe('the export sheet', () => {
  it('shares a route as FIT without building its GPX', async () => {
    mockInput = { subject: 'route', id: 'g1', sport: 'Ride' };
    const view = await render(<ExportSheet />);

    await fireEvent.press(view.getByTestId('export-sheet-fit'));

    expect(mockExports.exportRouteFit).toHaveBeenCalledWith(
      'g1',
      expect.objectContaining({ sport: 'Ride' })
    );
    expect(mockExports.exportRouteGpx).not.toHaveBeenCalled();
    expect(mockExports.exportSectionFit).not.toHaveBeenCalled();
  });

  it('shares a section as GPX by its id, with no FIT built', async () => {
    mockInput = { subject: 'section', id: 's1', sport: undefined };
    const view = await render(<ExportSheet />);

    await fireEvent.press(view.getByTestId('export-sheet-gpx'));

    expect(mockExports.exportSectionGpx).toHaveBeenCalledWith('s1', expect.anything());
    expect(mockExports.exportSectionFit).not.toHaveBeenCalled();
    expect(mockExports.exportRouteGpx).not.toHaveBeenCalled();
  });

  it('shows only the row being written as busy, and refuses a press on the other', async () => {
    mockInput = { subject: 'route', id: 'g1' };
    mockExportingKind = 'fit';
    const view = await render(<ExportSheet />);

    expect(view.getByTestId('export-sheet-fit').props.accessibilityState).toMatchObject({
      busy: true,
    });
    expect(view.getByTestId('export-sheet-gpx').props.accessibilityState).not.toMatchObject({
      busy: true,
    });
    expect(view.getByText('export.exporting')).toBeTruthy();
    expect(view.getByText('export.gpx')).toBeTruthy();

    await fireEvent.press(view.getByTestId('export-sheet-gpx'));
    expect(mockExports.exportRouteGpx).not.toHaveBeenCalled();
  });

  it('shares an activity as GPX by its id when it holds a track', async () => {
    mockInput = { subject: 'activity', id: 'a1', hasTrack: true, hasSamples: true, hasSets: false };
    const view = await render(<ExportSheet />);

    await fireEvent.press(view.getByTestId('export-sheet-gpx'));

    expect(mockExports.exportGpx).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }));
    expect(mockExports.exportFit).not.toHaveBeenCalled();
  });

  it('offers an activity with no track as FIT only, and says why GPX is off', async () => {
    mockInput = {
      subject: 'activity',
      id: 'a2',
      hasTrack: false,
      hasSamples: true,
      hasSets: false,
    };
    const view = await render(<ExportSheet />);

    expect(view.getByText('export.noTrack')).toBeTruthy();
    expect(view.getByTestId('export-sheet-gpx').props.accessibilityState).toMatchObject({
      disabled: true,
    });
    await fireEvent.press(view.getByTestId('export-sheet-gpx'));
    expect(mockExports.exportGpx).not.toHaveBeenCalled();

    await fireEvent.press(view.getByTestId('export-sheet-fit'));
    expect(mockExports.exportFit).toHaveBeenCalledWith(expect.objectContaining({ id: 'a2' }));
  });

  it('says on the FIT row whether the file is the kept original or a rebuilt one', async () => {
    mockInput = {
      subject: 'activity',
      id: 'a4',
      hasTrack: true,
      hasSamples: true,
      hasSets: false,
      fitSource: FitSource.Kept,
      fitKeptFrom: FfiSourceKind.Intervals,
    };
    const kept = await render(<ExportSheet />);

    expect(kept.getByText('export.fitSourceKept:{"source":"sources.kind.intervals"}')).toBeTruthy();
    expect(kept.queryByText('export.fitSourceRebuilt')).toBeNull();

    mockInput = { ...mockInput, fitSource: FitSource.Rebuilt, fitKeptFrom: null };
    const rebuilt = await render(<ExportSheet />);

    expect(rebuilt.getByText('export.fitSourceRebuilt')).toBeTruthy();
    expect(rebuilt.queryByText(/export\.fitSourceKept/)).toBeNull();
  });

  it('names the account a kept FIT file came from, and calls an imported or recorded one the original', async () => {
    const kept = (fitKeptFrom: FfiSourceKind | null): ExportSheetInput => ({
      subject: 'activity',
      id: 'a5',
      hasTrack: true,
      hasSamples: true,
      hasSets: false,
      fitSource: FitSource.Kept,
      fitKeptFrom,
    });

    mockInput = kept(FfiSourceKind.Garmin);
    const garmin = await render(<ExportSheet />);
    expect(garmin.getByText('export.fitSourceKept:{"source":"sources.kind.garmin"}')).toBeTruthy();

    for (const source of [FfiSourceKind.Files, FfiSourceKind.Phone, null]) {
      mockInput = kept(source);
      const original = await render(<ExportSheet />);
      expect(original.getByText('export.fitSourceOriginal')).toBeTruthy();
      expect(original.queryByText(/intervals/)).toBeNull();
    }
  });

  it('turns both formats off for an activity with no samples, each with its reason', async () => {
    mockInput = {
      subject: 'activity',
      id: 'a3',
      hasTrack: false,
      hasSamples: false,
      hasSets: false,
    };
    const view = await render(<ExportSheet />);

    expect(view.getByText('export.noTrack')).toBeTruthy();
    expect(view.getByText('export.noSamples')).toBeTruthy();
    await fireEvent.press(view.getByTestId('export-sheet-fit'));
    expect(mockExports.exportFit).not.toHaveBeenCalled();
  });

  it('turns FIT off with the times reason for a track with no stored times', async () => {
    mockInput = {
      subject: 'activity',
      id: 'a5',
      hasTrack: true,
      hasSamples: false,
      hasSets: false,
      trackWithoutTimes: true,
    };
    const view = await render(<ExportSheet />);

    expect(view.getByText('export.noTimes')).toBeTruthy();
    await fireEvent.press(view.getByTestId('export-sheet-fit'));
    expect(mockExports.exportFit).not.toHaveBeenCalled();
  });

  it.each([
    ['json', 'sessionJson'],
    ['csv', 'sessionCsv'],
  ] as const)('shares a strength session as the %s file the engine writes', async (kind, read) => {
    mockRealExports = true;
    jest.mocked(strength[read]).mockReturnValue({ filename: `Press day.${kind}`, content: 'body' });
    mockInput = {
      subject: 'activity',
      id: 'a4',
      hasTrack: false,
      hasSamples: false,
      hasSets: true,
    };
    const view = await render(<ExportSheet />);

    await fireEvent.press(view.getByTestId(`export-sheet-${kind}`));

    expect(strength[read]).toHaveBeenCalledWith('a4');
    expect(shareFile).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'body', name: `Press day.${kind}`, kind })
    );
  });

  it('offers no JSON or CSV for an activity without strength sets', async () => {
    mockInput = {
      subject: 'activity',
      id: 'a5',
      hasTrack: true,
      hasSamples: true,
      hasSets: false,
    };
    const view = await render(<ExportSheet />);

    expect(view.queryByTestId('export-sheet-json')).toBeNull();
    expect(view.queryByTestId('export-sheet-csv')).toBeNull();
  });
});
