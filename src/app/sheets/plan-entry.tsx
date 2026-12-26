import React from 'react';
import { PlanEntrySheet } from '@/features/recording/screens/PlanEntrySheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanEntrySheet />;
export default withScreenBoundary(Content, 'Plan Entry');
