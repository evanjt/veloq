import React from 'react';
import { HealthDataScreen } from '@/features/settings/screens/HealthDataScreen';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <HealthDataScreen />;
export default withScreenBoundary(Content, 'HealthData');
