import React from 'react';
import { RecordedSetSheet } from '@/features/strength/components/RecordedSetSheet';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/** The reps, weight and side of one set of a lift the phone recorded. */
const Content = () => <RecordedSetSheet />;
export default withScreenBoundary(Content, 'Recorded set');
