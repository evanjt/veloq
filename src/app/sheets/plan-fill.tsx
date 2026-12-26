import React from 'react';
import { PlanFillSheet } from '@/features/fitness/screens/PlanFillSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanFillSheet />;
export default withScreenBoundary(Content, 'PlanFill');
