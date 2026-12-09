/**
 * Scenario: a sheet route names what the sheet is for, and its detents follow from that, so a new
 * route cannot carry a hand-typed list of fractions.
 *
 * Expected behaviour: every route in `SCREEN_SHEETS` names a purpose, or a content-decided entry
 * that carries its own stops; `sheetDetents` resolves each to the stops the route opened at before
 * the table was typed; a route holding a raw detent list is not a table entry.
 */
import { SCREEN_SHEETS, SHEET_PURPOSES, sheetDetents } from '@/shared/app/screenHeaders';

const EXPECTED: Record<string, number[] | 'fitToContents'> = {
  'sheets/activity-edit': [0.6, 1],
  'sheets/activity-type': [0.6, 1],
  'sheets/insight': [0.5, 1],
  'sheets/tile-cache-budget': 'fitToContents',
  'sheets/param-editor': [0.6, 1],
  'sheets/rename': [0.6, 1],
  'sheets/recovery-key': [0.6, 1],
  'sheets/export-form': [0.6, 1],
  'sheets/pairing-ask': [0.6, 1],
  'sheets/day-activities': 'fitToContents',
  'sheets/smoothing': 'fitToContents',
  'sheets/stat-detail': 'fitToContents',
  'sheets/chart-data': [0.6, 1],
  'sheets/strength-pairs-info': 'fitToContents',
  'sheets/field-picker': [0.6, 1],
  'sheets/route-overlay': [0.6, 1],
  'sheets/merge-confirm': [0.6, 1],
  'sheets/section-chooser': 'fitToContents',
  'sheets/under-point': [0.4, 1],
  'sheets/explainer': 'fitToContents',
  'sheets/history-range': 'fitToContents',
  'sheets/remote-link': 'fitToContents',
  'sheets/export': 'fitToContents',
  'sheets/language': [0.6, 1],
  'sheets/insight-debug': [1],
  'sheets/edit-layout': [0.6, 1],
  'sheets/exercise-picker': [0.6, 1],
};

describe('sheet purposes', () => {
  it('resolves every route to the stops it opens at', () => {
    for (const [name, detents] of Object.entries(EXPECTED)) {
      expect(sheetDetents(name)).toEqual(detents);
    }
    expect(Object.keys(SCREEN_SHEETS).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it('names a known purpose, or a content entry with its own stops, for every route', () => {
    for (const entry of Object.values(SCREEN_SHEETS)) {
      if (typeof entry === 'string') {
        expect(Object.keys(SHEET_PURPOSES)).toContain(entry);
      } else {
        expect(entry.purpose).toBe('content');
        expect(entry.detents.length).toBeGreaterThan(0);
      }
    }
  });

  it('has no detents for a route that is not a sheet', () => {
    expect(sheetDetents('settings')).toBeUndefined();
  });
});
