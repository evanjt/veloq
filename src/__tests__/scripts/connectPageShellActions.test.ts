/**
 * Scenario: the athlete opens the command palette and looks for the library export.
 *
 * Expected behaviour: the palette has an action that navigates to the import and
 * export settings pane.
 */

import { IMPORT_EXPORT_HREF } from '../../../web/connect/settings';
import { exportLibraryAction } from '../../../web/connect/paletteActions';

describe('the shell palette actions', () => {
  it('offers an action that opens the import and export pane', () => {
    const navigate = jest.fn();
    const action = exportLibraryAction('Export library', navigate);
    expect(action.id).toBe('export-library');
    action.run();
    expect(navigate).toHaveBeenCalledWith(IMPORT_EXPORT_HREF);
    expect(IMPORT_EXPORT_HREF).toBe('#/settings/import-export');
  });
});
