import React from 'react';
import { PlanForActivitySheet } from '@/features/plan/screens/PlanForActivitySheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanForActivitySheet />;
export default withScreenBoundary(Content, 'PlanForActivity');
