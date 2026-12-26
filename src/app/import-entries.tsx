import React from 'react';
import { ImportEntriesScreen } from '@/features/settings/screens/ImportEntriesScreen';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <ImportEntriesScreen />;
export default withScreenBoundary(Content, 'ImportEntries');
