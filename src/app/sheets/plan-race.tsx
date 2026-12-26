import React from 'react';
import { PlanRaceSheet } from '@/features/plan/screens/PlanRaceSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <PlanRaceSheet />;
export default withScreenBoundary(Content, 'PlanRace');
