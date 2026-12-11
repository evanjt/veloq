/**
 * Scenario: the athlete opens the command palette and looks for the library export.
 *
 * Expected behaviour: the palette has an action that navigates to the import and
 * export section of Library.
 */

import { EXPORT_HREF, IMPORT_EXPORT_HREF } from '../../../web/connect/library';
import { SETTING_ROWS, settingRowHref } from '../../../web/connect/settings';
import { exportLibraryAction, settingRowActions } from '../../../web/connect/paletteActions';

describe('the shell palette actions', () => {
  it('offers an action that opens the export section', () => {
    const navigate = jest.fn();
    const action = exportLibraryAction('Export library', navigate);
    expect(action.id).toBe('export-library');
    action.run();
    expect(navigate).toHaveBeenCalledWith(EXPORT_HREF);
    expect(EXPORT_HREF).toBe('#/library/export');
    expect(IMPORT_EXPORT_HREF).toBe('#/library/import');
  });

  it('offers one action per setting row, opening the row', () => {
    const navigate = jest.fn();
    const actions = settingRowActions((row) => `Setting ${row.id}`, navigate);
    expect(actions.map((action) => action.id)).toEqual(
      SETTING_ROWS.map((row) => `setting-${row.id}`)
    );
    actions[0]!.run();
    expect(navigate).toHaveBeenCalledWith(settingRowHref(SETTING_ROWS[0]!));
  });
});
