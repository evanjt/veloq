import React from 'react';
import { PlanDaySheet } from '@/features/plan/screens/PlanDaySheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanDaySheet />;
export default withScreenBoundary(Content, 'PlanDay');
