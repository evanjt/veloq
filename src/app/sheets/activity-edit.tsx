import React from 'react';
import { ActivityEditSheet } from '@/features/activity/screens/ActivityEditSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <ActivityEditSheet />;
export default withScreenBoundary(Content, 'ActivityEdit');
