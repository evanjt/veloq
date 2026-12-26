import React from 'react';
import { PlanActivitySheet } from '@/features/plan/screens/PlanActivitySheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanActivitySheet />;
export default withScreenBoundary(Content, 'PlanActivity');
