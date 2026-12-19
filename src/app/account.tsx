import React from 'react';
import { AccountScreen } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <AccountScreen />;
export default withScreenBoundary(Content, 'Account');
