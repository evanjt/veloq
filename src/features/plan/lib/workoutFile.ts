import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as FileSystem from 'expo-file-system/legacy';
import { fitness, type FfiWorkoutFileRead } from 'veloqrs';

import { isPickerCopy } from '@/shared/storage/cacheFiles';

/** What the preview sheet opens on: the file's name and what the engine read from it. */
export interface PlanFileSheetInput {
  fileName: string;
  read: FfiWorkoutFileRead;
  today: string;
}

/** What the preview sheet answers: add the workout to a day, or keep it to reuse. */
export interface PlanFileAnswer {
  action: 'add' | 'save';
  sport: string;
  name: string;
  /** The day for an add, `YYYY-MM-DD`. */
  day: string;
}

/** A file name without its extension, for a workout that names itself nothing. */
export function stemOf(fileName: string): string {
  return fileName.replace(/\.[^./\\]+$/, '').trim();
}

/** Pick one file and have the engine read it as a workout. A dismissed picker answers null. */
export async function pickWorkoutFile(): Promise<{
  fileName: string;
  read: FfiWorkoutFileRead;
} | null> {
  // Every type: providers disagree on what a ZWO, MRC or ERG file is, and the engine reads by content.
  const result = await DocumentPicker.getDocumentAsync({
    type: '*/*',
    multiple: false,
    copyToCacheDirectory: true,
  });
  const file = result.canceled ? undefined : result.assets[0];
  if (!file) return null;
  const bytes = await new File(file.uri).bytes();
  if (isPickerCopy(file.uri)) {
    await FileSystem.deleteAsync(file.uri, { idempotent: true }).catch(() => {});
  }
  const read = fitness.readWorkoutFile(file.name, new Uint8Array(bytes).buffer);
  return read ? { fileName: file.name, read } : null;
}
