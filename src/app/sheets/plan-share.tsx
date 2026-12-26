import React from 'react';
import { PlanShareSheet } from '@/features/plan/screens/PlanShareSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanShareSheet />;
export default withScreenBoundary(Content, 'PlanShare');
