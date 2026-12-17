// The connector help's examples, fetched the first time the panel opens.

import { lazy } from 'react';

export const ConnectorExamples = lazy(() =>
  import('./ConnectorExamples').then((m) => ({ default: m.ConnectorExamples }))
);
