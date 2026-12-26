import React from 'react';
import { PlanFileSheet } from '@/features/plan/screens/PlanFileSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanFileSheet />;
export default withScreenBoundary(Content, 'PlanFile');
