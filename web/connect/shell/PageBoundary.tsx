// Draws the page on view. While the page's script is on its way the page that was on view stays
// drawn, and a placeholder takes its place only when the script is slow. A script that failed to
// load, after the loader's one fresh fetch, is shown as a page that is out of date.

import { Component, Suspense, type ComponentType, type ReactNode } from 'react';

import { ChunkLoadError } from '../pages/chunk';
import type { PageProps } from '../pages/types';
import { ReloadPane } from './StatePanes';

class ChunkBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    if (!(error instanceof ChunkLoadError)) throw error;
    return <ReloadPane onReload={() => location.reload()} />;
  }
}

export function PageBoundary(props: {
  Page: ComponentType<PageProps>;
  pageProps: PageProps;
  /** What the first open shows while the first page's script is fetched. */
  fallback: ReactNode;
}) {
  const { Page, pageProps, fallback } = props;
  return (
    <ChunkBoundary>
      <Suspense fallback={fallback}>
        <Page {...pageProps} />
      </Suspense>
    </ChunkBoundary>
  );
}
