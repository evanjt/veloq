import React from 'react';
import { PlanLineSheet } from '@/features/fitness/screens/PlanLineSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanLineSheet />;
export default withScreenBoundary(Content, 'PlanLine');
