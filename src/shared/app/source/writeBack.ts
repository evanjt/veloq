/**
 * Whether a recording can leave the device: the library's connected sources
 * answer whether one takes a write back. While the engine gives no answer the
 * signed-in source stands. Demo never asks the library, and with nobody signed
 * in there is no source to decline, so upload surfaces stay.
 */

import { FfiDataKind } from 'veloqrs';

import { useAuthStore } from '@/shared/app/AuthStore';
import { libraryCan, useLibraryCan } from '@/shared/native/useSyncHealth';

import { sourceFor, type Source } from './index';
import { useSource } from './useSource';

function answerFor(source: Source | null, library: boolean | undefined): boolean {
  if (!source) return true;
  if (source.id === 'demo') return false;
  return library ?? source.id === 'intervals';
}

export function useCanWriteBack(): boolean {
  return answerFor(useSource(), useLibraryCan(FfiDataKind.WriteBack));
}

export function canWriteBack(): boolean {
  const { authMethod, isDemoMode, athleteId } = useAuthStore.getState();
  const source = sourceFor({ authMethod, isDemoMode, athleteId });
  return answerFor(source, libraryCan(FfiDataKind.WriteBack));
}
