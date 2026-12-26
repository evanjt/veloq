import React from 'react';
import { PlanUseSheet } from '@/features/plan/screens/PlanUseSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanUseSheet />;
export default withScreenBoundary(Content, 'PlanUse');
