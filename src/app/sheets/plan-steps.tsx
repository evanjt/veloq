import React from 'react';
import { PlanStepsSheet } from '@/features/fitness/screens/PlanStepsSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanStepsSheet />;
export default withScreenBoundary(Content, 'PlanSteps');
