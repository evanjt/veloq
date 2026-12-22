import { settings } from 'veloqrs';

import { isEngineReady } from '@/shared/native/engine';

/** The engine setting holding the library's own id, minted at its first open. */
const LIBRARY_ID_SETTING = '__library_id';

/**
 * The open library's own id, or null when it holds none. The engine mints it at
 * the library's first open and again after a clear, and neither a rebuild nor a
 * record backup carries it, so it names this library and no earlier one.
 * Throws when the library is not open or cannot be read.
 */
export function readLibraryId(): string | null {
  if (!isEngineReady()) throw new Error('The library is not open');
  return settings.getSetting(LIBRARY_ID_SETTING) || null;
}
