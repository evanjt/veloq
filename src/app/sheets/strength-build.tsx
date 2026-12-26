import React from 'react';
import { StrengthBuildSheet } from '@/features/recording';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/** The page that builds a strength workout from exercises, sets and rests. */
const Content = () => <StrengthBuildSheet />;
export default withScreenBoundary(Content, 'Strength build');
