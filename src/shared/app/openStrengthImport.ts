import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';

import { isPickerCopy } from '@/shared/storage/cacheFiles';

import type { useSheetOpener } from './sheetRequest';

/** Names of the files that hold a strength session or workout rather than a recording. */
export const STRENGTH_FILE = /\.(json|csv)$/i;

type OpenSheet = ReturnType<typeof useSheetOpener>;

/** Read a picked file and open the sheet that asks what it becomes. A picker copy is deleted. */
export async function openStrengthImport(open: OpenSheet, file: { uri: string; name: string }) {
  const bytes = await new File(file.uri).bytes();
  if (isPickerCopy(file.uri)) {
    await FileSystem.deleteAsync(file.uri, { idempotent: true }).catch(() => {});
  }
  return open('sheets/strength-import', {
    fileName: file.name,
    data: new Uint8Array(bytes).buffer,
  });
}

/** Pick one strength file and open its sheet. A dismissed picker does nothing. */
export async function pickStrengthImport(open: OpenSheet) {
  // Every type: providers disagree on what a CSV is, and the engine reads by content.
  const result = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    multiple: false,
    copyToCacheDirectory: true,
  });
  const file = result.canceled ? undefined : result.assets[0];
  return file ? openStrengthImport(open, file) : undefined;
}
