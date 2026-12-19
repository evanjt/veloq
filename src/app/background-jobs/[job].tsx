import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { BackgroundJobPage } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function BackgroundJobScreenContent() {
  const { job } = useLocalSearchParams<{ job: string }>();
  return <BackgroundJobPage job={job ?? ''} />;
}

export default withScreenBoundary(BackgroundJobScreenContent, 'BackgroundJob');
