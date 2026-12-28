import React from 'react';
import { PlanPlacesSheet } from '@/features/plan/screens/PlanPlacesSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanPlacesSheet />;
export default withScreenBoundary(Content, 'PlanPlaces');
