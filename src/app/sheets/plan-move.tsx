import React from 'react';
import { PlanMoveSheet } from '@/features/fitness/screens/PlanMoveSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanMoveSheet />;
export default withScreenBoundary(Content, 'PlanMove');
