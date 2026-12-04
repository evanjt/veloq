/**
 * Scenario: the athlete opens the export sheet from a route's, a section's or an activity's card
 * and chooses one of its two formats.
 *
 * Expected behaviour: the row chosen calls its own format's export for the subject and sport the
 * card passed, the other format is never built, and while one runs only its row reads as busy.
 */
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import ExportSheet from '@/app/sheets/export';
import type { ExportSheetInput } from '@/shared/app/exportSheet';

let mockInput: ExportSheetInput | undefined;
let mockExportingKind: 'gpx' | 'fit' | null = null;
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
  useGpxExport: () => ({
    ...mockExports,
    exporting: mockExportingKind !== null,
    exportingKind: mockExportingKind,
  }),
}));
jest.mock('@/shared/ui/withScreenBoundary', () => ({
  withScreenBoundary: (component: unknown) => component,
}));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

beforeEach(() => {
  jest.clearAllMocks();
  mockExportingKind = null;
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
    mockInput = { subject: 'activity', id: 'a1', hasTrack: true, hasSamples: true };
    const view = await render(<ExportSheet />);

    await fireEvent.press(view.getByTestId('export-sheet-gpx'));

    expect(mockExports.exportGpx).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }));
    expect(mockExports.exportFit).not.toHaveBeenCalled();
  });

  it('offers an activity with no track as FIT only, and says why GPX is off', async () => {
    mockInput = { subject: 'activity', id: 'a2', hasTrack: false, hasSamples: true };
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

  it('turns both formats off for an activity with no samples, each with its reason', async () => {
    mockInput = { subject: 'activity', id: 'a3', hasTrack: false, hasSamples: false };
    const view = await render(<ExportSheet />);

    expect(view.getByText('export.noTrack')).toBeTruthy();
    expect(view.getByText('export.noSamples')).toBeTruthy();
    await fireEvent.press(view.getByTestId('export-sheet-fit'));
    expect(mockExports.exportFit).not.toHaveBeenCalled();
  });
});
