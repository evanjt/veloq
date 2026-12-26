import React from 'react';
import { PlanWeeksSheet } from '@/features/plan/screens/PlanWeeksSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanWeeksSheet />;
export default withScreenBoundary(Content, 'PlanWeeks');
