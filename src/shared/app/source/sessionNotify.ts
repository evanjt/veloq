/**
 * Whether the session can announce a ride, and whether it registers a push
 * token. The library's connected sources answer, since another source can
 * announce what the sign-in cannot. While the engine gives no answer the
 * signed-in source's own descriptor stands, and demo and a signed-out store
 * never ask the library.
 */

import { FfiDataKind } from 'veloqrs';

import { libraryCan, useLibraryCan } from '@/shared/native/useSyncHealth';

import type { Source } from './index';

function answerFor(
  source: Source | null,
  library: boolean | undefined,
  fallback: 'localNotify' | 'remotePush'
): boolean {
  if (!source || source.id === 'demo') return false;
  return library ?? source.can[fallback];
}

export function useCanNotify(source: Source | null): boolean {
  return answerFor(source, useLibraryCan(FfiDataKind.LocalNotify), 'localNotify');
}

export function canNotify(source: Source | null): boolean {
  return answerFor(source, libraryCan(FfiDataKind.LocalNotify), 'localNotify');
}

export function useRegistersToken(source: Source | null): boolean {
  return answerFor(source, useLibraryCan(FfiDataKind.RemotePush), 'remotePush');
}

export function registersToken(source: Source | null): boolean {
  return answerFor(source, libraryCan(FfiDataKind.RemotePush), 'remotePush');
}
