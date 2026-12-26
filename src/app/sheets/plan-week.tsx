import React from 'react';
import { PlanWeekSheet } from '@/features/plan/screens/PlanWeekSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanWeekSheet />;
export default withScreenBoundary(Content, 'PlanWeek');
