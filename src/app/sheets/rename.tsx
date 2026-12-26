import React from 'react';
import { RenameSheet } from '@/features/routes/screens/RenameSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

const Content = () => <RenameSheet />;
export default withScreenBoundary(Content, 'Rename');
