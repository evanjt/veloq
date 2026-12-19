import React from 'react';
import { StrengthPairsInfoSheet } from '@/features/strength';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/** What the strength balance pairs are and when one is flagged, a sheet route that reads the engine's pair minimum from its `minSignal` parameter and returns nothing. */
const Content = () => <StrengthPairsInfoSheet />;
export default withScreenBoundary(Content, 'Strength Pairs Info');
