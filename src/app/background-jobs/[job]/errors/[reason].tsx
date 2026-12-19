import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { JobErrorActivities } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function JobErrorScreenContent() {
  const { job, reason } = useLocalSearchParams<{ job: string; reason: string }>();
  return <JobErrorActivities job={job ?? ''} reason={reason ?? ''} />;
}

export default withScreenBoundary(JobErrorScreenContent, 'JobErrors');
