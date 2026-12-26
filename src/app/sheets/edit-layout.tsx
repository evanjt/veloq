import React from 'react';
import { EditLayoutSheet } from '@/features/settings/screens/EditLayoutSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <EditLayoutSheet />;
export default withScreenBoundary(Content, 'EditLayout');
