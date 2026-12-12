import { Directory } from 'expo-file-system';

/** The codes each platform's picker rejects with when the athlete dismisses it. */
const PICKER_DISMISSED = new Set(['ERR_PICKER_CANCELLED', 'ERR_FILE_PICKING_CANCELLED']);

/**
 * Open the platform's folder picker. Answers the folder chosen, or null when the
 * athlete dismissed the picker. `initialUri` is the folder it opens at. On iOS the picker's grant on the folder lasts
 * for the process and reaches everything under it.
 */
export async function pickDirectory(initialUri?: string): Promise<Directory | null> {
  try {
    return await Directory.pickDirectoryAsync(initialUri);
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    if (typeof code === 'string' && PICKER_DISMISSED.has(code)) return null;
    throw e;
  }
}
