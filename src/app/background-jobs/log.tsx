import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { LibraryLog } from '@/features/settings';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

function LibraryLogScreenContent() {
  const { filter, job } = useLocalSearchParams<{ filter?: string; job?: string }>();
  return (
    <LibraryLog {...(filter !== undefined && { filter })} {...(job !== undefined && { job })} />
  );
}

export default withScreenBoundary(LibraryLogScreenContent, 'LibraryLog');
