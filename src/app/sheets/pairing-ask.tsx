import React from 'react';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { PairingAskSheet, type PairingAnswer, type PairingAsk } from '@/features/settings';

/** The pairing ask, opened from Linked devices once a client proves its code. Back declines. */
function PairingAskSheetContent() {
  const { input, resolve } = useSheetRequest<PairingAsk, PairingAnswer>();
  if (!input) return null;
  return <PairingAskSheet ask={input} onAnswer={resolve} />;
}

export default withScreenBoundary(PairingAskSheetContent, 'Pairing ask');
