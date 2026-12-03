// The search palette's opener, for a page that offers search in its own body. The
// shell owns the palette, so it hands the opener down with the page on view; a page
// drawn without the shell has nothing to open and gets a no-op.

import { createContext, useContext } from 'react';

export const OpenPaletteContext = createContext<() => void>(() => undefined);

/** The opener the shell gave the page on view. */
export function useOpenPalette(): () => void {
  return useContext(OpenPaletteContext);
}
