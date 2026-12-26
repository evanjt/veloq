import React from 'react';
import { RecoveryKeySheet } from '@/features/settings/screens/RecoveryKeySheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <RecoveryKeySheet />;
export default withScreenBoundary(Content, 'RecoveryKey');
