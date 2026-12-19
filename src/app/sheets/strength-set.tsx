import React from 'react';
import { StrengthSetSheet } from '@/features/recording';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/** The live strength set's entry sheet. */
const Content = () => <StrengthSetSheet />;
export default withScreenBoundary(Content, 'Strength set');
