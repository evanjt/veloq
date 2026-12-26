import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { JobLeftAloneActivities } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function JobLeftAloneScreenContent() {
  const { job } = useLocalSearchParams<{ job: string }>();
  return <JobLeftAloneActivities job={job ?? ''} />;
}

export default withScreenBoundary(JobLeftAloneScreenContent, 'JobLeftAlone');
