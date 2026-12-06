import React from 'react';
import type { FfiPairingAsk } from 'veloqrs';

import { useSheetRequest } from '@/shared/app/sheetRequest';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { PairingAskSheet, type PairingAnswer } from '@/features/settings';

/** The pairing ask, opened from Linked devices once a client proves its code. Back declines. */
function PairingAskSheetContent() {
  const { input, resolve } = useSheetRequest<FfiPairingAsk, PairingAnswer>();
  if (!input) return null;
  return <PairingAskSheet ask={input} onAnswer={resolve} />;
}

export default withScreenBoundary(PairingAskSheetContent, 'Pairing ask');
