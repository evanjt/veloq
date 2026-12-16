import React from 'react';
import { Redirect } from 'expo-router';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';

/** Links to the sources land on the account page, which lists them. */
function SourcesRedirectScreenContent() {
  return <Redirect href="/account" />;
}

export default withScreenBoundary(SourcesRedirectScreenContent, 'Sources');
