import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { JobRunDetail } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function JobRunScreenContent() {
  const { job, id } = useLocalSearchParams<{ job: string; id: string }>();
  return <JobRunDetail job={job ?? ''} id={id ?? ''} />;
}

export default withScreenBoundary(JobRunScreenContent, 'JobRun');
