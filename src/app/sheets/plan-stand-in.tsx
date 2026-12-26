import React from 'react';
import { PlanStandInSheet } from '@/features/plan/screens/PlanStandInSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanStandInSheet />;
export default withScreenBoundary(Content, 'PlanStandIn');
