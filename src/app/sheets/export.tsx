import React from 'react';
import { ExportSheet } from '@/features/activity/screens/ExportSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <ExportSheet />;
export default withScreenBoundary(Content, 'Export');
