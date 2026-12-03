/**
 * Scenario: the map pages' list pane is measured in rem and scaled by the root
 * font size, and the measure is read in an environment that may hold a
 * `document` with no `getComputedStyle`: the component kit's stand-in document
 * in the node environment.
 *
 * Expected behaviour: with no `getComputedStyle` the widths fall back to the
 * 16 px default root size, with no `document` they do the same, and with a
 * real style read they scale by the root font size.
 */

import { LIST_PANE_REM, listPaneWidths } from '../../../web/connect/ui/listPane';

type Globals = { document?: unknown; getComputedStyle?: unknown };

const globals = globalThis as unknown as Globals;

function setDocument(value: unknown) {
  globals.document = value;
}

afterEach(() => {
  delete globals.document;
  delete globals.getComputedStyle;
});

describe('the list pane width', () => {
  it('falls back to the 16 px root size where the document has no style read', () => {
    setDocument({ documentElement: {} });

    expect(listPaneWidths()).toEqual({
      defaultWidth: LIST_PANE_REM.width * 16,
      minWidth: LIST_PANE_REM.min * 16,
      maxWidth: LIST_PANE_REM.max * 16,
    });
  });

  it('falls back to the 16 px root size where there is no document', () => {
    expect(listPaneWidths().defaultWidth).toBe(LIST_PANE_REM.width * 16);
  });

  it('scales by the root font size the style read reports', () => {
    setDocument({ documentElement: {} });
    globals.getComputedStyle = () => ({ fontSize: '20px' });

    expect(listPaneWidths()).toEqual({
      defaultWidth: LIST_PANE_REM.width * 20,
      minWidth: LIST_PANE_REM.min * 20,
      maxWidth: LIST_PANE_REM.max * 20,
    });
  });

  it('falls back to the 16 px root size where the style read gives no size', () => {
    setDocument({ documentElement: {} });
    globals.getComputedStyle = () => ({ fontSize: '' });

    expect(listPaneWidths().defaultWidth).toBe(LIST_PANE_REM.width * 16);
  });
});
